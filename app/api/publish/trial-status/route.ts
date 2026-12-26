import { getD1 } from '@/lib/db';
import { boardRows } from '@/lib/publish-owner-sites';
import { readLedger, siteState, stageFor } from '@/lib/trials';
import { site } from '@/lib/site';
import { resolveSiteKey } from '@/lib/sites';
import { markInUse, readDomains } from '@/lib/custom-domains';
import { DOMAIN_STATUS_MAX_AGE_MS } from '@/lib/site-stage';
import { SITE_STATUS_CACHE_SECONDS } from '@/lib/trial-state';

// GET /api/publish/trial-status?site=<key> (publiSH's Worker only): one word, open, paused or down, for a
// trial site (or a paying customer's, once it has BILLING = "live": lib/site-pause.ts) to ask about itself
// (lib/trial-state.ts). Public on purpose and says nothing else: no
// names, dates or prices. An unknown site, or any trouble, answers "open", so a mistake here can never
// take a customer's site offline.
// `stage` (preview, trial or live) is for a site that takes its stage from the board (lib/site-stage.ts); older
// sites read only `state`. No row: no stage, and the site keeps what it has.
// `domain` is the site's own domain once it is in use (it is then the site's address in every stage) and `waiting` one
// that is verified but not in use yet (lib/site-domain.ts). Both are public anyway: they are the site's own addresses.
const reply = (state: string, stage: string | null = null, d: { domain?: string; waiting?: string; serving?: string } = {}) => {
  const expiry = d.domain ? { domainExpiresAt: Date.now() + SITE_STATUS_CACHE_SECONDS * 1000 + DOMAIN_STATUS_MAX_AGE_MS } : {};
  return Response.json(stage ? { state, stage, ...d, ...expiry } : { state }, { headers: { 'cache-control': `public, max-age=${SITE_STATUS_CACHE_SECONDS}` } });
};

export async function GET(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  // A site on older code, or 4U3D (which asks with its stable key, 3d4u), is its site under the current key.
  const key = resolveSiteKey(new URL(req.url).searchParams.get('site') ?? '');
  try {
    // A built-in site, or a provisioned one the ledger lists (lib/publish-owner-sites.ts). Anyone else: open.
    const db = getD1();
    if (!(await boardRows(db)).some((r) => r.key === key)) return reply('open');
    const row = (await readLedger(db)).get(key);
    const stage = stageFor(row);
    // A verified domain becomes the address the first time the site is live (the owner's decision 2); the board marks it
    // too, this covers a site made live while nobody had the board open.
    await markInUse(db, key, stage);
    const d = (await readDomains(db)).get(key);
    // Only while Cloudflare verifies it: a domain whose records stopped working (the daily check) gives the site back its
    // lefthanddev address until they are fixed (the owner's choice, 2026-12-10).
    if (d?.status !== 'verified') return reply(siteState(row), stage);
    if (d.withdrawnAt) return reply(siteState(row), stage, { serving: d.hostname });
    if (d.inUseAt && d.shopRouteReady !== false) {
      return reply(siteState(row), stage, { domain: d.hostname, ...(d.shopRouteReady ? { serving: d.hostname } : {}) });
    }
    // Older Workers ignore serving. Sending them waiting would redirect back to the platform and can form a loop.
    return reply(siteState(row), stage, d.shopRouteReady !== undefined ? { serving: d.hostname } : { waiting: d.hostname });
  } catch {
    return reply('open');
  }
}
