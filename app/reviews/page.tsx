"use client";
import { useState } from "react";
import { Avatar, Badge, Empty, ErrorBox, Loading, Notice, PageHead } from "@/components/ui";
import { post, useApi, useCurrentUser, type DemoUser } from "@/lib/client";

type Review = {
  id: number; employee_id: string; name: string; title: string; manager_id: string | null; cycle: string; status: string;
  self_rating: number | null; self_notes: string | null; manager_rating: number | null; manager_notes: string | null; final_rating: number | null;
};

function Stars({ value, onChange, label }: { value: number; onChange?: (n: number) => void; label: string }) {
  return (
    <div role={onChange ? "radiogroup" : undefined} aria-label={label} className="flex gap-1">
      {[1, 2, 3, 4, 5].map((n) =>
        onChange ? (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} of 5`} onClick={() => onChange(n)}
            className={`w-9 h-9 rounded-full text-sm font-semibold border ${n <= value ? "bg-lav text-white border-lav" : "border-line text-mute hover:border-lav"}`}>
            {n}
          </button>
        ) : (
          <span key={n} aria-hidden className={`w-2.5 h-2.5 rounded-full ${n <= value ? "bg-lav" : "bg-lav-soft"}`} />
        ),
      )}
      {!onChange && <span className="sr-only">{value} of 5</span>}
    </div>
  );
}

function ActForm({ review, step, onDone }: { review: Review; step: "self" | "manager" | "close"; onDone: () => void }) {
  const [rating, setRating] = useState(step === "close" ? review.manager_rating ?? 3 : 0);
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-4 space-y-3 border-t border-line pt-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        try {
          await post(`/api/reviews/${review.id}/${step}`, step === "close" ? { final_rating: rating } : { rating, notes });
          onDone();
        } catch (x) {
          setErr((x as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div>
        <span className="label">{step === "close" ? "Final rating" : step === "self" ? "How did your half-year go?" : `Your rating for ${review.name.split(" ")[0]}`}</span>
        <Stars value={rating} onChange={setRating} label="Rating" />
      </div>
      {step !== "close" && (
        <div>
          <label className="label" htmlFor={`n-${review.id}`}>{step === "self" ? "What you achieved" : "Feedback"}</label>
          <textarea id={`n-${review.id}`} className="field" rows={3} minLength={5} required value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      )}
      <div className="flex items-center gap-3">
        <button className="btn-primary btn-sm" disabled={busy || !rating}>
          {step === "self" ? "Submit self review" : step === "manager" ? "Send to HR" : "Close review"}
        </button>
        {err && <Notice kind="error">{err}</Notice>}
      </div>
    </form>
  );
}

function nextStep(r: Review, user: DemoUser): "self" | "manager" | "close" | null {
  if (r.status === "self" && r.employee_id === user.id) return "self";
  if (r.status === "manager" && r.employee_id !== user.id && (user.role === "manager" || user.role === "admin")) return "manager";
  if (r.status === "hr" && user.role === "hr" && r.employee_id !== user.id) return "close";
  return null;
}

export default function Reviews() {
  const user = useCurrentUser();
  const { data, error, reload } = useApi<{ items: Review[] }>("/api/reviews");
  const [cycle, setCycle] = useState("2027-H1");
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  if (!user) return null;
  const items = data?.items ?? [];
  const mine = items.filter((r) => r.employee_id === user.id);
  const others = items.filter((r) => r.employee_id !== user.id);

  const card = (r: Review) => {
    const step = nextStep(r, user);
    return (
      <li key={r.id} className={`surface p-5 ${step ? "border-lav/50" : ""}`}>
        <div className="flex flex-wrap items-center gap-3">
          <Avatar id={r.employee_id} name={r.name} />
          <div className="flex-1 min-w-[160px]">
            <div className="font-semibold">{r.name}</div>
            <div className="text-sm text-mute">{r.title}, {r.cycle}</div>
          </div>
          <Badge status={r.status} />
        </div>
        {(r.self_rating || r.manager_rating || r.final_rating) && (
          <div className="grid sm:grid-cols-3 gap-4 mt-4 text-sm">
            {r.self_rating && <div><div className="text-mute mb-1">Self</div><Stars value={r.self_rating} label="Self rating" />{r.self_notes && <p className="text-ink-2 mt-1.5">{r.self_notes}</p>}</div>}
            {r.manager_rating && <div><div className="text-mute mb-1">Manager</div><Stars value={r.manager_rating} label="Manager rating" />{r.manager_notes && <p className="text-ink-2 mt-1.5">{r.manager_notes}</p>}</div>}
            {r.final_rating && <div><div className="text-mute mb-1">Final</div><Stars value={r.final_rating} label="Final rating" /></div>}
          </div>
        )}
        {step && <ActForm review={r} step={step} onDone={reload} />}
      </li>
    );
  };

  return (
    <div className="page space-y-8">
      <PageHead
        title="Performance reviews"
        sub="Each review goes from you, to your manager, to HR."
        actions={user.role === "hr" && (
          <form className="flex gap-2" onSubmit={async (e) => {
            e.preventDefault();
            try {
              const r = await post<{ created: number }>("/api/reviews", { cycle });
              setMsg({ kind: "ok", text: r.created ? `Started ${cycle} for ${r.created} people.` : `${cycle} is already running for everyone.` });
              reload();
            } catch (x) {
              setMsg({ kind: "error", text: (x as Error).message });
            }
          }}>
            <label htmlFor="cycle" className="sr-only">Cycle</label>
            <input id="cycle" className="field w-28" value={cycle} onChange={(e) => setCycle(e.target.value)} />
            <button className="btn-primary">Start cycle</button>
          </form>
        )}
      />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {error && <ErrorBox message={error} retry={reload} />}
      {!data && !error && <Loading />}
      {data && (
        <>
          <section>
            <h2 className="text-[19px] mb-3">Your reviews</h2>
            {mine.length ? <ul className="space-y-3">{mine.map(card)}</ul> : <Empty>No review cycle for you yet.</Empty>}
          </section>
          {others.length > 0 && (
            <section>
              <h2 className="text-[19px] mb-3">{user.role === "hr" ? "Everyone" : "Your team"}</h2>
              <ul className="space-y-3">{[...others].sort((a, b) => Number(!!nextStep(b, user)) - Number(!!nextStep(a, user))).map(card)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
