import { Params } from "../access";
import { pool, query } from "../db";
import { requireRole, type User } from "../user";
import { pageParams, paged } from "../validate";

/** The audit trail: admins and HR read it; nobody can change it through the API. */
export async function listAudit(user: User, url: URL) {
  requireRole(user, "admin", "hr");
  const pg = pageParams(url, 50);
  const p = new Params();
  const where: string[] = [];
  const entity = url.searchParams.get("entity");
  if (entity) where.push(`a.entity = ${p.add(entity)}`);
  const entityId = url.searchParams.get("entity_id");
  if (entityId) where.push(`a.entity_id = ${p.add(entityId)}`);
  const actor = url.searchParams.get("actor");
  if (actor) where.push(`a.actor_id = ${p.add(actor)}`);
  const action = url.searchParams.get("action");
  if (action) where.push(`a.action LIKE ${p.add(`${action}%`)}`);
  const { rows } = await pool.query(
    `SELECT a.id, a.actor_id, e.name AS actor_name, a.action, a.entity, a.entity_id, a.detail, a.at, count(*) OVER()::int AS total
       FROM audit_log a LEFT JOIN employees e ON e.id = a.actor_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY a.id DESC LIMIT ${pg.limit} OFFSET ${pg.offset}`,
    p.values,
  );
  return paged(rows.map(({ total: _t, ...r }) => r), rows[0]?.total ?? 0, pg);
}

/** Mock email/calendar messages: everyone sees their own, HR and admins see all. */
export async function listOutbox(user: User) {
  const all = user.role === "admin" || user.role === "hr";
  return {
    items: await query(
      `SELECT o.id, o.channel, o.to_employee, e.name AS to_name, o.subject, o.body, o.created_at
         FROM outbox o JOIN employees e ON e.id = o.to_employee ${all ? "" : "WHERE o.to_employee = $1"} ORDER BY o.id DESC LIMIT 100`,
      all ? [] : [user.id],
    ),
  };
}
