"use client";
import { useState } from "react";
import Approvals from "@/components/Approvals";
import { Badge, Empty, ErrorBox, Loading, Notice, PageHead, Section } from "@/components/ui";
import { longDate, post, useApi, useCurrentUser } from "@/lib/client";

type Balance = { leave_type: string; name: string; paid: boolean; entitled: string; used: string; pending: string; available: string };
type Leave = { id: number; type_name: string; start_date: string; end_date: string; days: string; reason: string; status: string; note: string | null; manager_by_name: string | null; hr_by_name: string | null };

function BalanceBar({ b }: { b: Balance }) {
  const total = Number(b.entitled) || 1;
  const used = (Number(b.used) / total) * 100;
  const pending = (Number(b.pending) / total) * 100;
  return (
    <div className="py-3">
      <div className="flex items-baseline justify-between">
        <span className="font-medium">{b.name}</span>
        <span className="text-sm text-ink-2 tabular">
          <span className="font-display font-semibold text-[20px] text-ink">{Number(b.available) - Number(b.pending)}</span> of {Number(b.entitled)} free
        </span>
      </div>
      <div className="h-2.5 rounded-full bg-lav-soft mt-2 overflow-hidden flex" aria-hidden>
        <span className="bg-lav h-full" style={{ width: `${used}%` }} />
        <span className="bg-amber/60 h-full" style={{ width: `${pending}%` }} />
      </div>
      <div className="text-[12px] text-mute mt-1">
        {Number(b.used)} used{Number(b.pending) > 0 && `, ${Number(b.pending)} waiting for approval`}
        {!b.paid && ", unpaid days are deducted from salary"}
      </div>
    </div>
  );
}

export default function LeavePage() {
  const user = useCurrentUser();
  const year = new Date().getFullYear();
  const bal = useApi<{ items: Balance[] }>(`/api/leave/balances?year=${year}`);
  const mine = useApi<{ items: Leave[] }>("/api/leave?view=mine");
  const [form, setForm] = useState({ leave_type: "annual", start_date: "", end_date: "", reason: "" });
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const today = new Date().toISOString().slice(0, 10);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await post<{ days: string }>("/api/leave", { ...form, end_date: form.end_date || form.start_date });
      setMsg({ kind: "ok", text: `Requested ${Number(r.days)} working day${Number(r.days) > 1 ? "s" : ""}. Your manager has been notified.` });
      setForm({ ...form, start_date: "", end_date: "", reason: "" });
      bal.reload();
      mine.reload();
    } catch (err) {
      setMsg({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: number) {
    try {
      await post(`/api/leave/${id}/cancel`);
      mine.reload();
      bal.reload();
    } catch (err) {
      setMsg({ kind: "error", text: (err as Error).message });
    }
  }

  return (
    <div className="page space-y-10">
      <PageHead title="Leave" sub="Weekends and public holidays inside your dates are free. Requests go to your manager, then HR." />
      <div className="grid md:grid-cols-[1fr_1.15fr] gap-9">
        <Section title={`Your balance for ${year}`}>
          {bal.error && <ErrorBox message={bal.error} retry={bal.reload} />}
          {!bal.data && !bal.error && <Loading />}
          {bal.data && <div className="surface px-5 divide-y divide-line">{bal.data.items.map((b) => <BalanceBar key={b.leave_type} b={b} />)}</div>}
        </Section>
        <Section title="Book time off">
          <form onSubmit={submit} className="surface p-5 space-y-4">
            <div>
              <span className="label">Type</span>
              <div className="flex gap-2 flex-wrap" role="radiogroup">
                {(bal.data?.items ?? []).map((b) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={form.leave_type === b.leave_type}
                    key={b.leave_type}
                    onClick={() => setForm({ ...form, leave_type: b.leave_type })}
                    className={`rounded-full px-3.5 h-9 text-sm font-medium border ${form.leave_type === b.leave_type ? "bg-lav text-white border-lav" : "border-line text-ink-2 hover:border-lav"}`}
                  >
                    {b.name}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="l-start">First day</label>
                <input id="l-start" type="date" required className="field" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="l-end">Last day</label>
                <input id="l-end" type="date" className="field" min={form.start_date} value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="l-reason">Note for your manager (optional)</label>
              <input id="l-reason" className="field" maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <button className="btn-coral" disabled={busy}>Request leave</button>
              {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
            </div>
          </form>
        </Section>
      </div>

      {user.role !== "employee" && user.role !== "payroll" && (
        <Section title="Waiting for your approval">
          <Approvals includeCorrections={false} />
        </Section>
      )}

      <Section title="Your requests">
        {!mine.data ? <Loading /> : mine.data.items.length === 0 ? <Empty>You haven&apos;t requested any leave yet.</Empty> : (
          <ul className="surface px-4">
            {mine.data.items.map((l) => {
              const cancellable = ["pending_manager", "pending_hr"].includes(l.status) || (l.status === "approved" && l.start_date > today);
              return (
                <li key={l.id} className="row flex-wrap">
                  <div className="flex-1 min-w-[220px]">
                    <div className="font-medium">
                      {longDate(l.start_date)}
                      {l.end_date !== l.start_date && ` to ${longDate(l.end_date)}`}
                    </div>
                    <div className="text-sm text-mute">
                      {l.type_name}, {Number(l.days)} day{Number(l.days) > 1 ? "s" : ""}
                      {l.manager_by_name && `, manager ${l.manager_by_name}`}
                      {l.hr_by_name && `, HR ${l.hr_by_name}`}
                      {l.note && `. ${l.note}`}
                    </div>
                  </div>
                  <Badge status={l.status} />
                  {cancellable && (
                    <button className="btn-ghost btn-sm" onClick={() => cancel(l.id)}>
                      {l.status === "approved" ? "Cancel leave" : "Withdraw"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </div>
  );
}
