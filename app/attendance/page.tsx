"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Avatar, Badge, Empty, ErrorBox, Figure, Loading, Notice, PageHead, Section } from "@/components/ui";
import { clockTime, post, useApi, useCurrentUser } from "@/lib/client";

type Day = { date: string; status: string; leave_type?: string; day?: { in: string; out: string | null; worked_hours: number; overtime_hours: number } };
type Summary = { from: string; to: string; working_days: number; present_days: number; paid_leave_days: number; unpaid_leave_days: number; absent_days: number; missing_out_days: number; overtime_hours: number };
type Emp = { tz: string; name: string };

const LABEL: Record<string, string> = {
  present: "Present",
  missing_out: "No clock-out",
  leave: "Paid leave",
  unpaid_leave: "Unpaid leave",
  absent: "Absent",
  holiday: "Holiday",
  weekend: "Weekend",
  not_employed: "Not employed",
};

function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  return { from: `${month}-01`, to: last < today ? last : today };
}

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

function CorrectionForm({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState({ work_date: "", in_time: "09:00", out_time: "18:00", reason: "" });
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="surface p-5 grid sm:grid-cols-[1fr_1fr_1fr] gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg(null);
        try {
          await post("/api/attendance/corrections", form);
          setMsg({ kind: "ok", text: "Correction sent to your manager." });
          setForm({ ...form, reason: "" });
          onDone();
        } catch (err) {
          setMsg({ kind: "error", text: (err as Error).message });
        } finally {
          setBusy(false);
        }
      }}
    >
      <div>
        <label className="label" htmlFor="c-date">Day</label>
        <input id="c-date" type="date" required className="field" value={form.work_date} onChange={(e) => setForm({ ...form, work_date: e.target.value })} />
      </div>
      <div>
        <label className="label" htmlFor="c-in">Clock in</label>
        <input id="c-in" type="time" required className="field" value={form.in_time} onChange={(e) => setForm({ ...form, in_time: e.target.value })} />
      </div>
      <div>
        <label className="label" htmlFor="c-out">Clock out</label>
        <input id="c-out" type="time" required className="field" value={form.out_time} onChange={(e) => setForm({ ...form, out_time: e.target.value })} />
      </div>
      <div className="sm:col-span-3">
        <label className="label" htmlFor="c-reason">What happened</label>
        <input id="c-reason" required minLength={3} className="field" placeholder="Forgot to clock out" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        <p className="text-[12px] text-mute mt-1">Times are your local time. A clock-out earlier than the clock-in counts as the next morning.</p>
      </div>
      <div className="sm:col-span-3 flex items-center gap-3 flex-wrap">
        <button className="btn-primary" disabled={busy}>Send correction</button>
        {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      </div>
    </form>
  );
}

function MyMonth({ employee }: { employee: string }) {
  const user = useCurrentUser();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const { from, to } = monthBounds(month);
  const att = useApi<{ summary: Summary; days: Day[] }>(`/api/attendance?employee=${employee}&from=${from}&to=${to}`);
  const emp = useApi<Emp>(`/api/employees/${employee}`);
  const mine = useApi<{ items: { id: number; work_date: string; status: string }[] }>(employee === user?.id ? "/api/attendance/corrections" : null);
  const tz = emp.data?.tz;
  const s = att.data?.summary;
  const current = month >= new Date().toISOString().slice(0, 7);

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-2">
        <button className="btn-ghost btn-sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
        <h2 className="text-[20px] min-w-[170px] text-center">{new Date(`${month}-15`).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</h2>
        <button className="btn-ghost btn-sm" disabled={current} onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</button>
        {tz && <span className="text-sm text-mute ml-2">Times in {tz}</span>}
      </div>
      {att.error && <ErrorBox message={att.error} retry={att.reload} />}
      {!att.data && !att.error && <Loading />}
      {s && (
        <div className="surface p-5 grid grid-cols-2 sm:grid-cols-5 gap-5">
          <Figure value={`${s.present_days}/${s.working_days}`} label="days present" />
          <Figure value={s.paid_leave_days + s.unpaid_leave_days} label="leave days" />
          <Figure value={s.absent_days} label="absent" tone={s.absent_days ? "text-coral-deep" : "text-ink"} />
          <Figure value={s.missing_out_days} label="missing clock-outs" tone={s.missing_out_days ? "text-coral-deep" : "text-ink"} />
          <Figure value={`${s.overtime_hours}h`} label="overtime" />
        </div>
      )}
      {att.data && (
        <ul className="surface px-4">
          {att.data.days
            .filter((d) => d.status !== "weekend" || d.day)
            .slice()
            .reverse()
            .map((d) => (
              <li key={d.date} className={`row ${d.status === "holiday" || d.status === "not_employed" ? "text-mute" : ""}`}>
                <span className="w-24 shrink-0 font-medium tabular">{new Date(`${d.date}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</span>
                <span className="flex-1 text-sm text-ink-2 tabular">
                  {d.day ? (
                    <>
                      {clockTime(d.day.in, tz)} to {d.day.out ? clockTime(d.day.out, tz) : "?"}
                      {d.day.out && <span className="text-mute">, {d.day.worked_hours}h worked</span>}
                      {d.day.overtime_hours > 0 && <span className="text-lav-deep font-medium">, {d.day.overtime_hours}h overtime</span>}
                    </>
                  ) : d.leave_type ? (
                    `${d.leave_type} leave`
                  ) : null}
                </span>
                {d.status !== "present" && d.status !== "weekend" && <Badge status={d.status}>{LABEL[d.status]}</Badge>}
              </li>
            ))}
        </ul>
      )}
      {employee === user?.id && (
        <Section title="Fix a missed or wrong punch" aside={mine.data?.items.length ? `${mine.data.items.length} waiting for approval` : undefined}>
          <CorrectionForm onDone={() => mine.reload()} />
        </Section>
      )}
    </div>
  );
}

function Team() {
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const { data, error, reload } = useApi<{ items: (Summary & { employee_id: string; name: string })[] }>(`/api/attendance/team?from=${from}&to=${to}`);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-end">
        <div><label className="label" htmlFor="t-from">From</label><input id="t-from" type="date" className="field" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label" htmlFor="t-to">To</label><input id="t-to" type="date" className="field" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      {error && <ErrorBox message={error} retry={reload} />}
      {!data && !error && <Loading />}
      {data && (data.items.length === 0 ? <Empty>No one to show for these dates.</Empty> : (
        <div className="surface overflow-x-auto">
          <table className="w-full text-sm tabular">
            <thead className="text-left text-mute">
              <tr className="border-b border-line">
                <th className="font-medium px-4 py-3">Person</th>
                <th className="font-medium px-3">Present</th>
                <th className="font-medium px-3">Leave</th>
                <th className="font-medium px-3">Absent</th>
                <th className="font-medium px-3">No clock-out</th>
                <th className="font-medium px-3">Overtime</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.employee_id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2.5">
                    <Link className="flex items-center gap-2.5 font-medium hover:text-lav-deep" href={`/attendance?employee=${r.employee_id}`}>
                      <Avatar id={r.employee_id} name={r.name} size={28} />
                      {r.name}
                    </Link>
                  </td>
                  <td className="px-3">{r.present_days}/{r.working_days}</td>
                  <td className="px-3">{r.paid_leave_days + r.unpaid_leave_days}</td>
                  <td className={`px-3 ${r.absent_days ? "text-coral-deep font-semibold" : ""}`}>{r.absent_days}</td>
                  <td className={`px-3 ${r.missing_out_days ? "text-coral-deep font-semibold" : ""}`}>{r.missing_out_days}</td>
                  <td className="px-3">{r.overtime_hours}h</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

function AttendancePage() {
  const user = useCurrentUser();
  const params = useSearchParams();
  const employee = params.get("employee");
  const [tab, setTab] = useState(params.get("tab") === "team" ? "team" : "mine");
  if (!user) return null;
  const canTeam = user.role !== "employee";
  return (
    <div className="page">
      <PageHead
        title={employee && employee !== user.id ? "Attendance" : "Your attendance"}
        sub="Work days come from clock-ins in each person's own time zone. Night shifts count on the day they start."
        actions={
          canTeam && !employee ? (
            <div className="flex rounded-full bg-surface border border-line p-1" role="tablist">
              {(["mine", "team"] as const).map((t) => (
                <button key={t} role="tab" aria-selected={tab === t} className={`rounded-full px-4 h-8 text-sm font-semibold ${tab === t ? "bg-ink text-white" : "text-ink-2"}`} onClick={() => setTab(t)}>
                  {t === "mine" ? "Mine" : user.role === "manager" || user.role === "admin" ? "My team" : "Everyone"}
                </button>
              ))}
            </div>
          ) : employee ? (
            <Link className="btn-ghost" href="/attendance?tab=team">Back to team</Link>
          ) : undefined
        }
      />
      {employee ? <MyMonth key={employee} employee={employee} /> : tab === "team" && canTeam ? <Team /> : <MyMonth employee={user.id} />}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <AttendancePage />
    </Suspense>
  );
}
