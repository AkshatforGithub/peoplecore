import { handle } from "@/lib/errors";
import { listTasks } from "@/lib/services/employees";
import { currentUser } from "@/lib/user";

type Ctx = RouteContext<"/api/employees/[id]/tasks">;
export const GET = handle(async (req, ctx: Ctx) => listTasks(await currentUser(req), (await ctx.params).id));
