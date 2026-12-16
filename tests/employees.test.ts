import { beforeAll, describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import * as svc from "@/lib/services/employees";
import { hasDb, rejects, resetDb, url, users } from "./helpers";

describe.skipIf(!hasDb)("employees and org", () => {
  beforeAll(resetDb);

  it("lists the directory without salaries and filters by department", async () => {
    const res = await svc.listEmployees(users.rohan, url("/api/employees?department=eng"));
    expect(res.items.map((e) => e.id)).toContain("anita");
    expect(res.items.every((e) => e.department_id === "eng")).toBe(true);
    expect(JSON.stringify(res)).not.toMatch(/base_monthly/);
  });

  it("shows salary to self, HR and payroll only, and audits other people's views", async () => {
    expect((await svc.getEmployee(users.rohan, "rohan")).salary).toBeDefined();
    expect((await svc.getEmployee(users.anita, "rohan")).salary).toBeUndefined();
    expect((await svc.getEmployee(users.vikram, "rohan")).salary).toBeUndefined();
    const peer = await svc.getEmployee(users.priya, "rohan");
    expect(peer.restricted).toBe(true);
    expect((await svc.getEmployee(users.kabir, "rohan")).salary).toHaveLength(2);
    await rejects(svc.getSalary(users.anita, "rohan"), 403);
    const [log] = await query("SELECT actor_id FROM audit_log WHERE action = 'salary.view' AND entity_id = 'rohan' ORDER BY id DESC LIMIT 1");
    expect(log.actor_id).toBe("kabir");
  });

  it("builds the org tree", async () => {
    const { roots } = await svc.orgTree();
    expect(roots.map((r) => r.id)).toEqual(["vikram"]);
    const anita = roots[0].reports.find((r) => r.id === "anita")!;
    expect(anita.reports.map((r) => r.id)).toContain("rohan");
  });

  it("onboards a new hire with checklist, balances and a welcome email", async () => {
    const input = { id: "zoya", name: "Zoya Ahmed", email: "zoya@peoplecore.test", title: "Designer", department_id: "eng", manager_id: "anita", hired_on: "2026-10-01", base_monthly: 90000 };
    await rejects(svc.createEmployee(users.anita, input), 403);
    await rejects(svc.createEmployee(users.meera, { ...input, base_monthly: -1 }), 400);
    await svc.createEmployee(users.meera, input);
    await rejects(svc.createEmployee(users.meera, input), 409, "DUPLICATE");
    const [bal] = await query("SELECT entitled FROM leave_balances WHERE employee_id = 'zoya' AND leave_type = 'annual'");
    expect(bal.entitled).toBe("4.5"); // 18 days x 3 months left / 12
    await rejects(svc.activate(users.meera, "zoya"), 409, "TASKS_OPEN");
    const tasks = (await svc.listTasks(users.meera, "zoya")).items as { id: number; owner_role: string }[];
    const mgrTask = tasks.find((t) => t.owner_role === "manager")!;
    await rejects(svc.completeTask(users.farhan, mgrTask.id), 403);
    for (const t of tasks) await svc.completeTask(users.meera, t.id);
    expect(await svc.activate(users.meera, "zoya")).toMatchObject({ status: "active" });
    const mail = await query("SELECT channel FROM outbox WHERE to_employee IN ('zoya', 'anita')");
    expect(mail.map((m) => m.channel).sort()).toEqual(["calendar", "email"]);
  });

  it("blocks reporting loops", async () => {
    await rejects(svc.updateEmployee(users.meera, "anita", { manager_id: "rohan" }), 409, "CYCLE");
    await rejects(svc.updateEmployee(users.meera, "rohan", { role: "hr" }), 403);
  });

  it("offboards: cancels future leave, moves reports, keeps payroll history", async () => {
    await svc.updateEmployee(users.meera, "priya", { manager_id: "rohan" });
    const res = await svc.offboard(users.meera, "rohan", { exited_on: "2026-12-20", reason: "Moving abroad" });
    expect(res.cancelled_leave).toBe(1); // the pending Dec 28 request
    expect(res.reports_moved).toEqual(["priya"]);
    const [priya] = await query("SELECT manager_id FROM employees WHERE id = 'priya'");
    expect(priya.manager_id).toBe("anita");
    await rejects(svc.offboard(users.meera, "rohan", { exited_on: "2026-12-20", reason: "again" }), 409, "ALREADY_EXITED");
  });
});
