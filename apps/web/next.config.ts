import path from "node:path";
import type { NextConfig } from "next";

// The container image is built with NEXT_OUTPUT=standalone, which makes Next
// collect just the files the server needs. Local builds leave it unset.
const standalone = process.env.NEXT_OUTPUT === "standalone";

const nextConfig: NextConfig = {
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  // The shared schema ships as TypeScript source, so Next compiles it.
  transpilePackages: ["@itinerary/schema"],
  // `next dev` only serves its client scripts to localhost unless told otherwise.
  allowedDevOrigins: ["127.0.0.1"],
  ...(standalone && {
    output: "standalone" as const,
    // Trace from the repository root so the workspace packages are included.
    outputFileTracingRoot: path.join(__dirname, "../../"),
  }),
};

export default nextConfig;
