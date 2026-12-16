import { handle } from "@/lib/errors";
import { leaveTypes } from "@/lib/services/leave";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => {
  await currentUser(req);
  return leaveTypes();
});
