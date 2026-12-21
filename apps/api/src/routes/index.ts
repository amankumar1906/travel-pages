import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import * as plan from "./plan.ts";
import * as places from "./places.ts";
import * as playback from "./play-trip.ts";
import * as tiles from "./trip-map.ts";

// The planning handlers consume Web Requests and return Web Responses. Fastify
// streams a Response directly, including the outline, chat and daily progress.
// Attach cancellation to the outgoing socket. IncomingMessage closes as soon
// as the browser finishes sending the request, even for a long-running reply.
function handle(run: (request: Request) => Promise<Response>) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const controller = new AbortController();
    reply.raw.once("close", () => {
      if (!reply.raw.writableFinished) controller.abort();
    });
    const headers = new Headers();
    for (const [key, value] of Object.entries(request.headers)) {
      if (typeof value === "string") headers.set(key, value);
      else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
    }
    const url = new URL(request.url, "http://localhost");
    const input = new Request(url, {
      method: request.method, headers, signal: controller.signal,
      body: request.body as Buffer<ArrayBuffer> | undefined,
    });
    return reply.send(await run(input));
  };
}

export async function planningRoutes(app: FastifyInstance) {
  // Preserve the exact byte count (including attachments and thread context)
  // and reject oversized bodies before handing bytes to the JSON validators.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_request, bytes, done) => done(null, bytes));
  app.post("/api/plan", { bodyLimit: plan.maxBytes }, handle(plan.POST));
  app.post("/api/places", { bodyLimit: places.maxBytes }, handle(places.POST));
  app.post("/api/play-trip", { bodyLimit: playback.maxBytes }, handle(playback.POST));
  app.get("/api/trip-map/*", handle(tiles.GET));
}
