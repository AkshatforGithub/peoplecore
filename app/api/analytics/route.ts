import { handle } from "@/lib/errors";
import { workforce } from "@/lib/services/analytics";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => workforce(await currentUser(req)));
