import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // The shared schema ships as TypeScript source, so Next compiles it.
  transpilePackages: ["@itinerary/schema"],
  // `next dev` only serves its client scripts to localhost unless told otherwise.
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
