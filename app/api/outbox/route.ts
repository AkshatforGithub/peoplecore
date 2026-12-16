import { handle } from "@/lib/errors";
import { listOutbox } from "@/lib/services/audit-log";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => listOutbox(await currentUser(req)));
