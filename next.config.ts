import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components are off: the app has no cached server data, and the
  // Cloudflare adapter (OpenNext) does not fully support them yet.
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
