import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The end-to-end suite runs its own `next dev` (port 3100, its own
  // database) and must not share a build folder with a developer's server:
  // two servers writing one `.next` corrupt each other's manifests.
  distDir: process.env["NEXT_DIST_DIR"] ?? ".next",
};

export default nextConfig;
