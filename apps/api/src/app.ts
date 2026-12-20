import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, type FastifyServerOptions } from "fastify";
import { z } from "zod";
import {
  buildTrip, matchesProgress, startDraftSchema, formatPath, isTripId, MAX_BODY_BYTES,
  parseTrip, threadSchema, type Thread, type Trip, type TripIssue,
} from "@itinerary/schema";
import { StorageError, type SaveResult, type TripStore } from "./store.ts";
import { sameOrigin } from "./origin.ts";

/** Every error response has this shape. */
export type ErrorBody = {
  error:
    | "invalid_json"
    | "invalid_trip"
    | "invalid_review"
    | "version_conflict"
    | "pin_support_required"
    | "too_large"
    | "unsupported_media_type"
    | "not_found"
    | "bad_request"
    | "storage_unavailable"
    | "internal_error";
  message: string;
  /** Present for invalid input: each problem with the path of its field. */
  issues?: TripIssue[];
};

export type AppOptions = {
  store: TripStore;
  logger?: FastifyServerOptions["logger"];
};

const NOT_FOUND: ErrorBody = { error: "not_found", message: "No itinerary has this id." };
const NOT_JSON = "The request body is not valid JSON.";
const CONFLICT: ErrorBody = {
  error: "version_conflict",
  message: "This itinerary changed elsewhere. Reload it before saving more changes.",
};
const MAX_THREAD_BYTES = 160_000;
const REVIEW_BODY_BYTES = MAX_THREAD_BYTES + 10_000;
const version = z.iso.datetime({ precision: 3 }).refine(value => !value.startsWith("0000-"));
const saveThread = z.strictObject({ expected: version, thread: threadSchema });
const saveBoth = saveThread.extend({ trip: z.unknown() });

function respondToSave(reply: FastifyReply, result: SaveResult) {
  if (result === "conflict") return reply.code(409).send(CONFLICT);
  return result ?? reply.code(404).send(NOT_FOUND);
}

const invalidTrip = (issues: TripIssue[]): ErrorBody => ({
  error: "invalid_trip",
  message: "The itinerary is not valid.",
  issues,
});

function pinCount(trip: Trip) {
  let count = 0;
  for (const day of trip.days) {
    if (day.overnight?.kind === "stay" && day.overnight.pin) count++;
    for (const stop of day.activities) if (stop.pin) count++;
  }
  return count;
}

/** Build the HTTP app around a store. Nothing listens until `listen()`. */
export function buildApp({ store, logger = false }: AppOptions): FastifyInstance {
  const app = Fastify({
    logger,
    bodyLimit: MAX_BODY_BYTES,
    // The web app forwards the id it was given, so one request can be traced across both.
    requestIdHeader: "x-request-id",
  });

  // JSON is the only body this API reads. Anything else gets a 415.
  app.removeContentTypeParser("text/plain");

  app.addHook("onSend", async (request, reply) => {
    reply.header("cache-control", "no-store");
    reply.header("x-request-id", request.id);
  });

  app.setNotFoundHandler((_request, reply) => {
    const body: ErrorBody = { error: "not_found", message: "No such route." };
    return reply.code(404).send(body);
  });

  app.setErrorHandler((error: { code?: string; statusCode?: number; message: string }, request, reply) => {
    let status = 500;
    let body: ErrorBody = { error: "internal_error", message: "Something went wrong on the server." };

    if (error instanceof StorageError) {
      status = 503;
      body = { error: "storage_unavailable", message: error.message };
    } else if (error.code === "FST_ERR_CTP_INVALID_JSON_BODY" || error.code === "FST_ERR_CTP_EMPTY_JSON_BODY") {
      status = 400;
      body = { error: "invalid_json", message: NOT_JSON, issues: [{ path: "", message: NOT_JSON }] };
    } else if (error.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
      status = 413;
      body = { error: "too_large", message: `The request is larger than ${request.routeOptions.bodyLimit / 1000} kB.` };
    } else if (error.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE") {
      status = 415;
      body = { error: "unsupported_media_type", message: "Send the itinerary as application/json." };
    } else if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      status = error.statusCode;
      body = { error: "bad_request", message: error.message };
    }

    if (status >= 500) request.log.error({ err: error }, "request failed");
    return reply.code(status).send(body);
  });

  // Liveness: the process is up. Readiness: it can also reach the database.
  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/readyz", async (_request, reply) => {
    try {
      await store.ping();
      return { status: "ready" };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });

  app.post("/api/trips", async (request, reply) => {
    const result = parseTrip(request.body);
    if (!result.ok) return reply.code(422).send(invalidTrip(result.issues));

    const stored = await store.create(result.trip);
    return reply.code(201).header("location", `/api/trips/${stored.id}`).send(stored);
  });

  // Create the empty dated itinerary and its brief together. Retrying
  // generation always resumes this same row and URL.
  app.post("/api/trips/draft", { bodyLimit: REVIEW_BODY_BYTES }, async (request, reply) => {
    const parsed = startDraftSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(422).send({ error: "invalid_trip", message: "Check your trip description and dates." });
    }
    const { plan, turns } = parsed.data;
    const trip = { ...buildTrip(plan.title, plan.start, plan.end), cover: plan.cover };
    const stored = await store.create(trip, {
      preferences: plan.preferences,
      planning: { nextDay: 0, headings: plan.headings, reasons: [],
        ...(plan.commitments?.length && { commitments: plan.commitments }) },
      turns, reviewed: false, pending: null, dismissed: [], suggestions: [],
    });
    return reply.code(201).header("location", `/api/trips/${stored.id}`).send(stored);
  });

  app.get<{ Params: { id: string } }>("/api/trips/:id", async (request, reply) => {
    const { id } = request.params;
    const stored = isTripId(id) ? await store.get(id) : null;
    return stored ?? reply.code(404).send(NOT_FOUND);
  });

  app.delete<{ Params: { id: string } }>("/api/trips/:id", async (request, reply) => {
    const { id } = request.params;
    if (!isTripId(id)) return reply.code(404).send(NOT_FOUND);
    // The internal web proxy omits Origin. Check it on direct browser requests.
    if (request.headers["sec-fetch-site"] === "cross-site" ||
        (request.headers.origin !== undefined && !sameOrigin(request.raw))) {
      return reply.code(403).send({ error: "bad_request", message: "Delete this itinerary from Travel Pages." });
    }
    const expected = version.safeParse(request.headers["x-trip-version"]);
    if (!expected.success || request.body !== undefined) {
      return reply.code(400).send({ error: "bad_request", message: "Send the saved updatedAt as x-trip-version with no request body." });
    }
    const result = await store.remove(id, expected.data);
    if (result === "conflict") {
      return reply.code(409).send({ ...CONFLICT, message: "This itinerary changed elsewhere. Reload it before deleting." });
    }
    if (!result) return reply.code(404).send(NOT_FOUND);
    return reply.code(204).send();
  });

  async function saveDocument(
    request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply,
    expected: string, trip: Trip, thread?: Thread,
  ) {
    const { id } = request.params;
    // Older tabs rebuild the document from known fields, dropping map pins.
    // Only those clients need a read. The write still checks the version atomically.
    if (request.headers["x-trip-pins"] !== "1") {
      const current = await store.get(id);
      if (!current) return respondToSave(reply, null);
      if (current.updatedAt !== expected) return respondToSave(reply, "conflict");
      if (pinCount(trip) < pinCount(current.trip)) {
        return reply.code(428).send({
          error: "pin_support_required",
          message: "This tab would erase saved map pins. Copy your unsaved edits and refresh the page.",
        });
      }
    }
    return respondToSave(reply, await store.save(id, thread ? { expected, trip, thread } : { expected, trip }));
  }

  app.put<{ Params: { id: string } }>("/api/trips/:id", async (request, reply) => {
    const { id } = request.params;
    if (!isTripId(id)) return reply.code(404).send(NOT_FOUND);

    const result = parseTrip(request.body);
    if (!result.ok) return reply.code(422).send(invalidTrip(result.issues));

    if (!request.headers["x-trip-version"]) {
      return reply.code(428).send({ error: "bad_request", message: "Load this trip first and send its updatedAt value as x-trip-version." });
    }
    const expected = version.safeParse(request.headers["x-trip-version"]);
    if (!expected.success) {
      return reply.code(422).send({ error: "bad_request", message: "Use the saved updatedAt value as x-trip-version." });
    }
    return saveDocument(request, reply, expected.data, result.trip);
  });

  async function review(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const { id } = request.params;
    if (!isTripId(id)) return reply.code(404).send(NOT_FOUND);

    const schema = request.method === "PUT" ? saveBoth : saveThread;
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      const error: ErrorBody = {
        error: "invalid_review",
        message: "The review needs a valid conversation and saved version.",
        issues: parsed.error.issues.map(issue => ({ path: formatPath(issue.path), message: issue.message })),
      };
      return reply.code(422).send(error);
    }

    const { expected, thread } = parsed.data;
    if (Buffer.byteLength(JSON.stringify(thread)) > MAX_THREAD_BYTES) {
      return reply.code(413).send({ error: "too_large", message: "The conversation is larger than 160 kB." });
    }
    if (request.method === "POST") {
      if (thread.planning) return reply.code(422).send({ error: "invalid_review", message: "Save the itinerary with its progress." });
      return respondToSave(reply, await store.save(id, { expected, thread }));
    }

    const result = parseTrip("trip" in parsed.data ? parsed.data.trip : undefined);
    if (!result.ok) return reply.code(422).send(invalidTrip(result.issues));
    if (thread.planning && (!thread.preferences || !matchesProgress(result.trip, thread.planning))) {
      return reply.code(422).send({ error: "invalid_review", message: "The saved days do not match the current plan." });
    }
    if (Buffer.byteLength(JSON.stringify(result.trip)) > MAX_BODY_BYTES) {
      return reply.code(413).send({ error: "too_large", message: `The itinerary is larger than ${MAX_BODY_BYTES / 1000} kB.` });
    }
    return saveDocument(request, reply, expected, result.trip, thread);
  }

  app.post("/api/trips/:id/review", { bodyLimit: REVIEW_BODY_BYTES }, review);
  app.put("/api/trips/:id/review", { bodyLimit: MAX_BODY_BYTES + REVIEW_BODY_BYTES }, review);

  return app;
}
