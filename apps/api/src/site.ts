import { fileURLToPath } from "node:url";
import compress from "@fastify/compress";
import files from "@fastify/static";
import type { FastifyInstance } from "fastify";

const bundle = fileURLToPath(new URL("../../web/dist/", import.meta.url));
const kyoto = fileURLToPath(new URL("../../../packages/kyoto/", import.meta.url));

export async function site(app: FastifyInstance) {
  // Scope compression to static content so progress events flush immediately.
  await app.register(compress, { encodings: ["gzip", "br"] });
  await app.register(files, {
    root: bundle, serve: false, index: false, redirect: false,
  });

  app.get<{ Params: { "*": string } }>("/assets/*", (request, reply) => {
    return reply.sendFile(request.params["*"], bundle + "assets/", { immutable: true, maxAge: "1y" });
  });
  app.get<{ Params: { file: string } }>("/data/:file", (request, reply) =>
    reply.sendFile(request.params.file, kyoto));

  // Only known client routes get HTML. An unknown API always returns a 404.
  for (const path of ["/", "/example", "/i/:id", "/ops"]) {
    app.get(path, (_request, reply) => {
      if (path === "/ops" || path === "/i/:id") reply.header("X-Robots-Tag", "noindex, nofollow");
      return reply.header("Cache-Control", "no-store").sendFile("index.html", { cacheControl: false });
    });
  }
}
