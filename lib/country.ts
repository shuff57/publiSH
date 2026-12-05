import { getCloudflareContext } from '@opennextjs/cloudflare';

// Visitor country for the consent gate: the cf-ipcountry header first, then
// the Workers request context. Null when unknown (treated as opt-in required).
export function cfCountry(req: Request): string | null {
  const h = req.headers.get('cf-ipcountry');
  if (h && h.length === 2 && h !== 'XX' && h !== 'T1') return h.toUpperCase();
  try {
    const { cf } = getCloudflareContext();
    const c = (cf as { country?: string } | undefined)?.country;
    if (typeof c === 'string' && c.length === 2) return c.toUpperCase();
  } catch {
    // no cf context (e.g. local dev)
  }
  return null;
}
