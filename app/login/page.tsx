"use client";
import { useRouter } from "next/navigation";
import { Avatar, ErrorBox, Loading } from "@/components/ui";
import { roleLabel, setCurrentUser, useApi, type DemoUser } from "@/lib/client";

const PITCH: Record<string, string> = {
  employee: "Clock in, book leave, read payslips",
  manager: "Approve leave and corrections for the team",
  hr: "Onboard people, run reviews, final leave approval",
  payroll: "Run, check and finalize monthly payroll",
  admin: "Org structure, audit log and analytics",
};

export default function Login() {
  const router = useRouter();
  const { data, error, reload } = useApi<{ items: (DemoUser & { title: string })[] }>("/api/demo-users");
  const pick = (u: DemoUser) => {
    setCurrentUser(u);
    router.replace("/");
  };
  const featured = data?.items.slice(0, 5) ?? [];
  const others = data?.items.slice(5) ?? [];

  return (
    <main className="min-h-screen grid lg:grid-cols-[1fr_1.1fr]">
      <section className="bg-ink text-white px-8 md:px-14 py-12 flex flex-col justify-between relative overflow-hidden">
        <div className="font-display text-[22px] font-bold flex items-center gap-2">
          <svg width="28" height="28" viewBox="0 0 26 26" aria-hidden>
            <circle cx="9" cy="13" r="7" fill="#8B7BFF" />
            <circle cx="17" cy="13" r="7" fill="#F0705A" fillOpacity=".9" />
          </svg>
          PeopleCore
        </div>
        <div className="my-16 max-w-[30ch] relative z-10">
          <h1 className="text-white text-[42px] md:text-[54px] leading-[1.02]">Your day at work, in one place.</h1>
          <p className="text-white/70 mt-5 text-[17px] max-w-[42ch]">
            Clock in, book leave, see your payslip, and get answers about HR policy. Managers approve, HR onboards, payroll pays.
          </p>
        </div>
        <p className="text-white/60 text-sm relative z-10">Demo with synthetic employees. Pick anyone to sign in as them.</p>
        <div aria-hidden className="absolute -right-24 -bottom-24 w-80 h-80 rounded-full bg-lav/40" />
        <div aria-hidden className="absolute right-20 -bottom-10 w-48 h-48 rounded-full bg-coral/50" />
      </section>
      <section className="px-6 md:px-14 py-12 bg-wash">
        <h2 className="text-[24px]">Sign in as</h2>
        <p className="text-mute mb-6">One person for each role, then everyone else.</p>
        {error && <ErrorBox message={error} retry={reload} />}
        {!data && !error && <Loading />}
        <ul className="space-y-2">
          {featured.map((u) => (
            <li key={u.id}>
              <button onClick={() => pick(u)} className="w-full flex items-center gap-4 rounded-xl bg-surface border border-line px-4 py-3.5 text-left hover:border-lav hover:shadow-md hover:shadow-lav/10 transition">
                <Avatar id={u.id} name={u.name} size={44} />
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold">{u.name}</span>
                  <span className="block text-sm text-mute truncate">{PITCH[u.role]}</span>
                </span>
                <span className="rounded-full bg-lav-soft text-lav-deep text-[12px] font-semibold px-2.5 py-1">{roleLabel[u.role]}</span>
              </button>
            </li>
          ))}
        </ul>
        {others.length > 0 && (
          <>
            <h3 className="text-[16px] mt-8 mb-3">Everyone else</h3>
            <div className="flex flex-wrap gap-2">
              {others.map((u) => (
                <button key={u.id} onClick={() => pick(u)} className="flex items-center gap-2 rounded-full bg-surface border border-line pl-1 pr-3 py-1 hover:border-lav text-sm">
                  <Avatar id={u.id} name={u.name} size={26} />
                  {u.name}
                  <span className="text-mute">{u.title}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </section>
    </main>
  );
}
