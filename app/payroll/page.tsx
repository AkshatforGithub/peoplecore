"use client";
import Link from "next/link";
import { useState } from "react";
import { Badge, ErrorBox, Loading, Notice, PageHead, Section } from "@/components/ui";
import { inr, longDate, monthName, post, useApi, useCurrentUser } from "@/lib/client";

type Run = { period_id: string; start_date: string; end_date: string; id: number | null; status: string | null; version: number | null; employees: number | null; gross: string | null; deductions: string | null; net: string | null; finalized_at: string | null; finalized_by_name: string | null; exported: boolean };
type Component = { code: string; name: string; kind: string; calc: string; amount: string; active: boolean };

export default function PayrollPage() {
  const user = useCurrentUser();
  const runs = useApi<{ items: Run[] }>("/api/payroll/runs");
  const comps = useApi<{ items: Component[] }>("/api/payroll/components");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  if (!user) return null;
  const canRun = user.role === "payroll";
  const today = new Date().toISOString().slice(0, 10);

  async function run(period: string) {
    setBusy(period);
    setMsg(null);
    try {
      const r = await post<{ reused: boolean; run: { version: number; status: string } }>("/api/payroll/runs", { period_id: period });
      setMsg({
        kind: "ok",
        text: r.reused
          ? r.run.status === "finalized"
            ? `${monthName(period)} is already finalized. Nothing was recalculated.`
            : `Nothing changed since the last run of ${monthName(period)}, so the draft stays as it is.`
          : `${monthName(period)} calculated (version ${r.run.version}). Check it, then finalize.`,
      });
      runs.reload();
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page space-y-10">
      <PageHead
        title="Payroll"
        sub="One run per month. Running again with the same attendance, leave and salaries changes nothing; a finalized month is locked."
      />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {runs.error && <ErrorBox message={runs.error} retry={runs.reload} />}
      {!runs.data && !runs.error && <Loading label="Loading payroll months…" />}
      {runs.data && (
        <ul className="space-y-3">
          {runs.data.items.map((r) => {
            const open = r.end_date >= today;
            return (
              <li key={r.period_id} className="surface p-5 flex flex-wrap items-center gap-5">
                <div className="min-w-[180px] flex-1">
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-[20px]">{monthName(r.period_id)}</h2>
                    {r.status && <Badge status={r.status} />}
                    {open && <Badge status="pending">In progress</Badge>}
                  </div>
                  <div className="text-sm text-mute mt-1">
                    {r.id
                      ? r.status === "finalized"
                        ? `Finalized by ${r.finalized_by_name} on ${longDate(r.finalized_at)}`
                        : `Draft version ${r.version}`
                      : open
                        ? `Can be run after ${longDate(r.end_date)}`
                        : "Not run yet"}
                  </div>
                </div>
                {r.id && (
                  <div className="flex gap-7 tabular">
                    <div><div className="text-[12px] text-mute">People</div><div className="font-semibold">{r.employees}</div></div>
                    <div><div className="text-[12px] text-mute">Gross</div><div className="font-semibold">{inr(r.gross)}</div></div>
                    <div><div className="text-[12px] text-mute">Net pay</div><div className="font-display font-semibold text-[18px]">{inr(r.net)}</div></div>
                  </div>
                )}
                <div className="flex gap-2">
                  {r.id && <Link href={`/payroll/${r.id}`} className="btn-soft btn-sm">Open</Link>}
                  {canRun && !open && r.status !== "finalized" && (
                    <button className="btn-primary btn-sm" disabled={!!busy} onClick={() => run(r.period_id)}>
                      {busy === r.period_id ? "Calculating…" : r.id ? "Re-run" : "Run payroll"}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Section title="Pay rules" aside="applied to every payslip">
        {!comps.data ? <Loading /> : (
          <ul className="surface px-4">
            <li className="row text-sm"><span className="flex-1 font-medium">Basic pay</span><span className="text-ink-2">monthly salary, pro rata for days employed</span></li>
            {comps.data.items.map((c) => (
              <li key={c.code} className="row text-sm">
                <span className="flex-1 font-medium">{c.name}</span>
                <span className="text-ink-2">{c.kind === "allowance" ? "adds" : "deducts"} {c.calc === "percent" ? `${Number(c.amount)}% of basic` : `${inr(c.amount)} a month`}</span>
              </li>
            ))}
            <li className="row text-sm"><span className="flex-1 font-medium">Overtime</span><span className="text-ink-2">1.5x hourly rate for hours beyond the shift</span></li>
            <li className="row text-sm"><span className="flex-1 font-medium">Loss of pay</span><span className="text-ink-2">daily rate for unpaid leave and absences</span></li>
          </ul>
        )}
      </Section>
    </div>
  );
}
