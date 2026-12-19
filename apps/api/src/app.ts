import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { isTripId, MAX_BODY_BYTES, parseTrip, type TripIssue } from "@itinerary/schema";
import { StorageError, type TripStore } from "./store.ts";

/** Every error response has this shape. */
export type ErrorBody = {
  error:
    | "invalid_json"
    | "invalid_trip"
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

const invalidTrip = (issues: TripIssue[]): ErrorBody => ({
  error: "invalid_trip",
  message: "The itinerary is not valid.",
  issues,
});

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
      body = { error: "too_large", message: `The itinerary is larger than ${MAX_BODY_BYTES / 1000} kB.` };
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

  app.get<{ Params: { id: string } }>("/api/trips/:id", async (request, reply) => {
    const { id } = request.params;
    const stored = isTripId(id) ? await store.get(id) : null;
    return stored ?? reply.code(404).send(NOT_FOUND);
  });

  app.put<{ Params: { id: string } }>("/api/trips/:id", async (request, reply) => {
    const { id } = request.params;
    if (!isTripId(id)) return reply.code(404).send(NOT_FOUND);

    const result = parseTrip(request.body);
    if (!result.ok) return reply.code(422).send(invalidTrip(result.issues));

    const stored = await store.update(id, result.trip);
    return stored ?? reply.code(404).send(NOT_FOUND);
  });

  return app;
}
