import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => currentUser(req));
