import { handle } from "@/lib/errors";
import { saveFeedback } from "@/lib/services/assistant";
import { currentUser } from "@/lib/user";
import { body } from "@/lib/validate";

export const POST = handle(async (req) => saveFeedback(await currentUser(req), await body(req)));
