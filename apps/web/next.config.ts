import type { NextConfig } from "next";

const reportPdfAssets = [
  "./app/report-cards/report-card.module.css",
  "./node_modules/@fontsource/arimo/files/arimo-latin*-normal.woff2",
  "./node_modules/react-dom/server.node.js",
  "./node_modules/react-dom/cjs/react-dom-server*.js",
];

const nextConfig: NextConfig = {
  devIndicators: false,
  allowedDevOrigins: ["*.localhost"],
  distDir: process.env.SILICA_NEXT_DIST_DIR ?? ".next",
  serverExternalPackages: ["puppeteer-core"],
  outputFileTracingIncludes: {
    "/staff/results/report-cards/pdf": reportPdfAssets,
    "/parent/report-cards/*/*/pdf": reportPdfAssets,
  },
};

export default nextConfig;
