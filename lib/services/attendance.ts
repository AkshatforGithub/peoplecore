import { z } from "zod";
import { assertCanView, isInChain, Params, scopeSql } from "../access";
import { pairEvents, type ClockEvent, type Shift, type WorkDay } from "../attendance";
import { audit, type Db } from "../audit";
import { addDays, isDate, workingDays } from "../calendar";
import { pool, query, tx } from "../db";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { notify } from "../outbox";
import { pgCode, UNIQUE } from "../pg-errors";
import { requireRole, type User } from "../user";
import { parse } from "../validate";

const MAX_OPEN_MS = 16 * 3_600_000;

export async function holidaySet(db: Db = pool, from = "1900-01-01", to = "2999-12-31") {
  const { rows } = await db.query("SELECT day FROM holidays WHERE day BETWEEN $1 AND $2", [from, to]);
  return new Set<string>(rows.map((r) => r.day));
}

const FALLBACK_SHIFT: Shift = { id: "general", start_time: "09:00", end_time: "18:00", break_minutes: 60 };

function shiftPicker(rows: (Shift & { from_date: string })[]) {
  const sorted = [...rows].sort((x, y) => (x.from_date < y.from_date ? 1 : -1));
  return (day: string) => sorted.find((r) => r.from_date <= day) ?? sorted[sorted.length - 1] ?? FALLBACK_SHIFT;
}

async function shiftLookup(db: Db, employeeId: string) {
  const { rows } = await db.query<Shift & { from_date: string }>(
    `SELECT s.id, to_char(s.start_time, 'HH24:MI') AS start_time, to_char(s.end_time, 'HH24:MI') AS end_time, s.break_minutes, sa.from_date
       FROM shift_assignments sa JOIN shifts s ON s.id = sa.shift_id WHERE sa.employee_id = $1`,
    [employeeId],
  );
  return shiftPicker(rows);
}

export type DayStatus = "present" | "missing_out" | "leave" | "unpaid_leave" | "absent" | "holiday" | "weekend" | "not_employed";
export type AttendanceSummary = {
  employee_id: string;
  from: string;
  to: string;
  working_days: number;
  employed_days: number;
  present_days: number;
  paid_leave_days: number;
  unpaid_leave_days: number;
  absent_days: number;
  missing_out_days: number;
  overtime_hours: number;
};

/**
 * Attendance for one employee over a date range: work days from clock events, approved leave and
 * absences (a working day with neither). Used by the attendance screens and by payroll.
 */
export async function computeAttendance(db: Db, employeeId: string, from: string, to: string) {
  const [result] = await computeAttendanceMany(db, [employeeId], from, to);
  if (!result) throw notFound("Employee not found");
  return result;
}

/**
 * Same calculation for many people with five queries in one parallel round, instead of a round per person.
 * Results come back in the order of `ids`; unknown ids are skipped.
 */
export async function computeAttendanceMany(db: Db, ids: string[], from: string, to: string) {
  if (!ids.length) return [];
  const [empRows, eventRows, shiftRows, leaveRows, holidays] = await Promise.all([
    db.query("SELECT id, tz, hired_on, exited_on, status FROM employees WHERE id = ANY($1)", [ids]),
    db.query<{ id: string; employee_id: string; kind: "in" | "out"; at: Date }>(
      "SELECT id, employee_id, kind, at FROM attendance_events WHERE employee_id = ANY($1) AND at >= $2::date - 1 AND at < $3::date + 2 ORDER BY at",
      [ids, from, to],
    ),
    db.query<Shift & { from_date: string; employee_id: string }>(
      `SELECT sa.employee_id, s.id, to_char(s.start_time, 'HH24:MI') AS start_time, to_char(s.end_time, 'HH24:MI') AS end_time, s.break_minutes, sa.from_date
         FROM shift_assignments sa JOIN shifts s ON s.id = sa.shift_id WHERE sa.employee_id = ANY($1)`,
      [ids],
    ),
    db.query(
      `SELECT l.employee_id, l.start_date, l.end_date, t.paid, t.id AS leave_type FROM leave_requests l JOIN leave_types t ON t.id = l.leave_type
        WHERE l.employee_id = ANY($1) AND l.status = 'approved' AND l.start_date <= $3 AND l.end_date >= $2`,
      [ids, from, to],
    ),
    holidaySet(db, from, to),
  ]);
  const byEmp = new Map(empRows.rows.map((e) => [e.id as string, e]));
  return ids.filter((id) => byEmp.has(id)).map((employeeId) => {
    const emp = byEmp.get(employeeId)!;
    const events = eventRows.rows.filter((e) => e.employee_id === employeeId).map((e): ClockEvent => ({ id: Number(e.id), kind: e.kind, at: e.at }));
    const shiftFor = shiftPicker(shiftRows.rows.filter((r) => r.employee_id === employeeId));
    const days = pairEvents(events, emp.tz, shiftFor).filter((d) => d.work_date >= from && d.work_date <= to);
    const byDate = new Map(days.map((d) => [d.work_date, d]));
    const leave = leaveRows.rows.filter((l) => l.employee_id === employeeId);
    const work = new Set(workingDays(from, to, holidays));
    const lastDay = emp.exited_on ?? "9999-12-31";
    const today = new Date().toISOString().slice(0, 10);

    const calendar: { date: string; status: DayStatus; day?: WorkDay; leave_type?: string }[] = [];
    const sum: AttendanceSummary = {
      employee_id: employeeId, from, to, working_days: work.size, employed_days: 0, present_days: 0, paid_leave_days: 0,
      unpaid_leave_days: 0, absent_days: 0, missing_out_days: 0, overtime_hours: 0,
    };
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const day = byDate.get(d);
      const employed = d >= emp.hired_on && d <= lastDay && emp.status !== "onboarding";
      if (day) {
        calendar.push({ date: d, status: day.missing_out ? "missing_out" : "present", day });
        sum.overtime_hours += day.overtime_hours;
      }
      if (!work.has(d)) {
        if (!day) calendar.push({ date: d, status: holidays.has(d) ? "holiday" : "weekend" });
        continue;
      }
      if (!employed) {
        if (!day) calendar.push({ date: d, status: "not_employed" });
        continue;
      }
      sum.employed_days++;
      const lv = leave.find((l) => d >= l.start_date && d <= l.end_date);
      if (day) {
        sum.present_days++;
        if (day.missing_out) sum.missing_out_days++;
      } else if (lv) {
        calendar.push({ date: d, status: lv.paid ? "leave" : "unpaid_leave", leave_type: lv.leave_type });
        if (lv.paid) sum.paid_leave_days++;
        else sum.unpaid_leave_days++;
      } else if (d < today) {
        calendar.push({ date: d, status: "absent" });
        sum.absent_days++;
      }
    }
    sum.overtime_hours = Math.round(sum.overtime_hours * 100) / 100;
    return { summary: sum, days: calendar };
  });
}

function monthRange(url: URL) {
  const today = new Date().toISOString().slice(0, 10);
  const from = url.searchParams.get("from") ?? `${today.slice(0, 8)}01`;
  const to = url.searchParams.get("to") ?? today;
  if (!isDate(from) || !isDate(to) || to < from) throw badRequest("from/to must be YYYY-MM-DD dates with from <= to");
  if (Date.parse(to) - Date.parse(from) > 92 * 86_400_000) throw badRequest("Pick a range of at most 3 months");
  return { from, to };
}

export async function getAttendance(user: User, url: URL) {
  const employeeId = url.searchParams.get("employee") ?? user.id;
  await assertCanView(user, employeeId);
  const { from, to } = monthRange(url);
  return computeAttendance(pool, employeeId, from, to);
}

/** Summary per person the user can see (a manager's team, or everyone for HR/payroll). */
export async function teamAttendance(user: User, url: URL) {
  if (user.role === "employee") throw forbidden("Team attendance is for managers, HR and payroll");
  const { from, to } = monthRange(url);
  const p = new Params();
  const scope = scopeSql(user, "e.id", p);
  const people = await query<{ id: string; name: string }>(
    `SELECT e.id, e.name FROM employees e WHERE ${scope} AND e.id <> ${p.add(user.id)}
       AND e.hired_on <= ${p.add(to)} AND (e.exited_on IS NULL OR e.exited_on >= ${p.add(from)}) ORDER BY e.name`,
    p.values,
  );
  const results = await computeAttendanceMany(pool, people.map((p) => p.id), from, to);
  const items = results.map((r, i) => ({ name: people[i].name, ...r.summary }));
  return { from, to, items };
}

/** Clock in or out. Locks the employee row so two quick clicks can't both clock in. */
export async function clock(user: User, kind: "in" | "out") {
  return tx(async (db) => {
    const [emp] = (await db.query("SELECT status FROM employees WHERE id = $1 FOR UPDATE", [user.id])).rows;
    if (emp.status !== "active") throw conflict("NOT_ACTIVE", "Only active employees can clock in");
    const [last] = (await db.query("SELECT kind, at FROM attendance_events WHERE employee_id = $1 ORDER BY at DESC LIMIT 1", [user.id])).rows;
    const open = last?.kind === "in" && Date.now() - new Date(last.at).getTime() <= MAX_OPEN_MS;
    if (kind === "in" && open) throw conflict("ALREADY_IN", "You are already clocked in");
    if (kind === "out" && !open) throw conflict("NOT_IN", "You are not clocked in");
    try {
      const [ev] = (await db.query(
        "INSERT INTO attendance_events (employee_id, kind, at) VALUES ($1, $2, date_trunc('second', now())) RETURNING id, kind, at",
        [user.id, kind],
      )).rows;
      return { ...ev, clocked_in: kind === "in" };
    } catch (e) {
      if (pgCode(e) === UNIQUE) throw conflict("DUPLICATE", "That punch was already recorded");
      throw e;
    }
  });
}

export async function clockStatus(user: User) {
  const [last] = await query<{ kind: string; at: Date }>("SELECT kind, at FROM attendance_events WHERE employee_id = $1 ORDER BY at DESC LIMIT 1", [user.id]);
  const open = last?.kind === "in" && Date.now() - new Date(last.at).getTime() <= MAX_OPEN_MS;
  return { clocked_in: open, since: open ? last.at : null, last: last ?? null };
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:MM");
const correctionSchema = z.object({
  work_date: z.string().refine(isDate, "must be a YYYY-MM-DD date"),
  in_time: time,
  out_time: time,
  reason: z.string().trim().min(3).max(300),
});

async function periodFinalized(db: Db, day: string) {
  const { rows } = await db.query(
    `SELECT 1 FROM payroll_runs r JOIN payroll_periods p ON p.id = r.period_id
      WHERE r.status = 'finalized' AND $1::date BETWEEN p.start_date AND p.end_date`,
    [day],
  );
  return rows.length > 0;
}

/** An employee asks to fix a missed or wrong punch; times are local, an out before the in means the next morning. */
export async function requestCorrection(user: User, input: unknown) {
  const data = parse(correctionSchema, input);
  const today = new Date().toISOString().slice(0, 10);
  if (data.work_date > today) throw badRequest("You can't correct a future day");
  if (data.work_date < addDays(today, -45)) throw badRequest("Corrections are allowed for the last 45 days");
  if (await periodFinalized(pool, data.work_date)) throw conflict("PERIOD_LOCKED", "Payroll for that month is finalized");
  try {
    const [row] = await query(
      `INSERT INTO attendance_corrections (employee_id, work_date, clock_in, clock_out, reason)
       SELECT e.id, $2::date, ($2::date + $3::time) AT TIME ZONE e.tz,
              ($2::date + $4::time + CASE WHEN $4::time <= $3::time THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE e.tz, $5
         FROM employees e WHERE e.id = $1 RETURNING *`,
      [user.id, data.work_date, data.in_time, data.out_time, data.reason],
    );
    return row;
  } catch (e) {
    if (pgCode(e) === UNIQUE) throw conflict("DUPLICATE", "There is already an open correction for that day");
    throw e;
  }
}

export async function listCorrections(user: User, url: URL) {
  const p = new Params();
  const scope = scopeSql(user, "c.employee_id", p);
  const status = url.searchParams.get("status") ?? "pending";
  return {
    items: await query(
      `SELECT c.*, e.name, e.tz FROM attendance_corrections c JOIN employees e ON e.id = c.employee_id
        WHERE ${scope} AND c.status = ${p.add(status)} ORDER BY c.created_at DESC LIMIT 100`,
      p.values,
    ),
  };
}

/**
 * The employee's manager (or anyone above them) or HR decides. Approving replaces that day's punches
 * with the corrected ones in one transaction; a finalized payroll month can't change.
 */
export async function decideCorrection(user: User, id: number, input: unknown) {
  const { approve } = parse(z.object({ approve: z.boolean() }), input);
  return tx(async (db) => {
    const [c] = (await db.query(
      "SELECT c.*, e.tz FROM attendance_corrections c JOIN employees e ON e.id = c.employee_id WHERE c.id = $1 FOR UPDATE OF c",
      [id],
    )).rows;
    if (!c) throw notFound("Correction not found");
    if (c.employee_id === user.id) throw forbidden("You can't approve your own correction");
    if (user.role !== "hr" && !(await isInChain(user.id, c.employee_id, db))) throw forbidden("Only their manager or HR can decide this");
    if (c.status !== "pending") throw conflict("ALREADY_DECIDED", `This correction was already ${c.status}`);
    if (approve) {
      if (await periodFinalized(db, c.work_date)) throw conflict("PERIOD_LOCKED", "Payroll for that month is finalized");
      const events = (await db.query<{ id: string; kind: "in" | "out"; at: Date }>(
        "SELECT id, kind, at FROM attendance_events WHERE employee_id = $1 AND at >= $2::date - 1 AND at < $2::date + 2",
        [c.employee_id, c.work_date],
      )).rows.map((e): ClockEvent => ({ id: Number(e.id), kind: e.kind, at: e.at }));
      const day = pairEvents(events, c.tz, await shiftLookup(db, c.employee_id)).find((d) => d.work_date === c.work_date);
      if (day?.event_ids.length) await db.query("DELETE FROM attendance_events WHERE id = ANY($1)", [day.event_ids]);
      await db.query(
        "INSERT INTO attendance_events (employee_id, kind, at, source) VALUES ($1, 'in', $2, 'correction'), ($1, 'out', $3, 'correction')",
        [c.employee_id, c.clock_in, c.clock_out],
      );
    }
    const status = approve ? "approved" : "rejected";
    await db.query("UPDATE attendance_corrections SET status = $2, decided_by = $3 WHERE id = $1", [id, status, user.id]);
    await audit(user.id, `attendance.correction.${status}`, "employee", c.employee_id, { correction_id: id, work_date: c.work_date }, db);
    await notify(db, "email", c.employee_id, `Attendance correction ${status}`, `Your correction for ${c.work_date} was ${status}.`, `correction:${id}`);
    return { id, status };
  });
}

export async function listShifts() {
  return {
    items: await query(
      `SELECT s.id, s.name, to_char(s.start_time, 'HH24:MI') AS start_time, to_char(s.end_time, 'HH24:MI') AS end_time, s.break_minutes, s.overnight,
              (SELECT count(*)::int FROM (SELECT DISTINCT ON (employee_id) employee_id, shift_id FROM shift_assignments ORDER BY employee_id, from_date DESC) cur
                WHERE cur.shift_id = s.id) AS people
         FROM shifts s ORDER BY s.start_time`,
    ),
    holidays: await query("SELECT day, name FROM holidays ORDER BY day"),
  };
}

export async function assignShift(user: User, input: unknown) {
  requireRole(user, "hr");
  const data = parse(z.object({ employee_id: z.string(), shift_id: z.string(), from_date: z.string().refine(isDate, "must be a date") }), input);
  return tx(async (db) => {
    const [s] = (await db.query("SELECT id FROM shifts WHERE id = $1", [data.shift_id])).rows;
    if (!s) throw badRequest("Unknown shift");
    const [e] = (await db.query("SELECT status FROM employees WHERE id = $1", [data.employee_id])).rows;
    if (!e || e.status === "exited") throw badRequest("Unknown or exited employee");
    await db.query(
      `INSERT INTO shift_assignments (employee_id, from_date, shift_id) VALUES ($1, $2, $3)
       ON CONFLICT (employee_id, from_date) DO UPDATE SET shift_id = EXCLUDED.shift_id`,
      [data.employee_id, data.from_date, data.shift_id],
    );
    await audit(user.id, "shift.assign", "employee", data.employee_id, data, db);
    return data;
  });
}
