import { handle } from "@/lib/errors";
import { decideProposal } from "@/lib/services/assistant";
import { currentUser } from "@/lib/user";
import { body, idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/assistant/proposals/[id]">;
export const POST = handle(async (req, ctx: Ctx) => decideProposal(await currentUser(req), idParam((await ctx.params).id), await body(req)));
