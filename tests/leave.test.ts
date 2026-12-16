import { beforeAll, describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import * as svc from "@/lib/services/leave";
import { hasDb, rejects, resetDb, url, users } from "./helpers";

const used = async (emp: string, type: string) =>
  Number((await query("SELECT used FROM leave_balances WHERE employee_id = $1 AND leave_type = $2 AND year = 2026", [emp, type]))[0].used);

describe.skipIf(!hasDb)("leave engine", () => {
  beforeAll(resetDb);

  it("charges only working days: weekends and holidays are free", async () => {
    // Fri Dec 18 to Tue Dec 22 = Fri, Mon, Tue
    const r = (await svc.requestLeave(users.priya, { leave_type: "annual", start_date: "2026-12-18", end_date: "2026-12-22" })) as { id: number; days: string; status: string };
    expect(Number(r.days)).toBe(3);
    expect(r.status).toBe("pending_manager");
    // Christmas (Fri) + weekend = 0 working days
    await rejects(svc.requestLeave(users.priya, { leave_type: "sick", start_date: "2026-12-25", end_date: "2026-12-27" }), 400);
  });

  it("rejects overlapping leave at the database", async () => {
    await rejects(svc.requestLeave(users.priya, { leave_type: "sick", start_date: "2026-12-22", end_date: "2026-12-23" }), 409, "LEAVE_OVERLAP");
  });

  it("validates input and balance", async () => {
    await rejects(svc.requestLeave(users.priya, { leave_type: "annual", start_date: "2026-12-10", end_date: "2026-12-01" }), 400);
    await rejects(svc.requestLeave(users.priya, { leave_type: "annual", start_date: "2026-12-31", end_date: "2027-01-04" }), 400);
    await rejects(svc.requestLeave(users.priya, { leave_type: "sick", start_date: "2026-02-30", end_date: "2026-03-01" }), 400);
    await rejects(svc.requestLeave(users.leo, { leave_type: "sick", start_date: "2026-09-01", end_date: "2026-09-30" }), 409, "INSUFFICIENT_BALANCE");
  });

  it("runs manager then HR approval, and spends the balance once", async () => {
    const [req] = (await svc.listLeave(users.anita, url("/api/leave?view=approvals"))).items.filter((l) => l.employee_id === "priya") as { id: number }[];
    await rejects(svc.decideLeave(users.priya, req.id, { approve: true }), 403);
    await rejects(svc.decideLeave(users.farhan, req.id, { approve: true }), 403);
    await rejects(svc.decideLeave(users.meera, -1, { approve: true }), 404);
    expect(await svc.decideLeave(users.anita, req.id, { approve: true })).toMatchObject({ status: "pending_hr" });
    await rejects(svc.decideLeave(users.anita, req.id, { approve: true }), 403);
    const before = await used("priya", "annual");
    const [a, b] = await Promise.allSettled([
      svc.decideLeave(users.meera, req.id, { approve: true }),
      svc.decideLeave(users.meera, req.id, { approve: true }),
    ]);
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(await used("priya", "annual")).toBe(before + 3);
    const mail = await query("SELECT channel FROM outbox WHERE dedupe_key LIKE $1", [`leave:${req.id}:%`]);
    expect(mail.length).toBe(3); // request email to manager, approval email, calendar block
  });

  it("refunds cancelled future leave and frees the dates", async () => {
    const [req] = (await svc.listLeave(users.priya, url("/api/leave?status=approved"))).items.filter((l) => l.start_date === "2026-12-18") as { id: number }[];
    await rejects(svc.cancelLeave(users.rohan, req.id), 403);
    const before = await used("priya", "annual");
    await svc.cancelLeave(users.priya, req.id);
    expect(await used("priya", "annual")).toBe(before - 3);
    await svc.requestLeave(users.priya, { leave_type: "sick", start_date: "2026-12-22", end_date: "2026-12-22" });
  });

  it("stops two concurrent requests from overspending a balance", async () => {
    await query("UPDATE leave_balances SET entitled = used + 3 WHERE employee_id = 'omar' AND leave_type = 'annual'");
    const results = await Promise.allSettled([
      svc.requestLeave(users.omar, { leave_type: "annual", start_date: "2026-12-21", end_date: "2026-12-23" }),
      svc.requestLeave(users.omar, { leave_type: "annual", start_date: "2026-12-28", end_date: "2026-12-30" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("does not let an employee see another's balance", async () => {
    await rejects(svc.balances(users.priya, url("/api/leave/balances?employee=rohan")), 403);
    const mine = await svc.balances(users.rohan, url("/api/leave/balances?year=2026"));
    expect(mine.items.find((b) => b.leave_type === "annual")).toMatchObject({ used: "2.0", pending: "2.0" });
  });
});
