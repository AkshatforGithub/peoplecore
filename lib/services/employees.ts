import { z } from "zod";
import { assertCanSeePay, assertCanView, canSeePay, isInChain, Params, reportsSql } from "../access";
import { audit } from "../audit";
import { isDate } from "../calendar";
import { pool, query, tx } from "../db";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { notify } from "../outbox";
import { FK, pgCode, UNIQUE } from "../pg-errors";
import { requireRole, type User } from "../user";
import { pageParams, paged, parse } from "../validate";

const date = z.string().refine(isDate, "must be a YYYY-MM-DD date");
const money = z.union([z.number(), z.string()]).transform((v) => String(v)).refine((v) => /^\d{1,9}(\.\d{1,2})?$/.test(v) && Number(v) > 0, "must be an amount above 0 with up to 2 decimals");
const ROLES = ["employee", "manager", "hr", "payroll", "admin"] as const;

const DIRECTORY = `e.id, e.name, e.email, e.role, e.title, e.department_id, d.name AS department, e.manager_id,
  m.name AS manager_name, e.status, e.hired_on`;

export async function listEmployees(user: User, url: URL) {
  const pg = pageParams(url, 50);
  const p = new Params();
  const where: string[] = [];
  const q = url.searchParams.get("q")?.trim();
  if (q) where.push(`(e.name ILIKE ${p.add(`%${q}%`)} OR e.title ILIKE ${p.add(`%${q}%`)})`);
  const dept = url.searchParams.get("department");
  if (dept) where.push(`e.department_id = ${p.add(dept)}`);
  const status = url.searchParams.get("status");
  if (status && status !== "all") where.push(`e.status = ${p.add(status)}`);
  else if (!status) where.push("e.status <> 'exited'");
  if (url.searchParams.get("reports") === "mine") where.push(`e.id IN ${reportsSql(p.add(user.id))}`);
  const { rows } = await pool.query(
    `SELECT ${DIRECTORY}, count(*) OVER()::int AS total
       FROM employees e LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN employees m ON m.id = e.manager_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY e.name LIMIT ${pg.limit} OFFSET ${pg.offset}`,
    p.values,
  );
  return paged(rows.map(({ total: _t, ...r }) => r), rows[0]?.total ?? 0, pg);
}

export async function getEmployee(user: User, id: string): Promise<Record<string, unknown>> {
  const [emp] = await query(
    `SELECT ${DIRECTORY}, e.tz, e.exited_on, e.exit_reason FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN employees m ON m.id = e.manager_id WHERE e.id = $1`,
    [id],
  );
  if (!emp) throw notFound("Employee not found");
  let detail: Record<string, unknown> = {};
  try {
    await assertCanView(user, id);
    const [shift] = await query(
      `SELECT s.id, s.name, s.start_time, s.end_time, s.overnight FROM shift_assignments sa JOIN shifts s ON s.id = sa.shift_id
        WHERE sa.employee_id = $1 ORDER BY sa.from_date DESC LIMIT 1`,
      [id],
    );
    const balances = await query(
      `SELECT b.leave_type, t.name, b.year, b.entitled, b.used, b.entitled - b.used AS available
         FROM leave_balances b JOIN leave_types t ON t.id = b.leave_type WHERE b.employee_id = $1 ORDER BY b.year DESC, t.id`,
      [id],
    );
    const reports = await query("SELECT id, name, title FROM employees WHERE manager_id = $1 AND status <> 'exited' ORDER BY name", [id]);
    detail = { shift: shift ?? null, balances, reports };
  } catch {
    // directory fields only
    return { ...emp, tz: undefined, exited_on: undefined, exit_reason: undefined, restricted: true };
  }
  if (canSeePay(user, id)) {
    const salary = await query(
      "SELECT effective_from, base_monthly FROM employee_salary WHERE employee_id = $1 ORDER BY effective_from DESC",
      [id],
    );
    if (user.id !== id) await audit(user.id, "salary.view", "employee", id);
    detail.salary = salary;
  }
  return { ...emp, ...detail, restricted: false };
}

export async function orgTree() {
  const rows = await query<{ id: string; name: string; title: string; manager_id: string | null; department: string | null; status: string }>(
    `SELECT e.id, e.name, e.title, e.manager_id, d.name AS department, e.status FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id WHERE e.status <> 'exited' ORDER BY e.name`,
  );
  type Node = (typeof rows)[number] & { reports: Node[] };
  const byId = new Map<string, Node>(rows.map((r) => [r.id, { ...r, reports: [] }]));
  const roots: Node[] = [];
  for (const node of byId.values()) {
    const parent = node.manager_id ? byId.get(node.manager_id) : undefined;
    if (parent) parent.reports.push(node);
    else roots.push(node);
  }
  return { roots };
}

export async function departments() {
  return {
    items: await query(
      `SELECT d.id, d.name, count(e.id) FILTER (WHERE e.status <> 'exited')::int AS headcount
         FROM departments d LEFT JOIN employees e ON e.department_id = d.id GROUP BY d.id ORDER BY d.name`,
    ),
  };
}

const createSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/, "use lowercase letters, digits and dashes"),
  name: z.string().trim().min(2).max(100),
  email: z.email(),
  title: z.string().trim().min(2).max(100),
  role: z.enum(ROLES).default("employee"),
  department_id: z.string(),
  manager_id: z.string(),
  hired_on: date,
  base_monthly: money,
  tz: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz) || tz === "UTC", "unknown time zone").default("Asia/Kolkata"),
});

const ONBOARDING = [
  ["Sign offer letter", "employee"],
  ["Add bank details", "payroll"],
  ["Set up laptop and accounts", "admin"],
  ["Team introduction and buddy", "manager"],
] as const;

/** HR adds a new hire: employee, salary, shift, leave balances and an onboarding checklist, all or nothing. */
export async function createEmployee(user: User, input: unknown) {
  requireRole(user, "hr");
  const data = parse(createSchema, input);
  try {
    return await tx(async (db) => {
      await db.query(
        `INSERT INTO employees (id, name, email, role, title, department_id, manager_id, tz, status, hired_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'onboarding', $9)`,
        [data.id, data.name, data.email.toLowerCase(), data.role, data.title, data.department_id, data.manager_id, data.tz, data.hired_on],
      );
      await db.query("INSERT INTO employee_salary (employee_id, effective_from, base_monthly) VALUES ($1, $2, $3)", [data.id, data.hired_on, data.base_monthly]);
      await db.query("INSERT INTO shift_assignments (employee_id, from_date, shift_id) VALUES ($1, $2, 'general')", [data.id, data.hired_on]);
      // leave is granted pro rata for the months left in the joining year, rounded down to half days
      await db.query(
        `INSERT INTO leave_balances (employee_id, leave_type, year, entitled)
         SELECT $1, id, EXTRACT(year FROM $2::date),
                CASE WHEN paid THEN floor(yearly_days * (13 - EXTRACT(month FROM $2::date)) / 12 * 2) / 2 ELSE yearly_days END
           FROM leave_types`,
        [data.id, data.hired_on],
      );
      for (const [title, owner] of ONBOARDING)
        await db.query("INSERT INTO onboarding_tasks (employee_id, kind, title, owner_role) VALUES ($1, 'onboarding', $2, $3)", [data.id, title, owner]);
      await notify(db, "email", data.id, "Welcome to PeopleCore", `Hi ${data.name}, your first day is ${data.hired_on}.`, `welcome:${data.id}`);
      await notify(db, "calendar", data.manager_id, `First day: ${data.name}`, `${data.name} joins on ${data.hired_on}.`, `first-day:${data.id}`);
      await audit(user.id, "employee.create", "employee", data.id, { title: data.title, department_id: data.department_id }, db);
      return (await db.query("SELECT id, name, status, hired_on FROM employees WHERE id = $1", [data.id])).rows[0];
    });
  } catch (e) {
    if (pgCode(e) === UNIQUE) throw conflict("DUPLICATE", "An employee with this id or email already exists");
    if (pgCode(e) === FK) throw badRequest("Unknown department or manager");
    throw e;
  }
}

const updateSchema = z
  .object({
    title: z.string().trim().min(2).max(100),
    department_id: z.string(),
    manager_id: z.string(),
    role: z.enum(ROLES),
  })
  .partial()
  .refine((o) => Object.keys(o).length > 0, "nothing to update");

/** HR changes job details; only an admin changes someone's access role. */
export async function updateEmployee(user: User, id: string, input: unknown) {
  requireRole(user, "hr", "admin");
  const data = parse(updateSchema, input);
  if (data.role && user.role !== "admin") throw forbidden("Only an admin changes access roles");
  if ((data.title || data.department_id || data.manager_id) && user.role !== "hr") throw forbidden("Job details are changed by HR");
  return tx(async (db) => {
    const [emp] = (await db.query("SELECT * FROM employees WHERE id = $1 FOR UPDATE", [id])).rows;
    if (!emp) throw notFound("Employee not found");
    if (emp.status === "exited") throw conflict("EXITED", "This employee has left");
    if (data.manager_id) {
      if (data.manager_id === id) throw badRequest("Someone can't report to themselves");
      if (await isInChain(id, data.manager_id, db)) throw conflict("CYCLE", "That would make a reporting loop");
      const [m] = (await db.query("SELECT status FROM employees WHERE id = $1", [data.manager_id])).rows;
      if (!m || m.status === "exited") throw badRequest("Unknown or exited manager");
    }
    const sets: string[] = [];
    const p = new Params([id]);
    for (const [k, v] of Object.entries(data)) sets.push(`${k} = ${p.add(v)}`);
    try {
      await db.query(`UPDATE employees SET ${sets.join(", ")} WHERE id = $1`, p.values);
    } catch (e) {
      if (pgCode(e) === FK) throw badRequest("Unknown department");
      throw e;
    }
    const before = Object.fromEntries(Object.keys(data).map((k) => [k, emp[k]]));
    await audit(user.id, "employee.update", "employee", id, { before, after: data }, db);
    return { id, ...data };
  });
}

const salarySchema = z.object({ effective_from: date, base_monthly: money });

export async function setSalary(user: User, id: string, input: unknown) {
  requireRole(user, "hr");
  const data = parse(salarySchema, input);
  return tx(async (db) => {
    const [emp] = (await db.query("SELECT hired_on, status FROM employees WHERE id = $1", [id])).rows;
    if (!emp) throw notFound("Employee not found");
    if (emp.status === "exited") throw conflict("EXITED", "This employee has left");
    if (data.effective_from < emp.hired_on) throw badRequest("Salary can't start before the hire date");
    const [prev] = (await db.query(
      "SELECT base_monthly FROM employee_salary WHERE employee_id = $1 AND effective_from <= $2 ORDER BY effective_from DESC LIMIT 1",
      [id, data.effective_from],
    )).rows;
    try {
      await db.query("INSERT INTO employee_salary (employee_id, effective_from, base_monthly) VALUES ($1, $2, $3)", [id, data.effective_from, data.base_monthly]);
    } catch (e) {
      if (pgCode(e) === UNIQUE) throw conflict("DUPLICATE", "There is already a salary change on that date");
      throw e;
    }
    await audit(user.id, "salary.change", "employee", id, { from: prev?.base_monthly ?? null, to: data.base_monthly, effective_from: data.effective_from }, db);
    return { employee_id: id, ...data };
  });
}

export async function getSalary(user: User, id: string) {
  assertCanSeePay(user, id);
  const items = await query("SELECT effective_from, base_monthly FROM employee_salary WHERE employee_id = $1 ORDER BY effective_from DESC", [id]);
  if (user.id !== id) await audit(user.id, "salary.view", "employee", id);
  return { items };
}

export async function listTasks(user: User, id: string) {
  if (!["hr", "admin", "payroll"].includes(user.role)) await assertCanView(user, id);
  return {
    items: await query(
      `SELECT t.id, t.kind, t.title, t.owner_role, t.done_at, t.done_by, d.name AS done_by_name
         FROM onboarding_tasks t LEFT JOIN employees d ON d.id = t.done_by WHERE t.employee_id = $1 ORDER BY t.kind, t.id`,
      [id],
    ),
  };
}

/** A task is done by its owner: the person themself, their manager, or the HR/payroll/admin role. HR can tick any. */
export async function completeTask(user: User, taskId: number) {
  return tx(async (db) => {
    const [t] = (await db.query(
      "SELECT t.*, e.manager_id FROM onboarding_tasks t JOIN employees e ON e.id = t.employee_id WHERE t.id = $1 FOR UPDATE OF t",
      [taskId],
    )).rows;
    if (!t) throw notFound("Task not found");
    const owner =
      user.role === "hr" ||
      (t.owner_role === "employee" && user.id === t.employee_id) ||
      (t.owner_role === "manager" && user.id === t.manager_id) ||
      (!["employee", "manager"].includes(t.owner_role) && t.owner_role === user.role);
    if (!owner) throw forbidden(`This task belongs to ${t.owner_role === "employee" ? "the employee" : `the ${t.owner_role}`}`);
    if (t.done_at) return { id: taskId, done_at: t.done_at, already: true };
    const [row] = (await db.query("UPDATE onboarding_tasks SET done_at = now(), done_by = $2 WHERE id = $1 RETURNING id, done_at", [taskId, user.id])).rows;
    await audit(user.id, "task.complete", "employee", t.employee_id, { task: t.title }, db);
    return row;
  });
}

/** Onboarding -> active, once every onboarding task is done. */
export async function activate(user: User, id: string) {
  requireRole(user, "hr");
  return tx(async (db) => {
    const [emp] = (await db.query("SELECT status FROM employees WHERE id = $1 FOR UPDATE", [id])).rows;
    if (!emp) throw notFound("Employee not found");
    if (emp.status === "active") return { id, status: "active", already: true };
    if (emp.status !== "onboarding") throw conflict("BAD_STATE", `Can't activate someone who is ${emp.status}`);
    const open = (await db.query("SELECT title FROM onboarding_tasks WHERE employee_id = $1 AND kind = 'onboarding' AND done_at IS NULL", [id])).rows;
    if (open.length) throw conflict("TASKS_OPEN", `Finish onboarding first: ${open.map((t) => t.title).join(", ")}`);
    await db.query("UPDATE employees SET status = 'active' WHERE id = $1", [id]);
    await audit(user.id, "employee.activate", "employee", id, {}, db);
    return { id, status: "active" };
  });
}

const offboardSchema = z.object({ exited_on: date, reason: z.string().trim().min(2).max(200) });

/**
 * Exit in one transaction: status, leave after the last day cancelled (and refunded),
 * direct reports moved to the leaver's manager, offboarding checklist created.
 * Payroll pays up to the exit date.
 */
export async function offboard(user: User, id: string, input: unknown) {
  requireRole(user, "hr");
  const data = parse(offboardSchema, input);
  if (id === user.id) throw forbidden("You can't offboard yourself");
  return tx(async (db) => {
    const [emp] = (await db.query("SELECT * FROM employees WHERE id = $1 FOR UPDATE", [id])).rows;
    if (!emp) throw notFound("Employee not found");
    if (emp.status === "exited") throw conflict("ALREADY_EXITED", "This employee has already left");
    if (data.exited_on < emp.hired_on) throw badRequest("Exit date is before the hire date");
    await db.query("UPDATE employees SET status = 'exited', exited_on = $2, exit_reason = $3 WHERE id = $1", [id, data.exited_on, data.reason]);
    const cancelled = (await db.query(
      `UPDATE leave_requests l SET status = 'cancelled', note = 'Employee exit'
         FROM leave_requests old
        WHERE l.id = old.id AND l.employee_id = $1 AND l.status IN ('pending_manager', 'pending_hr', 'approved') AND l.start_date > $2
        RETURNING l.id, l.leave_type, l.days, l.start_date, old.status AS old_status`,
      [id, data.exited_on],
    )).rows;
    for (const l of cancelled.filter((l) => l.old_status === "approved"))
      await db.query(
        "UPDATE leave_balances SET used = used - $3 WHERE employee_id = $1 AND leave_type = $2 AND year = EXTRACT(year FROM $4::date)",
        [id, l.leave_type, l.days, l.start_date],
      );
    const moved = (await db.query("UPDATE employees SET manager_id = $2 WHERE manager_id = $1 RETURNING id", [id, emp.manager_id])).rows;
    for (const [title, owner] of [["Return laptop", "admin"], ["Final settlement", "payroll"], ["Exit interview", "hr"]])
      await db.query("INSERT INTO onboarding_tasks (employee_id, kind, title, owner_role) VALUES ($1, 'offboarding', $2, $3)", [id, title, owner]);
    await audit(user.id, "employee.offboard", "employee", id, { exited_on: data.exited_on, reason: data.reason, cancelled_leave: cancelled.length, reports_moved: moved.map((r) => r.id) }, db);
    return { id, status: "exited", exited_on: data.exited_on, cancelled_leave: cancelled.length, reports_moved: moved.map((r) => r.id) };
  });
}
