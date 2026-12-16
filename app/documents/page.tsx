"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Empty, ErrorBox, Loading, Notice, PageHead } from "@/components/ui";
import { longDate, post, useApi, useCurrentUser } from "@/lib/client";

type Doc = { id: number; employee_id: string | null; employee_name: string | null; title: string; kind: string; visibility: string; created_at: string };
type Full = Doc & { body: string };

const WHO: Record<string, string> = { all: "Everyone", employee: "Them, their managers and HR", manager: "Managers and HR", hr: "HR only" };

function Documents() {
  const user = useCurrentUser();
  const params = useSearchParams();
  const [open, setOpen] = useState<number | null>(params.get("id") ? Number(params.get("id")) : null);
  const list = useApi<{ items: Doc[] }>("/api/documents?limit=100");
  const firstPolicy = list.data?.items.find((d) => d.visibility === "all")?.id ?? null;
  const shown = open ?? firstPolicy;
  const doc = useApi<Full>(shown ? `/api/documents/${shown}` : null);
  const [form, setForm] = useState({ title: "", body: "" });
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  if (!user) return null;
  const policies = list.data?.items.filter((d) => d.visibility === "all") ?? [];
  const personal = list.data?.items.filter((d) => d.visibility !== "all") ?? [];

  const item = (d: Doc) => (
    <li key={d.id}>
      <button onClick={() => setOpen(d.id)} className={`w-full text-left row -mx-4 px-4 hover:bg-wash ${shown === d.id ? "bg-lav-soft/50" : ""}`}>
        <span className="flex-1 min-w-0">
          <span className="block font-medium truncate">{d.title}</span>
          <span className="block text-[12px] text-mute">{d.employee_id === user.id ? "Visible to you, your managers and HR" : `${d.employee_name ? `${d.employee_name}, ` : ""}${WHO[d.visibility]}`}</span>
        </span>
      </button>
    </li>
  );

  return (
    <div className="page">
      <PageHead title="Documents" sub="HR policies for everyone, and private files that only the right people can open. Opening someone else's private file is recorded." />
      {list.error && <ErrorBox message={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && (
        <div className="grid md:grid-cols-[320px_1fr] gap-7 items-start">
          <div className="space-y-6">
            <section><h2 className="text-[17px] mb-2">Policies</h2><ul className="surface px-4">{policies.map(item)}</ul></section>
            <section><h2 className="text-[17px] mb-2">{user.role === "employee" ? "Your files" : "Private files"}</h2>{personal.length ? <ul className="surface px-4">{personal.map(item)}</ul> : <Empty>No private files you can open.</Empty>}</section>
          </div>
          <div className="space-y-6">
            {shown ? (
              doc.error ? <ErrorBox message={doc.error} /> : !doc.data ? <Loading /> : (
                <article className="surface p-6">
                  <h2 className="text-[24px]">{doc.data.title}</h2>
                  <p className="text-sm text-mute mt-1 mb-5">Added {longDate(doc.data.created_at)}. Visible to: {WHO[doc.data.visibility].toLowerCase()}.</p>
                  <div className="whitespace-pre-wrap leading-relaxed max-w-[68ch]">{doc.data.body}</div>
                </article>
              )
            ) : <Empty>Pick a document to read it.</Empty>}
            <form className="surface p-5 space-y-3" onSubmit={async (e) => {
              e.preventDefault();
              setMsg(null);
              try {
                await post("/api/documents", { employee_id: user.id, kind: "other", visibility: "employee", ...form });
                setMsg({ kind: "ok", text: "Added to your file. Your managers and HR can see it." });
                setForm({ title: "", body: "" });
                list.reload();
              } catch (x) {
                setMsg({ kind: "error", text: (x as Error).message });
              }
            }}>
              <h3 className="text-[16px]">Add to your file</h3>
              <div><label className="label" htmlFor="d-title">Title</label><input id="d-title" required minLength={3} className="field" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
              <div><label className="label" htmlFor="d-body">Contents</label><textarea id="d-body" required rows={3} className="field" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></div>
              <div className="flex gap-3 items-center flex-wrap"><button className="btn-soft">Add document</button>{msg && <Notice kind={msg.kind}>{msg.text}</Notice>}</div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Documents /></Suspense>;
}
