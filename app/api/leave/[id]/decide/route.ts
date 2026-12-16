import { handle } from "@/lib/errors";
import { decideLeave } from "@/lib/services/leave";
import { currentUser } from "@/lib/user";
import { body, idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/leave/[id]/decide">;
export const POST = handle(async (req, ctx: Ctx) => decideLeave(await currentUser(req), idParam((await ctx.params).id), await body(req)));
