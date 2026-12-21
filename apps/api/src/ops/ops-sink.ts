import { AsyncLocalStorage } from "node:async_hooks";
import type { FastifyInstance } from "fastify";
import type { OpsDetails, OpsEvent } from "@itinerary/schema";
import type { Pool } from "../db.ts";
import { recordDetails, recordEvent } from "./ops-store.ts";

type Sink = {
  event: (event: OpsEvent) => Promise<void>;
  details: (details: OpsDetails) => Promise<void>;
};
type Write = (sink: Sink) => Promise<void>;
const deliveries = new AsyncLocalStorage<(write: Write) => void>();

export function afterResponse(write: Write) {
  deliveries.getStore()?.(write);
}

// Bind each request to its own reply. The close event fires on completed
// streams and disconnected clients. No second reader or buffered response.
export function attachOpsSink(app: FastifyInstance, pool: Pool) {
  const sink: Sink = {
    event: event => recordEvent(pool, event),
    details: details => recordDetails(pool, details),
  };
  const pending = new Set<Promise<void>>();
  app.addHook("preHandler", (request, reply, next) => {
    if (!request.url.startsWith("/api/")) return next();
    deliveries.run(write => {
      const flush = () => {
        const work = write(sink).catch(() => app.log.warn("ops.write_failed"));
        pending.add(work);
        void work.then(() => pending.delete(work));
      };
      if (reply.raw.destroyed || reply.raw.writableFinished) flush();
      else reply.raw.once("close", flush);
    }, next);
  });
  app.addHook("onClose", async () => { await Promise.allSettled(pending); });
}
