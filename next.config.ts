import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // `next dev` only serves its client scripts to localhost unless told otherwise.
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
