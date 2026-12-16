import { handle } from "@/lib/errors";
import { bankExport } from "@/lib/services/payroll";
import { currentUser } from "@/lib/user";
import { idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/payroll/runs/[id]/export">;

/** POST creates the file once (or returns the existing one); ?download=1 returns it as CSV. */
export const POST = handle(async (req, ctx: Ctx) => {
  const { export: file, reused } = await bankExport(await currentUser(req), idParam((await ctx.params).id));
  if (new URL(req.url).searchParams.get("download"))
    return new Response(file.content, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${file.file_name}"` },
    });
  return Response.json({ export: { ...file, content: undefined }, reused }, { status: reused ? 200 : 201 });
});
