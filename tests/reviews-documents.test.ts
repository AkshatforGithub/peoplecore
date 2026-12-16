import { beforeAll, describe, expect, it } from "vitest";
import { listAudit, listOutbox } from "@/lib/services/audit-log";
import * as docs from "@/lib/services/documents";
import * as reviews from "@/lib/services/reviews";
import { hasDb, rejects, resetDb, url, users } from "./helpers";

type Review = { id: number; employee_id: string; status: string };
const reviewOf = async (emp: string) =>
  ((await reviews.listReviews(users.meera, url("/api/reviews?cycle=2026-H2"))).items as Review[]).find((r) => r.employee_id === emp)!;

describe.skipIf(!hasDb)("performance reviews", () => {
  beforeAll(resetDb);

  it("goes self -> manager -> HR, each step by the right person", async () => {
    const priya = await reviewOf("priya");
    await rejects(reviews.submitSelf(users.rohan, priya.id, { rating: 4, notes: "Not my review" }), 403);
    await rejects(reviews.submitSelf(users.priya, priya.id, { rating: 9, notes: "Too high" }), 400);
    expect(await reviews.submitSelf(users.priya, priya.id, { rating: 4, notes: "Built the payslip view." })).toMatchObject({ status: "manager" });
    await rejects(reviews.submitSelf(users.priya, priya.id, { rating: 4, notes: "Again please" }), 409);
    await rejects(reviews.managerReview(users.farhan, priya.id, { rating: 4, notes: "Wrong manager" }), 403);
    await reviews.managerReview(users.anita, priya.id, { rating: 4, notes: "Strong quarter." });
    await rejects(reviews.closeReview(users.anita, priya.id, { final_rating: 4 }), 403);
    expect(await reviews.closeReview(users.meera, priya.id, { final_rating: 4 })).toMatchObject({ status: "closed" });
  });

  it("scopes reviews: employees see their own, managers their team, payroll only their own", async () => {
    const mine = (await reviews.listReviews(users.rohan, url("/api/reviews"))).items as Review[];
    expect(mine.every((r) => r.employee_id === "rohan")).toBe(true);
    const team = (await reviews.listReviews(users.anita, url("/api/reviews"))).items as Review[];
    expect(team.map((r) => r.employee_id)).not.toContain("tara");
    expect((await reviews.listReviews(users.kabir, url("/api/reviews"))).items).toHaveLength(0);
  });

  it("starts a cycle once per person", async () => {
    const first = await reviews.startCycle(users.meera, { cycle: "2027-H1" });
    const again = await reviews.startCycle(users.meera, { cycle: "2027-H1" });
    expect(first.created).toBe(13);
    expect(again.created).toBe(0);
    await rejects(reviews.startCycle(users.anita, { cycle: "2027-H1" }), 403);
  });
});

describe.skipIf(!hasDb)("documents and audit", () => {
  beforeAll(resetDb);

  const titles = async (u: (typeof users)[keyof typeof users]) =>
    ((await docs.listDocuments(u, url("/api/documents"))).items as { title: string }[]).map((d) => d.title);

  it("applies document visibility in the query", async () => {
    const rohan = await titles(users.rohan);
    expect(rohan).toContain("Leave policy 2026");
    expect(rohan).toContain("Employment contract - Rohan Mehta");
    expect(rohan).not.toContain("PAN card - Rohan Mehta"); // HR only
    expect(rohan).not.toContain("Employment contract - Priya Menon");
    const anita = await titles(users.anita);
    expect(anita).toContain("Performance note - Dev Malhotra"); // manager visibility
    expect(anita).not.toContain("Night shift allowance letter");
    expect(await titles(users.dev)).not.toContain("Performance note - Dev Malhotra");
    expect(await titles(users.meera)).toContain("PAN card - Rohan Mehta");
  });

  it("hides documents the user can't read as not found, and audits private reads", async () => {
    const all = (await docs.listDocuments(users.meera, url("/api/documents"))).items as { id: number; title: string }[];
    const pan = all.find((d) => d.title.startsWith("PAN"))!;
    await rejects(docs.getDocument(users.rohan, pan.id), 404);
    await docs.getDocument(users.meera, pan.id);
    const log = await listAudit(users.vikram, url("/api/audit?action=document.view"));
    expect(log.items[0]).toMatchObject({ actor_id: "meera", entity_id: String(pan.id) });
    await rejects(listAudit(users.rohan, url("/api/audit")), 403);
  });

  it("lets employees upload only private docs to their own file; deleted docs disappear", async () => {
    await rejects(docs.createDocument(users.rohan, { employee_id: "priya", title: "Not mine", kind: "other", visibility: "employee", body: "x" }), 403);
    await rejects(docs.createDocument(users.rohan, { employee_id: "rohan", title: "Public", kind: "other", visibility: "all", body: "x" }), 403);
    const d = await docs.createDocument(users.rohan, { employee_id: "rohan", title: "Degree certificate", kind: "other", visibility: "employee", body: "B.Tech 2020" });
    expect(await titles(users.anita)).toContain("Degree certificate");
    await rejects(docs.deleteDocument(users.rohan, d.id), 403);
    await docs.deleteDocument(users.meera, d.id);
    expect(await titles(users.rohan)).not.toContain("Degree certificate");
    await rejects(docs.getDocument(users.meera, d.id), 404);
  });

  it("shows mock emails to their recipient", async () => {
    const mine = (await listOutbox(users.rohan)).items as { to_employee: string }[];
    expect(mine.every((m) => m.to_employee === "rohan")).toBe(true);
  });
});
