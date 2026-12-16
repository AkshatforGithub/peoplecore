"use client";
import { useState } from "react";
import { clockTime, longDate, post, shortDate, statusText, useApi, useCurrentUser } from "@/lib/client";
import { Avatar, Empty, ErrorBox, Loading, Notice } from "./ui";

type LeaveRow = { id: number; employee_id: string; name: string; type_name: string; start_date: string; end_date: string; days: string; reason: string; status: string };
type Correction = { id: number; employee_id: string; name: string; tz: string; work_date: string; clock_in: string; clock_out: string; reason: string };

/** Everything waiting on the signed-in person: leave (manager or HR step) and attendance corrections. */
export default function Approvals({ includeCorrections = true }: { includeCorrections?: boolean }) {
  const me = useCurrentUser();
  const leave = useApi<{ items: LeaveRow[] }>("/api/leave?view=approvals");
  const corr = useApi<{ items: Correction[] }>(includeCorrections ? "/api/attendance/corrections" : null);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function act(key: string, path: string, body: unknown, done: string) {
    setBusy(key);
    setMsg(null);
    try {
      await post(path, body);
      setMsg({ kind: "ok", text: done });
      leave.reload();
      corr.reload();
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  if (leave.error) return <ErrorBox message={leave.error} retry={leave.reload} />;
  if (!leave.data || (includeCorrections && !corr.data && !corr.error)) return <Loading />;
  const corrections = corr.data?.items ?? [];
  const total = leave.data.items.length + corrections.length;

  return (
    <div>
      {msg && <div className="mb-3"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
      {total === 0 ? (
        <Empty>Nothing is waiting for you.</Empty>
      ) : (
        <ul className="surface px-4">
          {leave.data.items.map((l) => (
            <li key={`l${l.id}`} className="row flex-wrap">
              <Avatar id={l.employee_id} name={l.name} />
              <div className="flex-1 min-w-[200px]">
                <div className="font-semibold">
                  {l.name} <span className="font-normal text-ink-2">asks for {Number(l.days)} day{Number(l.days) > 1 ? "s" : ""} of {l.type_name.toLowerCase()}</span>
                </div>
                <div className="text-sm text-mute">
                  {longDate(l.start_date)}
                  {l.end_date !== l.start_date && ` to ${longDate(l.end_date)}`}
                  {l.reason && `, "${l.reason}"`}. {statusText[l.status]}.
                </div>
              </div>
              <div className="flex gap-2">
                <button className="btn-primary btn-sm" disabled={!!busy} onClick={() => act(`l${l.id}`, `/api/leave/${l.id}/decide`, { approve: true }, `Approved ${l.name}'s leave.`)}>
                  {l.status === "pending_hr" ? "Approve" : me?.role === "hr" ? "Approve for manager" : "Approve, send to HR"}
                </button>
                <button className="btn-ghost btn-sm" disabled={!!busy} onClick={() => act(`l${l.id}`, `/api/leave/${l.id}/decide`, { approve: false }, `Rejected ${l.name}'s leave.`)}>
                  Reject
                </button>
              </div>
            </li>
          ))}
          {corrections.map((c) => (
            <li key={`c${c.id}`} className="row flex-wrap">
              <Avatar id={c.employee_id} name={c.name} />
              <div className="flex-1 min-w-[200px]">
                <div className="font-semibold">
                  {c.name} <span className="font-normal text-ink-2">wants to fix attendance on {shortDate(c.work_date)}</span>
                </div>
                <div className="text-sm text-mute">
                  {clockTime(c.clock_in, c.tz)} to {clockTime(c.clock_out, c.tz)} their time, &ldquo;{c.reason}&rdquo;
                </div>
              </div>
              <div className="flex gap-2">
                <button className="btn-primary btn-sm" disabled={!!busy} onClick={() => act(`c${c.id}`, `/api/attendance/corrections/${c.id}/decide`, { approve: true }, `Fixed ${c.name}'s attendance.`)}>
                  Approve
                </button>
                <button className="btn-ghost btn-sm" disabled={!!busy} onClick={() => act(`c${c.id}`, `/api/attendance/corrections/${c.id}/decide`, { approve: false }, `Rejected ${c.name}'s correction.`)}>
                  Reject
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
