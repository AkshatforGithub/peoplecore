import { handle } from "@/lib/errors";
import { deleteDocument, getDocument } from "@/lib/services/documents";
import { currentUser } from "@/lib/user";
import { idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/documents/[id]">;
export const GET = handle(async (req, ctx: Ctx) => getDocument(await currentUser(req), idParam((await ctx.params).id)));
export const DELETE = handle(async (req, ctx: Ctx) => deleteDocument(await currentUser(req), idParam((await ctx.params).id)));
