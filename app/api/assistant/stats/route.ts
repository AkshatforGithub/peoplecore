import { handle } from "@/lib/errors";
import { assistantStats } from "@/lib/services/assistant";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => assistantStats(await currentUser(req)));
