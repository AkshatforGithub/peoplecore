import { handle } from "@/lib/errors";
import { activate } from "@/lib/services/employees";
import { currentUser } from "@/lib/user";

type Ctx = RouteContext<"/api/employees/[id]/activate">;
export const POST = handle(async (req, ctx: Ctx) => activate(await currentUser(req), (await ctx.params).id));
