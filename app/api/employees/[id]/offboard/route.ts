import { handle } from "@/lib/errors";
import { offboard } from "@/lib/services/employees";
import { currentUser } from "@/lib/user";
import { body } from "@/lib/validate";

type Ctx = RouteContext<"/api/employees/[id]/offboard">;
export const POST = handle(async (req, ctx: Ctx) => offboard(await currentUser(req), (await ctx.params).id, await body(req)));
