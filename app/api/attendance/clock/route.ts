import { z } from "zod";
import { handle } from "@/lib/errors";
import { clock, clockStatus } from "@/lib/services/attendance";
import { currentUser } from "@/lib/user";
import { body, parse } from "@/lib/validate";

export const GET = handle(async (req) => clockStatus(await currentUser(req)));
export const POST = handle(async (req) => {
  const { kind } = parse(z.object({ kind: z.enum(["in", "out"]) }), await body(req));
  return Response.json(await clock(await currentUser(req), kind), { status: 201 });
});
