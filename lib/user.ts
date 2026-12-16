import { query } from "./db";
import { AppError, forbidden, unauthorized } from "./errors";

export type Role = "employee" | "manager" | "hr" | "payroll" | "admin";
export type User = { id: string; name: string; role: Role; department_id: string | null; manager_id: string | null };

export async function currentUser(req: Request): Promise<User> {
  const id = req.headers.get("x-demo-user");
  if (!id) throw unauthorized();
  const [user] = await query<User>(
    "SELECT id, name, role, department_id, manager_id FROM employees WHERE id = $1 AND status <> 'exited'",
    [id],
  );
  if (!user) throw new AppError(401, "UNKNOWN_USER", "Unknown user");
  return user;
}

export function requireRole(user: User, ...roles: Role[]) {
  if (!roles.includes(user.role)) throw forbidden(`This needs one of these roles: ${roles.join(", ")}`);
}
