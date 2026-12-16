import { Params, scopeSql } from "../access";
import { addDays } from "../calendar";
import { pool, query } from "../db";
import { forbidden } from "../errors";
import type { User } from "../user";
import { computeAttendanceMany } from "./attendance";

/**
 * Workforce reports on synthetic data. Every figure says how it was calculated, so a reviewer can redo it.
 * HR and admins see the whole company; a manager sees the same reports for their own reporting tree.
 */
export async function workforce(user: User) {
  if (user.role === "employee" || user.role === "payroll") throw forbidden("Workforce analytics are for HR, admins and managers");
  const p = new Params();
  const scope = user.role === "hr" ? "TRUE" : scopeSql(user, "e.id", p);
  const today = new Date().toISOString().slice(0, 10);

  const firstOfMonth = `${today.slice(0, 8)}01`;
  const lastMonthEnd = addDays(firstOfMonth, -1);
  const lastMonthStart = `${lastMonthEnd.slice(0, 8)}01`;
  const year = Number(today.slice(0, 4));

  // independent queries run together; the attendance batch needs only the list of people
  const byDepartmentQ = query(
    `SELECT d.name AS department, count(*)::int AS headcount
       FROM employees e JOIN departments d ON d.id = e.department_id
      WHERE ${scope} AND e.status = 'active' GROUP BY d.name ORDER BY d.name`,
    p.values,
  );

  const trendQ = query<{ month: string; headcount: number; hires: number; exits: number; attrition_pct: string | null }>(
    `WITH months AS (
       SELECT to_char(m, 'YYYY-MM') AS month, m::date AS start, (m + interval '1 month - 1 day')::date AS finish
         FROM generate_series(date_trunc('month', $${p.values.length + 1}::date) - interval '11 months', date_trunc('month', $${p.values.length + 1}::date), interval '1 month') m
     ), scoped AS (SELECT e.* FROM employees e WHERE ${scope})
     SELECT mo.month,
            (SELECT count(*) FROM scoped e WHERE e.hired_on <= mo.finish AND (e.exited_on IS NULL OR e.exited_on > mo.finish))::int AS headcount,
            (SELECT count(*) FROM scoped e WHERE e.hired_on BETWEEN mo.start AND mo.finish)::int AS hires,
            (SELECT count(*) FROM scoped e WHERE e.exited_on BETWEEN mo.start AND mo.finish)::int AS exits
       FROM months mo ORDER BY mo.month`,
    [...p.values, today],
  );
  const peopleQ = query<{ id: string }>(
    `SELECT e.id FROM employees e WHERE ${scope} AND e.status <> 'onboarding' AND e.hired_on <= $${p.values.length + 1}
       AND (e.exited_on IS NULL OR e.exited_on >= $${p.values.length + 2})`,
    [...p.values, lastMonthEnd, lastMonthStart],
  );
  const leaveQ = query(
    `SELECT t.name AS leave_type, sum(b.entitled)::numeric(8,1) AS entitled, sum(b.used)::numeric(8,1) AS used,
            round(100 * sum(b.used) / NULLIF(sum(b.entitled), 0), 1) AS utilisation_pct
       FROM leave_balances b JOIN leave_types t ON t.id = b.leave_type JOIN employees e ON e.id = b.employee_id
      WHERE ${scope} AND b.year = $${p.values.length + 1} GROUP BY t.name, t.paid ORDER BY t.paid DESC, t.name`,
    [...p.values, year],
  );
  const attendanceQ = peopleQ.then((people) => computeAttendanceMany(pool, people.map((e) => e.id), lastMonthStart, lastMonthEnd));
  const [byDepartment, trend, leave, attendanceRows] = await Promise.all([byDepartmentQ, trendQ, leaveQ, attendanceQ]);

  for (let i = 0; i < trend.length; i++) {
    const start = i > 0 ? trend[i - 1].headcount : trend[i].headcount;
    const avg = (start + trend[i].headcount) / 2;
    trend[i].attrition_pct = avg ? ((trend[i].exits / avg) * 100).toFixed(1) : null;
  }

  // attendance for the last full month, from the same calculation payroll uses
  const sums = attendanceRows.map((a) => a.summary);
  const add = (k: keyof (typeof sums)[number]) => sums.reduce((s, x) => s + Number(x[k]), 0);
  const expected = add("employed_days") - add("paid_leave_days") - add("unpaid_leave_days");
  const attendance = {
    month: lastMonthStart.slice(0, 7),
    people: sums.length,
    present_days: add("present_days"),
    expected_days: expected,
    absent_days: add("absent_days"),
    leave_days: add("paid_leave_days") + add("unpaid_leave_days"),
    overtime_hours: Math.round(add("overtime_hours") * 100) / 100,
    rate_pct: expected ? ((add("present_days") / expected) * 100).toFixed(1) : null,
  };

  return {
    scope: user.role === "hr" || user.role === "admin" ? "company" : "your reporting tree",
    by_department: byDepartment,
    trend,
    attendance,
    leave: { year, items: leave },
    formulas: {
      headcount: "people hired on or before the month's last day and not exited by then",
      attrition_pct: "exits in the month / average of last and this month's headcount x 100",
      attendance_rate_pct: "days present / (working days employed - leave days) x 100, for the last full month",
      leave_utilisation_pct: "days used / days entitled x 100, this year",
    },
  };
}
