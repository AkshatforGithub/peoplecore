import { handle } from "@/lib/errors";
import { myPayslips } from "@/lib/services/payroll";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => myPayslips(await currentUser(req)));
