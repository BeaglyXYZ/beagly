import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  // The Me page was renamed Profile; old links still land.
  redirects: async () => [{ source: "/me", destination: "/profile", permanent: true }],
  // The service worker (public/sw.js, offline page only): never cached, so a new version is
  // picked up on the next visit, and it may only run our own scripts.
  headers: async () => [
    {
      source: "/sw.js",
      headers: [
        { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
      ],
    },
  ],
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@beagly/shared", "@beagly/client"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
