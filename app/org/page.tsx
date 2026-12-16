"use client";
import Link from "next/link";
import { Avatar, ErrorBox, Loading, PageHead } from "@/components/ui";
import { useApi } from "@/lib/client";

type Node = { id: string; name: string; title: string; department: string | null; status: string; reports: Node[] };

function Branch({ node, depth }: { node: Node; depth: number }) {
  return (
    <li>
      <Link href={`/people/${node.id}`} className="inline-flex items-center gap-3 rounded-xl bg-surface border border-line pl-2 pr-4 py-2 hover:border-lav my-1.5">
        <Avatar id={node.id} name={node.name} size={depth === 0 ? 44 : 34} />
        <span>
          <span className="block font-semibold leading-tight">{node.name}</span>
          <span className="block text-[13px] text-mute">{node.title}{node.status === "onboarding" && ", joining soon"}</span>
        </span>
        {node.reports.length > 0 && <span className="ml-2 rounded-full bg-lav-soft text-lav-deep text-[12px] font-semibold px-2">{node.reports.length}</span>}
      </Link>
      {node.reports.length > 0 && (
        <ul className="ml-5 pl-6 border-l-2 border-lav-soft">
          {node.reports.map((r) => <Branch key={r.id} node={r} depth={depth + 1} />)}
        </ul>
      )}
    </li>
  );
}

export default function Org() {
  const { data, error, reload } = useApi<{ roots: Node[]; departments: { id: string; name: string; headcount: number }[] }>("/api/org");
  return (
    <div className="page">
      <PageHead title="Org chart" sub={data ? data.departments.map((d) => `${d.name} ${d.headcount}`).join(", ") : undefined} />
      {error && <ErrorBox message={error} retry={reload} />}
      {!data && !error && <Loading />}
      {data && <ul>{data.roots.map((r) => <Branch key={r.id} node={r} depth={0} />)}</ul>}
    </div>
  );
}
