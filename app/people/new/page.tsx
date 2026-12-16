"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Notice, PageHead } from "@/components/ui";
import { post, useApi } from "@/lib/client";

type Opt = { id: string; name: string };

export default function NewHire() {
  const router = useRouter();
  const org = useApi<{ departments: Opt[] }>("/api/org");
  const managers = useApi<{ items: (Opt & { role: string })[] }>("/api/employees?limit=100");
  const [f, setF] = useState({ name: "", email: "", id: "", title: "", department_id: "eng", manager_id: "anita", hired_on: "", base_monthly: "", tz: "Asia/Kolkata" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [idEdited, setIdEdited] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const v = e.target.value;
    if (k === "id") setIdEdited(true);
    setF((old) => ({ ...old, [k]: v, ...(k === "name" && !idEdited ? { id: v.trim().toLowerCase().split(/\s+/).join("-").replace(/[^a-z0-9-]/g, "") } : {}) }));
  };
  return (
    <div className="page max-w-[760px]">
      <PageHead title="Add a new hire" sub="Creates their record with salary, shift, leave for the rest of the year and an onboarding checklist. They get a welcome email and their manager a calendar note." />
      <form
        className="surface p-6 grid sm:grid-cols-2 gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            await post("/api/employees", f);
            router.push(`/people/${f.id}`);
          } catch (x) {
            setErr((x as Error).message);
            setBusy(false);
          }
        }}
      >
        <div><label className="label" htmlFor="f-name">Full name</label><input id="f-name" required className="field" value={f.name} onChange={set("name")} /></div>
        <div><label className="label" htmlFor="f-id">Username</label><input id="f-id" required className="field" value={f.id} onChange={set("id")} /></div>
        <div><label className="label" htmlFor="f-email">Work email</label><input id="f-email" type="email" required className="field" value={f.email} onChange={set("email")} /></div>
        <div><label className="label" htmlFor="f-title">Job title</label><input id="f-title" required className="field" value={f.title} onChange={set("title")} /></div>
        <div><label className="label" htmlFor="f-dept">Department</label>
          <select id="f-dept" className="field" value={f.department_id} onChange={set("department_id")}>{org.data?.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
        <div><label className="label" htmlFor="f-mgr">Manager</label>
          <select id="f-mgr" className="field" value={f.manager_id} onChange={set("manager_id")}>{managers.data?.items.filter((m) => m.role !== "employee").map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
        <div><label className="label" htmlFor="f-start">First day</label><input id="f-start" type="date" required className="field" value={f.hired_on} onChange={set("hired_on")} /></div>
        <div><label className="label" htmlFor="f-pay">Monthly salary (INR)</label><input id="f-pay" inputMode="decimal" required className="field" value={f.base_monthly} onChange={set("base_monthly")} /></div>
        <div><label className="label" htmlFor="f-tz">Time zone</label>
          <select id="f-tz" className="field" value={f.tz} onChange={set("tz")}>{["Asia/Kolkata", "Europe/London", "America/New_York", "Asia/Singapore", "UTC"].map((t) => <option key={t}>{t}</option>)}</select></div>
        <div className="sm:col-span-2 flex items-center gap-3 flex-wrap">
          <button className="btn-primary" disabled={busy}>Add new hire</button>
          {err && <Notice kind="error">{err}</Notice>}
        </div>
      </form>
    </div>
  );
}
