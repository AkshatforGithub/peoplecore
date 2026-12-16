"use client";
import Link from "next/link";
import { Empty, ErrorBox, Loading, PageHead } from "@/components/ui";
import { inr, longDate, monthName, useApi } from "@/lib/client";

type Slip = { id: number; period_id: string; gross: string; deductions: string; net: string; finalized_at: string };

export default function Payslips() {
  const { data, error, reload } = useApi<{ items: Slip[] }>("/api/payslips");
  return (
    <div className="page">
      <PageHead title="Your payslips" sub="A payslip appears once payroll for the month is finalized." />
      {error && <ErrorBox message={error} retry={reload} />}
      {!data && !error && <Loading />}
      {data && (data.items.length === 0 ? <Empty>No payslips yet. Payroll for last month hasn&apos;t been finalized.</Empty> : (
        <ul className="surface px-4">
          {data.items.map((s) => (
            <li key={s.id}>
              <Link href={`/payslips/${s.id}`} className="row hover:bg-wash -mx-4 px-4">
                <div className="flex-1">
                  <div className="font-medium">{monthName(s.period_id)}</div>
                  <div className="text-sm text-mute">Paid {longDate(s.finalized_at)}</div>
                </div>
                <div className="text-right tabular">
                  <div className="font-display font-semibold text-[18px]">{inr(s.net)}</div>
                  <div className="text-[12px] text-mute">from {inr(s.gross)} gross</div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}
