// A hosted site's side of the makers directory (publish.lefthanddev.com/makers): the owner's opt-in on Admin →
// Settings → Makers market (one row of market_listing, migration 0089), and the card the site answers to publiSH's
// signed daily pull (app/api/publish/market-card, lib/signed-market.ts).
//
// While the shop is listed, Ask AI is off on the site (lib/ai/credits.ts), so nothing on it is sent to an outside AI
// provider by us. It stays off after the owner unticks the listing until publiSH has pulled this site's "not listed"
// answer (card_out, set by app/api/publish/market-card), so the shop has left the directory before Ask AI comes back.
// If the opt-in can't be read, Ask AI stays off too: the promise is the one that has to hold.
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { site } from '@/lib/site';
import { stableSiteKey } from '@/lib/sites';
import { siteOrigin } from '@/lib/page-meta';
import { getMakerPage, SAMPLE_MAKER } from '@/lib/maker';
import { pickWidth } from '@/lib/image-widths';
import { getShopStatus } from '@/lib/go-live';
import { parseJsonField } from '@/lib/utils';
import { isCraft, type CraftSlug } from '@/lib/market-crafts';
import { MAX_PIECES, plain, REFRESH_PATH, signRefreshRequest, type RefreshWhy, type SentCard, type SentPiece } from '@/lib/signed-market';
import { siteReportConnection } from '@/lib/site-report-connection';

export interface MarketListing {
  listed: boolean;
  craft: CraftSlug | '';
  town: string;
  toolsNote: string;
}

export const NOT_LISTED: MarketListing = { listed: false, craft: '', town: '', toolsNote: '' };
export const TOWN_MAX = 60;
export const TOOLS_MAX = 300;

export async function getMarketListing(db: D1Database): Promise<MarketListing> {
  const row = await db.prepare('SELECT listed, craft, town, tools_note FROM market_listing WHERE id = 1').first<{ listed: number; craft: string; town: string; tools_note: string }>();
  if (!row) return NOT_LISTED;
  return { listed: !!row.listed, craft: isCraft(row.craft) ? row.craft : '', town: row.town ?? '', toolsNote: row.tools_note ?? '' };
}

/**
 * Why Ask AI must be off, or null: 'listed' while the owner's tick is on (or the opt-in could not be read), 'leaving'
 * after the tick is off but before publiSH has pulled this site's "not listed" answer (it may still show the card).
 * A shop that never sent publiSH a card has nothing to wait for.
 */
export async function marketAiBlock(db: D1Database): Promise<'listed' | 'leaving' | null> {
  try {
    const row = await db.prepare('SELECT listed, card_out FROM market_listing WHERE id = 1').first<{ listed: number; card_out: number }>();
    if (row?.listed) return 'listed';
    return row?.card_out ? 'leaving' : null;
  } catch (err) {
    console.error('[market] opt-in read failed; Ask AI stays off', (err as { name?: string })?.name ?? 'error');
    return 'listed';
  }
}

/** Whether Ask AI must be off (marketAiBlock). */
export const marketBlocksAi = async (db: D1Database): Promise<boolean> => (await marketAiBlock(db)) !== null;

/**
 * What this site just answered publiSH's signed pull (app/api/publish/market-card): a card means publiSH may show the
 * shop; "not listed" means it has taken it down. Only an untick that is still in place clears it, so a re-tick
 * racing the answer keeps Ask AI off.
 */
export async function noteCardAnswer(db: D1Database, sentCard: boolean): Promise<void> {
  await db.prepare(sentCard ? 'UPDATE market_listing SET card_out = 1 WHERE id = 1' : 'UPDATE market_listing SET card_out = 0 WHERE id = 1 AND listed = 0').run();
}

/** Checks the Settings form. Listing needs a craft from the list; the words are plain text, cut to size. */
export function validateListing(body: unknown): { ok: true; value: MarketListing } | { ok: false; error: string } {
  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const listed = o.listed === true;
  const craft = isCraft(o.craft) ? o.craft : '';
  if (listed && !craft) return { ok: false, error: 'Pick the craft your shop is listed under.' };
  for (const [k, max, label] of [['town', TOWN_MAX, 'Town'], ['toolsNote', TOOLS_MAX, 'How it’s made']] as const) {
    if (o[k] !== undefined && typeof o[k] !== 'string') return { ok: false, error: `${label}: type it as words.` };
    if (typeof o[k] === 'string' && (o[k] as string).trim().length > max) return { ok: false, error: `${label}: ${max} characters at most.` };
  }
  return { ok: true, value: { listed, craft, town: plain(o.town, TOWN_MAX), toolsNote: plain(o.toolsNote, TOOLS_MAX) } };
}

export async function saveMarketListing(db: D1Database, v: MarketListing): Promise<void> {
  await db
    .prepare(
      `INSERT INTO market_listing (id, listed, craft, town, tools_note, updated_at) VALUES (1, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET listed = excluded.listed, craft = excluded.craft, town = excluded.town, tools_note = excluded.tools_note, updated_at = CURRENT_TIMESTAMP`
    )
    .bind(v.listed ? 1 : 0, v.craft, v.town, v.toolsNote)
    .run();
}

/** A photo as a full address on this site: uploaded ones resized for a card (an allowed width), bundled ones as they are. */
export function absolutePhoto(src: string, origin: string, width = 768): string {
  if (/^https:\/\//.test(src)) return src;
  if (!src.startsWith('/') || src.startsWith('//')) return '';
  const w = src.startsWith('/api/images/') && !src.includes('?') ? pickWidth(width) : null;
  return `${origin}${src}${w ? `?w=${w}` : ''}`;
}

/**
 * The maker row (migration 0044) starts as the platform's sample words and placeholder photo, and many owners never
 * change it now that pages are built in Admin → Pages. A card never carries those: the site's own description and the
 * first piece's photo stand in.
 */
const ownTeaser = (t: string) => (t.trim() && t.trim() !== SAMPLE_MAKER.teaser ? t : '');
const ownPortrait = (p: string) => (p && p !== SAMPLE_MAKER.portrait && !p.startsWith('/placeholders/') ? p : '');

/**
 * The card this site answers to publiSH: `{ listed: false }` unless the owner ticked "List my shop". The shop name,
 * the maker's portrait and teaser (lib/maker.ts), and up to MAX_PIECES visible pieces from public menus, each with
 * its first photo. A shop behind its Go Live switch, or with no shop, sends no pieces: their links would not open.
 */
export async function buildCard(db: D1Database, origin = siteOrigin()): Promise<SentCard> {
  const l = await getMarketListing(db);
  if (!l.listed || !l.craft) return { listed: false };
  const base = origin.replace(/\/$/, '');
  const [maker, status] = await Promise.all([getMakerPage(db), getShopStatus(db)]);
  let pieces: SentPiece[] = [];
  if (!site().noShop && !site().showcase && status.live) {
    // Only pieces whose first photo absolutePhoto takes (https://…, or a path on this site), picked in SQL before the
    // limit: publiSH reads a piece missing from a card that isn't full as gone (lib/credits.ts PIECE_GONE), so a run of
    // photo-less pieces must never push one with a photo off the end. Malformed images JSON counts as no photo.
    const { results } = await db
      .prepare(
        `SELECT p.slug, p.name, p.price, p.images FROM products p JOIN menus m ON m.id = p.menu_id
         WHERE p.visible = 1 AND p.archived_at IS NULL AND m.status != 'draft'
           AND CASE WHEN json_valid(p.images) AND json_type(p.images, '$[0]') = 'text' THEN
                 substr(json_extract(p.images, '$[0]'), 1, 8) = 'https://'
                 OR (substr(json_extract(p.images, '$[0]'), 1, 1) = '/' AND substr(json_extract(p.images, '$[0]'), 1, 2) != '//')
               ELSE 0 END
         ORDER BY (m.status = 'current') DESC, m.id DESC, p.position, p.id LIMIT ?`
      )
      .bind(MAX_PIECES)
      .all<{ slug: string; name: string; price: number; images: string | null }>();
    pieces = (results ?? [])
      .map((r) => {
        const images = parseJsonField<unknown>(r.images ?? null);
        const first = Array.isArray(images) && typeof images[0] === 'string' ? images[0] : '';
        return { name: r.name, priceCents: Number.isFinite(Number(r.price)) ? Math.round(Number(r.price) * 100) : null, currency: 'USD', photo: absolutePhoto(first, base), slug: r.slug };
      })
      .filter((p) => p.photo)
      .slice(0, MAX_PIECES);
  }
  return {
    listed: true,
    name: site().name,
    craft: l.craft,
    town: l.town,
    blurb: ownTeaser(maker.teaser) || site().description,
    portrait: absolutePhoto(ownPortrait(maker.portrait), base),
    toolsNote: l.toolsNote,
    shopUrl: base,
    pieces,
  };
}

/**
 * Of the credited slugs publiSH's pull asked about (lib/signed-market.ts readCreditSlugs), those still public pieces
 * on this shop: visible, not archived, on a menu that isn't a draft (the rule of lib/catalog.ts getPublicPiece). Null,
 * "unknown", while the shop is behind its Go Live switch or has no shop: its card sends no pieces then either, and
 * that says nothing about any one piece. publiSH deletes a credit only on a "gone" it heard 7 days in a row.
 */
export async function creditPiecesOnShop(db: D1Database, slugs: string[]): Promise<string[] | null> {
  if (site().noShop || site().showcase || !(await getShopStatus(db)).live) return null;
  const { results } = await db
    .prepare(
      `SELECT p.slug FROM products p JOIN menus m ON m.id = p.menu_id
        WHERE p.slug IN (SELECT value FROM json_each(?)) AND p.visible = 1 AND p.archived_at IS NULL AND m.status != 'draft'`
    )
    .bind(JSON.stringify(slugs))
    .all<{ slug: string }>();
  return [...new Set((results ?? []).map((r) => r.slug))];
}

const DEFAULT_BASE = 'https://publish.lefthanddev.com';

/** The same site-specific connection is used to save and refresh a hosted listing. */
export function marketConnection() {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  const env = process.env as Record<string, unknown>;
  return { ...siteReportConnection(cf, env), siteKey: site().key };
}

export type RefreshAsk = { ok: true } | { ok: false; why: 'no_key' | 'too_soon' | 'refused' | 'unreachable' };

/**
 * "Refresh now": asks publiSH to pull this site's card again (app/api/publish/market-refresh). Signed with the site's
 * own report key; carries no data. publiSH answers at once and pulls afterwards, so this waits a few seconds at most.
 */
export async function askRefresh(opts: { key: string | null; siteKey: string; base?: string; why?: RefreshWhy }, fetcher: typeof fetch = fetch): Promise<RefreshAsk> {
  if (!opts.key) return { ok: false, why: 'no_key' };
  try {
    const why = opts.why ?? '';
    const siteKey = stableSiteKey(opts.siteKey);
    const headers = await signRefreshRequest(opts.key, siteKey, undefined, why);
    const base = (opts.base || DEFAULT_BASE).replace(/\/$/, '');
    const query = `site=${encodeURIComponent(siteKey)}${why ? `&why=${why}` : ''}`;
    const res = await fetcher(`${base}${REFRESH_PATH}?${query}`, { method: 'POST', headers, redirect: 'manual', signal: AbortSignal.timeout(4000) });
    if (res.status === 202) return { ok: true };
    return { ok: false, why: res.status === 429 ? 'too_soon' : 'refused' };
  } catch {
    return { ok: false, why: 'unreachable' };
  }
}
