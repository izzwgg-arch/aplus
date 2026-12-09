import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  basePath: "/smart-steps",
  // Insurance-letter reading (src/lib/letterText.ts): a native module and a
  // worker-thread OCR engine must load from node_modules, not be bundled.
  serverExternalPackages: ["tesseract.js", "unpdf", "pdfjs-dist", "@napi-rs/canvas"],
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
