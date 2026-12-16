import { handle } from "@/lib/errors";
import { departments, orgTree } from "@/lib/services/employees";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => {
  await currentUser(req);
  return { ...(await orgTree()), departments: (await departments()).items };
});
