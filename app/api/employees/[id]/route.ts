import { handle } from "@/lib/errors";
import { getEmployee, updateEmployee } from "@/lib/services/employees";
import { currentUser } from "@/lib/user";
import { body } from "@/lib/validate";

type Ctx = RouteContext<"/api/employees/[id]">;
export const GET = handle(async (req, ctx: Ctx) => getEmployee(await currentUser(req), (await ctx.params).id));
export const PATCH = handle(async (req, ctx: Ctx) => updateEmployee(await currentUser(req), (await ctx.params).id, await body(req)));
