import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  basePath: "/smart-steps",
  // Insurance-letter reading (src/lib/letterText.ts): a native module and a
  // worker-thread OCR engine must load from node_modules, not be bundled.
  serverExternalPackages: ["tesseract.js", "unpdf", "pdfjs-dist", "@napi-rs/canvas", "imapflow"],
  // Files attached to an authorization request: 15 MB plus the form itself.
  // Next cuts request bodies at 10 MB when a middleware exists.
  experimental: { proxyClientMaxBodySize: "17mb" },
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
