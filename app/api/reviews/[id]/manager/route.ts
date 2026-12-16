import { handle } from "@/lib/errors";
import { managerReview } from "@/lib/services/reviews";
import { currentUser } from "@/lib/user";
import { body, idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/reviews/[id]/manager">;
export const POST = handle(async (req, ctx: Ctx) => managerReview(await currentUser(req), idParam((await ctx.params).id), await body(req)));
