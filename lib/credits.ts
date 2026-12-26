import { resolveSiteKey } from './sites';
import { siteStatement } from './site-key-db';
// "Made together" credits on the makers market (migration 0111). A listed maker marks a piece they sell as made with
// another listed maker; publiSH emails the partner, and only when the partner says yes does "Made with <partner>"
// show: on the piece on the seller's shop, in the directory (a badge, and a "Pieces I helped make" row on the
// partner's page), and on a hosted partner's own shop. publiSH handles no money for this: the seller sells, the
// makers settle between themselves (owner decision, 2026-12-11).
//
// The rules (owner decisions, 2026-12-11/12):
// - Nothing shows until the partner accepts. A request nobody answers expires after CREDIT_TTL_SEC.
// - Either side can remove an accepted credit at any time; it goes everywhere at the next read. A partner's Remove
//   keeps the row as 'removed' for CREDIT_TTL_SEC, like a decline, so the seller can't ask again at once.
// - Only listed makers can be sellers or partners, and a credit shows only while both are listed (it comes back
//   when they are listed again). Deleting a card deletes its credits (ON DELETE CASCADE on makers).
// - Neither side ever sees the other's address: the email goes from publiSH with no Reply-To, and nothing here
//   returns an address to anyone but the sender of the email.
// - Asking is limited per seller (ASKS_PER_DAY). The slot is claimed in one statement before the email goes, so
//   parallel asks can't pass the limit together.
//
// Who is signed in comes from the makers' own emailed link (lib/market-cards.ts sessionSignIn): the address it went
// to, and the one hosted shop the link was for. One shop per link (owner decision, 2026-12-12): a sign-in acts for
// the address's own free card, if it has one, and ONE hosted shop whose ledger address it is (signedInScope): the shop
// the request email was about (its link carries the shop, /makers/credits?for=<id>), or for a plain sign-in the first
// listed one, as the collab board picks. The address's other shops are named, to be answered from their own emails.
// Hosted shops ask from their own admin over a signed request (lib/signed-credits.ts, app/api/publish/credits).
//
// A hosted seller's piece photo is copied to publiSH (lib/credit-photos.ts) and shown from there, never from the
// seller's site; a card's photos are on publiSH already.
//
// Relative imports only (custom-worker.js runs purgeCredits).
import { escapeHtml } from './email/templates/_layout';
import { makerPath } from './market-crafts';
import { MAX_CREDIT_SLUGS, MAX_PIECES, plain, safeHttps } from './signed-market';
import { creditPhotoPath, dropCreditPhotos, sweepCreditPhotos } from './credit-photos';
import type { SendEmailInput } from './email/transport';

type Db = D1Database;
type Row = Record<string, unknown>;

/** A request nobody answers goes after 30 days; a declined or removed one stays (so it can't be asked again) for 30 days. */
export const CREDIT_TTL_SEC = 30 * 86_400;
/**
 * A maker off the market (pending or hidden) this long in a row has left it: their credits are deleted. Until then a
 * credit only hides, and comes back if they are listed again. The same days and the same record of who is off
 * (collab_unlisted, kept by the collab board's daily cleanup, lib/collab-purge.ts) as the collab board's posts.
 */
export const LEFT_DAYS = 90;
/** Credit requests one seller may send in a day. */
export const ASKS_PER_DAY = 10;
/**
 * A hosted shop's piece missing from its card is taken as gone only when the daily pull is this fresh, and only while
 * the card holds fewer than MAX_PIECES pieces (the pull sends at most that many, so a full card proves nothing).
 */
export const FRESH_PULL_SEC = 2 * 86_400;
/**
 * A hosted shop's credit whose piece the daily cleanup has found missing from the shop's fresh pulls this long in a row
 * is deleted with its photo (the shop's own message, lib/credits-site.ts, may never have got through).
 */
export const GONE_DAYS = 7;
export const MARKET_ORIGIN = 'https://publish.lefthanddev.com';
/** A preview's made-up editor address (migration 0063) is never emailed. */
const PREVIEW_ADDRESS = /@preview\.lefthanddev\.com$/i;

const nowSec = () => Math.floor(Date.now() / 1000);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const changed = (r: unknown) => !!(r as { meta?: { changes?: number } })?.meta?.changes;

// ── Pieces ────────────────────────────────────────────────────────────────────────────────────────

/** A hosted shop's piece by slug, or a free card's piece by its photo key. */
export type PieceRef = { kind: 'site'; slug: string } | { kind: 'card'; key: string };

const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const CARD_KEY = /^cards\/[a-f0-9]{24}\/[a-f0-9]{24}\.(jpg|png|webp)$/;

export const refText = (r: PieceRef) => (r.kind === 'site' ? `site:${r.slug}` : `card:${r.key}`);
export function readRef(s: string): PieceRef | null {
  if (s.startsWith('site:') && SLUG.test(s.slice(5))) return { kind: 'site', slug: s.slice(5) };
  if (s.startsWith('card:') && CARD_KEY.test(s.slice(5))) return { kind: 'card', key: s.slice(5) };
  return null;
}

/** A photo as a full address on publiSH (`origin`: the publiSH answering, staging or live). Only publiSH's own paths. */
export const fullPhoto = (src: string, origin = MARKET_ORIGIN) => (src.startsWith('/') && !src.startsWith('//') ? `${origin.replace(/\/$/, '')}${src}` : '');

// ── Makers ────────────────────────────────────────────────────────────────────────────────────────

export interface CreditMaker {
  id: number;
  slug: string;
  kind: 'hosted' | 'card';
  siteKey: string | null;
  name: string;
  shopUrl: string;
  listed: boolean;
}

const toMaker = (r: Row): CreditMaker => ({
  id: Number(r.id),
  slug: str(r.slug),
  kind: r.kind === 'card' ? 'card' : 'hosted',
  siteKey: typeof r.site_key === 'string' ? resolveSiteKey(r.site_key) : null,
  name: str(r.name),
  shopUrl: str(r.shop_url),
  listed: r.status === 'listed',
});

export async function creditMaker(db: Db, id: number): Promise<CreditMaker | null> {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const r = await db.prepare('SELECT id, slug, kind, site_key, name, shop_url, status FROM makers WHERE id = ?').bind(id).first<Row>();
  return r ? toMaker(r) : null;
}

export async function makerForSite(db: Db, siteKey: string): Promise<CreditMaker | null> {
  const r = await siteStatement(db, `SELECT id, slug, kind, site_key, name, shop_url, status FROM makers WHERE kind = 'hosted' AND site_key = ?site`, siteKey).first<Row>();
  return r ? toMaker(r) : null;
}

/**
 * Where a maker is emailed: a card's own address, or a hosted shop's ledger address (hosted_sites.editor_email, which
 * only publiSH's owner types; never a preview's made-up one). Used only to send the request email and to check a
 * sign-in; never shown to anyone.
 */
export async function makerAddress(db: Db, m: Pick<CreditMaker, 'id' | 'kind' | 'siteKey'>): Promise<string | null> {
  const row =
    m.kind === 'card'
      ? await db.prepare(`SELECT owner_email AS e FROM makers WHERE id = ? AND kind = 'card'`).bind(m.id).first<{ e: string | null }>()
      : await siteStatement(db, 'SELECT editor_email AS e FROM hosted_sites WHERE site_key = ?site', m.siteKey ?? '').first<{ e: string | null }>();
  const e = str(row?.e).trim().toLowerCase();
  if (!e || PREVIEW_ADDRESS.test(e) || /[\r\n\s<>,;"]/.test(e) || !/^[^@]+@[^@]+\.[^@]+$/.test(e)) return null;
  return e;
}

/** The listed makers a seller can pick, by name. Public facts only (the directory shows them all). */
export async function pickableMakers(db: Db, exceptId: number | null): Promise<{ id: number; name: string; craft: string }[]> {
  const { results } = await db
    .prepare(`SELECT id, name, craft FROM makers WHERE status = 'listed' AND id != ? ORDER BY name COLLATE NOCASE, id LIMIT 500`)
    .bind(exceptId ?? 0)
    .all<Row>();
  return (results ?? []).map((r) => ({ id: Number(r.id), name: str(r.name), craft: str(r.craft) }));
}

/**
 * Every maker an address owns: its free card, and every hosted shop whose ledger address it is, whatever their status.
 * Each is checked again with makerAddress (the one rule for a maker's address), so a changed ledger address, or a
 * preview's made-up one, owns nothing.
 */
export async function ownedMakers(db: Db, email: string): Promise<CreditMaker[]> {
  const e = email.trim().toLowerCase();
  if (!e) return [];
  const { results } = await db
    .prepare(
      `SELECT id, slug, kind, site_key, name, shop_url, status FROM makers
        WHERE (kind = 'card' AND lower(owner_email) = ?)
           OR (kind = 'hosted' AND site_key IN (SELECT site_key FROM hosted_sites WHERE lower(trim(editor_email)) = ?))
        ORDER BY kind = 'hosted', name COLLATE NOCASE, id`
    )
    .bind(e, e)
    .all<Row>();
  const out: CreditMaker[] = [];
  for (const r of results ?? []) {
    const m = toMaker(r);
    if ((await makerAddress(db, m)) === e) out.push(m);
  }
  return out;
}

/**
 * What a sign-in acts for: the address's own card (if any) and ONE of its hosted shops, the one the link was for
 * (`makerId`, checked to still be the address's) or, with none, the first listed one (then the lowest id), as the
 * collab board picks. `others`: the address's other shops, which this sign-in can't act for. Both empty when signed out.
 */
export async function signedInScope(db: Db, signIn: { email: string; makerId?: number | null } | null): Promise<{ acting: CreditMaker[]; others: CreditMaker[] }> {
  if (!signIn) return { acting: [], others: [] };
  const owned = await ownedMakers(db, signIn.email);
  const card = owned.find((m) => m.kind === 'card') ?? null;
  const shops = owned.filter((m) => m.kind === 'hosted').sort((a, b) => Number(b.listed) - Number(a.listed) || a.id - b.id);
  const shop = typeof signIn.makerId === 'number' ? (shops.find((m) => m.id === signIn.makerId) ?? null) : (shops[0] ?? null);
  return { acting: [card, shop].filter((m): m is CreditMaker => !!m), others: shops.filter((m) => m !== shop) };
}

/** The makers a sign-in acts for (signedInScope); none when signed out. */
export async function signedInMakers(db: Db, signIn: { email: string; makerId?: number | null } | null): Promise<CreditMaker[]> {
  return (await signedInScope(db, signIn)).acting;
}

/** A credit's two makers, to pick which of the signed-in makers acts on it. */
export async function creditParties(db: Db, creditId: number): Promise<{ sellerId: number; partnerId: number } | null> {
  if (!Number.isSafeInteger(creditId) || creditId < 1) return null;
  const r = await db.prepare('SELECT seller_id, partner_id FROM maker_credits WHERE id = ?').bind(creditId).first<Row>();
  return r ? { sellerId: Number(r.seller_id), partnerId: Number(r.partner_id) } : null;
}

// ── Asking ────────────────────────────────────────────────────────────────────────────────────────

export interface AskPiece {
  ref: PieceRef;
  name: string;
  photo: string;
  url: string;
}

export type AskResult = 'sent' | 'not_listed' | 'self' | 'no_partner' | 'exists' | 'busy' | 'not_sent';

/** The email the partner gets. Header values are one line (plain()); the HTML part is escaped; no Reply-To. */
export function creditEmail(p: {
  to: string;
  sellerName: string;
  sellerSlug: string;
  partnerName: string;
  pieceName: string;
  origin?: string;
  /** A hosted partner's maker id: the answer link signs in for that shop only (lib/credits.ts signedInScope). */
  partnerShopId?: number | null;
}): SendEmailInput | null {
  const to = p.to.trim();
  if (!to || /[\r\n]/.test(to)) return null;
  const origin = (p.origin || MARKET_ORIGIN).replace(/\/$/, '');
  const seller = plain(p.sellerName, 80) || 'A maker';
  const partner = plain(p.partnerName, 80) || 'you';
  const piece = plain(p.pieceName, 80) || 'a piece';
  const shopId = Number.isSafeInteger(p.partnerShopId) && Number(p.partnerShopId) > 0 ? Number(p.partnerShopId) : null;
  const answer = `${origin}/makers/credits${shopId ? `?for=${shopId}` : ''}`;
  const page = `${origin}${makerPath(p.sellerSlug)}`;
  const subject = plain(`${seller} made “${piece}” with you?`, 160);
  const text = [
    `${seller} says they made “${piece}” with ${partner}, and asked to show “Made with ${partner}” on it.`,
    '',
    'Nothing shows until you say yes. Answer here (sign in with this address):',
    answer,
    '',
    `${seller} on the makers market: ${page}`,
    '',
    'If you don’t answer within 30 days, the request goes away. You can remove the credit later at any time.',
    'publiSH sent this because a maker on its makers market asked. We didn’t share your address with them.',
  ].join('\n');
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;line-height:1.55;color:#1d1b18;max-width:560px">
<p><strong>${escapeHtml(seller)}</strong> says they made “${escapeHtml(piece)}” with ${escapeHtml(partner)}, and asked to show “Made with ${escapeHtml(partner)}” on it.</p>
<p>Nothing shows until you say yes.</p>
<p><a href="${escapeHtml(answer)}">Answer on the makers market</a> (sign in with this address).</p>
<p>${escapeHtml(seller)} on the makers market: <a href="${escapeHtml(page)}">${escapeHtml(page.replace(/^https:\/\//, ''))}</a></p>
<p style="color:#6b645b;font-size:.9em">If you don’t answer within 30 days, the request goes away. You can remove the credit later at any time. publiSH sent this because a maker on its makers market asked. We didn’t share your address with them.</p>
</body></html>`;
  return { to, subject, text, html, kind: 'credit_request' };
}

/**
 * One credit request: the one place that decides. Both makers must be listed and different; the same piece can't be
 * asked of the same partner twice while a request or credit stands (a declined or removed one counts for 30 days).
 * Then the seller's daily slot is claimed in one statement, the request is written, and the email goes. If the email
 * fails, the request is taken back (the slot stays used). A partner with no address publiSH can email gets the
 * request all the same, unsent, and the seller hears 'sent' either way: the answer never says whether a maker has an
 * address (it expires unanswered like any other).
 */
export async function askCredit(
  db: Db,
  sellerId: number,
  partnerId: number,
  piece: AskPiece,
  { send, now = nowSec(), origin }: { send: (m: SendEmailInput) => Promise<{ success: boolean }>; now?: number; origin?: string }
): Promise<AskResult> {
  if (sellerId === partnerId) return 'self';
  const [seller, partner] = await Promise.all([creditMaker(db, sellerId), creditMaker(db, partnerId)]);
  if (!seller || !seller.listed) return 'not_listed';
  if (!partner || !partner.listed) return 'no_partner';
  const name = plain(piece.name, 80);
  const url = safeHttps(piece.url)?.href ?? '';
  const photo = piece.photo.startsWith('/makers/photo/') ? piece.photo : (safeHttps(piece.photo)?.href ?? '');
  if (!name || !url) return 'not_sent';
  const to = await makerAddress(db, partner);
  const ref = refText(piece.ref);
  // An expired request for this piece and partner no longer stands.
  await db.prepare(`DELETE FROM maker_credits WHERE seller_id = ? AND piece_ref = ? AND partner_id = ? AND status = 'pending' AND created_at <= ?`).bind(sellerId, ref, partnerId, now - CREDIT_TTL_SEC).run();
  if (await db.prepare('SELECT 1 AS x FROM maker_credits WHERE seller_id = ? AND piece_ref = ? AND partner_id = ?').bind(sellerId, ref, partnerId).first()) return 'exists';
  const slot = await db
    .prepare(`INSERT INTO credit_asks (seller_id, asked_at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM credit_asks WHERE seller_id = ? AND asked_at > ?) < ?`)
    .bind(sellerId, now, sellerId, now - 86_400, ASKS_PER_DAY)
    .run();
  if (!changed(slot)) return 'busy';
  const made = await db
    .prepare(
      `INSERT OR IGNORE INTO maker_credits (seller_id, partner_id, piece_ref, piece_name, piece_photo, piece_url, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
    )
    .bind(sellerId, partnerId, ref, name, photo, url, now)
    .run();
  if (!changed(made)) return 'exists';
  if (!to) return 'sent';
  const mail = creditEmail({ to, sellerName: seller.name, sellerSlug: seller.slug, partnerName: partner.name, pieceName: name, origin, partnerShopId: partner.kind === 'hosted' ? partner.id : null });
  const sent = mail ? await send(mail).catch(() => ({ success: false })) : { success: false };
  if (sent.success) return 'sent';
  await db.prepare(`DELETE FROM maker_credits WHERE seller_id = ? AND piece_ref = ? AND partner_id = ? AND status = 'pending'`).bind(sellerId, ref, partnerId).run();
  return 'not_sent';
}

// ── Answering and removing ────────────────────────────────────────────────────────────────────────

/**
 * The partner's Accept or Decline, on a request that is still open and theirs. Accepting needs both makers listed now
 * (the seller's check is in the same statement); a seller who isn't is 'gone' to the partner, never 'not_listed',
 * which would read as being about the partner. 'gone': no such open request (answered, withdrawn, expired, someone
 * else's, or a seller off the market).
 */
export async function answerCredit(db: Db, partner: CreditMaker, creditId: number, accept: boolean, now = nowSec()): Promise<'ok' | 'gone' | 'not_listed'> {
  if (accept && !partner.listed) return 'not_listed';
  const res = await db
    .prepare(
      `UPDATE maker_credits SET status = ?, answered_at = ? WHERE id = ? AND partner_id = ? AND status = 'pending' AND created_at > ?
          ${accept ? `AND EXISTS (SELECT 1 FROM makers s WHERE s.id = maker_credits.seller_id AND s.status = 'listed')` : ''}`
    )
    .bind(accept ? 'accepted' : 'declined', now, creditId, partner.id, now - CREDIT_TTL_SEC)
    .run();
  return changed(res) ? 'ok' : 'gone';
}

/**
 * Removes a credit: the seller can withdraw a request or remove an accepted credit (the row goes); the partner can
 * remove an accepted one (the row stays as 'removed' until the daily cleanup, so the seller can't ask them about that
 * piece again for CREDIT_TTL_SEC, as after a decline). A declined request stays too. Listed or not: either side can
 * always take their name off. The stored photo goes at once (`bucket`; the cleanup's sweep takes it otherwise).
 */
export async function removeCredit(db: Db, makerId: number, creditId: number, { bucket, now = nowSec() }: { bucket?: R2Bucket | null; now?: number } = {}): Promise<boolean> {
  const row = await db.prepare('SELECT photo_key FROM maker_credits WHERE id = ?').bind(creditId).first<{ photo_key: string | null }>();
  if (!row) return false;
  const [asSeller, asPartner] = await db.batch([
    db.prepare(`DELETE FROM maker_credits WHERE id = ? AND seller_id = ? AND status IN ('pending', 'accepted')`).bind(creditId, makerId),
    db.prepare(`UPDATE maker_credits SET status = 'removed', answered_at = ?, photo_key = NULL WHERE id = ? AND partner_id = ? AND status = 'accepted'`).bind(now, creditId, makerId),
  ]);
  const done = changed(asSeller) || changed(asPartner);
  if (done) await dropCreditPhotos(bucket, [row.photo_key]);
  return done;
}

/**
 * The shop's own word about one of its pieces (site_checked_at, site_missing), stamped `now`: what a removal it sent,
 * or its answer in the daily pull (lib/market.ts, recordCreditCheck), last said. ISO text, like makers.refreshed_at.
 */
const shopWord = (now: number) => new Date(now * 1000).toISOString();

/**
 * A hosted seller's piece went (deleted, archived, hidden, unpublished, its menu set to draft). Owner rule (2026-12-12):
 * hide now, delete after 7 days. Its open requests and credits are hidden at once (the shop's word is "gone") and their
 * 7 days start (gone_since); nothing is deleted here. If the piece comes back (pieceChanged, or the daily pull finds it),
 * they show again as they were, with no new yes from the partner. Still gone GONE_DAYS in a row, the daily cleanup
 * deletes them with their photos (purgeCredits). Returns how many were hidden.
 */
export async function pieceGone(db: Db, sellerId: number, slug: string, now = nowSec()): Promise<number> {
  const res = await db
    .prepare(
      `UPDATE maker_credits SET site_missing = 1, site_checked_at = ?, gone_since = coalesce(gone_since, ?)
        WHERE seller_id = ? AND piece_ref = ? AND status IN ('pending', 'accepted')`
    )
    .bind(shopWord(now), now, sellerId, refText({ kind: 'site', slug }))
    .run();
  return Number((res as { meta?: { changes?: number } })?.meta?.changes ?? 0);
}

/**
 * A hosted seller renamed a piece or changed its main photo: the saved name and photo address follow on its open
 * requests and credits. Returns the credits whose photo must be fetched again (their old copy is dropped when the new
 * one is stored; a piece with no photo now drops it at once).
 */
export async function pieceChanged(
  db: Db,
  sellerId: number,
  slug: string,
  piece: { name: string; photo?: string },
  bucket?: R2Bucket | null,
  now = nowSec()
): Promise<number[]> {
  const ref = refText({ kind: 'site', slug });
  const name = plain(piece.name, 80);
  // No photo given (one publiSH won't take, app/api/publish/credits): the kept one stays as it is.
  const photo = piece.photo === undefined ? null : (safeHttps(piece.photo)?.href ?? '');
  const { results } = await db
    .prepare(`SELECT id, piece_photo, photo_key FROM maker_credits WHERE seller_id = ? AND piece_ref = ? AND status IN ('pending', 'accepted')`)
    .bind(sellerId, ref)
    .all<{ id: number; piece_photo: string; photo_key: string | null }>();
  const rows = results ?? [];
  if (!rows.length) return [];
  const moved = photo === null ? [] : rows.filter((r) => r.piece_photo !== photo);
  await db.batch([
    // The shop sends a change only for a piece that is on it now: its word is "there", so a credit hidden by an
    // earlier "gone" shows again, and its 7 days stop.
    db
      .prepare(`UPDATE maker_credits SET site_missing = 0, site_checked_at = ?, gone_since = NULL WHERE seller_id = ? AND piece_ref = ? AND status IN ('pending', 'accepted')`)
      .bind(shopWord(now), sellerId, ref),
    ...(name ? [db.prepare(`UPDATE maker_credits SET piece_name = ? WHERE seller_id = ? AND piece_ref = ? AND status IN ('pending', 'accepted')`).bind(name, sellerId, ref)] : []),
    ...moved.map((r) => db.prepare(`UPDATE maker_credits SET piece_photo = ?${photo ? '' : ', photo_key = NULL'} WHERE id = ?`).bind(photo, r.id)),
  ]);
  if (photo === null) return [];
  if (!photo) {
    await dropCreditPhotos(bucket, moved.map((r) => r.photo_key));
    return [];
  }
  return moved.map((r) => Number(r.id));
}

// ── What shows ────────────────────────────────────────────────────────────────────────────────────

export interface ShownCredit {
  id: number;
  ref: PieceRef;
  pieceName: string;
  photo: string;
  url: string;
  seller: { id: number; slug: string; name: string; shopUrl: string };
  partner: { id: number; slug: string; name: string; kind: 'hosted' | 'card' };
}

const live = (col: string) =>
  `(SELECT mp.${col} FROM maker_pieces mp WHERE mp.maker_id = c.seller_id AND c.piece_ref = 'card:' || mp.photo_key ORDER BY mp.position, mp.id LIMIT 1)`;

/**
 * Whether the credited piece is gone from the seller's shop (two `?`, both the freshest pull that counts, as ISO text).
 * A card's piece: not on the card. A hosted shop's piece, by the shop's own word first (site_missing, site_checked_at:
 * a removal it sent, lib/credits-site.ts, or its answer in the daily pull, lib/signed-market.ts), however full its card:
 * - its last word was "gone": hidden until it says the piece is there again (so a shop with more pieces than one pull
 *   asks about never flickers on the days a piece isn't asked about);
 * - its word "there" counts while it is fresh;
 * - else (a site on older code, a "there" gone stale, a shop behind its Go Live switch) the card, while the pull is
 *   fresh: missing from it, when it isn't full and the credit has a photo (the pull leaves out photo-less pieces). A
 *   shop behind Go Live sends no pieces: its credits hide too, as their links wouldn't open.
 * Reads `c` and `s`.
 */
const PIECE_GONE = `CASE WHEN s.kind = 'card' THEN ${live('id')} IS NULL
  WHEN c.site_checked_at IS NOT NULL AND c.site_missing = 1 THEN 1
  WHEN c.site_checked_at > ? THEN 0
  ELSE s.refreshed_at IS NOT NULL AND s.refreshed_at > ?
   AND c.piece_photo != ''
   AND (SELECT COUNT(*) FROM maker_pieces mp WHERE mp.maker_id = s.id) < ${MAX_PIECES}
   AND NOT EXISTS (SELECT 1 FROM maker_pieces mp WHERE mp.maker_id = s.id AND mp.url LIKE '%/piece/' || substr(c.piece_ref, 6))
  END`;
const freshPull = () => new Date(Date.now() - FRESH_PULL_SEC * 1000).toISOString();

/** A credit's photo, as a path on publiSH: a card piece's own photo, or the copy kept of a hosted shop's (lib/credit-photos.ts). */
const photoOf = (r: Row, cardPhoto: unknown) => (r.s_kind === 'card' ? str(cardPhoto) : r.photo_key ? creditPhotoPath(Number(r.id)) : '');

/**
 * The one rule for what shows: accepted, both makers listed, and the piece still on the seller's shop (PIECE_GONE).
 * A card piece's name, photo and link are read from the card as it is now. `extra` narrows it (bound by `args`).
 */
async function shown(db: Db, extra = '', args: unknown[] = []): Promise<ShownCredit[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.piece_ref, c.photo_key, s.kind AS s_kind,
              CASE WHEN s.kind = 'card' THEN ${live('name')} ELSE c.piece_name END AS piece_name,
              CASE WHEN s.kind = 'card' THEN ${live('photo')} ELSE '' END AS card_photo,
              CASE WHEN s.kind = 'card' THEN ${live('url')} ELSE c.piece_url END AS piece_url,
              s.id AS s_id, s.slug AS s_slug, s.name AS s_name, s.shop_url AS s_shop,
              p.id AS p_id, p.slug AS p_slug, p.name AS p_name, p.kind AS p_kind
         FROM maker_credits c JOIN makers s ON s.id = c.seller_id JOIN makers p ON p.id = c.partner_id
        WHERE c.status = 'accepted' AND s.status = 'listed' AND p.status = 'listed'
          AND NOT (${PIECE_GONE}) ${extra}
        ORDER BY c.answered_at DESC, c.id DESC`
    )
    .bind(freshPull(), freshPull(), ...args)
    .all<Row>();
  const out: ShownCredit[] = [];
  for (const r of results ?? []) {
    const ref = readRef(str(r.piece_ref));
    if (!ref) continue;
    out.push({
      id: Number(r.id),
      ref,
      pieceName: str(r.piece_name),
      photo: photoOf(r, r.card_photo),
      url: str(r.piece_url),
      seller: { id: Number(r.s_id), slug: str(r.s_slug), name: str(r.s_name), shopUrl: str(r.s_shop) },
      partner: { id: Number(r.p_id), slug: str(r.p_slug), name: str(r.p_name), kind: r.p_kind === 'card' ? 'card' : 'hosted' },
    });
  }
  return out;
}

/** Whether one credit shows now (the photo route: a public photo only while it does). */
export async function creditShows(db: Db, creditId: number): Promise<boolean> {
  return (await shown(db, 'AND c.id = ?', [creditId]).catch(() => [])).length > 0;
}

/** Every credit that shows (the directory's pages). A read error shows none rather than breaking the page. */
export async function shownCredits(db: Db): Promise<ShownCredit[]> {
  try {
    return await shown(db);
  } catch (err) {
    console.error('[credits] read failed', (err as { name?: string })?.name ?? 'error');
    return [];
  }
}

/** The credits that show for one maker, as seller or partner. */
export async function shownCreditsFor(db: Db, makerId: number): Promise<ShownCredit[]> {
  try {
    return await shown(db, 'AND (c.seller_id = ? OR c.partner_id = ?)', [makerId, makerId]);
  } catch (err) {
    console.error('[credits] read failed', (err as { name?: string })?.name ?? 'error');
    return [];
  }
}

export type CreditState = 'pending' | 'accepted' | 'declined' | 'expired' | 'removed';
/** Why an accepted credit isn't showing: one of the makers is off the market, or the piece is gone from the shop. */
export type HiddenWhy = 'off_market' | 'piece_gone';

/** A credit as one of its two makers sees it: the other maker's name and page, never their address. */
export interface OwnCredit {
  id: number;
  ref: PieceRef;
  pieceName: string;
  /** A path on publiSH, or '' (no photo). */
  photo: string;
  url: string;
  state: CreditState;
  /** Accepted, but not showing now. */
  hidden: boolean;
  why: HiddenWhy | null;
  other: { id: number; name: string; slug: string; listed: boolean };
}

/** One maker's credits: those they asked for (as seller) and those asked of them (as partner). */
export async function creditsOf(db: Db, makerId: number, now = nowSec()): Promise<{ sent: OwnCredit[]; received: OwnCredit[] }> {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.piece_ref, c.piece_name, c.piece_photo, c.photo_key, c.piece_url, c.status, c.created_at, c.seller_id,
              s.kind AS s_kind, (${PIECE_GONE}) AS piece_gone,
              o.id AS o_id, o.name AS o_name, o.slug AS o_slug, o.status AS o_status
         FROM maker_credits c JOIN makers s ON s.id = c.seller_id
         JOIN makers o ON o.id = CASE WHEN c.seller_id = ? THEN c.partner_id ELSE c.seller_id END
        WHERE c.seller_id = ? OR c.partner_id = ?
        ORDER BY c.created_at DESC, c.id DESC`
    )
    .bind(freshPull(), freshPull(), makerId, makerId, makerId)
    .all<Row>();
  const showing = new Set((await shownCreditsFor(db, makerId)).map((c) => c.id));
  const sent: OwnCredit[] = [];
  const received: OwnCredit[] = [];
  for (const r of results ?? []) {
    const ref = readRef(str(r.piece_ref));
    if (!ref) continue;
    const status = str(r.status);
    const state: CreditState = status === 'pending' && Number(r.created_at) <= now - CREDIT_TTL_SEC ? 'expired' : (status as CreditState);
    const asPartner = Number(r.seller_id) !== makerId;
    // A partner never sees a request that has expired, that they declined, or a credit they removed: it is closed for them.
    if (asPartner && (state === 'expired' || state === 'declined' || state === 'removed')) continue;
    const hidden = state === 'accepted' && !showing.has(Number(r.id));
    const c: OwnCredit = {
      id: Number(r.id),
      ref,
      pieceName: str(r.piece_name),
      // A card photo stays its path on publiSH (where these pages are); a hosted shop's is the copy publiSH keeps.
      photo: photoOf(r, r.piece_photo),
      url: str(r.piece_url),
      state,
      hidden,
      why: hidden ? (Number(r.piece_gone) ? 'piece_gone' : 'off_market') : null,
      other: { id: Number(r.o_id), name: str(r.o_name), slug: str(r.o_slug), listed: r.o_status === 'listed' },
    };
    (asPartner ? received : sent).push(c);
  }
  return { sent, received };
}

/** Whether this maker has a request waiting for their answer (the sign-in lands on the credits page). */
export async function hasOpenRequest(db: Db, makerId: number, now = nowSec()): Promise<boolean> {
  return !!(await db
    .prepare(`SELECT 1 AS x FROM maker_credits WHERE partner_id = ? AND status = 'pending' AND created_at > ? LIMIT 1`)
    .bind(makerId, now - CREDIT_TTL_SEC)
    .first());
}

// ── A hosted site's answer ────────────────────────────────────────────────────────────────────────

/** What publiSH answers a hosted site's signed GET (lib/credits-site.ts keeps it). No address is ever in it. */
export interface SiteAnswer {
  /** This shop on the directory: null when it has never been listed. Only a listed shop can ask. */
  me: { listed: boolean } | null;
  /** The listed makers this shop can pick as a partner. */
  makers: { id: number; name: string; craft: string }[];
  /** Accepted credits that show on this shop's own pieces (by slug). */
  sold: { id: number; slug: string; partner: { name: string; href: string } }[];
  /** Pieces this shop helped make, sold by someone else. */
  helped: { id: number; name: string; photo: string; url: string; seller: { name: string; href: string } }[];
  /** This shop's own requests, for its admin. */
  asked: { id: number; slug: string; partnerId: number; partner: string; state: CreditState; hidden: boolean; why: HiddenWhy | null }[];
}

/** `origin`: the publiSH answering (live or staging), so every link and photo in the answer is on it. */
export async function siteAnswer(db: Db, siteKey: string, now = nowSec(), origin = MARKET_ORIGIN): Promise<SiteAnswer> {
  const me = await makerForSite(db, siteKey);
  if (!me) return { me: null, makers: [], sold: [], helped: [], asked: [] };
  const [makers, shownNow, own] = await Promise.all([pickableMakers(db, me.id), shownCreditsFor(db, me.id), creditsOf(db, me.id, now)]);
  const base = origin.replace(/\/$/, '');
  const href = (slug: string) => `${base}${makerPath(slug)}`;
  return {
    me: { listed: me.listed },
    makers: me.listed ? makers : [],
    sold: shownNow.filter((c) => c.seller.id === me.id && c.ref.kind === 'site').map((c) => ({ id: c.id, slug: (c.ref as { slug: string }).slug, partner: { name: c.partner.name, href: href(c.partner.slug) } })),
    helped: shownNow
      .filter((c) => c.partner.id === me.id)
      .map((c) => ({ id: c.id, name: c.pieceName, photo: fullPhoto(c.photo, base), url: c.url, seller: { name: c.seller.name, href: href(c.seller.slug) } })),
    asked: own.sent.filter((c) => c.ref.kind === 'site').map((c) => ({ id: c.id, slug: (c.ref as { slug: string }).slug, partnerId: c.other.id, partner: c.other.name, state: c.state, hidden: c.hidden, why: c.why })),
  };
}

// ── Cleanup ───────────────────────────────────────────────────────────────────────────────────────

/**
 * A hosted seller's piece judged gone for the cleanup (reads `maker_credits`; three `?`: the oldest "gone" from the shop
 * that still counts (GONE_DAYS), then the freshest pull that counts, twice). As PIECE_GONE, with one difference: the
 * shop's "gone" counts only while it is under GONE_DAYS old, so a shop that stops answering is "unknown" and nothing
 * of it is deleted. With no word from the shop, the card, and then only when the pull holds at least one piece: a shop
 * behind its Go Live switch, or with no shop, sends none, and that says nothing about any one piece.
 */
const HOSTED_GONE = `maker_credits.piece_ref LIKE 'site:%' AND CASE
  WHEN maker_credits.site_checked_at IS NOT NULL AND maker_credits.site_missing = 1 THEN maker_credits.site_checked_at > ?
  WHEN maker_credits.site_checked_at > ? THEN 0
  ELSE EXISTS (SELECT 1 FROM makers s WHERE s.id = maker_credits.seller_id AND s.kind = 'hosted' AND s.refreshed_at IS NOT NULL AND s.refreshed_at > ?
       AND maker_credits.piece_photo != ''
       AND (SELECT COUNT(*) FROM maker_pieces mp WHERE mp.maker_id = s.id) BETWEEN 1 AND ${MAX_PIECES - 1}
       AND NOT EXISTS (SELECT 1 FROM maker_pieces mp WHERE mp.maker_id = s.id AND mp.url LIKE '%/piece/' || substr(maker_credits.piece_ref, 6)))
  END`;
/** A hosted seller's piece found (two `?`: the freshest pull that counts, twice): the only thing that restarts the count. */
const HOSTED_FOUND = `maker_credits.piece_ref LIKE 'site:%' AND CASE
  WHEN maker_credits.site_checked_at IS NOT NULL AND maker_credits.site_missing = 1 THEN 0
  WHEN maker_credits.site_checked_at > ? THEN 1
  ELSE EXISTS (SELECT 1 FROM makers s WHERE s.id = maker_credits.seller_id AND s.refreshed_at IS NOT NULL AND s.refreshed_at > ?
       AND EXISTS (SELECT 1 FROM maker_pieces mp WHERE mp.maker_id = s.id AND mp.url LIKE '%/piece/' || substr(maker_credits.piece_ref, 6)))
  END`;

/**
 * The pull's credit check (lib/market.ts pullSite, lib/signed-market.ts): the slugs of a hosted shop's pieces with an
 * open or accepted credit, least recently checked first, at most MAX_CREDIT_SLUGS (the next pull asks about the rest).
 */
export async function creditSlugsToCheck(db: Db, siteKey: string): Promise<string[]> {
  const { results } = await siteStatement(
    db,
    `SELECT substr(c.piece_ref, 6) AS slug FROM maker_credits c JOIN makers s ON s.id = c.seller_id
        WHERE s.kind = 'hosted' AND s.site_key = ?site AND c.status IN ('pending', 'accepted') AND c.piece_ref LIKE 'site:%'
        GROUP BY c.piece_ref ORDER BY min(coalesce(c.site_checked_at, '')), min(c.id) LIMIT ?`,
    siteKey, MAX_CREDIT_SLUGS,
  )
    .all<{ slug: string }>();
  return (results ?? []).map((r) => r.slug).filter((x) => SLUG.test(x));
}

/**
 * Keeps what a shop answered about the slugs `asked` (those in `present` are still on it, the rest are not), stamped
 * with the pull's time, the same as the card's refreshed_at, so it counts only while it is the latest pull's answer.
 */
export async function recordCreditCheck(db: Db, siteKey: string, asked: string[], present: string[], now = new Date()): Promise<void> {
  if (!asked.length) return;
  await siteStatement(
    db,
    `UPDATE maker_credits SET site_checked_at = ?,
         site_missing = CASE WHEN substr(piece_ref, 6) IN (SELECT value FROM json_each(?)) THEN 0 ELSE 1 END
        WHERE seller_id = (SELECT id FROM makers WHERE kind = 'hosted' AND site_key = ?site) AND status IN ('pending', 'accepted')
          AND piece_ref LIKE 'site:%' AND substr(piece_ref, 6) IN (SELECT value FROM json_each(?))`,
    now.toISOString(), JSON.stringify(present), siteKey, JSON.stringify(asked),
  )
    .run();
}

/**
 * The daily cleanup (custom-worker.js, publiSH's Worker): expired requests, and declined or removed ones 30 days on;
 * the credits of makers who have left the market (LEFT_DAYS); card-piece credits whose piece is off the card; hosted
 * credits whose piece has been gone from the shop by its fresh pulls (HOSTED_GONE) GONE_DAYS in a row (gone_since: when it was first
 * found missing, cleared once a fresh pull has it again; deleted only while it is still missing, with its photo); old
 * asks and nonces; request emails' log rows after 30 days; and stored photos no credit points to (`bucket`: MARKET).
 */
export async function purgeCredits(db: Db, now = nowSec(), bucket?: R2Bucket | null): Promise<{ requests: number; photos: number }> {
  const cut = now - CREDIT_TTL_SEC;
  const left = new Date((now - LEFT_DAYS * 86_400) * 1000).toISOString();
  const fresh = new Date((now - FRESH_PULL_SEC) * 1000).toISOString();
  const trust = new Date((now - GONE_DAYS * 86_400) * 1000).toISOString();
  const [, , gone] = await db.batch([
    db.prepare(`UPDATE maker_credits SET gone_since = NULL WHERE gone_since IS NOT NULL AND ${HOSTED_FOUND}`).bind(fresh, fresh),
    db.prepare(`UPDATE maker_credits SET gone_since = ? WHERE gone_since IS NULL AND status IN ('pending', 'accepted') AND ${HOSTED_GONE}`).bind(now, trust, fresh, fresh),
    db
      .prepare(`DELETE FROM maker_credits WHERE status IN ('pending', 'accepted') AND gone_since <= ? AND ${HOSTED_GONE} RETURNING photo_key`)
      .bind(now - GONE_DAYS * 86_400, trust, fresh, fresh),
  ]);
  await dropCreditPhotos(bucket, ((gone as { results?: { photo_key: string | null }[] })?.results ?? []).map((r) => r.photo_key));
  const [requests] = await db.batch([
    db.prepare(`DELETE FROM maker_credits WHERE (status = 'pending' AND created_at <= ?) OR (status IN ('declined', 'removed') AND answered_at <= ?)`).bind(cut, cut),
    db.prepare('DELETE FROM credit_asks WHERE asked_at <= ?').bind(now - 86_400),
    db.prepare('DELETE FROM credit_nonces WHERE seen_at <= ?').bind(now - 3600),
    // Credits of a maker who has left the market (off it LEFT_DAYS in a row).
    db
      .prepare(
        `DELETE FROM maker_credits WHERE seller_id IN (SELECT maker_id FROM collab_unlisted WHERE since < ?)
            OR partner_id IN (SELECT maker_id FROM collab_unlisted WHERE since < ?)`
      )
      .bind(left, left),
    // A card's piece taken off the card: its open request or credit goes (a card's pieces are saved in one batch, so a
    // save never shows the piece missing part-way).
    db.prepare(
      `DELETE FROM maker_credits WHERE status IN ('pending', 'accepted') AND piece_ref LIKE 'card:%'
          AND seller_id IN (SELECT id FROM makers WHERE kind = 'card')
          AND NOT EXISTS (SELECT 1 FROM maker_pieces mp WHERE mp.maker_id = maker_credits.seller_id AND 'card:' || mp.photo_key = maker_credits.piece_ref)`
    ),
    // The email service's log of request emails (it holds the partner's address): as long as a request can stand.
    db.prepare(`DELETE FROM email_log WHERE kind = 'credit_request' AND created_at < datetime(?, 'unixepoch')`).bind(cut),
  ]);
  const photos = await sweepCreditPhotos(db, bucket, now).catch((err) => {
    console.error('[credits] photo sweep failed', (err as { name?: string })?.name ?? 'error');
    return 0;
  });
  return { requests: Number((requests as { meta?: { changes?: number } })?.meta?.changes ?? 0), photos };
}
