import { handle } from "@/lib/errors";
import { createDocument, listDocuments } from "@/lib/services/documents";
import { currentUser } from "@/lib/user";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => listDocuments(await currentUser(req), new URL(req.url)));
export const POST = handle(async (req) => Response.json(await createDocument(await currentUser(req), await body(req)), { status: 201 }));
