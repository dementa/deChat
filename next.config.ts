import type { NextConfig } from "next";

/** One id per build: the app compares its own with the server's to notice it's out of date. */
const BUILD = process.env.NODE_ENV === "production" ? Date.now().toString(36) : "dev";

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_BUILD: BUILD },
  // Self-contained server bundle for deploying to the VPS (see deploy/deploy.sh)
  output: "standalone",
  // Let testers on the public tunnel get hot reload in dev
  // …and phones on the same Wi-Fi (plus 127.0.0.1 for a second test login).
  allowedDevOrigins: ["*.trycloudflare.com", "127.0.0.1", "172.20.10.*", "192.168.*.*", "10.*.*.*"],
  cacheComponents: true,
  partialPrefetching: true,
  async rewrites() {
    // Browsers ask for /favicon.ico on their own; serve the app icon.
    return [{ source: "/favicon.ico", destination: "/icons/icon-192.png" }];
  },
  async headers() {
    return [
      {
        // The service worker must always be re-checked so updates roll out.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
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
