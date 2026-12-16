import { describe, expect, it } from "vitest";
import { addDays, eachDay, workingDays } from "@/lib/calendar";
import { calculatePayslip, type Component, type PayInput } from "@/lib/payroll";

const components: Component[] = [
  { code: "HRA", name: "House rent allowance", kind: "allowance", calc: "percent", amount: "40" },
  { code: "TRANSPORT", name: "Transport allowance", kind: "allowance", calc: "fixed", amount: "1600" },
  { code: "PF", name: "Provident fund", kind: "deduction", calc: "percent", amount: "12" },
  { code: "PROF_TAX", name: "Professional tax", kind: "deduction", calc: "fixed", amount: "200" },
];
const base: PayInput = { employeeId: "rohan", baseMonthly: "120000", workingDays: 20, employedDays: 20, lopDays: 0, overtimeHours: 0, components };
const line = (p: ReturnType<typeof calculatePayslip>, code: string) => p.lines.find((l) => l.code === code)?.amount;

describe("calendar", () => {
  it("counts Nov 2026 working days without weekends and the holiday", () => {
    expect(workingDays("2026-11-01", "2026-11-30", new Set(["2026-11-24"]))).toHaveLength(20);
  });
  it("handles leap years", () => {
    expect(eachDay("2028-02-01", "2028-02-29")).toHaveLength(29);
    expect(workingDays("2028-02-01", "2028-02-29", new Set())).toHaveLength(21);
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("payroll engine", () => {
  it("computes a full month with overtime", () => {
    const p = calculatePayslip({ ...base, overtimeHours: 7.5 });
    expect(line(p, "BASIC")).toBe("120000.00");
    expect(line(p, "HRA")).toBe("48000.00");
    expect(line(p, "OVERTIME")).toBe("8437.50");
    expect(line(p, "PF")).toBe("14400.00");
    expect(p).toMatchObject({ gross: "178037.50", deductions: "14600.00", net: "163437.50", paidDays: 20 });
  });

  it("pro-rates a mid-month joiner", () => {
    const p = calculatePayslip({ ...base, employeeId: "sara", baseMonthly: "100000", employedDays: 10 });
    expect(line(p, "BASIC")).toBe("50000.00");
    expect(line(p, "HRA")).toBe("20000.00");
    expect(line(p, "TRANSPORT")).toBe("800.00");
    expect(line(p, "PROF_TAX")).toBe("100.00");
    expect(p.net).toBe("64700.00");
  });

  it("rounds each line half up to 2 places and sums the rounded lines", () => {
    const p = calculatePayslip({ ...base, baseMonthly: "100000", workingDays: 21, employedDays: 21, lopDays: 1, components: [
      { code: "X", name: "x", kind: "allowance", calc: "fixed", amount: "0.125" },
    ] });
    expect(line(p, "X")).toBe("0.13");
    expect(line(p, "LOP")).toBe("4761.90");
    expect(p.gross).toBe("100000.13");
    expect(p.net).toBe("95238.23");
  });

  it("is deterministic for the same input", () => {
    expect(calculatePayslip(base)).toEqual(calculatePayslip(structuredClone(base)));
  });

  it("never lets loss of pay push net below zero", () => {
    const p = calculatePayslip({ ...base, employedDays: 2, lopDays: 2 });
    expect(Number(p.net)).toBeGreaterThanOrEqual(0);
    expect(p.paidDays).toBe(0);
  });

  it("rejects invalid input with a 400", () => {
    expect(() => calculatePayslip({ ...base, employedDays: 25 })).toThrow(/employedDays/);
    expect(() => calculatePayslip({ ...base, baseMonthly: "abc" })).toThrow(/baseMonthly/);
    expect(() => calculatePayslip({ ...base, lopDays: 0.3 })).toThrow(/lopDays/);
    try {
      calculatePayslip({ ...base, baseMonthly: "-5" });
    } catch (e) {
      expect((e as { status: number }).status).toBe(400);
    }
  });
});
