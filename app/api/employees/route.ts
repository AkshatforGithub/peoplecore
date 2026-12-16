import { handle } from "@/lib/errors";
import { createEmployee, listEmployees } from "@/lib/services/employees";
import { currentUser } from "@/lib/user";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => listEmployees(await currentUser(req), new URL(req.url)));
export const POST = handle(async (req) => Response.json(await createEmployee(await currentUser(req), await body(req)), { status: 201 }));
