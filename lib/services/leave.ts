import { z } from "zod";
import { assertCanView, isInChain, Params, reportsSql, scopeSql } from "../access";
import { audit, type Db } from "../audit";
import { isDate, workingDays } from "../calendar";
import { query, tx } from "../db";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { notify } from "../outbox";
import { CHECK, EXCLUSION, pgCode } from "../pg-errors";
import type { User } from "../user";
import { parse } from "../validate";
import { holidaySet } from "./attendance";

const date = z.string().refine(isDate, "must be a YYYY-MM-DD date");
const requestSchema = z
  .object({ leave_type: z.string(), start_date: date, end_date: date, reason: z.string().trim().max(300).default("") })
  .refine((r) => r.end_date >= r.start_date, { message: "end_date is before start_date", path: ["end_date"] })
  .refine((r) => r.start_date.slice(0, 4) === r.end_date.slice(0, 4), { message: "split leave that crosses a year into two requests", path: ["end_date"] });

export async function payrollLocked(db: Db, from: string, to: string) {
  const { rows } = await db.query(
    `SELECT p.id FROM payroll_runs r JOIN payroll_periods p ON p.id = r.period_id
      WHERE r.status = 'finalized' AND p.start_date <= $2 AND p.end_date >= $1`,
    [from, to],
  );
  return rows.length > 0;
}

/** Days a request costs: working days only (weekends and holidays inside the range are free). */
export async function leaveDays(db: Db, start: string, end: string) {
  return workingDays(start, end, await holidaySet(db, start, end)).length;
}

export async function balances(user: User, url: URL) {
  const employeeId = url.searchParams.get("employee") ?? user.id;
  await assertCanView(user, employeeId);
  const year = Number(url.searchParams.get("year") ?? new Date().getFullYear());
  return {
    employee_id: employeeId,
    year,
    items: await query(
      `SELECT t.id AS leave_type, t.name, t.paid, b.entitled, b.used,
              coalesce((SELECT sum(days) FROM leave_requests l WHERE l.employee_id = b.employee_id AND l.leave_type = b.leave_type
                         AND l.status IN ('pending_manager', 'pending_hr') AND EXTRACT(year FROM l.start_date) = b.year), 0) AS pending,
              b.entitled - b.used AS available
         FROM leave_balances b JOIN leave_types t ON t.id = b.leave_type
        WHERE b.employee_id = $1 AND b.year = $2 ORDER BY t.paid DESC, t.id`,
      [employeeId, year],
    ),
  };
}

/**
 * Apply for leave. The balance row is locked so two requests sent at once can't both spend the same days;
 * the database rejects any overlap with another live request.
 */
export async function requestLeave(user: User, input: unknown) {
  const data = parse(requestSchema, input);
  try {
    return await tx(async (db) => {
      const [emp] = (await db.query("SELECT status, hired_on, manager_id FROM employees WHERE id = $1", [user.id])).rows;
      if (emp.status === "exited") throw forbidden("You have left the company");
      if (data.start_date < emp.hired_on) throw badRequest("Leave can't start before your joining date");
      const days = await leaveDays(db, data.start_date, data.end_date);
      if (days === 0) throw badRequest("That range has no working days");
      if (await payrollLocked(db, data.start_date, data.end_date)) throw conflict("PERIOD_LOCKED", "Payroll for that month is already finalized");
      const year = Number(data.start_date.slice(0, 4));
      const [bal] = (await db.query(
        "SELECT entitled, used FROM leave_balances WHERE employee_id = $1 AND leave_type = $2 AND year = $3 FOR UPDATE",
        [user.id, data.leave_type, year],
      )).rows;
      if (!bal) throw badRequest(`No ${data.leave_type} balance for ${year}`);
      const [{ pending }] = (await db.query(
        `SELECT coalesce(sum(days), 0) AS pending FROM leave_requests
          WHERE employee_id = $1 AND leave_type = $2 AND status IN ('pending_manager', 'pending_hr') AND EXTRACT(year FROM start_date) = $3`,
        [user.id, data.leave_type, year],
      )).rows;
      const available = Number(bal.entitled) - Number(bal.used) - Number(pending);
      if (days > available) throw conflict("INSUFFICIENT_BALANCE", `You have ${available} ${data.leave_type} days left (pending requests included), this needs ${days}`);
      const status = emp.manager_id ? "pending_manager" : "pending_hr";
      const [row] = (await db.query(
        `INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days, reason, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [user.id, data.leave_type, data.start_date, data.end_date, days, data.reason, status],
      )).rows;
      if (emp.manager_id)
        await notify(db, "email", emp.manager_id, `Leave request from ${user.name}`, `${days} day(s) ${data.start_date} to ${data.end_date}.`, `leave:${row.id}:requested`);
      await audit(user.id, "leave.request", "leave_request", row.id, { days, leave_type: data.leave_type }, db);
      return row;
    });
  } catch (e) {
    if (pgCode(e) === EXCLUSION) throw conflict("LEAVE_OVERLAP", "You already have leave booked on some of those days");
    throw e;
  }
}

const decideSchema = z.object({ approve: z.boolean(), note: z.string().trim().max(300).optional() });

/**
 * Approval chain: the employee's manager (or anyone above them) moves it to HR, then HR approves.
 * The final approval spends the balance in the same transaction; a status guard stops double approvals.
 */
export async function decideLeave(user: User, id: number, input: unknown) {
  const { approve, note } = parse(decideSchema, input);
  return tx(async (db) => {
    const [l] = (await db.query("SELECT * FROM leave_requests WHERE id = $1 FOR UPDATE", [id])).rows;
    if (!l) throw notFound("Leave request not found");
    if (l.employee_id === user.id) throw forbidden("You can't approve your own leave");
    let next: string;
    if (l.status === "pending_manager") {
      const allowed = user.role === "hr" || (await isInChain(user.id, l.employee_id, db));
      if (!allowed) throw forbidden("Only their manager or HR can decide this");
      next = approve ? "pending_hr" : "rejected";
    } else if (l.status === "pending_hr") {
      if (user.role !== "hr") throw forbidden("This request is waiting for HR");
      next = approve ? "approved" : "rejected";
    } else throw conflict("ALREADY_DECIDED", `This request is already ${l.status}`);

    if (next === "approved") {
      if (await payrollLocked(db, l.start_date, l.end_date)) throw conflict("PERIOD_LOCKED", "Payroll for that month is already finalized");
      try {
        const res = await db.query(
          "UPDATE leave_balances SET used = used + $4 WHERE employee_id = $1 AND leave_type = $2 AND year = $3",
          [l.employee_id, l.leave_type, Number(l.start_date.slice(0, 4)), l.days],
        );
        if (res.rowCount === 0) throw conflict("NO_BALANCE", "No balance row for that year");
      } catch (e) {
        if (pgCode(e) === CHECK) throw conflict("INSUFFICIENT_BALANCE", "Not enough leave left to approve this");
        throw e;
      }
    }
    const by = l.status === "pending_manager" ? "manager_by" : "hr_by";
    await db.query(`UPDATE leave_requests SET status = $2, ${by} = $3, note = coalesce($4, note) WHERE id = $1`, [id, next, user.id, note ?? null]);
    await audit(user.id, `leave.${approve ? "approve" : "reject"}`, "leave_request", id, { from: l.status, to: next }, db);
    if (next === "approved") {
      await notify(db, "email", l.employee_id, "Leave approved", `Your leave ${l.start_date} to ${l.end_date} is approved.`, `leave:${id}:approved`);
      await notify(db, "calendar", l.employee_id, "Out of office", `${l.start_date} to ${l.end_date}`, `leave:${id}:calendar`);
    } else if (next === "rejected") {
      await notify(db, "email", l.employee_id, "Leave rejected", note ?? "Your leave request was not approved.", `leave:${id}:rejected`);
    }
    return { id, status: next };
  });
}

/** The employee withdraws a pending request, or cancels approved leave that hasn't started (days go back). */
export async function cancelLeave(user: User, id: number) {
  return tx(async (db) => {
    const [l] = (await db.query("SELECT * FROM leave_requests WHERE id = $1 FOR UPDATE", [id])).rows;
    if (!l) throw notFound("Leave request not found");
    if (l.employee_id !== user.id && user.role !== "hr") throw forbidden("You can only cancel your own leave");
    const today = new Date().toISOString().slice(0, 10);
    if (l.status === "approved") {
      if (l.start_date <= today) throw conflict("STARTED", "Leave that has started can't be cancelled");
      await db.query("UPDATE leave_balances SET used = used - $4 WHERE employee_id = $1 AND leave_type = $2 AND year = $3", [
        l.employee_id, l.leave_type, Number(l.start_date.slice(0, 4)), l.days,
      ]);
    } else if (!["pending_manager", "pending_hr"].includes(l.status)) throw conflict("ALREADY_DECIDED", `This request is ${l.status}`);
    await db.query("UPDATE leave_requests SET status = 'cancelled' WHERE id = $1", [id]);
    await audit(user.id, "leave.cancel", "leave_request", id, { was: l.status }, db);
    return { id, status: "cancelled" };
  });
}

/** ?view=mine (default) | approvals (waiting on me) | all (everything I can see). */
export async function listLeave(user: User, url: URL) {
  const view = url.searchParams.get("view") ?? "mine";
  const p = new Params();
  let where: string;
  if (view === "mine") where = `l.employee_id = ${p.add(user.id)}`;
  else if (view === "approvals") {
    const me = p.add(user.id);
    where = `l.employee_id <> ${me} AND ((l.status = 'pending_manager' AND ${user.role === "hr" ? "TRUE" : `l.employee_id IN ${reportsSql(me)}`})
      ${user.role === "hr" ? "OR l.status = 'pending_hr'" : ""})`;
  } else if (view === "all") where = scopeSql(user, "l.employee_id", p);
  else throw badRequest("view must be mine, approvals or all");
  const status = url.searchParams.get("status");
  if (status) where += ` AND l.status = ${p.add(status)}`;
  return {
    items: await query(
      `SELECT l.*, e.name, t.name AS type_name, mb.name AS manager_by_name, hb.name AS hr_by_name
         FROM leave_requests l JOIN employees e ON e.id = l.employee_id JOIN leave_types t ON t.id = l.leave_type
         LEFT JOIN employees mb ON mb.id = l.manager_by LEFT JOIN employees hb ON hb.id = l.hr_by
        WHERE ${where} ORDER BY l.start_date DESC LIMIT 200`,
      p.values,
    ),
  };
}

export async function leaveTypes() {
  return { items: await query("SELECT id, name, paid, yearly_days FROM leave_types ORDER BY paid DESC, id") };
}

