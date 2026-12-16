import { handle } from "@/lib/errors";
import { listReviews, startCycle } from "@/lib/services/reviews";
import { currentUser } from "@/lib/user";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => listReviews(await currentUser(req), new URL(req.url)));
/** HR starts a review cycle for every active employee. */
export const POST = handle(async (req) => Response.json(await startCycle(await currentUser(req), await body(req)), { status: 201 }));
