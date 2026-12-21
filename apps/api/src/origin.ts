import type { IncomingMessage } from "node:http";

export function sameOrigin(req: IncomingMessage) {
  const origin = req.headers.origin && URL.parse(req.headers.origin);
  const host = req.headers.host;
  return origin && ["https:", "http:"].includes(origin.protocol) && origin.host === host && origin.origin === req.headers.origin;
}
