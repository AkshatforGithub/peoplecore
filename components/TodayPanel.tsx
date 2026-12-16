"use client";
import { useEffect, useState } from "react";
import { clockTime, post, useApi, type DemoUser } from "@/lib/client";
import { Avatar, Notice } from "./ui";

type Clock = { clocked_in: boolean; since: string | null };
type Emp = { tz?: string; status: string; shift?: { name: string; start_time: string; end_time: string; overnight: boolean } | null; balances?: { leave_type: string; name: string; available: string; year: number }[] };

function shiftLength(s: { start_time: string; end_time: string }) {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  let span = m(s.end_time) - m(s.start_time);
  if (span <= 0) span += 1440;
  return span * 60_000;
}

/** The ring around the avatar fills through the shift once you clock in. */
function Ring({ progress, children }: { progress: number; children: React.ReactNode }) {
  const r = 46;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative w-[108px] h-[108px] shrink-0">
      <svg viewBox="0 0 108 108" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="54" cy="54" r={r} fill="none" stroke="#ECE9FE" strokeWidth="7" />
        <circle cx="54" cy="54" r={r} fill="none" stroke="#6E5BEF" strokeWidth="7" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - progress)} className="transition-[stroke-dashoffset] duration-700" />
      </svg>
      <div className="absolute inset-[14px] flex items-center justify-center">{children}</div>
    </div>
  );
}

export default function TodayPanel({ user }: { user: DemoUser }) {
  const clock = useApi<Clock>("/api/attendance/clock");
  const emp = useApi<Emp>(`/api/employees/${user.id}`);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const shift = emp.data?.shift;
  const since = clock.data?.clocked_in && clock.data.since ? new Date(clock.data.since).getTime() : null;
  const progress = since && shift ? Math.min(1, (now - since) / shiftLength(shift)) : 0;
  const worked = since ? Math.max(0, now - since) : 0;
  const hour = new Date(now).getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const annual = emp.data?.balances?.find((b) => b.leave_type === "annual" && b.year === new Date().getFullYear());
  const canClock = emp.data?.status === "active";

  async function punch(kind: "in" | "out") {
    setBusy(true);
    setMsg(null);
    try {
      await post("/api/attendance/clock", { kind });
      setMsg({ kind: "ok", text: kind === "in" ? "Clocked in. Have a good shift." : "Clocked out. See you next time." });
      clock.reload();
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl bg-surface border border-line p-5 md:p-7 flex flex-col md:flex-row md:flex-wrap md:items-center gap-6">
      <div className="flex items-center gap-5 flex-1 min-w-0">
        <Ring progress={progress}>
          <Avatar id={user.id} name={user.name} size={80} />
        </Ring>
        <div className="min-w-0">
          <p className="text-mute text-sm">{new Date(now).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1 className="text-[28px] md:text-[34px] leading-tight">
            {greeting}, {user.name.split(" ")[0]}
          </h1>
          <p className="text-ink-2 mt-1">
            {!emp.data || !clock.data
              ? "Loading your day…"
              : clock.data?.clocked_in
              ? `On shift since ${clockTime(clock.data.since, emp.data?.tz)}, ${Math.floor(worked / 3_600_000)}h ${Math.floor((worked % 3_600_000) / 60_000)}m so far.`
              : shift
                ? `${shift.name}${shift.overnight ? ", ends next morning" : ""}.`
                : emp.data?.status === "onboarding"
                  ? "Welcome aboard. Your onboarding checklist is below."
                  : ""}
          </p>
        </div>
      </div>
      <div className="flex md:flex-col items-center md:items-end gap-4 md:gap-3 shrink-0">
        {canClock &&
          (clock.data?.clocked_in ? (
            <button className="btn-primary h-12 px-6 text-[15px]" disabled={busy} onClick={() => punch("out")}>
              Clock out
            </button>
          ) : (
            <button className="btn-coral h-12 px-6 text-[15px]" disabled={busy || !clock.data} onClick={() => punch("in")}>
              Clock in
            </button>
          ))}
        {annual && (
          <p className="text-sm text-ink-2">
            <span className="font-display font-semibold text-ink text-[18px] tabular">{Number(annual.available)}</span> annual leave days left
          </p>
        )}
      </div>
      {msg && (
        <div className="basis-full">
          <Notice kind={msg.kind}>{msg.text}</Notice>
        </div>
      )}
    </section>
  );
}
