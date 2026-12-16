import { handle } from "@/lib/errors";
import { getRun } from "@/lib/services/payroll";
import { currentUser } from "@/lib/user";
import { idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/payroll/runs/[id]">;
export const GET = handle(async (req, ctx: Ctx) => getRun(await currentUser(req), idParam((await ctx.params).id)));
