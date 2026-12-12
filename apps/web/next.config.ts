import type { NextConfig } from "next";

/**
 * Hosts besides localhost that you open the dev server at, such as a tunnel.
 * They come from AUTH_TRUSTED_ORIGINS in .env.local, the same list that may
 * sign in, so one setting covers both.
 */
const devHosts = (process.env.AUTH_TRUSTED_ORIGINS ?? "")
  .split(",")
  .map((origin) => URL.parse(origin.trim())?.hostname)
  .filter((host): host is string => Boolean(host));

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: devHosts,
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  redirects() {
    return [
      {
        source: "/liabilities/:id(hdfc-cc|icici-cc)",
        destination: "/credit-cards/:id",
        permanent: true,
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
