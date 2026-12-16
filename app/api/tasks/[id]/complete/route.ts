import { handle } from "@/lib/errors";
import { completeTask } from "@/lib/services/employees";
import { currentUser } from "@/lib/user";
import { idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/tasks/[id]/complete">;
export const POST = handle(async (req, ctx: Ctx) => completeTask(await currentUser(req), idParam((await ctx.params).id)));
