import { handle } from "@/lib/errors";
import { assignShift, listShifts } from "@/lib/services/attendance";
import { currentUser } from "@/lib/user";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => {
  await currentUser(req);
  return listShifts();
});
export const POST = handle(async (req) => assignShift(await currentUser(req), await body(req)));
