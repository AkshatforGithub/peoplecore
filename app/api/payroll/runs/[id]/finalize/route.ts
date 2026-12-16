import { handle } from "@/lib/errors";
import { finalizeRun } from "@/lib/services/payroll";
import { currentUser } from "@/lib/user";
import { idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/payroll/runs/[id]/finalize">;
export const POST = handle(async (req, ctx: Ctx) => finalizeRun(await currentUser(req), idParam((await ctx.params).id)));
