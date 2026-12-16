import Decimal from "decimal.js";
import { z } from "zod";
import { unprocessable } from "./errors";
import { parse } from "./validate";

/**
 * Payroll rules, as a pure function so a run is reproducible from its inputs.
 *
 * - every money line is rounded to 2 places, half up; totals are sums of rounded lines
 * - pay is pro rata by working days employed in the period (joiners and leavers)
 * - percent components are a percent of the pro-rated basic; fixed ones are pro-rated too
 * - loss of pay (unpaid leave or an unexplained absence) = basic / working days per day
 * - overtime = basic / (working days x 8h) x 1.5 per hour
 */

export const OVERTIME_MULTIPLIER = "1.5";
export const HOURS_PER_DAY = 8;

const money = (d: Decimal.Value) => new Decimal(d).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
function toDecimal(v: unknown): Decimal | null {
  try {
    const d = new Decimal(v as Decimal.Value);
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
}
const decimalString = z.union([z.string(), z.number()]).refine((v) => toDecimal(v) !== null, "must be a number");
const positiveDecimal = z.union([z.string(), z.number()]).refine((v) => toDecimal(v)?.gt(0) ?? false, "must be a number above 0");

export const componentSchema = z.object({
  code: z.string(),
  name: z.string(),
  kind: z.enum(["allowance", "deduction"]),
  calc: z.enum(["fixed", "percent"]),
  amount: decimalString,
});
export type Component = z.infer<typeof componentSchema>;

export const payInputSchema = z
  .object({
    employeeId: z.string().min(1),
    baseMonthly: positiveDecimal,
    workingDays: z.number().int().min(1).max(31),
    employedDays: z.number().int().min(1).max(31),
    lopDays: z.number().min(0).multipleOf(0.5),
    overtimeHours: z.number().min(0).max(200),
    components: z.array(componentSchema),
  })
  .refine((i) => i.employedDays <= i.workingDays, { message: "employedDays can't exceed workingDays", path: ["employedDays"] })
  .refine((i) => i.lopDays <= i.employedDays, { message: "lopDays can't exceed employedDays", path: ["lopDays"] });
export type PayInput = z.input<typeof payInputSchema>;

export type PayLine = { code: string; label: string; kind: "earning" | "deduction"; amount: string };
export type Payslip = {
  employeeId: string;
  baseMonthly: string;
  workingDays: number;
  paidDays: number;
  lopDays: number;
  overtimeHours: number;
  lines: PayLine[];
  gross: string;
  deductions: string;
  net: string;
};

export function calculatePayslip(raw: PayInput): Payslip {
  const input = parse(payInputSchema, raw);
  const base = new Decimal(input.baseMonthly);
  const share = new Decimal(input.employedDays).div(input.workingDays);
  const basic = money(base.mul(share));
  const lines: PayLine[] = [{ code: "BASIC", label: "Basic pay", kind: "earning", amount: basic.toFixed(2) }];

  for (const c of input.components) {
    const amount =
      c.calc === "percent" ? money(basic.mul(c.amount).div(100)) : money(new Decimal(c.amount).mul(share));
    if (amount.isZero()) continue;
    lines.push({ code: c.code, label: c.name, kind: c.kind === "allowance" ? "earning" : "deduction", amount: amount.toFixed(2) });
  }

  if (input.overtimeHours > 0) {
    const hourly = base.div(input.workingDays * HOURS_PER_DAY);
    const ot = money(hourly.mul(OVERTIME_MULTIPLIER).mul(input.overtimeHours));
    lines.push({ code: "OVERTIME", label: `Overtime (${input.overtimeHours}h)`, kind: "earning", amount: ot.toFixed(2) });
  }

  const sum = (kind: PayLine["kind"]) => lines.filter((l) => l.kind === kind).reduce((s, l) => s.add(l.amount), new Decimal(0));
  const gross = sum("earning");

  if (input.lopDays > 0) {
    // loss of pay never takes net pay below zero
    const room = Decimal.max(gross.sub(sum("deduction")), 0);
    const lop = Decimal.min(money(base.div(input.workingDays).mul(input.lopDays)), room);
    lines.push({ code: "LOP", label: `Loss of pay (${input.lopDays}d)`, kind: "deduction", amount: lop.toFixed(2) });
  }

  const deductions = sum("deduction");
  const net = gross.sub(deductions);
  if (net.isNegative()) throw unprocessable("NEGATIVE_NET", `Deductions exceed earnings for ${input.employeeId}`);

  return {
    employeeId: input.employeeId,
    baseMonthly: money(base).toFixed(2),
    workingDays: input.workingDays,
    paidDays: input.employedDays - input.lopDays,
    lopDays: input.lopDays,
    overtimeHours: input.overtimeHours,
    lines,
    gross: gross.toFixed(2),
    deductions: deductions.toFixed(2),
    net: net.toFixed(2),
  };
}
