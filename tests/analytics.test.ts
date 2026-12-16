import { beforeAll, describe, expect, it } from "vitest";
import { workforce } from "@/lib/services/analytics";
import { hasDb, rejects, resetDb, users } from "./helpers";

describe.skipIf(!hasDb)("workforce analytics", () => {
  beforeAll(resetDb);

  it("reports headcount, hires, exits and attrition for the company", async () => {
    const r = await workforce(users.meera);
    const nov = r.trend.find((t) => t.month === "2026-11")!;
    expect(nov).toMatchObject({ hires: 1, exits: 1, headcount: 13 }); // Sara joined, Neha left
    expect(nov.attrition_pct).toBe("7.7"); // 1 exit / avg(13, 13)
    expect(r.by_department.reduce((s, d) => s + Number(d.headcount), 0)).toBe(13);
    expect(r.attendance).toMatchObject({ month: "2026-11", absent_days: 1 });
    expect(Number(r.attendance.rate_pct)).toBeGreaterThan(99);
    expect(r.leave.items.map((l) => l.leave_type)).toContain("Annual leave");
  });

  it("limits a manager to their reporting tree and refuses employees", async () => {
    const r = await workforce(users.anita);
    expect(r.scope).toBe("your reporting tree");
    expect(r.by_department.map((d) => d.department)).toEqual(["Engineering"]);
    await rejects(workforce(users.rohan), 403);
    await rejects(workforce(users.kabir), 403);
  });
});
