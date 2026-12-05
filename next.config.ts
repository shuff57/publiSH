import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import { securityHeaders } from "./lib/security-headers";

initOpenNextCloudflareForDev();

const nextConfig: NextConfig = {
  images: {
    // Resizing is done by Cloudflare's Images binding in /api/images (lib/image-loader.ts).
    loader: "custom",
    loaderFile: "./lib/image-loader.ts",
    remotePatterns: [
      {
        protocol: "https",
        hostname: "assets.bigcartel.com",
      },
      {
        protocol: "https",
        hostname: "*.r2.cloudflarestorage.com",
      },
    ],
  },
  // Old example routes now covered by 3D4U pages.
  async redirects() {
    return [
      { source: "/contact", destination: "/custom", permanent: false },
      { source: "/about", destination: "/maker", permanent: false },
      { source: "/products", destination: "/", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        // Everything except the page editor's preview and publiSH's template demos, which may only be
        // framed by the same site (lib/showcase.ts: publiSH's viewer frames /demo/<template>).
        source: "/:path((?!builder/|demo/).*)",
        headers: securityHeaders(process.env.NODE_ENV === "development"),
      },
      {
        source: "/builder/:path*",
        headers: securityHeaders(process.env.NODE_ENV === "development", true),
      },
      {
        source: "/demo/:path*",
        headers: securityHeaders(process.env.NODE_ENV === "development", true),
      },
    ];
  },
  webpack: (config, { dev }) => {
    if (dev) {
      config.watchOptions = {
        ...config.watchOptions,
        ignored: [
          "**/node_modules/**",
          "**/.git/**",
          "**/.next/**",
          "**/.wrangler/**",
          "**/.open-next/**",
        ],
      };
    }
    return config;
  },
};

export default nextConfig;
