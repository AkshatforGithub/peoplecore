import { handle } from "@/lib/errors";
import { getAttendance } from "@/lib/services/attendance";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => getAttendance(await currentUser(req), new URL(req.url)));
