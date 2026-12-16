import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import { assertCanSeePay } from "../access";
import { audit, type Db } from "../audit";
import { pool, query, tx } from "../db";
import { AppError, conflict, forbidden, notFound, unprocessable } from "../errors";
import { calculatePayslip, type Component, type PayInput, type Payslip } from "../payroll";
import { requireRole, type User } from "../user";
import { computeAttendanceMany } from "./attendance";

type Period = { id: string; start_date: string; end_date: string };

async function getPeriod(db: Db, id: string): Promise<Period> {
  const [p] = (await db.query("SELECT id, start_date, end_date FROM payroll_periods WHERE id = $1", [id])).rows;
  if (!p) throw notFound("Unknown payroll period");
  return p;
}

/**
 * Everything a run depends on, read from the system of record: who was employed, their salary on
 * their last paid day, attendance, leave and the active pay rules. The same data gives the same hash.
 */
export async function buildRunInputs(period: Period) {
  const today = new Date().toISOString().slice(0, 10);
  if (period.end_date >= today) throw unprocessable("PERIOD_OPEN", `Period ${period.id} hasn't ended yet`);
  const people = await query<{ id: string; base: string }>(
    `SELECT e.id,
            (SELECT base_monthly FROM employee_salary s WHERE s.employee_id = e.id
               AND s.effective_from <= LEAST($2::date, coalesce(e.exited_on, $2::date)) ORDER BY s.effective_from DESC LIMIT 1) AS base
       FROM employees e
      WHERE e.status <> 'onboarding' AND e.hired_on <= $2 AND (e.exited_on IS NULL OR e.exited_on >= $1)
      ORDER BY e.id`,
    [period.start_date, period.end_date],
  );
  const components = await query<Component>(
    "SELECT code, name, kind, calc, amount::text AS amount FROM salary_components WHERE active ORDER BY kind, code",
  );
  const attendance = await computeAttendanceMany(pool, people.map((p) => p.id), period.start_date, period.end_date);
  const inputs: PayInput[] = people.map((p, i) => {
    const summary = attendance[i].summary;
    if (!p.base) throw unprocessable("NO_SALARY", `No salary on record for ${p.id}`);
    return {
      employeeId: p.id,
      baseMonthly: p.base,
      workingDays: summary.working_days,
      employedDays: summary.employed_days,
      lopDays: summary.unpaid_leave_days + summary.absent_days,
      overtimeHours: summary.overtime_hours,
      components,
    };
  });
  const payable = inputs.filter((i) => i.employedDays > 0);
  const hash = createHash("sha256").update(JSON.stringify({ period: period.id, inputs: payable })).digest("hex");
  return { inputs: payable, hash };
}

function calculateAll(inputs: PayInput[]): Payslip[] {
  return inputs.map((i) => {
    try {
      return calculatePayslip(i);
    } catch (e) {
      if (e instanceof AppError) throw unprocessable("PAYROLL_INPUT", `${i.employeeId}: ${e.message}`);
      throw e;
    }
  });
}

const total = (slips: Payslip[], key: "gross" | "deductions" | "net") => slips.reduce((s, p) => s.add(p[key]), new Decimal(0)).toFixed(2);

async function writePayslips(db: Db, runId: number, slips: Payslip[]) {
  const { rows } = await db.query<{ id: number; employee_id: string }>(
    `INSERT INTO payslips (run_id, employee_id, base_monthly, working_days, paid_days, lop_days, overtime_hours, gross, deductions, net)
     SELECT $1, x.employee_id, x.base_monthly, x.working_days, x.paid_days, x.lop_days, x.overtime_hours, x.gross, x.deductions, x.net
       FROM json_to_recordset($2) AS x(employee_id text, base_monthly numeric, working_days int, paid_days numeric, lop_days numeric,
                                        overtime_hours numeric, gross numeric, deductions numeric, net numeric)
     RETURNING id, employee_id`,
    [
      runId,
      JSON.stringify(slips.map((s) => ({
        employee_id: s.employeeId, base_monthly: s.baseMonthly, working_days: s.workingDays, paid_days: s.paidDays, lop_days: s.lopDays,
        overtime_hours: s.overtimeHours, gross: s.gross, deductions: s.deductions, net: s.net,
      }))),
    ],
  );
  const idOf = new Map(rows.map((r) => [r.employee_id, r.id]));
  const lines = slips.flatMap((s) => s.lines.map((l) => ({ payslip_id: idOf.get(s.employeeId), ...l })));
  await db.query(
    `INSERT INTO payslip_lines (payslip_id, code, label, kind, amount)
     SELECT x.payslip_id, x.code, x.label, x.kind, x.amount FROM json_to_recordset($1) AS x(payslip_id int, code text, label text, kind text, amount numeric)`,
    [JSON.stringify(lines)],
  );
}

/**
 * Run payroll for a period. Idempotent and reproducible:
 * - one run row per period (unique), the period row is locked while the run is written
 * - a finalized run is returned as is, never recomputed
 * - a draft with the same input hash is returned as is; with changed inputs it is recomputed in place
 * Re-running never adds payslips or payments.
 */
export async function runPayroll(user: User, periodId: string) {
  requireRole(user, "payroll");
  const period = await getPeriod(pool, periodId);
  const [existing] = await query("SELECT * FROM payroll_runs WHERE period_id = $1", [periodId]);
  if (existing?.status === "finalized") return { run: existing, reused: true };
  const { inputs, hash } = await buildRunInputs(period);
  const slips = calculateAll(inputs);
  const totals = { gross: total(slips, "gross"), deductions: total(slips, "deductions"), net: total(slips, "net") };

  return tx(async (db) => {
    await db.query("SELECT id FROM payroll_periods WHERE id = $1 FOR UPDATE", [periodId]);
    const [run] = (await db.query("SELECT * FROM payroll_runs WHERE period_id = $1", [periodId])).rows;
    if (run && (run.status === "finalized" || run.input_hash === hash)) return { run, reused: true };
    let runId: number;
    if (run) {
      runId = run.id;
      await db.query("DELETE FROM payslips WHERE run_id = $1", [runId]);
      await db.query(
        `UPDATE payroll_runs SET version = version + 1, input_hash = $2, employees = $3, gross = $4, deductions = $5, net = $6,
                updated_at = now() WHERE id = $1`,
        [runId, hash, slips.length, totals.gross, totals.deductions, totals.net],
      );
    } else {
      runId = (await db.query(
        `INSERT INTO payroll_runs (period_id, input_hash, employees, gross, deductions, net, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [periodId, hash, slips.length, totals.gross, totals.deductions, totals.net, user.id],
      )).rows[0].id;
    }
    await writePayslips(db, runId, slips);
    const [saved] = (await db.query("SELECT * FROM payroll_runs WHERE id = $1", [runId])).rows;
    await audit(user.id, run ? "payroll.rerun" : "payroll.run", "payroll_run", runId, { period: periodId, version: saved.version, ...totals }, db);
    return { run: saved, reused: false };
  });
}

/** Lock a draft. Its inputs are checked again first: if anything changed since the draft, re-run before finalizing. */
export async function finalizeRun(user: User, runId: number) {
  requireRole(user, "payroll");
  const [run] = await query<{ status: string; period_id: string; input_hash: string }>("SELECT * FROM payroll_runs WHERE id = $1", [runId]);
  if (!run) throw notFound("Run not found");
  if (run.status === "finalized") return { run, reused: true };
  const { hash } = await buildRunInputs(await getPeriod(pool, run.period_id));
  if (hash !== run.input_hash) throw conflict("STALE_RUN", "Attendance, leave or pay data changed since this draft. Re-run it first.");
  return tx(async (db) => {
    const [row] = (await db.query(
      `UPDATE payroll_runs SET status = 'finalized', finalized_by = $2, finalized_at = now()
        WHERE id = $1 AND status = 'draft' AND input_hash = $3 RETURNING *`,
      [runId, user.id, hash],
    )).rows;
    if (!row) throw conflict("STALE_RUN", "The run changed while finalizing. Reload and try again.");
    await audit(user.id, "payroll.finalize", "payroll_run", runId, { period: row.period_id, net: row.net }, db);
    return { run: row, reused: false };
  });
}

const PAY_ROLES = ["payroll", "hr"] as const;

export async function listRuns(user: User) {
  requireRole(user, ...PAY_ROLES);
  return {
    items: await query(
      `SELECT p.id AS period_id, p.start_date, p.end_date, r.id, r.status, r.version, r.employees, r.gross, r.deductions, r.net,
              r.created_at, r.updated_at, r.finalized_at, fb.name AS finalized_by_name, (b.id IS NOT NULL) AS exported
         FROM payroll_periods p LEFT JOIN payroll_runs r ON r.period_id = p.id
         LEFT JOIN employees fb ON fb.id = r.finalized_by LEFT JOIN bank_exports b ON b.run_id = r.id
        ORDER BY p.start_date DESC`,
    ),
  };
}

export async function getRun(user: User, runId: number) {
  requireRole(user, ...PAY_ROLES);
  const [run] = await query("SELECT * FROM payroll_runs WHERE id = $1", [runId]);
  if (!run) throw notFound("Run not found");
  const payslips = await query(
    `SELECT s.id, s.employee_id, e.name, d.name AS department, s.base_monthly, s.working_days, s.paid_days, s.lop_days, s.overtime_hours,
            s.gross, s.deductions, s.net
       FROM payslips s JOIN employees e ON e.id = s.employee_id LEFT JOIN departments d ON d.id = e.department_id
      WHERE s.run_id = $1 ORDER BY e.name`,
    [runId],
  );
  await audit(user.id, "payroll.view", "payroll_run", runId);
  return { run, payslips };
}

export async function myPayslips(user: User) {
  return {
    items: await query(
      `SELECT s.id, r.period_id, s.gross, s.deductions, s.net, r.finalized_at
         FROM payslips s JOIN payroll_runs r ON r.id = s.run_id
        WHERE s.employee_id = $1 AND r.status = 'finalized' ORDER BY r.period_id DESC`,
      [user.id],
    ),
  };
}

/** A payslip: its owner once the run is final; payroll and HR any time. Views by others are audited. */
export async function getPayslip(user: User, id: number) {
  const [slip] = await query<Record<string, unknown> & { employee_id: string; status: string; gross: string; deductions: string; net: string }>(
    `SELECT s.*, r.period_id, r.status, e.name, e.title, d.name AS department, p.start_date, p.end_date
       FROM payslips s JOIN payroll_runs r ON r.id = s.run_id JOIN employees e ON e.id = s.employee_id
       JOIN payroll_periods p ON p.id = r.period_id LEFT JOIN departments d ON d.id = e.department_id WHERE s.id = $1`,
    [id],
  );
  if (!slip) throw notFound("Payslip not found");
  assertCanSeePay(user, slip.employee_id);
  if (user.id === slip.employee_id && !["payroll", "hr"].includes(user.role) && slip.status !== "finalized") throw notFound("Payslip not found");
  const lines = await query("SELECT code, label, kind, amount FROM payslip_lines WHERE payslip_id = $1 ORDER BY kind DESC, id", [id]);
  if (user.id !== slip.employee_id) await audit(user.id, "payslip.view", "payslip", id, { employee_id: slip.employee_id });
  return { ...slip, lines };
}

function accountRef(employeeId: string) {
  return `XXXXXX${(parseInt(createHash("sha1").update(employeeId).digest("hex").slice(0, 8), 16) % 10000).toString().padStart(4, "0")}`;
}

/**
 * Mock bank transfer file for a finalized run. One file per run: asking again returns the same file,
 * so a retry never produces a second set of payments. Nothing is sent to a bank.
 */
export async function bankExport(user: User, runId: number) {
  requireRole(user, "payroll");
  return tx(async (db) => {
    const [run] = (await db.query("SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE", [runId])).rows;
    if (!run) throw notFound("Run not found");
    if (run.status !== "finalized") throw conflict("NOT_FINALIZED", "Finalize the run before exporting");
    const [existing] = (await db.query("SELECT * FROM bank_exports WHERE run_id = $1", [runId])).rows;
    if (existing) return { export: existing, reused: true };
    const slips = (await db.query(
      `SELECT s.employee_id, e.name, s.net FROM payslips s JOIN employees e ON e.id = s.employee_id
        WHERE s.run_id = $1 AND s.net > 0 ORDER BY s.employee_id`,
      [runId],
    )).rows;
    const lines = [
      "# MOCK BANK FILE - demo data, not a payment instruction",
      "employee_id,name,account,amount,reference",
      ...slips.map((s) => `${s.employee_id},"${String(s.name).replace(/"/g, "'")}",${accountRef(s.employee_id)},${s.net},SAL-${run.period_id}-${s.employee_id}`),
    ];
    const sum = slips.reduce((t, s) => t.add(s.net), new Decimal(0)).toFixed(2);
    const [row] = (await db.query(
      `INSERT INTO bank_exports (run_id, file_name, content, rows, total, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [runId, `MOCKBANK-${run.period_id}.csv`, lines.join("\n") + "\n", slips.length, sum, user.id],
    )).rows;
    await audit(user.id, "payroll.bank_export", "payroll_run", runId, { rows: slips.length, total: sum }, db);
    return { export: row, reused: false };
  });
}

export async function components(user: User) {
  if (user.role === "employee" || user.role === "manager") throw forbidden("Pay rules are visible to HR, payroll and admins");
  return { items: await query("SELECT code, name, kind, calc, amount, active FROM salary_components ORDER BY kind, code") };
}
