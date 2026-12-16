"use client";
import Link from "next/link";
import { use, useState } from "react";
import { Avatar, Badge, ErrorBox, Figure, Loading, Notice, PageHead } from "@/components/ui";
import { getUserId, inr, monthName, post, useApi, useCurrentUser } from "@/lib/client";

type Run = { id: number; period_id: string; status: string; version: number; employees: number; gross: string; deductions: string; net: string; input_hash: string };
type Slip = { id: number; employee_id: string; name: string; department: string; base_monthly: string; working_days: number; paid_days: string; lop_days: string; overtime_hours: string; gross: string; deductions: string; net: string };

export default function RunPage({ params }: PageProps<"/payroll/[id]">) {
  const { id } = use(params);
  const user = useCurrentUser();
  const { data, error, reload } = useApi<{ run: Run; payslips: Slip[] }>(`/api/payroll/runs/${id}`);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  if (error) return <div className="page"><ErrorBox message={error} retry={reload} /></div>;
  if (!data) return <div className="page"><Loading /></div>;
  const { run, payslips } = data;
  const canAct = user.role === "payroll";

  async function finalize() {
    setBusy(true);
    setMsg(null);
    try {
      await post(`/api/payroll/runs/${id}/finalize`);
      setMsg({ kind: "ok", text: "Finalized. Employees can now see their payslips." });
      reload();
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/payroll/runs/${id}/export?download=1`, { method: "POST", headers: { "x-demo-user": getUserId() } });
      if (!res.ok) throw new Error((await res.json()).error?.message ?? "Export failed");
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `MOCKBANK-${run.period_id}.csv`;
      a.click();
      setMsg({ kind: "ok", text: "Bank file downloaded. Downloading it again gives the same file, never a second payment set." });
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const lop = payslips.filter((p) => Number(p.lop_days) > 0).length;
  const ot = payslips.filter((p) => Number(p.overtime_hours) > 0).length;

  return (
    <div className="page space-y-7">
      <Link href="/payroll" className="text-sm text-lav-deep font-medium">All payroll months</Link>
      <PageHead
        title={`Payroll for ${monthName(run.period_id)}`}
        sub={<span>Version {run.version}. Input fingerprint <code className="text-[12px] bg-lav-soft px-1.5 py-0.5 rounded">{run.input_hash.slice(0, 12)}</code></span>}
        actions={
          canAct && (
            <>
              {run.status === "draft" && <button className="btn-primary" disabled={busy} onClick={finalize}>Finalize payroll</button>}
              {run.status === "finalized" && <button className="btn-soft" disabled={busy} onClick={download}>Download mock bank file</button>}
            </>
          )
        }
      />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="surface p-5 grid grid-cols-2 sm:grid-cols-5 gap-5 items-end">
        <div><Badge status={run.status} /></div>
        <Figure value={run.employees} label="people paid" />
        <Figure value={inr(run.gross)} label="gross" />
        <Figure value={inr(run.deductions)} label="deductions" />
        <Figure value={inr(run.net)} label="net pay" tone="text-lav-deep" />
      </div>
      <p className="text-sm text-ink-2">{lop} people have loss of pay and {ot} have overtime this month. Open a row to see the full payslip.</p>
      <div className="surface overflow-x-auto">
        <table className="w-full text-sm tabular">
          <thead className="text-left text-mute">
            <tr className="border-b border-line">
              <th className="font-medium px-4 py-3">Person</th>
              <th className="font-medium px-3">Paid days</th>
              <th className="font-medium px-3">Loss of pay</th>
              <th className="font-medium px-3">Overtime</th>
              <th className="font-medium px-3 text-right">Gross</th>
              <th className="font-medium px-3 text-right">Deductions</th>
              <th className="font-medium px-4 text-right">Net</th>
            </tr>
          </thead>
          <tbody>
            {payslips.map((p) => (
              <tr key={p.id} className="border-b border-line last:border-0 hover:bg-wash">
                <td className="px-4 py-2.5">
                  <Link href={`/payslips/${p.id}`} className="flex items-center gap-2.5 font-medium hover:text-lav-deep">
                    <Avatar id={p.employee_id} name={p.name} size={28} />
                    <span>{p.name}<span className="block text-[12px] text-mute font-normal">{p.department}</span></span>
                  </Link>
                </td>
                <td className="px-3">{Number(p.paid_days)}/{p.working_days}</td>
                <td className={`px-3 ${Number(p.lop_days) ? "text-coral-deep font-semibold" : "text-mute"}`}>{Number(p.lop_days) ? `${Number(p.lop_days)}d` : "none"}</td>
                <td className={`px-3 ${Number(p.overtime_hours) ? "text-lav-deep font-semibold" : "text-mute"}`}>{Number(p.overtime_hours) ? `${Number(p.overtime_hours)}h` : "none"}</td>
                <td className="px-3 text-right">{inr(p.gross)}</td>
                <td className="px-3 text-right">{inr(p.deductions)}</td>
                <td className="px-4 text-right font-semibold">{inr(p.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
