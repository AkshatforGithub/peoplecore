import { query } from "@/lib/db";
import { handle } from "@/lib/errors";

/** The accounts shown on the demo login page: one per role first, then everyone else still employed. */
export const GET = handle(async () => ({
  items: await query(
    `SELECT e.id, e.name, e.role, e.title FROM employees e WHERE e.status <> 'exited'
      ORDER BY (e.id IN ('rohan', 'anita', 'meera', 'kabir', 'vikram')) DESC,
               array_position(ARRAY['employee', 'manager', 'hr', 'payroll', 'admin'], e.role), e.name`,
  ),
}));
