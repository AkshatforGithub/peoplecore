import { z } from "zod";
import { isInChain, Params, scopeSql } from "../access";
import { audit } from "../audit";
import { query, tx } from "../db";
import { conflict, forbidden, notFound } from "../errors";
import { notify } from "../outbox";
import { requireRole, type User } from "../user";
import { parse } from "../validate";

/** Performance review flow: self review -> manager review -> HR closes with a final rating. */

const rating = z.number().int().min(1).max(5);
const notes = z.string().trim().min(5).max(2000);

export async function listReviews(user: User, url: URL) {
  const p = new Params();
  // payroll has no business reading reviews: only their own
  const scope = user.role === "payroll" ? `r.employee_id = ${p.add(user.id)}` : scopeSql(user, "r.employee_id", p);
  const cycle = url.searchParams.get("cycle");
  return {
    items: await query(
      `SELECT r.*, e.name, e.title, e.manager_id FROM reviews r JOIN employees e ON e.id = r.employee_id
        WHERE ${scope} ${cycle ? `AND r.cycle = ${p.add(cycle)}` : ""} ORDER BY r.cycle DESC, e.name`,
      p.values,
    ),
  };
}

export async function startCycle(user: User, input: unknown) {
  requireRole(user, "hr");
  const { cycle } = parse(z.object({ cycle: z.string().regex(/^\d{4}-H[12]$/, "use YYYY-H1 or YYYY-H2") }), input);
  const rows = await query(
    `INSERT INTO reviews (employee_id, cycle) SELECT id, $1 FROM employees WHERE status = 'active'
     ON CONFLICT (employee_id, cycle) DO NOTHING RETURNING id`,
    [cycle],
  );
  await audit(user.id, "review.cycle_start", "review_cycle", cycle, { created: rows.length });
  return { cycle, created: rows.length };
}

async function load(id: number, db: Parameters<Parameters<typeof tx>[0]>[0]) {
  const [r] = (await db.query("SELECT r.*, e.manager_id FROM reviews r JOIN employees e ON e.id = r.employee_id WHERE r.id = $1 FOR UPDATE OF r", [id])).rows;
  if (!r) throw notFound("Review not found");
  return r;
}

export async function submitSelf(user: User, id: number, input: unknown) {
  const data = parse(z.object({ rating, notes }), input);
  return tx(async (db) => {
    const r = await load(id, db);
    if (r.employee_id !== user.id) throw forbidden("Only the employee writes their self review");
    if (r.status !== "self") throw conflict("BAD_STATE", "The self review is already submitted");
    const next = r.manager_id ? "manager" : "hr";
    await db.query("UPDATE reviews SET self_rating = $2, self_notes = $3, status = $4, updated_at = now() WHERE id = $1", [id, data.rating, data.notes, next]);
    if (r.manager_id) await notify(db, "email", r.manager_id, `Review ready: ${user.name}`, `${user.name} submitted their ${r.cycle} self review.`, `review:${id}:self`);
    await audit(user.id, "review.self", "review", id, {}, db);
    return { id, status: next };
  });
}

export async function managerReview(user: User, id: number, input: unknown) {
  const data = parse(z.object({ rating, notes }), input);
  return tx(async (db) => {
    const r = await load(id, db);
    if (r.employee_id === user.id || !(await isInChain(user.id, r.employee_id, db))) throw forbidden("Only their manager writes this review");
    if (r.status !== "manager") throw conflict("BAD_STATE", r.status === "self" ? "Waiting for the self review" : "The manager review is already in");
    await db.query("UPDATE reviews SET manager_rating = $2, manager_notes = $3, status = 'hr', updated_at = now() WHERE id = $1", [id, data.rating, data.notes]);
    await audit(user.id, "review.manager", "review", id, { rating: data.rating }, db);
    return { id, status: "hr" };
  });
}

export async function closeReview(user: User, id: number, input: unknown) {
  requireRole(user, "hr");
  const { final_rating } = parse(z.object({ final_rating: rating }), input);
  return tx(async (db) => {
    const r = await load(id, db);
    if (r.employee_id === user.id) throw forbidden("You can't close your own review");
    if (r.status !== "hr") throw conflict("BAD_STATE", "This review isn't waiting for HR");
    await db.query("UPDATE reviews SET final_rating = $2, status = 'closed', updated_at = now() WHERE id = $1", [id, final_rating]);
    await notify(db, "email", r.employee_id, `Your ${r.cycle} review is complete`, `Final rating: ${final_rating}/5.`, `review:${id}:closed`);
    await audit(user.id, "review.close", "review", id, { final_rating }, db);
    return { id, status: "closed" };
  });
}
