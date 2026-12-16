import type { Db } from "./audit";

/**
 * Mock email and calendar integration: messages are written to the outbox table instead of being sent.
 * The dedupe key makes a retried step send nothing twice.
 */
export async function notify(db: Db, channel: "email" | "calendar", to: string, subject: string, body: string, dedupeKey: string) {
  await db.query(
    "INSERT INTO outbox (channel, to_employee, subject, body, dedupe_key) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (dedupe_key) DO NOTHING",
    [channel, to, subject, body, dedupeKey],
  );
}
