import { z } from "zod";
import { handle } from "@/lib/errors";
import { listRuns, runPayroll } from "@/lib/services/payroll";
import { currentUser } from "@/lib/user";
import { body, parse } from "@/lib/validate";

export const GET = handle(async (req) => listRuns(await currentUser(req)));
export const POST = handle(async (req) => {
  const user = await currentUser(req);
  const { period_id } = parse(z.object({ period_id: z.string().regex(/^\d{4}-\d{2}$/, "use YYYY-MM") }), await body(req));
  const result = await runPayroll(user, period_id);
  return Response.json(result, { status: result.reused ? 200 : 201 });
});
