import { beforeAll, describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import { requestCorrection } from "@/lib/services/attendance";
import * as svc from "@/lib/services/payroll";
import { hasDb, rejects, resetDb, users } from "./helpers";

type Slip = { id: number; employee_id: string; net: string; gross: string; lop_days: string; paid_days: string; overtime_hours: string };
const slipsOf = async (runId: number) => (await svc.getRun(users.kabir, runId)).payslips as Slip[];
const count = async (sql: string) => Number((await query(sql))[0].n);

describe.skipIf(!hasDb)("payroll runs", () => {
  beforeAll(resetDb);

  it("only payroll runs payroll, and only for ended periods", async () => {
    await rejects(svc.runPayroll(users.meera, "2026-11"), 403);
    await rejects(svc.runPayroll(users.kabir, "2026-12"), 422, "PERIOD_OPEN");
    await rejects(svc.runPayroll(users.kabir, "2031-01"), 404);
  });

  it("two runs at the same time create one run and one set of payslips", async () => {
    const [a, b] = await Promise.all([svc.runPayroll(users.kabir, "2026-11"), svc.runPayroll(users.kabir, "2026-11")]);
    expect(a.run.id).toBe(b.run.id);
    expect([a.reused, b.reused].sort()).toEqual([false, true]);
    expect(await count("SELECT count(*) AS n FROM payroll_runs")).toBe(1);
    expect(await count("SELECT count(*) AS n FROM payslips")).toBe(14);
  });

  it("computes November from attendance, leave and salary history", async () => {
    const [run] = (await svc.listRuns(users.kabir)).items.filter((r) => r.period_id === "2026-11") as { id: number }[];
    const by = Object.fromEntries((await slipsOf(run.id)).map((s) => [s.employee_id, s]));
    expect(by.rohan).toMatchObject({ net: "163437.50", overtime_hours: "7.50" }); // Nov salary, not the Dec raise
    expect(by.omar.lop_days).toBe("2.0"); // unpaid leave
    expect(by.dev.lop_days).toBe("1.0"); // absent without leave
    expect(by.priya.lop_days).toBe("0.0"); // paid sick leave
    expect(by.sara.paid_days).toBe("10.0"); // joined Nov 16
    expect(by.neha.paid_days).toBe("15.0"); // left Nov 20
    expect(by.isha).toBeUndefined(); // still onboarding
  });

  it("re-running unchanged inputs changes nothing; changed inputs recompute the same run", async () => {
    const first = await svc.runPayroll(users.kabir, "2026-11");
    expect(first.reused).toBe(true);
    await query("DELETE FROM attendance_events WHERE employee_id = 'priya' AND at::date = '2026-11-03'");
    const second = await svc.runPayroll(users.kabir, "2026-11");
    expect(second).toMatchObject({ reused: false, run: { id: first.run.id, version: 2 } });
    expect(await count("SELECT count(*) AS n FROM payslips")).toBe(14);
    const priya = (await slipsOf(second.run.id)).find((s) => s.employee_id === "priya")!;
    expect(priya.lop_days).toBe("1.0");
  });

  it("refuses to finalize a draft whose inputs changed", async () => {
    const [run] = await query<{ id: number }>("SELECT id FROM payroll_runs");
    await query("INSERT INTO attendance_events (employee_id, kind, at) VALUES ('priya', 'in', '2026-11-03 03:30Z'), ('priya', 'out', '2026-11-03 12:30Z')");
    await rejects(svc.finalizeRun(users.kabir, run.id), 409, "STALE_RUN");
    await svc.runPayroll(users.kabir, "2026-11");
    expect((await svc.finalizeRun(users.kabir, run.id)).run.status).toBe("finalized");
  });

  it("a finalized run is never recomputed and locks the month", async () => {
    await query("DELETE FROM attendance_events WHERE employee_id = 'rohan' AND at::date = '2026-11-04'");
    const again = await svc.runPayroll(users.kabir, "2026-11");
    expect(again.reused).toBe(true);
    expect(again.run.status).toBe("finalized");
    await rejects(requestCorrection(users.rohan, { work_date: "2026-11-20", in_time: "09:00", out_time: "18:00", reason: "late fix" }), 409, "PERIOD_LOCKED");
  });

  it("exports one mock bank file per run", async () => {
    const [run] = await query<{ id: number }>("SELECT id FROM payroll_runs");
    const a = await svc.bankExport(users.kabir, run.id);
    const b = await svc.bankExport(users.kabir, run.id);
    expect(b).toMatchObject({ reused: true, export: { id: a.export.id } });
    expect(a.export.content).toMatch(/^# MOCK BANK FILE/);
    expect(a.export.rows).toBe(14);
    await rejects(svc.bankExport(users.meera, run.id), 403);
  });

  it("payslips: own after finalize, payroll/HR any, never managers or peers", async () => {
    const [mine] = (await svc.myPayslips(users.rohan)).items as { id: number }[];
    const slip = await svc.getPayslip(users.rohan, mine.id);
    expect(slip.lines.map((l) => l.code)).toEqual(expect.arrayContaining(["BASIC", "HRA", "OVERTIME", "PF"]));
    await rejects(svc.getPayslip(users.anita, mine.id), 403);
    await rejects(svc.getPayslip(users.priya, mine.id), 403);
    await rejects(svc.getPayslip(users.vikram, mine.id), 403);
    await svc.getPayslip(users.meera, mine.id);
    expect(await count(`SELECT count(*) AS n FROM audit_log WHERE action = 'payslip.view' AND actor_id = 'meera'`)).toBe(1);
  });
});
