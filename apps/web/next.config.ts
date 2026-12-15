import type { NextConfig } from "next";

const reportPdfAssets = [
  "./app/report-cards/report-card.module.css",
  "./node_modules/@fontsource/arimo/files/arimo-latin*-normal.woff2",
  "./node_modules/react-dom/server.node.js",
  "./node_modules/react-dom/cjs/react-dom-server*.js",
];

const nextConfig: NextConfig = {
  devIndicators: false,
  logging: { serverFunctions: false },
  allowedDevOrigins: ["*.localhost", "silica-ops.test"],
  distDir: process.env.SILICA_NEXT_DIST_DIR ?? ".next",
  async headers() {
    return ["/platform/:path*", "/register-school", "/verify-email", "/school-email", "/request-school-review", "/reset-password"].map((source) => ({
      source,
      headers: [
        { key: "Cache-Control", value: "no-store" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" },
      ],
    }));
  },
  serverExternalPackages: ["puppeteer-core"],
  outputFileTracingIncludes: {
    "/staff/results/report-cards/pdf": reportPdfAssets,
    "/parent/report-cards/*/*/pdf": reportPdfAssets,
  },
};

export default nextConfig;
