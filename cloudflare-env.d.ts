// Type declarations for Cloudflare bindings (matches wrangler.toml)
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
interface CloudflareEnv {
  DB: D1Database;
  IMAGES: R2Bucket;
  /** Cloudflare Images binding (resizing in /api/images); see app/api/images/[...key]/route.ts. */
  IMG?: unknown;
  /** publiSH's Worker only: the makers directory's free card photos (bucket publish-market); see lib/market-bucket.ts. */
  MARKET?: R2Bucket;
}
