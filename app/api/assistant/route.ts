import { handle } from "@/lib/errors";
import { ask } from "@/lib/services/assistant";
import { currentUser } from "@/lib/user";
import { body } from "@/lib/validate";

/**
 * Streams the answer as newline-delimited JSON:
 * {"type":"meta",...} {"type":"proposal",...} {"type":"text","delta":"..."}... {"type":"done",...}
 * Closing the request cancels the model call.
 */
export const POST = handle(async (req) => {
  const user = await currentUser(req);
  const run = await ask(user, await body(req), req.signal);
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      send({ type: "meta", ...run.meta });
      if (run.proposal) send({ type: "proposal", ...run.proposal });
      try {
        for await (const delta of run.text()) send({ type: "text", delta });
      } finally {
        const done = await run.finish();
        try {
          send({ type: "done", ...done });
          controller.close();
        } catch {
          // the client already went away
        }
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
});
