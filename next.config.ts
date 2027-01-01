import type { NextConfig } from "next";
const config: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  outputFileTracingRoot: import.meta.dirname,
  serverExternalPackages: ["better-sqlite3", "sharp"],
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: [
    { key: "x-content-type-options", value: "nosniff" }, { key: "referrer-policy", value: "no-referrer" }, { key: "x-frame-options", value: "DENY" },
    { key: "permissions-policy", value: "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)" },
  ] }],
};
export default config;
