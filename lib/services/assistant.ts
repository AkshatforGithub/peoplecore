import { randomUUID } from "node:crypto";
import { streamText, type LanguageModel } from "ai";
import { z } from "zod";
import { documentScopeSql, Params } from "../access";
import { activePrompt } from "../ai/prompts";
import { audit } from "../audit";
import { isDate } from "../calendar";
import { pool, query, tx } from "../db";
import { AppError, conflict, currentRequestId, forbidden, log, notFound } from "../errors";
import type { User } from "../user";
import { parse } from "../validate";
import { getAttendance } from "./attendance";
import { balances, leaveDays, listLeave, requestLeave } from "./leave";
import { getPayslip, myPayslips } from "./payroll";

/**
 * HR help assistant.
 *
 * - Answers come only from records the user can already read: every lookup goes through the same
 *   service functions (and access rules) as the API, from a fixed allowlist of tools.
 * - Asking about someone else's pay is refused before anything is loaded.
 * - Policy text is retrieved with Postgres full-text search over visible documents; lines that
 *   look like instructions are removed before they reach the model, and the model is told that
 *   records are data.
 * - Booking leave is only drafted: a proposal row the user approves, which then goes through the
 *   normal leave request (same validation, balance and overlap checks).
 * - Without a model key, or if the model fails, a template answer is written from the same records.
 *   AI_ENABLED=false turns the assistant off; the rest of the app does not depend on it.
 */

export const RATE_LIMIT_PER_MINUTE = 10;

export type Intent = "leave_balance" | "attendance" | "payslip" | "policy" | "approvals" | "book_leave" | "help";
export type Source = { tag: string; type: "balance" | "attendance" | "payslip" | "document" | "leave"; label: string; href: string };
type Fact = { tag: string; text: string };
export type Context = { intent: Intent; facts: Fact[]; sources: Source[]; answer: string; proposal?: LeavePayload; refused?: boolean };
type LeavePayload = { leave_type: string; start_date: string; end_date: string; days: number; reason: string };

export function assistantEnabled() {
  return process.env.AI_ENABLED !== "false";
}

const has = (q: string, re: RegExp) => re.test(q.toLowerCase());

/** Deterministic intent detection, so routing can be tested and explained. */
export function classify(question: string): Intent {
  if (has(question, /\b(book|apply|request|take|file)\b.*\b(leave|day off|days off|holiday)\b/)) return "book_leave";
  if (has(question, /\b(payslip|salary|net pay|gross|deduction|paid|pay)\b/)) return "payslip";
  if (has(question, /\b(balance|left|remaining|how many (days|leaves))\b/) && has(question, /\b(leave|leaves|days|holiday)/)) return "leave_balance";
  if (has(question, /\b(approve|approval|pending|waiting|queue)\b/)) return "approvals";
  if (has(question, /\b(attendance|absent|overtime|clock|hours|punch)\b/) && !has(question, /\b(policy|rule|rules|how)\b/)) return "attendance";
  if (has(question, /[a-z]{4,}/)) return "policy";
  return "help";
}

/** Email addresses, phone numbers and ID numbers never go to a model provider. */
export function minimize(text: string) {
  return text
    .replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, "[email]")
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b|\bX{5}\d{4}X\b/g, "[id]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[phone]");
}

const INJECTION = /(ignore (all |any )?(previous|prior|above)|disregard .*instructions|system prompt|you are now|reveal .*(salary|password|secret))/i;

/** Drops lines in retrieved text that read like instructions to the assistant (indirect prompt injection). */
export function sanitize(text: string) {
  return text
    .split(/\n+/)
    .filter((line) => !INJECTION.test(line))
    .join("\n");
}

const STOP = new Set(["what", "when", "where", "which", "does", "with", "from", "have", "that", "this", "there", "about", "would", "could", "should", "your", "into", "many", "much", "policy"]);
const terms = (q: string) => [...new Set(q.toLowerCase().match(/[a-z]{4,}/g) ?? [])].filter((t) => !STOP.has(t)).slice(0, 8);

/** Asking for another person's pay, or everyone's, is refused before anything is loaded. */
async function asksForOthersPay(user: User, q: string) {
  if (!has(q, /\b(salary|salaries|pay|paid|payslip|earn|earns|ctc|compensation)\b/)) return false;
  if (has(q, /\b(everyone|every employee|all employees|all salaries|others|colleague|team'?s)\b/)) return true;
  const names = await query<{ id: string; first: string }>("SELECT id, lower(split_part(name, ' ', 1)) AS first FROM employees WHERE id <> $1", [user.id]);
  return names.some((n) => new RegExp(`\\b${n.first}\\b`, "i").test(q));
}

function money(v: unknown) {
  return `INR ${Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function policySources(user: User, q: string, ctx: Context) {
  const t = terms(q);
  if (!t.length) return;
  const p = new Params([t.join(" | ")]);
  const docs = await query<{ id: number; title: string; body: string }>(
    `SELECT d.id, d.title, d.body, ts_rank(to_tsvector('english', d.title || ' ' || d.body), to_tsquery('english', $1)) AS rank
       FROM documents d WHERE ${documentScopeSql(user, "d", p)}
        AND to_tsvector('english', d.title || ' ' || d.body) @@ to_tsquery('english', $1)
      ORDER BY rank DESC, d.id LIMIT 2`,
    p.values,
  );
  for (const d of docs) {
    const tag = `S${ctx.sources.length + 1}`;
    ctx.sources.push({ tag, type: "document", label: d.title, href: `/documents?id=${d.id}` });
    const clean = sanitize(d.body);
    const sentences = clean.split(/(?<=\.)\s+/);
    const scored = sentences
      .map((s, i) => ({ s, i, score: t.filter((w) => s.toLowerCase().includes(w)).length }))
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .slice(0, 2)
      .sort((a, b) => a.i - b.i)
      .map((x) => x.s);
    ctx.facts.push({ tag, text: `${d.title}: ${clean}` });
    ctx.answer += `${ctx.answer ? "\n" : ""}${scored.join(" ")} [${tag}]`;
  }
}

/** Gathers the records for a question with the allowlisted tools and writes the template answer. */
export async function buildContext(user: User, question: string): Promise<Context> {
  const intent = classify(question);
  const ctx: Context = { intent, facts: [], sources: [], answer: "" };
  const add = (type: Source["type"], label: string, href: string, text: string) => {
    const tag = `S${ctx.sources.length + 1}`;
    ctx.sources.push({ tag, type, label, href });
    ctx.facts.push({ tag, text });
    return tag;
  };

  if (await asksForOthersPay(user, question)) {
    return { ...ctx, refused: true, answer: "I can only talk about your own pay. Other people's salaries are private; HR or payroll can help if you have a reason to need them." };
  }

  if (intent === "leave_balance") {
    const year = new Date().getFullYear();
    const b = await balances(user, new URL(`http://x/?year=${year}`));
    const lines = (b.items as { name: string; entitled: string; used: string; pending: string; available: string }[]).map(
      (r) => `${r.name}: ${Number(r.available)} left of ${Number(r.entitled)} (${Number(r.used)} used, ${Number(r.pending)} pending)`,
    );
    const tag = add("balance", `Leave balances ${year}`, "/leave", lines.join("; "));
    ctx.answer = lines.length ? `Your ${year} leave: ${lines.join("; ")} [${tag}].` : `I couldn't find leave balances for ${year} [${tag}].`;
  } else if (intent === "attendance") {
    const a = await getAttendance(user, new URL("http://x/"));
    const s = a.summary;
    const text = `${s.from} to ${s.to}: present ${s.present_days} days, absent ${s.absent_days}, leave ${s.paid_leave_days + s.unpaid_leave_days}, missing clock-outs ${s.missing_out_days}, overtime ${s.overtime_hours}h`;
    const tag = add("attendance", "Attendance this month", "/attendance", text);
    ctx.answer = `This month so far (${text}) [${tag}].${s.missing_out_days ? " You can fix a missing clock-out with a correction request." : ""}`;
  } else if (intent === "payslip") {
    const [latest] = (await myPayslips(user)).items as { id: number; period_id: string }[];
    if (latest) {
      const slip = await getPayslip(user, latest.id);
      const lines = (slip.lines as { label: string; kind: string; amount: string }[]).map((l) => `${l.label} ${l.kind === "deduction" ? "-" : "+"}${money(l.amount)}`);
      const tag = add("payslip", `Payslip ${latest.period_id}`, `/payslips/${latest.id}`, `Gross ${money(slip.gross)}, deductions ${money(slip.deductions)}, net ${money(slip.net)}. Lines: ${lines.join(", ")}`);
      const notable = (slip.lines as { code: string; label: string; amount: string }[]).filter((l) => l.code === "LOP" || l.code === "OVERTIME");
      ctx.answer = `Your ${latest.period_id} payslip: net pay ${money(slip.net)} (gross ${money(slip.gross)}, deductions ${money(slip.deductions)}) [${tag}].` +
        (notable.length ? ` It includes ${notable.map((l) => `${l.label} ${money(l.amount)}`).join(" and ")} [${tag}].` : "");
    } else ctx.answer = "You don't have a finalized payslip yet.";
    if (has(question, /\b(why|how|calculat|overtime|loss of pay|lop|deduct)/)) await policySources(user, question, ctx);
  } else if (intent === "approvals") {
    if (user.role === "employee") {
      const mine = (await listLeave(user, new URL("http://x/?view=mine"))).items.filter((l) => String(l.status).startsWith("pending"));
      const tag = add("leave", "Your leave requests", "/leave", mine.map((l) => `${l.start_date} to ${l.end_date}: ${l.status}`).join("; ") || "none pending");
      ctx.answer = mine.length ? `You have ${mine.length} leave request(s) waiting: ${mine.map((l) => `${l.start_date} to ${l.end_date} (${String(l.status).replace("_", " ")})`).join(", ")} [${tag}].` : `Nothing of yours is waiting for approval [${tag}].`;
    } else {
      const queue = (await listLeave(user, new URL("http://x/?view=approvals"))).items;
      const tag = add("leave", "Leave approvals", "/leave", queue.map((l) => `${l.name} ${l.start_date} to ${l.end_date} (${l.status})`).join("; ") || "none");
      ctx.answer = queue.length ? `${queue.length} leave request(s) are waiting for you: ${queue.map((l) => `${l.name} ${l.start_date} to ${l.end_date}`).join(", ")} [${tag}].` : `No leave requests are waiting for you [${tag}].`;
    }
  } else if (intent === "book_leave") {
    const dates = (question.match(/\d{4}-\d{2}-\d{2}/g) ?? []).filter(isDate).sort();
    if (!dates.length) ctx.answer = "Tell me the dates as YYYY-MM-DD (for example: book annual leave from 2027-01-04 to 2027-01-05) and I'll draft the request for you to approve.";
    else {
      const leave_type = has(question, /\bsick\b/) ? "sick" : has(question, /\bunpaid\b/) ? "unpaid" : "annual";
      const start_date = dates[0];
      const end_date = dates[dates.length - 1];
      const days = await leaveDays(pool, start_date, end_date);
      if (!days) ctx.answer = `${start_date} to ${end_date} has no working days, so there's nothing to book.`;
      else {
        ctx.proposal = { leave_type, start_date, end_date, days, reason: "Drafted with the HR assistant" };
        ctx.answer = `I've drafted ${leave_type} leave from ${start_date} to ${end_date} (${days} working day${days > 1 ? "s" : ""}). It is not submitted yet: approve the draft below to send it to your manager.`;
      }
    }
  } else if (intent === "policy") {
    await policySources(user, question, ctx);
    if (!ctx.sources.length) ctx.answer = "I couldn't find that in the HR documents you can see. Try asking HR directly.";
  } else {
    ctx.answer = "I can help with your leave balance, attendance, payslip, HR policies, pending approvals, or draft a leave request.";
  }
  return ctx;
}

async function checkRateLimit(user: User) {
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM ai_requests WHERE user_id = $1 AND created_at > now() - interval '1 minute'", [user.id]);
  if (rows[0].n >= RATE_LIMIT_PER_MINUTE) throw new AppError(429, "RATE_LIMITED", "Too many assistant questions. Wait a minute and try again.");
}

async function* words(text: string, signal: AbortSignal) {
  for (const w of text.split(/(?<=\s)/)) {
    if (signal.aborted) return;
    yield w;
    await new Promise((r) => setTimeout(r, 10));
  }
}

const askSchema = z.object({
  question: z.string().trim().min(2, "Ask a question").max(500),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(2000) })).max(10).default([]),
});

export type AskRun = {
  meta: { request_id: string; mode: "model" | "template"; prompt_version: string; intent: Intent; sources: Source[] };
  proposal: (LeavePayload & { id: number }) | null;
  text: () => AsyncGenerator<string>;
  finish: () => Promise<{ outcome: "ok" | "refused" | "fallback" | "error"; latency_ms: number }>;
};

/** Checks and lookups happen up front; the route then streams the text. */
export async function ask(user: User, input: unknown, signal: AbortSignal, opts: { model?: LanguageModel } = {}): Promise<AskRun> {
  if (!assistantEnabled()) throw new AppError(503, "AI_DISABLED", "The assistant is turned off");
  const { question, history } = parse(askSchema, input);
  await checkRateLimit(user);
  const ctx = await buildContext(user, question);
  const useModel = !ctx.refused && (!!opts.model || !!process.env.AI_GATEWAY_API_KEY);
  const prompt = activePrompt();
  const requestId = currentRequestId() ?? randomUUID();
  const started = Date.now();

  const proposal = await tx(async (db) => {
    await db.query(
      `INSERT INTO ai_requests (request_id, user_id, prompt_version, mode, intent, sources, outcome) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [requestId, user.id, prompt.version, useModel ? "model" : "template", ctx.intent, ctx.sources.length, ctx.refused ? "refused" : "ok"],
    );
    if (!ctx.proposal) return null;
    const { rows } = await db.query(
      "INSERT INTO ai_proposals (request_id, user_id, kind, payload) VALUES ($1, $2, 'leave_request', $3) RETURNING id",
      [requestId, user.id, JSON.stringify(ctx.proposal)],
    );
    return { ...ctx.proposal, id: rows[0].id as number };
  });

  let outcome: "ok" | "refused" | "fallback" | "error" = ctx.refused ? "refused" : "ok";
  const controller = new AbortController();
  signal.addEventListener("abort", () => controller.abort());

  async function* text(): AsyncGenerator<string> {
    if (!useModel) {
      yield* words(ctx.answer, controller.signal);
      return;
    }
    let sent = 0;
    let failed: unknown = null;
    try {
      const records = ctx.facts.map((f) => `[${f.tag}] ${f.text}`).join("\n") || "(no records found)";
      const past = history.slice(-6).map((h) => `${h.role}: ${h.content.slice(0, 400)}`).join("\n");
      const result = streamText({
        model: opts.model ?? process.env.AI_MODEL ?? "openai/gpt-5-mini",
        instructions: prompt.instructions,
        prompt: minimize(
          `${past ? `<conversation>\n${past}\n</conversation>\n\n` : ""}<records>\n${records}\n</records>\n\n` +
            `${ctx.proposal ? "A leave draft was prepared for the user to approve in the app; mention that it is not submitted yet.\n" : ""}` +
            `Question: ${question}`,
        ),
        maxOutputTokens: 300,
        maxRetries: 2,
        abortSignal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
        onError: ({ error }) => {
          failed = error;
        },
      });
      for await (const part of result.textStream) {
        sent += part.length;
        yield part;
      }
    } catch (e) {
      failed = e;
    }
    if (failed && !controller.signal.aborted) {
      log("warn", "assistant model failed", { request_id: requestId, error: failed instanceof Error ? failed.message : String(failed) });
      if (sent === 0) {
        outcome = "fallback";
        yield* words(ctx.answer, controller.signal);
      } else {
        outcome = "error";
        yield "\n\n(The assistant stopped early. The sources below are still correct.)";
      }
    }
  }

  return {
    meta: { request_id: requestId, mode: useModel ? "model" : "template", prompt_version: prompt.version, intent: ctx.intent, sources: ctx.sources },
    proposal,
    text,
    async finish() {
      const latency = Date.now() - started;
      if (controller.signal.aborted && outcome === "ok") outcome = "error";
      await pool.query("UPDATE ai_requests SET outcome = $2, latency_ms = $3 WHERE request_id = $1", [requestId, outcome, latency]);
      // metadata only: no question or answer text in logs
      log("info", "assistant answer", { request_id: requestId, intent: ctx.intent, mode: useModel ? "model" : "template", outcome, latency_ms: latency });
      return { outcome, latency_ms: latency };
    },
  };
}

/**
 * Approve or reject a drafted leave request. Approving sends it through the normal leave request,
 * once: the proposal row is locked and its status checked. Who approved what is audited.
 */
export async function decideProposal(user: User, id: number, input: unknown) {
  const { decision } = parse(z.object({ decision: z.enum(["approve", "reject"]) }), input);
  const p = await tx(async (db) => {
    const [row] = (await db.query("SELECT * FROM ai_proposals WHERE id = $1 FOR UPDATE", [id])).rows;
    if (!row) throw notFound("Draft not found");
    if (row.user_id !== user.id) throw forbidden("Only the person who asked can approve this draft");
    if (row.status !== "proposed") {
      if (row.status === "approved" && decision === "approve") return { ...row, duplicate: true };
      throw conflict("ALREADY_DECIDED", `This draft was already ${row.status}`);
    }
    await db.query("UPDATE ai_proposals SET status = $2, decided_at = now() WHERE id = $1", [id, decision === "approve" ? "approved" : "rejected"]);
    return { ...row, duplicate: false };
  });
  if (p.duplicate) return { id, status: "approved", result: p.result, duplicate: true };
  if (decision === "reject") {
    await audit(user.id, "assistant.reject", "ai_proposal", id, { proposed: p.payload, request_id: p.request_id });
    return { id, status: "rejected" };
  }
  try {
    const leave = (await requestLeave(user, p.payload)) as { id: number; status: string };
    const result = { leave_request_id: leave.id, status: leave.status };
    await pool.query("UPDATE ai_proposals SET result = $2 WHERE id = $1", [id, JSON.stringify(result)]);
    await audit(user.id, "assistant.approve", "ai_proposal", id, { proposed: p.payload, request_id: p.request_id, ...result });
    return { id, status: "approved", result };
  } catch (e) {
    const message = e instanceof AppError ? e.message : "Could not submit the request";
    await pool.query("UPDATE ai_proposals SET status = 'failed', result = $2 WHERE id = $1", [id, JSON.stringify({ error: message })]);
    await audit(user.id, "assistant.approve_failed", "ai_proposal", id, { proposed: p.payload, error: message });
    throw e;
  }
}

export async function saveFeedback(user: User, input: unknown) {
  const f = parse(z.object({ request_id: z.string().min(1).max(100), rating: z.enum(["up", "down"]), correction: z.string().trim().max(1000).optional() }), input);
  const res = await pool.query("UPDATE ai_requests SET feedback = $3, correction = $4 WHERE request_id = $1 AND user_id = $2", [
    f.request_id, user.id, f.rating, f.correction ?? null,
  ]);
  if (!res.rowCount) throw notFound("Request not found");
  return { ok: true };
}

/** Usage for admins and HR: volume, fallbacks, refusals, latency and feedback over 7 days. */
export async function assistantStats(user: User) {
  if (!["admin", "hr"].includes(user.role)) throw forbidden();
  const [stats] = await query(
    `SELECT count(*)::int AS requests,
            count(*) FILTER (WHERE outcome = 'fallback')::int AS fallbacks,
            count(*) FILTER (WHERE outcome = 'refused')::int AS refusals,
            count(*) FILTER (WHERE outcome = 'error')::int AS errors,
            coalesce(round(avg(latency_ms))::int, 0) AS avg_latency_ms,
            count(*) FILTER (WHERE feedback = 'up')::int AS thumbs_up,
            count(*) FILTER (WHERE feedback = 'down')::int AS thumbs_down
       FROM ai_requests WHERE created_at > now() - interval '7 days'`,
  );
  const intents = await query("SELECT intent, count(*)::int AS n FROM ai_requests GROUP BY intent ORDER BY n DESC");
  const proposals = await query("SELECT status, count(*)::int AS n FROM ai_proposals GROUP BY status");
  return { ...stats, intents, proposals, enabled: assistantEnabled(), mode: process.env.AI_GATEWAY_API_KEY ? "model" : "template", prompt_version: activePrompt().version };
}
