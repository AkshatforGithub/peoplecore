import type { ReactNode } from "react";
import { avatarTone, initials, statusText } from "@/lib/client";

export function Avatar({ id, name, size = 36 }: { id: string; name: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex items-center justify-center rounded-full font-display font-semibold text-ink shrink-0"
      style={{ width: size, height: size, background: avatarTone(id), fontSize: size * 0.38 }}
    >
      {initials(name)}
    </span>
  );
}

export function PageHead({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 mb-7">
      <div className="min-w-0">
        <h1 className="text-[30px] md:text-[36px] leading-[1.1]">{title}</h1>
        {sub && <p className="text-mute mt-1.5 max-w-[65ch]">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <p className="text-mute py-8 text-center animate-pulse" role="status">
      {label}
    </p>
  );
}

export function ErrorBox({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div role="alert" className="rounded-xl bg-coral-soft text-coral-deep px-4 py-3 flex items-center justify-between gap-4 text-sm">
      <span>{message}</span>
      {retry && (
        <button className="btn-ghost btn-sm text-coral-deep" onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-mute text-sm py-6">{children}</p>;
}

export function Notice({ kind, children }: { kind: "ok" | "error"; children: ReactNode }) {
  return (
    <p role={kind === "error" ? "alert" : "status"} className={`rounded-lg px-3 py-2 text-sm ${kind === "ok" ? "bg-mint-soft text-mint" : "bg-coral-soft text-coral-deep"}`}>
      {children}
    </p>
  );
}

const TONE: Record<string, string> = {
  approved: "bg-mint-soft text-mint",
  finalized: "bg-mint-soft text-mint",
  active: "bg-mint-soft text-mint",
  closed: "bg-mint-soft text-mint",
  present: "bg-mint-soft text-mint",
  rejected: "bg-coral-soft text-coral-deep",
  absent: "bg-coral-soft text-coral-deep",
  missing_out: "bg-coral-soft text-coral-deep",
  exited: "bg-[#eeedf3] text-mute",
  cancelled: "bg-[#eeedf3] text-mute",
};

export function Badge({ status, children }: { status: string; children?: ReactNode }) {
  const tone = TONE[status] ?? "bg-amber-soft text-amber";
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-semibold whitespace-nowrap ${tone}`}>{children ?? statusText[status] ?? status}</span>;
}

export function Section({ title, aside, children, className = "" }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h2 className="text-[19px]">{title}</h2>
        {aside && <div className="text-sm text-mute">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** A quiet figure with its label, for summaries inside a section. */
export function Figure({ value, label, tone = "text-ink" }: { value: ReactNode; label: string; tone?: string }) {
  return (
    <div>
      <div className={`font-display text-[26px] font-semibold leading-none tabular ${tone}`}>{value}</div>
      <div className="text-[13px] text-mute mt-1.5">{label}</div>
    </div>
  );
}
