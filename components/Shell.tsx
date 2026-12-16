"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { roleLabel, setCurrentUser, useCurrentUser, type Role } from "@/lib/client";
import Assistant from "./Assistant";
import { Avatar } from "./ui";

const NAV: { href: string; label: string; roles?: Role[] }[] = [
  { href: "/", label: "Home" },
  { href: "/attendance", label: "Attendance" },
  { href: "/leave", label: "Leave" },
  { href: "/payroll", label: "Payroll", roles: ["payroll", "hr"] },
  { href: "/payslips", label: "Payslips" },
  { href: "/reviews", label: "Reviews" },
  { href: "/people", label: "People" },
  { href: "/org", label: "Org chart" },
  { href: "/documents", label: "Documents" },
  { href: "/analytics", label: "Analytics", roles: ["manager", "hr", "admin"] },
  { href: "/audit", label: "Audit log", roles: ["hr", "admin"] },
];

export default function Shell({ children }: { children: ReactNode }) {
  const user = useCurrentUser();
  const path = usePathname();
  const router = useRouter();
  const [askOpen, setAskOpen] = useState(false);
  const onLogin = path === "/login";

  useEffect(() => {
    if (user === null && !onLogin) router.replace("/login");
  }, [user, onLogin, router]);

  if (onLogin) return <>{children}</>;
  if (!user) return null;

  const items = NAV.filter((n) => !n.roles || n.roles.includes(user.role));
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-surface border-b border-line sticky top-0 z-30">
        <div className="mx-auto max-w-[1100px] px-4 md:px-8 flex items-center gap-4 h-16">
          <Link href="/" className="font-display text-[21px] font-bold text-ink flex items-center gap-2">
            <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden>
              <circle cx="9" cy="13" r="7" fill="#6E5BEF" />
              <circle cx="17" cy="13" r="7" fill="#F0705A" fillOpacity=".85" />
            </svg>
            PeopleCore
          </Link>
          <div className="ml-auto flex items-center gap-3">
            <button className="btn-soft btn-sm hidden sm:inline-flex" onClick={() => setAskOpen(true)}>
              Ask HR
            </button>
            <div className="flex items-center gap-2.5">
              <Avatar id={user.id} name={user.name} size={34} />
              <div className="leading-tight hidden sm:block">
                <div className="text-[14px] font-semibold">{user.name}</div>
                <div className="text-[12px] text-mute">{roleLabel[user.role]}</div>
              </div>
            </div>
            <button
              className="btn-ghost btn-sm"
              onClick={() => {
                setCurrentUser(null);
                router.replace("/login");
              }}
            >
              Switch user
            </button>
          </div>
        </div>
        <nav aria-label="Main" className="mx-auto max-w-[1100px] px-4 md:px-8 flex gap-1 overflow-x-auto pb-3 -mt-1">
          {items.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active(n.href) ? "page" : undefined}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-[14px] font-medium transition-colors ${
                active(n.href) ? "bg-ink text-white" : "text-ink-2 hover:bg-lav-soft"
              }`}
            >
              {n.label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="flex-1 pb-20 md:pb-0">{children}</main>
      <button
        className="sm:hidden fixed bottom-4 right-4 z-30 btn-primary shadow-lg shadow-lav/30"
        onClick={() => setAskOpen(true)}
      >
        Ask HR
      </button>
      <Assistant open={askOpen} onClose={() => setAskOpen(false)} />
    </div>
  );
}
