import type { Db } from "./audit";
import { pool } from "./db";
import { forbidden, notFound } from "./errors";
import type { User } from "./user";

/**
 * Who can see what. Every query about people's records adds `scopeSql`, so the rules live here
 * and are enforced by the database query, not by the UI.
 *
 * - employee: their own records; the directory (name, title, team) of everyone
 * - manager: their own records and those of everyone who reports to them, directly or not
 * - hr: all people records, not payroll internals
 * - payroll: all records needed to pay people (attendance, leave, salaries, payslips)
 * - admin: org structure, audit log and directory; no salaries (least privilege)
 *
 * Salaries and payslips: the employee themself, HR and payroll. Managers and admins never see pay.
 */

/** Collects positional parameters while building SQL. */
export class Params {
  values: unknown[] = [];
  constructor(initial: unknown[] = []) {
    this.values = [...initial];
  }
  add(v: unknown) {
    this.values.push(v);
    return `$${this.values.length}`;
  }
}

/** SQL list of everyone below a person in the reporting tree. */
export function reportsSql(managerRef: string) {
  return `(WITH RECURSIVE r AS (
      SELECT id FROM employees WHERE manager_id = ${managerRef}
      UNION SELECT e.id FROM employees e JOIN r ON e.manager_id = r.id
    ) SELECT id FROM r)`;
}

/** Condition on a column holding an employee id: the rows about that employee the user may read. */
export function scopeSql(user: User, column: string, p: Params): string {
  if (user.role === "hr" || user.role === "payroll") return "TRUE";
  const me = p.add(user.id);
  if (user.role === "manager" || user.role === "admin") return `(${column} = ${me} OR ${column} IN ${reportsSql(me)})`;
  return `${column} = ${me}`;
}

export async function isInChain(managerId: string, employeeId: string, db: Db = pool): Promise<boolean> {
  const { rows } = await db.query(`SELECT 1 FROM ${reportsSql("$1")} t WHERE t.id = $2`, [managerId, employeeId]);
  return rows.length > 0;
}

/** Throws unless the user may read records about this employee. */
export async function assertCanView(user: User, employeeId: string, db: Db = pool) {
  const [emp] = (await db.query("SELECT id FROM employees WHERE id = $1", [employeeId])).rows;
  if (!emp) throw notFound("Employee not found");
  if (user.id === employeeId || user.role === "hr" || user.role === "payroll") return;
  if ((user.role === "manager" || user.role === "admin") && (await isInChain(user.id, employeeId, db))) return;
  throw forbidden("You can only see your own records and those of your reports");
}

export function canSeePay(user: User, employeeId: string) {
  return user.id === employeeId || user.role === "hr" || user.role === "payroll";
}

export function assertCanSeePay(user: User, employeeId: string) {
  if (!canSeePay(user, employeeId)) throw forbidden("Salary details are visible only to the employee, HR and payroll");
}

/** Documents: 'all' for everyone; 'employee' for owner, their manager chain and HR; 'manager' for the chain and HR; 'hr' for HR. */
export function documentScopeSql(user: User, alias: string, p: Params): string {
  const a = alias;
  if (user.role === "hr") return `${a}.deleted_at IS NULL`;
  const me = p.add(user.id);
  const chain = `${me} IN (WITH RECURSIVE up AS (
      SELECT manager_id AS id FROM employees WHERE id = ${a}.employee_id
      UNION SELECT e.manager_id FROM employees e JOIN up ON e.id = up.id WHERE e.manager_id IS NOT NULL
    ) SELECT id FROM up WHERE id IS NOT NULL)`;
  return `${a}.deleted_at IS NULL AND (${a}.visibility = 'all'
    OR (${a}.visibility = 'employee' AND (${a}.employee_id = ${me} OR ${chain}))
    OR (${a}.visibility = 'manager' AND ${chain}))`;
}
