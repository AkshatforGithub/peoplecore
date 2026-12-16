"use client";
import Link from "next/link";
import { use, useState } from "react";
import { Avatar, Badge, Empty, ErrorBox, Loading, Notice, Section } from "@/components/ui";
import { inr, longDate, post, roleLabel, useApi, useCurrentUser, type Role } from "@/lib/client";

type Profile = {
  id: string; name: string; email: string; role: Role; title: string; department: string; department_id: string; manager_id: string | null; manager_name: string | null;
  status: string; hired_on: string; tz?: string; exited_on?: string | null; exit_reason?: string | null; restricted: boolean;
  shift?: { name: string } | null; balances?: { leave_type: string; name: string; year: number; entitled: string; used: string; available: string }[];
  reports?: { id: string; name: string; title: string }[]; salary?: { effective_from: string; base_monthly: string }[];
};
type Task = { id: number; kind: string; title: string; owner_role: string; done_at: string | null; done_by_name: string | null };

export default function PersonPage({ params }: PageProps<"/people/[id]">) {
  const { id } = use(params);
  const user = useCurrentUser();
  const { data: p, error, reload } = useApi<Profile>(`/api/employees/${id}`);
  const tasks = useApi<{ items: Task[] }>(p && !p.restricted ? `/api/employees/${id}/tasks` : null);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [exit, setExit] = useState({ exited_on: "", reason: "" });
  const [raise, setRaise] = useState({ effective_from: "", base_monthly: "" });
  if (!user) return null;
  if (error) return <div className="page"><ErrorBox message={error} retry={reload} /></div>;
  if (!p) return <div className="page"><Loading /></div>;
  const hr = user.role === "hr";

  async function act(path: string, body: unknown, done: string) {
    setMsg(null);
    try {
      await post(path, body);
      setMsg({ kind: "ok", text: done });
      reload();
      tasks.reload();
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
    }
  }

  const year = new Date().getFullYear();
  return (
    <div className="page space-y-9">
      <Link href="/people" className="text-sm text-lav-deep font-medium">Everyone</Link>
      <header className="flex flex-wrap items-center gap-5">
        <Avatar id={p.id} name={p.name} size={84} />
        <div className="flex-1 min-w-[220px]">
          <h1 className="text-[32px] leading-tight">{p.name}</h1>
          <p className="text-ink-2">{p.title}, {p.department}</p>
          <p className="text-sm text-mute mt-0.5">
            {p.manager_name ? <>Reports to <Link className="text-lav-deep" href={`/people/${p.manager_id}`}>{p.manager_name}</Link>. </> : null}
            Joined {longDate(p.hired_on)}. {p.email}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Badge status={p.status} />
          <span className="text-sm text-mute">{roleLabel[p.role]} access</span>
        </div>
      </header>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      {p.restricted ? (
        <p className="text-ink-2 surface p-5">You can see {p.name.split(" ")[0]}&apos;s directory details. Attendance, leave and pay are visible to them, their managers and HR.</p>
      ) : (
        <div className="grid md:grid-cols-2 gap-9">
          <Section title="Work" aside={p.tz}>
            <dl className="surface px-5 py-2 text-sm divide-y divide-line">
              <div className="flex justify-between py-2.5"><dt className="text-mute">Shift</dt><dd>{p.shift?.name ?? "None"}</dd></div>
              <div className="flex justify-between py-2.5"><dt className="text-mute">Time zone</dt><dd>{p.tz}</dd></div>
              {p.exited_on && <div className="flex justify-between py-2.5"><dt className="text-mute">Left</dt><dd>{longDate(p.exited_on)}, {p.exit_reason}</dd></div>}
              <div className="flex justify-between py-2.5"><dt className="text-mute">Attendance</dt><dd><Link className="text-lav-deep" href={`/attendance?employee=${p.id}`}>View month</Link></dd></div>
            </dl>
          </Section>
          <Section title={`Leave in ${year}`}>
            <ul className="surface px-5 py-2 text-sm divide-y divide-line">
              {(p.balances ?? []).filter((b) => b.year === year).map((b) => (
                <li key={b.leave_type} className="flex justify-between py-2.5"><span>{b.name}</span><span className="tabular">{Number(b.available)} left of {Number(b.entitled)}</span></li>
              ))}
            </ul>
          </Section>
          {p.salary && (
            <Section title="Salary" aside="visible to them, HR and payroll">
              <ul className="surface px-5 py-2 text-sm divide-y divide-line">
                {p.salary.map((s) => (
                  <li key={s.effective_from} className="flex justify-between py-2.5"><span className="text-mute">From {longDate(s.effective_from)}</span><span className="tabular font-semibold">{inr(s.base_monthly)} a month</span></li>
                ))}
              </ul>
              {hr && p.status !== "exited" && (
                <form className="flex flex-wrap gap-2 mt-3" onSubmit={(e) => { e.preventDefault(); act(`/api/employees/${p.id}/salary`, raise, "Salary change saved."); }}>
                  <label className="sr-only" htmlFor="r-from">Effective from</label>
                  <input id="r-from" type="date" required className="field w-40" value={raise.effective_from} onChange={(e) => setRaise({ ...raise, effective_from: e.target.value })} />
                  <label className="sr-only" htmlFor="r-amt">New monthly salary</label>
                  <input id="r-amt" inputMode="decimal" required placeholder="New monthly salary" className="field w-44" value={raise.base_monthly} onChange={(e) => setRaise({ ...raise, base_monthly: e.target.value })} />
                  <button className="btn-soft">Change salary</button>
                </form>
              )}
            </Section>
          )}
          {!!p.reports?.length && (
            <Section title="Team">
              <ul className="surface px-4">
                {p.reports.map((r) => (
                  <li key={r.id}><Link href={`/people/${r.id}`} className="row hover:bg-wash -mx-4 px-4"><Avatar id={r.id} name={r.name} size={30} /><span className="flex-1">{r.name}</span><span className="text-sm text-mute">{r.title}</span></Link></li>
                ))}
              </ul>
            </Section>
          )}
          {tasks.data && tasks.data.items.length > 0 && (
            <Section title="Onboarding and offboarding" className="md:col-span-2">
              <ul className="surface px-4">
                {tasks.data.items.map((t) => (
                  <li key={t.id} className="row flex-wrap">
                    <span className={`w-5 h-5 rounded-full border-2 flex items-center justify-center text-[11px] ${t.done_at ? "bg-mint border-mint text-white" : "border-line"}`} aria-hidden>{t.done_at ? "✓" : ""}</span>
                    <span className="flex-1">{t.title} <span className="text-mute text-sm">({t.kind}, {t.owner_role})</span></span>
                    {t.done_at ? <span className="text-sm text-mute">Done by {t.done_by_name}</span> : (
                      <button className="btn-soft btn-sm" onClick={() => act(`/api/tasks/${t.id}/complete`, undefined, `Marked "${t.title}" done.`)}>Mark done</button>
                    )}
                  </li>
                ))}
              </ul>
              {hr && p.status === "onboarding" && (
                <button className="btn-primary mt-3" onClick={() => act(`/api/employees/${p.id}/activate`, undefined, `${p.name} is now active.`)}>Finish onboarding</button>
              )}
            </Section>
          )}
          {hr && p.status === "active" && p.id !== user.id && (
            <Section title="Offboard" className="md:col-span-2">
              <form className="surface p-5 flex flex-wrap gap-3 items-end" onSubmit={(e) => { e.preventDefault(); act(`/api/employees/${p.id}/offboard`, exit, `${p.name} is offboarded. Future leave was cancelled and their team moved to their manager.`); }}>
                <div><label className="label" htmlFor="x-date">Last day</label><input id="x-date" type="date" required className="field" value={exit.exited_on} onChange={(e) => setExit({ ...exit, exited_on: e.target.value })} /></div>
                <div className="flex-1 min-w-[200px]"><label className="label" htmlFor="x-reason">Reason</label><input id="x-reason" required minLength={2} className="field" value={exit.reason} onChange={(e) => setExit({ ...exit, reason: e.target.value })} /></div>
                <button className="btn-coral">Offboard {p.name.split(" ")[0]}</button>
              </form>
            </Section>
          )}
        </div>
      )}
      {!p.restricted && !p.balances?.length && <Empty>No leave records.</Empty>}
    </div>
  );
}
