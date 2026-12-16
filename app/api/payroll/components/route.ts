import { handle } from "@/lib/errors";
import { components } from "@/lib/services/payroll";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => components(await currentUser(req)));
