"use client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

export type Role = "employee" | "manager" | "hr" | "payroll" | "admin";
export type DemoUser = { id: string; name: string; role: Role; title?: string };

const USER_KEY = "peoplecore-user";
const EVENT = "demo-user-change";

function read(): string | null {
  return typeof window === "undefined" ? null : localStorage.getItem(USER_KEY);
}

export function getUserId(): string {
  try {
    return (JSON.parse(read() ?? "") as DemoUser).id;
  } catch {
    return "";
  }
}

export function setCurrentUser(user: DemoUser | null) {
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  else localStorage.removeItem(USER_KEY);
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

/** undefined before hydration, null when nobody is signed in. */
export function useCurrentUser(): DemoUser | null | undefined {
  const raw = useSyncExternalStore(subscribe, read, () => undefined as unknown as string | null);
  if (raw === undefined) return undefined;
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DemoUser;
  } catch {
    return null;
  }
}


export function initials(name: string) {
  return name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public requestId?: string) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", "x-demo-user": getUserId(), ...(init.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ApiError(res.status, data?.error?.code ?? "ERROR", data?.error?.message ?? `Request failed (${res.status})`, data?.error?.request_id);
  return data as T;
}

export const post = <T = unknown>(path: string, body?: unknown, method = "POST") =>
  api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

/** Small fetch hook: data, error, loading and reload. */
export function useApi<T>(path: string | null) {
  const [state, setState] = useState<{ key: string | null; data?: T; error?: string }>({ key: null });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    api<T>(path)
      .then((data) => alive && setState({ key: path, data }))
      .catch((e: Error) => alive && setState({ key: path, error: e.message }));
    return () => {
      alive = false;
    };
  }, [path, tick]);
  const fresh = state.key === path;
  return { data: fresh ? state.data : undefined, error: fresh ? state.error : undefined, loading: !!path && !fresh, reload };
}


export function shortDate(v: string | null | undefined) {
  if (!v) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date(v);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function relTime(v: string | null | undefined) {
  if (!v) return "";
  const ms = new Date(v).getTime() - Date.now();
  const days = Math.round(ms / 86_400_000);
  if (Math.abs(ms) < 3_600_000 * 20) {
    const h = Math.round(ms / 3_600_000);
    if (h === 0) {
      const m = Math.round(ms / 60_000);
      if (m === 0) return "just now";
      return m > 0 ? `in ${m} min` : `${-m} min ago`;
    }
    return h > 0 ? `in ${h} h` : `${-h} h ago`;
  }
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

export const isOverdue = (due: string | null | undefined, done?: string | null) => !!due && !done && new Date(due).getTime() < Date.now();

export function newKey() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const roleLabel: Record<Role, string> = {
  employee: "Employee",
  manager: "Manager",
  hr: "HR",
  payroll: "Payroll",
  admin: "Admin",
};

/** INR with Indian digit grouping. */
export function inr(v: string | number | null | undefined) {
  if (v == null || v === "") return "—";
  return `₹${Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function longDate(v: string | null | undefined) {
  if (!v) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date(v);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

export function clockTime(v: string | null | undefined, tz?: string) {
  if (!v) return "";
  return new Date(v).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz });
}

export function monthName(period: string) {
  return new Date(`${period}-15T12:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}

/** Stable soft colour per person for initials avatars. */
const AVATAR = ["#ECE9FE", "#FFE3DC", "#DDF3EA", "#FDF0D5", "#E2EEFC", "#F6E3F4"];
export function avatarTone(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR[h % AVATAR.length];
}

export const statusText: Record<string, string> = {
  pending_manager: "Waiting for manager",
  pending_hr: "Waiting for HR",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  pending: "Pending",
  draft: "Draft",
  finalized: "Finalized",
  onboarding: "Onboarding",
  active: "Active",
  exited: "Left",
  self: "Self review due",
  manager: "Manager review due",
  hr: "With HR",
  closed: "Closed",
};
