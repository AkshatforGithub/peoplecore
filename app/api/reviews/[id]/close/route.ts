import { handle } from "@/lib/errors";
import { closeReview } from "@/lib/services/reviews";
import { currentUser } from "@/lib/user";
import { body, idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/reviews/[id]/close">;
export const POST = handle(async (req, ctx: Ctx) => closeReview(await currentUser(req), idParam((await ctx.params).id), await body(req)));
