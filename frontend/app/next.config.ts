import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  // The Me page was renamed Profile; old links still land.
  redirects: async () => [{ source: "/me", destination: "/profile", permanent: true }],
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
