import { beforeAll, describe, expect, it } from "vitest";
import { localDate, pairEvents, shiftHours } from "@/lib/attendance";
import { query } from "@/lib/db";
import * as svc from "@/lib/services/attendance";
import { hasDb, rejects, resetDb, url, users } from "./helpers";

const general = { id: "general", start_time: "09:00", end_time: "18:00", break_minutes: 60 };
const night = { id: "night", start_time: "22:00", end_time: "06:00", break_minutes: 30 };
const ev = (kind: "in" | "out", iso: string, id?: number) => ({ kind, at: new Date(iso), id });

describe("pairing clock events", () => {
  it("keeps an overnight shift on the day it started, in the employee's time zone", () => {
    // 22:00 IST on Mar 1 to 06:00 IST on Mar 2
    const [day] = pairEvents([ev("in", "2026-03-01T16:30:00Z"), ev("out", "2026-03-02T00:30:00Z")], "Asia/Kolkata", () => night);
    expect(day).toMatchObject({ work_date: "2026-03-01", worked_hours: 7.5, overtime_hours: 0, missing_out: false });
    expect(shiftHours(night)).toBe(7.5);
  });

  it("uses local dates across time zones and DST", () => {
    // 23:30 UTC is already the next day in Kolkata but the same day in London (winter)
    expect(localDate(new Date("2026-01-10T23:30:00Z"), "Asia/Kolkata")).toBe("2026-01-11");
    expect(localDate(new Date("2026-01-10T23:30:00Z"), "Europe/London")).toBe("2026-01-10");
    // London summer time: 23:30 UTC is 00:30 next day
    expect(localDate(new Date("2026-07-10T23:30:00Z"), "Europe/London")).toBe("2026-07-11");
  });

  it("counts overtime, flags a missing clock-out and ignores a stray out", () => {
    const days = pairEvents(
      [ev("out", "2026-03-02T01:00:00Z"), ev("in", "2026-03-02T03:30:00Z"), ev("out", "2026-03-02T15:00:00Z"), ev("in", "2026-03-03T03:30:00Z")],
      "Asia/Kolkata",
      () => general,
    );
    expect(days).toHaveLength(2);
    expect(days[0]).toMatchObject({ work_date: "2026-03-02", worked_hours: 10.5, overtime_hours: 2.5 });
    expect(days[1]).toMatchObject({ work_date: "2026-03-03", missing_out: true, worked_hours: 0 });
  });

  it("merges a split shift and computes overtime on the total", () => {
    const days = pairEvents(
      [ev("in", "2026-03-02T03:30:00Z"), ev("out", "2026-03-02T08:30:00Z"), ev("in", "2026-03-02T09:30:00Z"), ev("out", "2026-03-02T15:30:00Z")],
      "Asia/Kolkata",
      () => general,
    );
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ worked_hours: 9, overtime_hours: 1 });
  });
});

describe.skipIf(!hasDb)("attendance service", () => {
  beforeAll(resetDb);

  it("summarises November from seed data", async () => {
    const rohan = await svc.getAttendance(users.rohan, url("/api/attendance?from=2026-11-01&to=2026-11-30"));
    expect(rohan.summary).toMatchObject({ working_days: 20, present_days: 18, paid_leave_days: 2, absent_days: 0, overtime_hours: 7.5 });
    const dev = await svc.getAttendance(users.anita, url("/api/attendance?employee=dev&from=2026-11-01&to=2026-11-30"));
    expect(dev.summary.absent_days).toBe(1);
    const omar = await svc.getAttendance(users.farhan, url("/api/attendance?employee=omar&from=2026-11-01&to=2026-11-30"));
    expect(omar.summary.unpaid_leave_days).toBe(2);
    const tara = await svc.getAttendance(users.tara, url("/api/attendance?from=2026-11-01&to=2026-11-30"));
    expect(tara.summary).toMatchObject({ present_days: 20, overtime_hours: 0 });
  });

  it("keeps people out of others' attendance", async () => {
    await rejects(svc.getAttendance(users.priya, url("/api/attendance?employee=rohan")), 403);
    await rejects(svc.getAttendance(users.anita, url("/api/attendance?employee=leo")), 403);
    await rejects(svc.getAttendance(users.rohan, url("/api/attendance?from=2026-12-10&to=2026-11-01")), 400);
    await rejects(svc.teamAttendance(users.rohan, url("/api/attendance/team")), 403);
    const team = await svc.teamAttendance(users.anita, url("/api/attendance/team?from=2026-11-01&to=2026-11-30"));
    expect(team.items.map((i) => i.employee_id).sort()).toEqual(["dev", "priya", "rohan", "sara"]);
  });

  it("clocks in once, refuses a double clock-in, then clocks out", async () => {
    await svc.clock(users.priya, "in");
    await rejects(svc.clock(users.priya, "in"), 409, "ALREADY_IN");
    expect((await svc.clockStatus(users.priya)).clocked_in).toBe(true);
    await svc.clock(users.priya, "out");
    await rejects(svc.clock(users.priya, "out"), 409, "NOT_IN");
    await rejects(svc.clock(users.isha, "in"), 409, "NOT_ACTIVE");
  });

  it("approves a correction for a missing clock-out and replaces the punches", async () => {
    const before = await svc.getAttendance(users.leo, url("/api/attendance?from=2026-12-14&to=2026-12-14"));
    expect(before.summary.missing_out_days).toBe(1);
    const [c] = (await svc.listCorrections(users.farhan, url("/api/attendance/corrections"))).items as { id: number }[];
    await rejects(svc.decideCorrection(users.anita, c.id, { approve: true }), 403);
    await svc.decideCorrection(users.farhan, c.id, { approve: true });
    await rejects(svc.decideCorrection(users.farhan, c.id, { approve: true }), 409, "ALREADY_DECIDED");
    const after = await svc.getAttendance(users.leo, url("/api/attendance?from=2026-12-14&to=2026-12-14"));
    expect(after.summary).toMatchObject({ missing_out_days: 0, present_days: 1 });
    const [{ n }] = await query("SELECT count(*)::int AS n FROM attendance_events WHERE employee_id = 'leo' AND source = 'correction'");
    expect(n).toBe(2);
  });

  it("validates correction requests", async () => {
    await rejects(svc.requestCorrection(users.rohan, { work_date: "2099-01-01", in_time: "09:00", out_time: "18:00", reason: "future" }), 400);
    await rejects(svc.requestCorrection(users.rohan, { work_date: "2026-12-01", in_time: "9am", out_time: "18:00", reason: "bad" }), 400);
    // a night shift correction whose out is the next morning
    const today = new Date().toISOString().slice(0, 10);
    const c = (await svc.requestCorrection(users.tara, { work_date: today, in_time: "22:00", out_time: "06:00", reason: "Badge reader down" })) as { clock_in: Date; clock_out: Date };
    expect(new Date(c.clock_out).getTime() - new Date(c.clock_in).getTime()).toBe(8 * 3_600_000);
  });
});
