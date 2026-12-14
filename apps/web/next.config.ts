import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  allowedDevOrigins: ["*.localhost"],
  distDir: process.env.SILICA_NEXT_DIST_DIR ?? ".next",
};

export default nextConfig;
