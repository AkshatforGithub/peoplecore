import { z } from "zod";
import { documentScopeSql, Params } from "../access";
import { audit } from "../audit";
import { pool, query } from "../db";
import { badRequest, forbidden, notFound } from "../errors";
import { FK, pgCode } from "../pg-errors";
import { requireRole, type User } from "../user";
import { pageParams, paged, parse } from "../validate";

/**
 * Document store. Access is checked in SQL on every read (see documentScopeSql); deleted documents
 * are never returned; reading someone else's private document is audited.
 */

export async function listDocuments(user: User, url: URL) {
  const pg = pageParams(url, 50);
  const p = new Params();
  const where = [documentScopeSql(user, "d", p)];
  const emp = url.searchParams.get("employee");
  if (emp) where.push(`d.employee_id = ${p.add(emp)}`);
  const kind = url.searchParams.get("kind");
  if (kind) where.push(`d.kind = ${p.add(kind)}`);
  const { rows } = await pool.query(
    `SELECT d.id, d.employee_id, e.name AS employee_name, d.title, d.kind, d.visibility, d.created_at, count(*) OVER()::int AS total
       FROM documents d LEFT JOIN employees e ON e.id = d.employee_id
      WHERE ${where.join(" AND ")} ORDER BY d.employee_id NULLS FIRST, d.created_at DESC LIMIT ${pg.limit} OFFSET ${pg.offset}`,
    p.values,
  );
  return paged(rows.map(({ total: _t, ...r }) => r), rows[0]?.total ?? 0, pg);
}

export async function getDocument(user: User, id: number) {
  const p = new Params([id]);
  const [doc] = await query<{ employee_id: string | null; visibility: string }>(
    `SELECT d.*, e.name AS employee_name FROM documents d LEFT JOIN employees e ON e.id = d.employee_id
      WHERE d.id = $1 AND ${documentScopeSql(user, "d", p)}`,
    p.values,
  );
  // same answer for "missing" and "not yours", so ids can't be probed
  if (!doc) throw notFound("Document not found");
  if (doc.visibility !== "all" && doc.employee_id !== user.id) await audit(user.id, "document.view", "document", id, { employee_id: doc.employee_id });
  return doc;
}

const createSchema = z.object({
  employee_id: z.string().nullable().default(null),
  title: z.string().trim().min(3).max(150),
  kind: z.enum(["policy", "contract", "id_proof", "letter", "other"]),
  visibility: z.enum(["all", "employee", "manager", "hr"]),
  body: z.string().trim().min(1).max(20000),
});

/** HR files any document; an employee may upload their own private ('employee') documents. */
export async function createDocument(user: User, input: unknown) {
  const data = parse(createSchema, input);
  if (user.role !== "hr") {
    if (data.employee_id !== user.id || data.visibility !== "employee") throw forbidden("You can upload private documents to your own file only");
  }
  if (data.visibility !== "all" && !data.employee_id) throw badRequest("A private document needs an employee");
  try {
    const [row] = await query<{ id: number }>(
      `INSERT INTO documents (employee_id, title, kind, visibility, body, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, employee_id, title, kind, visibility, created_at`,
      [data.employee_id, data.title, data.kind, data.visibility, data.body, user.id],
    );
    await audit(user.id, "document.create", "document", row.id, { employee_id: data.employee_id, visibility: data.visibility });
    return row;
  } catch (e) {
    if (pgCode(e) === FK) throw badRequest("Unknown employee");
    throw e;
  }
}

export async function deleteDocument(user: User, id: number) {
  requireRole(user, "hr");
  const [row] = await query("UPDATE documents SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id", [id]);
  if (!row) throw notFound("Document not found");
  await audit(user.id, "document.delete", "document", id);
  return { id, deleted: true };
}
