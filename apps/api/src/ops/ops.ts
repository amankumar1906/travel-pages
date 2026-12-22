import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { opsRunSchema } from "@itinerary/schema";
import type { Pool } from "../db.ts";
import { authorized, captureCookie, captureEnabled, sessionCookie, viewerUntil } from "./ops-access.ts";
import { attachOpsSink } from "./ops-sink.ts";
import { readDetails, recordRun, snapshot } from "./ops-store.ts";
import { sameOrigin } from "../origin.ts";

const windowQuery = z.strictObject({ hours: z.enum(["1", "24", "168"]).default("24") });
const captureChange = z.strictObject({ enabled: z.boolean() });
const secure = (request: FastifyRequest) =>
  request.protocol === "https" || request.headers["x-forwarded-proto"] === "https";

async function requireViewer(request: FastifyRequest, reply: FastifyReply) {
  if (!viewerUntil(request.headers.cookie)) return reply.code(401).send();
}

// Keep the browser's read-only session separate from the evaluation CLI.
// Only the in-process trace collector can write events and captured calls.
export function attachOps(app: FastifyInstance, pool: Pool, token: string | undefined) {
  if (token) attachOpsSink(app, pool);
  app.register(async ops => {
    ops.addHook("onRequest", async (request, reply) => {
      reply.header("Cache-Control", "private, no-store").header("X-Robots-Tag", "noindex, nofollow");
      if (request.method === "POST" || request.method === "DELETE") {
        if (request.headers["sec-fetch-site"] === "cross-site" ||
            (request.headers.origin !== undefined && !sameOrigin(request.raw))) {
          return reply.code(403).send();
        }
      }
    });

    ops.post("/api/ops", async (request, reply) => {
      if (!authorized(request.headers.authorization, process.env.OPS_VIEW_KEY)) return reply.code(401).send();
      return reply.header("Set-Cookie", sessionCookie(true, secure(request))).code(204).send();
    });
    ops.delete("/api/ops", async (request, reply) =>
      reply.header("Set-Cookie", sessionCookie(false, secure(request))).code(204).send());

    ops.get("/api/ops", { onRequest: requireViewer }, async (request, reply) => {
      const query = windowQuery.safeParse(request.query);
      if (!query.success) return reply.code(400).send();
      try {
        return await snapshot(pool, Number(query.data.hours));
      } catch { return reply.code(503).send(); }
    });

    const preference = (enabled: boolean) => ({ enabled: !!token && enabled, available: !!token });
    const readPreference = async (request: FastifyRequest) => preference(captureEnabled(request.headers.cookie));
    const writePreference = async (request: FastifyRequest, reply: FastifyReply) => {
      const change = captureChange.safeParse(request.body);
      if (!change.success) return reply.code(400).send();
      const { enabled } = change.data;
      return reply.header("Set-Cookie", captureCookie(enabled, secure(request))).send(preference(enabled));
    };

    // The planner can change only its own browser preference, even before sign-in.
    ops.get("/api/plan/capture", readPreference);
    ops.post("/api/plan/capture", { bodyLimit: 128 }, writePreference);
    ops.get("/api/ops/capture", { onRequest: requireViewer }, readPreference);
    ops.post("/api/ops/capture", { bodyLimit: 128, onRequest: requireViewer }, writePreference);

    ops.get<{ Params: { id: string } }>("/api/ops/details/:id", { onRequest: requireViewer }, async (request, reply) => {
      const { id } = request.params;
      if (!z.uuid().safeParse(id).success) return reply.code(400).send();
      try {
        const details = await readDetails(pool, id);
        return details ?? reply.code(404).send();
      } catch { return reply.code(503).send(); }
    });

    ops.post("/api/ops/runs", {
      bodyLimit: 8192,
      onRequest: async (request, reply) => {
        if (!authorized(request.headers.authorization, token)) return reply.code(401).send();
      },
    }, async (request, reply) => {
      const run = opsRunSchema.safeParse(request.body);
      if (!run.success) return reply.code(400).send();
      try {
        await recordRun(pool, run.data);
        return reply.code(204).send();
      } catch { return reply.code(503).send(); }
    });
  });
}
