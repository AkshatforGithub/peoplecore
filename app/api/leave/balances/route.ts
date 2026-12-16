import { handle } from "@/lib/errors";
import { balances } from "@/lib/services/leave";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => balances(await currentUser(req), new URL(req.url)));
