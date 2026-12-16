"use client";
import { ErrorBox, Figure, Loading, PageHead, Section } from "@/components/ui";
import { useApi } from "@/lib/client";

type Data = {
  scope: string;
  by_department: { department: string; headcount: number }[];
  trend: { month: string; headcount: number; hires: number; exits: number; attrition_pct: string | null }[];
  attendance: { month: string; people: number; present_days: number; expected_days: number; absent_days: number; leave_days: number; overtime_hours: number; rate_pct: string | null };
  leave: { year: number; items: { leave_type: string; entitled: string; used: string; utilisation_pct: string | null }[] };
  formulas: Record<string, string>;
};

export default function Analytics() {
  const { data, error, reload } = useApi<Data>("/api/analytics");
  if (error) return <div className="page"><ErrorBox message={error} retry={reload} /></div>;
  if (!data) return <div className="page"><Loading label="Crunching attendance and headcount…" /></div>;
  const max = Math.max(...data.trend.map((t) => t.headcount), 1);
  const a = data.attendance;
  return (
    <div className="page space-y-10">
      <PageHead title="Workforce" sub={`Synthetic data for ${data.scope}. Every number below says how it is calculated.`} />
      <Section title={`Attendance in ${new Date(`${a.month}-15`).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}`}>
        <div className="surface p-5 grid grid-cols-2 sm:grid-cols-4 gap-5">
          <Figure value={`${a.rate_pct ?? "–"}%`} label="attendance rate" tone="text-lav-deep" />
          <Figure value={a.absent_days} label="unexplained absences" tone={a.absent_days ? "text-coral-deep" : "text-ink"} />
          <Figure value={a.leave_days} label="leave days" />
          <Figure value={`${a.overtime_hours}h`} label="overtime" />
        </div>
        <p className="text-[12px] text-mute mt-2">{data.formulas.attendance_rate_pct}: {a.present_days} / {a.expected_days}.</p>
      </Section>
      <Section title="Headcount, hires and exits" aside="last 12 months">
        <div className="surface p-5">
          <div className="flex items-end gap-2 h-44" role="img" aria-label="Headcount by month">
            {data.trend.map((t) => (
              <div key={t.month} className="flex-1 flex flex-col items-center justify-end h-full gap-1">
                <span className="text-[11px] text-ink-2 tabular">{t.headcount}</span>
                <div className="w-full max-w-[34px] rounded-t-md bg-lav" style={{ height: `${(t.headcount / max) * 75}%` }} />
              </div>
            ))}
          </div>
          <div className="flex gap-2 mt-2">
            {data.trend.map((t) => <span key={t.month} className="flex-1 text-center text-[11px] text-mute">{new Date(`${t.month}-15`).toLocaleDateString("en-GB", { month: "short" })}</span>)}
          </div>
          <table className="w-full text-sm tabular mt-5">
            <thead className="text-mute text-left"><tr className="border-b border-line"><th className="font-medium py-2">Month</th><th className="font-medium">Headcount</th><th className="font-medium">Hires</th><th className="font-medium">Exits</th><th className="font-medium">Attrition</th></tr></thead>
            <tbody>
              {data.trend.filter((t) => t.hires || t.exits).map((t) => (
                <tr key={t.month} className="border-b border-line last:border-0"><td className="py-2">{t.month}</td><td>{t.headcount}</td><td>{t.hires}</td><td>{t.exits}</td><td>{t.attrition_pct}%</td></tr>
              ))}
            </tbody>
          </table>
          <p className="text-[12px] text-mute mt-2">Attrition: {data.formulas.attrition_pct}. Months with no hires or exits are hidden.</p>
        </div>
      </Section>
      <div className="grid md:grid-cols-2 gap-9">
        <Section title="By department">
          <ul className="surface px-5 py-2 divide-y divide-line">
            {data.by_department.map((d) => (
              <li key={d.department} className="flex items-center gap-3 py-2.5">
                <span className="w-36 shrink-0">{d.department}</span>
                <span className="flex-1 h-2.5 rounded-full bg-lav-soft overflow-hidden"><span className="block h-full bg-coral" style={{ width: `${(d.headcount / Math.max(...data.by_department.map((x) => x.headcount))) * 100}%` }} /></span>
                <span className="tabular w-6 text-right">{d.headcount}</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title={`Leave used in ${data.leave.year}`}>
          <ul className="surface px-5 py-2 divide-y divide-line">
            {data.leave.items.map((l) => (
              <li key={l.leave_type} className="flex items-center gap-3 py-2.5">
                <span className="w-32 shrink-0">{l.leave_type}</span>
                <span className="flex-1 h-2.5 rounded-full bg-lav-soft overflow-hidden"><span className="block h-full bg-lav" style={{ width: `${Number(l.utilisation_pct ?? 0)}%` }} /></span>
                <span className="tabular text-sm text-ink-2 w-28 text-right">{Number(l.used)} of {Number(l.entitled)} days</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </div>
  );
}
