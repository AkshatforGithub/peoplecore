import { handle } from "@/lib/errors";
import { decideCorrection } from "@/lib/services/attendance";
import { currentUser } from "@/lib/user";
import { body, idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/attendance/corrections/[id]/decide">;
export const POST = handle(async (req, ctx: Ctx) => decideCorrection(await currentUser(req), idParam((await ctx.params).id), await body(req)));
