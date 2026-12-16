import { handle } from "@/lib/errors";
import { teamAttendance } from "@/lib/services/attendance";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => teamAttendance(await currentUser(req), new URL(req.url)));
