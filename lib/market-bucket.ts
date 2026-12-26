// The makers directory's own R2 bucket (wrangler.toml binding MARKET, bucket publish-market) on publiSH's Worker:
// the free cards' photos (lib/market-cards.ts). Null when the binding is missing (next dev without it, tests).
import { getCloudflareContext } from '@opennextjs/cloudflare';

export function marketBucket(): R2Bucket | null {
  try {
    return ((getCloudflareContext().env as unknown as { MARKET?: R2Bucket }).MARKET) ?? null;
  } catch {
    return null;
  }
}
