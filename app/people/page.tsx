"use client";
import Link from "next/link";
import { useState } from "react";
import { Avatar, Badge, Empty, ErrorBox, Loading, PageHead } from "@/components/ui";
import { useApi, useCurrentUser } from "@/lib/client";

type Person = { id: string; name: string; title: string; department: string; department_id: string; manager_name: string | null; status: string };

export default function People() {
  const user = useCurrentUser();
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");
  const [status, setStatus] = useState("");
  const qs = new URLSearchParams({ limit: "100", ...(q && { q }), ...(dept && { department: dept }), ...(status && { status }) });
  const { data, error, reload } = useApi<{ items: Person[]; total: number }>(`/api/employees?${qs}`);
  const org = useApi<{ departments: { id: string; name: string; headcount: number }[] }>("/api/org");
  if (!user) return null;
  return (
    <div className="page">
      <PageHead
        title="People"
        sub="Everyone can see names, roles and teams. Pay and private records follow access rules."
        actions={user.role === "hr" && <Link href="/people/new" className="btn-primary">Add a new hire</Link>}
      />
      <div className="flex flex-wrap gap-3 mb-5">
        <label className="sr-only" htmlFor="p-q">Search</label>
        <input id="p-q" className="field max-w-[280px]" placeholder="Search by name or title" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="sr-only" htmlFor="p-dept">Department</label>
        <select id="p-dept" className="field max-w-[200px]" value={dept} onChange={(e) => setDept(e.target.value)}>
          <option value="">All departments</option>
          {org.data?.departments.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.headcount})</option>)}
        </select>
        <label className="sr-only" htmlFor="p-status">Status</label>
        <select id="p-status" className="field max-w-[180px]" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Current staff</option>
          <option value="onboarding">Onboarding</option>
          <option value="exited">Left</option>
          <option value="all">Everyone</option>
        </select>
      </div>
      {error && <ErrorBox message={error} retry={reload} />}
      {!data && !error && <Loading />}
      {data && (data.items.length === 0 ? <Empty>No one matches. Try a different name or clear the filters.</Empty> : (
        <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {data.items.map((p) => (
            <li key={p.id}>
              <Link href={`/people/${p.id}`} className="surface flex items-center gap-3 p-4 hover:border-lav h-full">
                <Avatar id={p.id} name={p.name} size={44} />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold truncate">{p.name}</div>
                  <div className="text-sm text-ink-2 truncate">{p.title}</div>
                  <div className="text-[12px] text-mute truncate">{p.department}{p.manager_name && `, reports to ${p.manager_name}`}</div>
                </div>
                {p.status !== "active" && <Badge status={p.status} />}
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}
