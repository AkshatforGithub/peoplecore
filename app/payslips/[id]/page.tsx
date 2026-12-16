"use client";
import Link from "next/link";
import { use } from "react";
import { Avatar, Badge, ErrorBox, Loading } from "@/components/ui";
import { inr, longDate, monthName, useApi } from "@/lib/client";

type Line = { code: string; label: string; kind: "earning" | "deduction"; amount: string };
type Slip = {
  id: number; employee_id: string; name: string; title: string; department: string; period_id: string; status: string; start_date: string; end_date: string;
  base_monthly: string; working_days: number; paid_days: string; lop_days: string; overtime_hours: string; gross: string; deductions: string; net: string; lines: Line[];
};

function Lines({ title, lines, total }: { title: string; lines: Line[]; total: string }) {
  return (
    <div>
      <h3 className="text-[16px] mb-2">{title}</h3>
      <ul className="text-[14px]">
        {lines.map((l) => (
          <li key={l.code} className="flex justify-between py-2 border-b border-dashed border-line tabular">
            <span className="text-ink-2">{l.label}</span>
            <span>{inr(l.amount)}</span>
          </li>
        ))}
        <li className="flex justify-between py-2.5 font-semibold tabular">
          <span>Total</span>
          <span>{inr(total)}</span>
        </li>
      </ul>
    </div>
  );
}

export default function PayslipPage({ params }: PageProps<"/payslips/[id]">) {
  const { id } = use(params);
  const { data, error, reload } = useApi<Slip>(`/api/payslips/${id}`);
  if (error) return <div className="page"><ErrorBox message={error} retry={reload} /></div>;
  if (!data) return <div className="page"><Loading /></div>;
  const s = data;
  return (
    <div className="page max-w-[820px]">
      <Link href="/payslips" className="text-sm text-lav-deep font-medium">All payslips</Link>
      <article className="surface mt-4 overflow-hidden">
        <header className="bg-ink text-white px-6 md:px-8 py-6 flex flex-wrap items-center gap-5">
          <Avatar id={s.employee_id} name={s.name} size={52} />
          <div className="flex-1 min-w-[180px]">
            <div className="font-display text-[22px] font-semibold">{s.name}</div>
            <div className="text-white/70 text-sm">{s.title}, {s.department}</div>
          </div>
          <div className="text-right">
            <div className="text-white/70 text-sm">Payslip for</div>
            <div className="font-display text-[20px] font-semibold">{monthName(s.period_id)}</div>
          </div>
        </header>
        <div className="px-6 md:px-8 py-6 grid sm:grid-cols-[1.2fr_1fr] gap-6 items-center border-b border-line">
          <div>
            <div className="text-sm text-mute">Take-home pay</div>
            <div className="font-display text-[44px] font-bold tabular leading-tight text-lav-deep">{inr(s.net)}</div>
            {s.status !== "finalized" && <Badge status="draft">Draft, not final</Badge>}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-mute">Monthly salary</dt><dd className="tabular text-right">{inr(s.base_monthly)}</dd>
            <dt className="text-mute">Working days</dt><dd className="tabular text-right">{s.working_days}</dd>
            <dt className="text-mute">Days paid</dt><dd className="tabular text-right">{Number(s.paid_days)}</dd>
            <dt className="text-mute">Loss of pay</dt><dd className="tabular text-right">{Number(s.lop_days)} days</dd>
            <dt className="text-mute">Overtime</dt><dd className="tabular text-right">{Number(s.overtime_hours)} h</dd>
          </dl>
        </div>
        <div className="px-6 md:px-8 py-6 grid md:grid-cols-2 gap-8">
          <Lines title="Earnings" lines={s.lines.filter((l) => l.kind === "earning")} total={s.gross} />
          <Lines title="Deductions" lines={s.lines.filter((l) => l.kind === "deduction")} total={s.deductions} />
        </div>
        <footer className="px-6 md:px-8 py-4 bg-wash text-[12px] text-mute">
          Pay period {longDate(s.start_date)} to {longDate(s.end_date)}. Each line is rounded to the paisa (half up) and totals add the rounded lines.
        </footer>
      </article>
    </div>
  );
}
