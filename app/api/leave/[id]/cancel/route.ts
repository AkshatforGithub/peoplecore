import { handle } from "@/lib/errors";
import { cancelLeave } from "@/lib/services/leave";
import { currentUser } from "@/lib/user";
import { idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/leave/[id]/cancel">;
export const POST = handle(async (req, ctx: Ctx) => cancelLeave(await currentUser(req), idParam((await ctx.params).id)));
