import { handle } from "@/lib/errors";
import { getPayslip } from "@/lib/services/payroll";
import { currentUser } from "@/lib/user";
import { idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/payslips/[id]">;
export const GET = handle(async (req, ctx: Ctx) => getPayslip(await currentUser(req), idParam((await ctx.params).id)));
