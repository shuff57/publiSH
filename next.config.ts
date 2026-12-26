import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import { REVIEW_PHOTO_CSP, securityHeaders } from "./lib/security-headers";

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
      {
        // A buyer's review photo (app/api/review-photos/[id]): a picture, never a page. The last rule that matches wins,
        // so this replaces the site's page policy with one that runs and loads nothing, should it ever be opened as a page.
        source: "/api/review-photos/:id",
        headers: [{ key: "Content-Security-Policy", value: REVIEW_PHOTO_CSP }],
      },
      {
        // The cart reminder's link back (lib/cart-reminders.ts): its path carries the cart, signed. Never cached or
        // indexed, and it sends no Referer to anywhere it links.
        source: "/cart/resume/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        // A class pass's page (lib/class-passes.ts): its path carries the holder's link token. Never cached or indexed,
        // and no Referer onward.
        source: "/pass/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        // The page after paying for a class pass: its path carries the purchase's view token.
        source: "/classes/passes/thanks/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        // The lost pass code page answers about an email: never cached or indexed.
        source: "/classes/passes/lost",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        // A quote's pay page (lib/quotes.ts): its path names the quote. Never cached or indexed, and no Referer onward.
        source: "/quote/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        // Gift cards (lib/gift-cards.ts): the page after paying and the buyer's change link carry a token, and the
        // balance page answers about a code. Never cached or indexed, and no Referer onward.
        source: "/gift-cards/:path(thanks|manage|balance)/:rest*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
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
