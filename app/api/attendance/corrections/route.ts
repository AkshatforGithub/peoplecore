import { handle } from "@/lib/errors";
import { listCorrections, requestCorrection } from "@/lib/services/attendance";
import { currentUser } from "@/lib/user";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => listCorrections(await currentUser(req), new URL(req.url)));
export const POST = handle(async (req) => Response.json(await requestCorrection(await currentUser(req), await body(req)), { status: 201 }));
