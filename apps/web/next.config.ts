import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  serverExternalPackages: ["@electric-sql/pglite"],
  // The in-memory demo reads its migrations and its WebAssembly from disk at run time.
  outputFileTracingIncludes: { "/**": ["./drizzle/**", "./node_modules/@electric-sql/pglite/dist/*.{wasm,data,js,cjs}"] },
  poweredByHeader: false,
  headers: async () => [{
    source: "/:path*",
    headers: [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "same-origin" },
      { key: "Strict-Transport-Security", value: "max-age=31536000" },
    ],
  }],
};
export default config;
