"use client";
import Link from "next/link";
import Approvals from "@/components/Approvals";
import TodayPanel from "@/components/TodayPanel";
import { Avatar, Badge, Empty, Figure, Loading, Section } from "@/components/ui";
import { inr, longDate, monthName, relTime, shortDate, useApi, useCurrentUser, type DemoUser } from "@/lib/client";

type Leave = { id: number; type_name: string; start_date: string; end_date: string; days: string; status: string };
type Slip = { id: number; period_id: string; net: string; gross: string };
type Msg = { id: number; channel: string; subject: string; body: string; created_at: string };
type Task = { id: number; kind: string; title: string; owner_role: string; done_at: string | null };
type Run = { period_id: string; id: number | null; status: string | null; net: string | null; employees: number | null; exported: boolean };

function MyLeave() {
  const { data } = useApi<{ items: Leave[] }>("/api/leave?view=mine");
  const upcoming = data?.items.filter((l) => ["pending_manager", "pending_hr", "approved"].includes(l.status) && l.end_date >= new Date().toISOString().slice(0, 10)) ?? [];
  return (
    <Section title="Your upcoming leave" aside={<Link className="text-lav-deep font-medium" href="/leave">Book leave</Link>}>
      {!data ? <Loading /> : upcoming.length === 0 ? (
        <Empty>No leave booked. <Link className="text-lav-deep underline" href="/leave">Plan some time off</Link>.</Empty>
      ) : (
        <ul className="surface px-4">
          {upcoming.map((l) => (
            <li key={l.id} className="row">
              <div className="flex-1">
                <div className="font-medium">{longDate(l.start_date)}{l.end_date !== l.start_date && ` to ${shortDate(l.end_date)}`}</div>
                <div className="text-sm text-mute">{l.type_name}, {Number(l.days)} day{Number(l.days) > 1 ? "s" : ""}</div>
              </div>
              <Badge status={l.status} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function LatestPay() {
  const { data } = useApi<{ items: Slip[] }>("/api/payslips");
  const last = data?.items[0];
  return (
    <Section title="Latest payslip" aside={<Link className="text-lav-deep font-medium" href="/payslips">All payslips</Link>}>
      {!data ? <Loading /> : !last ? <Empty>Your first payslip appears here after payroll is finalized.</Empty> : (
        <Link href={`/payslips/${last.id}`} className="surface block p-5 hover:border-lav">
          <div className="text-sm text-mute">{monthName(last.period_id)}</div>
          <div className="font-display text-[32px] font-semibold tabular mt-1">{inr(last.net)}</div>
          <div className="text-sm text-ink-2">take-home, from {inr(last.gross)} gross</div>
        </Link>
      )}
    </Section>
  );
}

function Messages() {
  const { data } = useApi<{ items: Msg[] }>("/api/outbox");
  return (
    <Section title="Notifications" aside="email and calendar">
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No notifications yet.</Empty> : (
        <ul className="surface px-4">
          {data.items.slice(0, 5).map((m) => (
            <li key={m.id} className="row items-start">
              <span className={`mt-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${m.channel === "calendar" ? "bg-amber-soft text-amber" : "bg-lav-soft text-lav-deep"}`}>{m.channel === "calendar" ? "Calendar" : "Email"}</span>
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">{m.subject}</div>
                <div className="text-sm text-mute truncate">{m.body}</div>
              </div>
              <span className="text-[12px] text-mute shrink-0">{relTime(m.created_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Onboarding({ user }: { user: DemoUser }) {
  const { data } = useApi<{ items: Task[] }>(`/api/employees/${user.id}/tasks`);
  const tasks = data?.items.filter((t) => t.kind === "onboarding") ?? [];
  if (!tasks.length) return null;
  return (
    <Section title="Your onboarding" aside={`${tasks.filter((t) => t.done_at).length} of ${tasks.length} done`}>
      <ul className="surface px-4">
        {tasks.map((t) => (
          <li key={t.id} className="row">
            <span className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${t.done_at ? "bg-mint border-mint text-white" : "border-line"}`} aria-hidden>{t.done_at ? "✓" : ""}</span>
            <span className={`flex-1 ${t.done_at ? "text-mute line-through" : ""}`}>{t.title}</span>
            <span className="text-sm text-mute">{t.owner_role === "employee" ? "You" : t.owner_role === "manager" ? "Your manager" : t.owner_role === "hr" ? "HR" : t.owner_role === "payroll" ? "Payroll" : "IT admin"}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function NewJoiners() {
  const { data } = useApi<{ items: { id: string; name: string; title: string; hired_on: string; department: string }[] }>("/api/employees?status=onboarding");
  return (
    <Section title="Joining soon" aside={<Link className="text-lav-deep font-medium" href="/people/new">Add a new hire</Link>}>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No one is onboarding.</Empty> : (
        <ul className="surface px-4">
          {data.items.map((e) => (
            <li key={e.id}>
              <Link href={`/people/${e.id}`} className="row hover:bg-wash -mx-4 px-4">
                <Avatar id={e.id} name={e.name} />
                <div className="flex-1"><div className="font-medium">{e.name}</div><div className="text-sm text-mute">{e.title}, {e.department}</div></div>
                <span className="text-sm text-ink-2">Starts {longDate(e.hired_on)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function PayrollSummary() {
  const { data } = useApi<{ items: Run[] }>("/api/payroll/runs");
  return (
    <Section title="Payroll" aside={<Link className="text-lav-deep font-medium" href="/payroll">Open payroll</Link>}>
      {!data ? <Loading /> : (
        <ul className="surface px-4">
          {data.items.map((r) => (
            <li key={r.period_id} className="row">
              <span className="flex-1 font-medium">{monthName(r.period_id)}</span>
              {r.id ? <span className="tabular text-ink-2">{inr(r.net)} to {r.employees} people</span> : <span className="text-mute text-sm">Not run yet</span>}
              {r.status && <Badge status={r.status} />}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function AuditPreview() {
  const { data } = useApi<{ items: { id: number; actor_name: string; action: string; entity: string; entity_id: string; at: string }[]; total: number }>("/api/audit?limit=6");
  return (
    <Section title="Recent activity" aside={<Link className="text-lav-deep font-medium" href="/audit">Audit log</Link>}>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No activity recorded yet.</Empty> : (
        <ul className="surface px-4">
          {data.items.map((a) => (
            <li key={a.id} className="row text-sm">
              <span className="font-medium">{a.actor_name ?? "System"}</span>
              <span className="text-ink-2 flex-1">{a.action.replace(/\./g, " ")} on {a.entity} {a.entity_id}</span>
              <span className="text-mute">{relTime(a.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function TeamToday() {
  const today = new Date().toISOString().slice(0, 10);
  const { data } = useApi<{ items: { employee_id: string; name: string; present_days: number; absent_days: number; missing_out_days: number; overtime_hours: number }[] }>(`/api/attendance/team?from=${today.slice(0, 8)}01&to=${today}`);
  const issues = data?.items.filter((i) => i.absent_days || i.missing_out_days) ?? [];
  return (
    <Section title="Your team this month" aside={<Link className="text-lav-deep font-medium" href="/attendance?tab=team">Team attendance</Link>}>
      {!data ? <Loading /> : (
        <div className="surface p-5">
          <div className="grid grid-cols-3 gap-4">
            <Figure value={data.items.length} label="people" />
            <Figure value={issues.length} label="with gaps to check" tone={issues.length ? "text-coral-deep" : "text-ink"} />
            <Figure value={`${Math.round(data.items.reduce((s, i) => s + i.overtime_hours, 0))}h`} label="overtime" />
          </div>
          {issues.length > 0 && (
            <p className="text-sm text-ink-2 mt-4">
              {issues.map((i) => `${i.name} (${[i.absent_days && `${i.absent_days} absent`, i.missing_out_days && `${i.missing_out_days} missing clock-out`].filter(Boolean).join(", ")})`).join("; ")}
            </p>
          )}
        </div>
      )}
    </Section>
  );
}

export default function Home() {
  const user = useCurrentUser();
  if (!user) return null;
  const approver = user.role !== "employee" && user.role !== "payroll";
  return (
    <div className="page space-y-9">
      <TodayPanel user={user} />
      {approver && (
        <Section title="Waiting for you" aside={user.role === "hr" ? "final leave approvals and corrections" : "from your team"}>
          <Approvals />
        </Section>
      )}
      <div className="grid md:grid-cols-2 gap-9">
        {user.role === "payroll" && <div className="md:col-span-2"><PayrollSummary /></div>}
        {(user.role === "manager" || user.role === "admin") && <div className="md:col-span-2"><TeamToday /></div>}
        <Onboarding user={user} />
        <MyLeave />
        <LatestPay />
        {user.role === "hr" && <NewJoiners />}
        <Messages />
        {user.role === "admin" && <AuditPreview />}
      </div>
    </div>
  );
}
