import { handle } from "@/lib/errors";
import { listLeave, requestLeave } from "@/lib/services/leave";
import { currentUser } from "@/lib/user";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => listLeave(await currentUser(req), new URL(req.url)));
export const POST = handle(async (req) => Response.json(await requestLeave(await currentUser(req), await body(req)), { status: 201 }));
