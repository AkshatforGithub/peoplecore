import { handle } from "@/lib/errors";
import { getSalary, setSalary } from "@/lib/services/employees";
import { currentUser } from "@/lib/user";
import { body } from "@/lib/validate";

type Ctx = RouteContext<"/api/employees/[id]/salary">;
export const GET = handle(async (req, ctx: Ctx) => getSalary(await currentUser(req), (await ctx.params).id));
export const POST = handle(async (req, ctx: Ctx) =>
  Response.json(await setSalary(await currentUser(req), (await ctx.params).id, await body(req)), { status: 201 }),
);
