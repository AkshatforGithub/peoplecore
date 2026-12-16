"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getUserId, longDate, post } from "@/lib/client";

type Source = { tag: string; label: string; href: string };
type Draft = { id: number; leave_type: string; start_date: string; end_date: string; days: number };
type Turn = {
  role: "user" | "assistant";
  text: string;
  requestId?: string;
  mode?: string;
  sources?: Source[];
  draft?: Draft;
  draftState?: "approved" | "discarded" | string;
  feedback?: "up" | "down";
  error?: string;
  streaming?: boolean;
};

const SUGGESTIONS = ["How many annual leave days do I have left?", "What was my net pay last month?", "What is the overtime policy?", "Book annual leave from 2026-12-21 to 2026-12-22"];

export default function Assistant({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [turns]);
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const patchLast = (fn: (t: Turn) => Turn) => setTurns((ts) => ts.map((t, i) => (i === ts.length - 1 ? fn(t) : t)));

  async function ask(question: string) {
    if (!question.trim() || busy) return;
    const history = turns.filter((t) => !t.error).map((t) => ({ role: t.role, content: t.text })).slice(-6);
    setTurns((ts) => [...ts, { role: "user", text: question }, { role: "assistant", text: "", streaming: true }]);
    setQ("");
    setBusy(true);
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json", "x-demo-user": getUserId() },
        body: JSON.stringify({ question, history }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        const msg =
          err?.error?.code === "AI_DISABLED"
            ? "The assistant is turned off right now. Everything it does is also on the Leave, Attendance and Payslips pages."
            : err?.error?.message ?? "The assistant couldn't answer. Try again in a moment.";
        patchLast((t) => ({ ...t, streaming: false, error: msg }));
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === "meta") patchLast((t) => ({ ...t, requestId: ev.request_id, mode: ev.mode, sources: ev.sources }));
          else if (ev.type === "proposal") patchLast((t) => ({ ...t, draft: ev }));
          else if (ev.type === "text") patchLast((t) => ({ ...t, text: t.text + ev.delta }));
        }
      }
      patchLast((t) => ({ ...t, streaming: false }));
    } catch (e) {
      const stopped = (e as Error).name === "AbortError";
      patchLast((t) => ({ ...t, streaming: false, error: stopped ? undefined : "Connection lost. Try again.", text: stopped ? `${t.text}${t.text ? " " : ""}(stopped)` : t.text }));
    } finally {
      setBusy(false);
      abort.current = null;
    }
  }

  async function decide(index: number, draft: Draft, decision: "approve" | "reject") {
    try {
      await post(`/api/assistant/proposals/${draft.id}`, { decision });
      setTurns((ts) => ts.map((t, i) => (i === index ? { ...t, draftState: decision === "approve" ? "approved" : "discarded" } : t)));
    } catch (e) {
      setTurns((ts) => ts.map((t, i) => (i === index ? { ...t, draftState: (e as Error).message } : t)));
    }
  }

  async function rate(index: number, turn: Turn, rating: "up" | "down") {
    let correction: string | undefined;
    if (rating === "down") correction = window.prompt("What should the answer have said? (optional)") ?? undefined;
    await post("/api/assistant/feedback", { request_id: turn.requestId, rating, correction: correction || undefined }).catch(() => {});
    setTurns((ts) => ts.map((t, i) => (i === index ? { ...t, feedback: rating } : t)));
  }

  return (
    <>
      <div className={`fixed inset-0 z-40 bg-ink/20 transition-opacity ${open ? "opacity-100" : "opacity-0 pointer-events-none"}`} onClick={onClose} aria-hidden />
      <aside
        aria-label="HR assistant"
        aria-hidden={!open}
        inert={!open}
        className={`fixed z-50 top-0 right-0 h-full w-full sm:w-[420px] bg-surface shadow-2xl shadow-ink/20 flex flex-col transition-transform duration-200 ${open ? "translate-x-0" : "translate-x-full shadow-none"}`}
      >
        <div className="flex items-center justify-between px-5 h-16 border-b border-line">
          <div>
            <h2 className="text-[18px]">Ask HR</h2>
            <p className="text-[12px] text-mute">Answers from your own records and HR policies</p>
          </div>
          <button className="btn-ghost btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4" aria-live="polite">
          {turns.length === 0 && (
            <div className="space-y-2">
              <p className="text-ink-2 text-sm">Ask about your leave, attendance, pay or HR policies. I can also draft a leave request for you to approve.</p>
              {SUGGESTIONS.map((s) => (
                <button key={s} className="block w-full text-left rounded-lg border border-line px-3 py-2 text-sm hover:border-lav hover:bg-lav-soft/40" onClick={() => ask(s)}>
                  {s}
                </button>
              ))}
            </div>
          )}
          {turns.map((t, i) =>
            t.role === "user" ? (
              <div key={i} className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-lav text-white px-3.5 py-2 text-[14px] w-fit">
                {t.text}
              </div>
            ) : (
              <div key={i} className="max-w-[92%]">
                <div className="rounded-2xl rounded-bl-md bg-wash px-3.5 py-2.5 text-[14px] whitespace-pre-wrap leading-relaxed">
                  {t.text || (t.streaming ? <span className="text-mute animate-pulse">Looking at your records…</span> : null)}
                  {t.error && <span className="text-coral-deep">{t.error}</span>}
                </div>
                {!!t.sources?.length && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5 text-[12px]">
                    <span className="text-mute">Sources:</span>
                    {t.sources.map((s) => (
                      <Link key={s.tag} href={s.href} onClick={onClose} className="rounded-full bg-lav-soft text-lav-deep px-2 py-0.5 hover:underline">
                        [{s.tag}] {s.label}
                      </Link>
                    ))}
                  </div>
                )}
                {t.draft && (
                  <div className="mt-2 rounded-xl border border-lav/40 px-3.5 py-3 text-sm">
                    <div className="font-semibold">Draft: {t.draft.leave_type} leave</div>
                    <div className="text-ink-2">
                      {longDate(t.draft.start_date)} to {longDate(t.draft.end_date)}, {t.draft.days} working day{t.draft.days > 1 ? "s" : ""}
                    </div>
                    {!t.draftState ? (
                      <div className="flex gap-2 mt-2.5">
                        <button className="btn-primary btn-sm" onClick={() => decide(i, t.draft!, "approve")}>
                          Send request
                        </button>
                        <button className="btn-ghost btn-sm" onClick={() => decide(i, t.draft!, "reject")}>
                          Discard
                        </button>
                      </div>
                    ) : (
                      <p className={`mt-2 ${t.draftState === "approved" ? "text-mint" : t.draftState === "discarded" ? "text-mute" : "text-coral-deep"}`}>
                        {t.draftState === "approved" ? "Request sent to your manager." : t.draftState === "discarded" ? "Draft discarded." : t.draftState}
                      </p>
                    )}
                  </div>
                )}
                {!t.streaming && t.requestId && (
                  <div className="mt-1 flex items-center gap-2 text-[12px] text-mute">
                    <span>{t.mode === "model" ? "Written by the AI model" : "Written from your records"}</span>
                    {t.feedback ? (
                      <span>Thanks for the feedback</span>
                    ) : (
                      <>
                        <button aria-label="Helpful" className="hover:text-mint" onClick={() => rate(i, t, "up")}>
                          👍
                        </button>
                        <button aria-label="Not helpful" className="hover:text-coral" onClick={() => rate(i, t, "down")}>
                          👎
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            ),
          )}
          <div ref={end} />
        </div>
        <form
          className="border-t border-line p-3 flex gap-2 items-end"
          onSubmit={(e) => {
            e.preventDefault();
            ask(q);
          }}
        >
          <label htmlFor="ask-input" className="sr-only">
            Your question
          </label>
          <textarea
            id="ask-input"
            ref={input}
            rows={2}
            maxLength={500}
            className="field resize-none"
            placeholder="Ask about leave, pay, attendance…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                ask(q);
              }
            }}
          />
          {busy ? (
            <button type="button" className="btn-ghost" onClick={() => abort.current?.abort()}>
              Stop
            </button>
          ) : (
            <button className="btn-primary" disabled={!q.trim()}>
              Ask
            </button>
          )}
        </form>
      </aside>
    </>
  );
}
