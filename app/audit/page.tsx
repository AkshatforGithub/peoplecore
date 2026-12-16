"use client";
import { useState } from "react";
import { Empty, ErrorBox, Figure, Loading, PageHead, Section } from "@/components/ui";
import { useApi } from "@/lib/client";

type Entry = { id: number; actor_name: string | null; action: string; entity: string; entity_id: string; detail: Record<string, unknown>; at: string };
type Stats = { requests: number; fallbacks: number; refusals: number; errors: number; avg_latency_ms: number; thumbs_up: number; thumbs_down: number; mode: string; prompt_version: string; enabled: boolean };

export default function Audit() {
  const [action, setAction] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, reload } = useApi<{ items: Entry[]; pages: number; total: number }>(`/api/audit?page=${page}&limit=30${action ? `&action=${action}` : ""}`);
  const stats = useApi<Stats>("/api/assistant/stats");
  return (
    <div className="page space-y-9">
      <PageHead title="Audit log" sub="Every change, every salary or payslip view by someone other than its owner, and every assistant draft that was approved." />
      <div className="flex flex-wrap gap-2">
        {[["", "Everything"], ["salary", "Salary"], ["payslip", "Payslip views"], ["payroll", "Payroll"], ["leave", "Leave"], ["employee", "People"], ["document", "Documents"], ["assistant", "Assistant"]].map(([v, l]) => (
          <button key={v} onClick={() => { setAction(v); setPage(1); }} className={`rounded-full px-3.5 h-8 text-sm font-medium border ${action === v ? "bg-ink text-white border-ink" : "border-line text-ink-2 hover:border-lav"}`}>{l}</button>
        ))}
      </div>
      {error && <ErrorBox message={error} retry={reload} />}
      {!data && !error && <Loading />}
      {data && (data.items.length === 0 ? <Empty>Nothing recorded for this filter yet.</Empty> : (
        <>
          <ul className="surface px-4">
            {data.items.map((e) => (
              <li key={e.id} className="row flex-wrap text-sm">
                <span className="w-40 shrink-0 text-mute tabular">{new Date(e.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                <span className="font-semibold">{e.actor_name ?? "System"}</span>
                <span className="text-ink-2">{e.action}</span>
                <span className="text-mute">{e.entity} {e.entity_id}</span>
                <code className="basis-full sm:basis-auto sm:ml-auto text-[11px] text-mute truncate max-w-full sm:max-w-[320px]">{JSON.stringify(e.detail)}</code>
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-3 text-sm">
            <button className="btn-ghost btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</button>
            <span className="text-mute">Page {page} of {data.pages}, {data.total} entries</span>
            <button className="btn-ghost btn-sm" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Older</button>
          </div>
        </>
      ))}
      {stats.data && (
        <Section title="HR assistant, last 7 days" aside={`${stats.data.enabled ? (stats.data.mode === "model" ? "AI model" : "template answers") : "turned off"}, prompt ${stats.data.prompt_version}`}>
          <div className="surface p-5 grid grid-cols-2 sm:grid-cols-5 gap-5">
            <Figure value={stats.data.requests} label="questions" />
            <Figure value={stats.data.refusals} label="refused" />
            <Figure value={stats.data.fallbacks + stats.data.errors} label="fallbacks or errors" />
            <Figure value={`${stats.data.avg_latency_ms}ms`} label="average time" />
            <Figure value={`${stats.data.thumbs_up}/${stats.data.thumbs_down}`} label="helpful / not" />
          </div>
        </Section>
      )}
    </div>
  );
}
