import { siteStatement } from './site-key-db';
// The makers' collab board (publish.lefthanddev.com/makers/collab, migration 0094): approved makers post ideas for
// pieces they'd like to make together ("Looking for a woodworker to make bases for my candles"), and other approved
// makers answer by email (lib/collab-relay.ts). There is no chat and nothing about posts is public.
//
// Who may use it (owner, 2026-12-11), checked against the database on every request:
// - A maker row that is `listed` on the directory (hosted shop or free link card), signed in with the emailed link
//   for that row (lib/collab-wiring.ts), whose address still belongs to that row. A hosted shop's owner gets that link
//   at the ledger address (lib/market-cards.ts requestSignInLink, signInMaker); a card maker at the card's.
// - Not blocked from the board by the owner (collab_blocks). A block leaves the directory listing alone.
// - Anyone else (signed out, pending, hidden, blocked) sees nothing of the board and can do nothing on it.
//
// A post shows only while its poster is still listed and not blocked, and no one has reported it (or the owner has
// restored it since). Its poster always sees their own posts, so they can edit, close or delete them.
//
// Relative imports only for anything custom-worker.js might reach (it doesn't today; lib/collab-purge.ts is the
// cron's part).
import { isCraft, type CraftSlug } from './market-crafts';
import { CONTROL_CHARS } from './text-chars';
import { cardMakerEmail, type BoardIdentity } from './collab-wiring';
import { PREVIEW_ADDRESS } from './market-cards';
import { checkRateLimit, isRateLimited } from './rate-limit';

type Db = D1Database;
type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const changed = (r: unknown) => !!(r as { meta?: { changes?: number } })?.meta?.changes;

/** The caps (owner: "a few lines", "a few posts a day"). */
export const LIMITS = {
  title: 80,
  body: 600,
  /** Posts per maker in any 24 hours (the same number as RATE_POLICIES.collabPost). */
  postsPerDay: 3,
  reply: 1500,
  /** Replies per maker in any 24 hours, to any posts. */
  repliesPerMakerDay: 10,
  /** Replies one post can receive in any 24 hours, from everyone. */
  repliesPerPostDay: 20,
  /** Replies from one maker to one post in any 24 hours. */
  repliesPerPairDay: 1,
} as const;

/** How long a closed post is kept, and the reply log (lib/collab-purge.ts; the privacy page says so). */
export const KEEP_DAYS = 90;

// ── Who is signed in ──────────────────────────────────────────────────────────────────────────────

export interface BoardMaker {
  id: number;
  slug: string;
  kind: 'hosted' | 'card';
  name: string;
  shopUrl: string;
  /** The address publiSH ties to this maker: where replies to their posts go, and their Reply-To. */
  email: string;
}

export type Access = { state: 'out' } | { state: 'not_approved' } | { state: 'blocked' } | { state: 'in'; maker: BoardMaker };

const sameAddress = (a: string, b: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The address publiSH ties to a maker, or null. A hosted shop: the ledger's editor address (hosted_sites.editor_email,
 * migration 0063), which only the owner types on publiSH's own board; a site's own admin list is the client's to
 * change and lives in the site's D1, so it is not trusted for this. A free link card: the address it signed up with.
 */
export async function makerAddress(db: Db, maker: { id: number; kind: string; siteKey?: string | null }): Promise<string | null> {
  let email: string | null = null;
  if (maker.kind === 'hosted' && maker.siteKey) {
    const row = await siteStatement(db, 'SELECT editor_email FROM hosted_sites WHERE site_key = ?site', maker.siteKey).first<{ editor_email: string }>();
    email = row?.editor_email?.trim() || null;
  } else if (maker.kind === 'card') {
    email = (await cardMakerEmail(db, maker.id))?.trim() || null;
  }
  return email && !PREVIEW_ADDRESS.test(email) ? email : null;
}

/**
 * What the signed-in person may do on the board, read fresh from the database. `in` only for a listed maker, not
 * blocked, whose tied address is still the one the sign-in link went to.
 */
export async function boardAccess(db: Db, ident: BoardIdentity | null): Promise<Access> {
  if (!ident || !Number.isSafeInteger(ident.makerId) || ident.makerId < 1) return { state: 'out' };
  const row = await db
    .prepare(
      `SELECT m.id, m.slug, m.kind, m.site_key, m.name, m.shop_url, m.status,
              EXISTS (SELECT 1 FROM collab_blocks b WHERE b.maker_id = m.id) AS blocked
         FROM makers m WHERE m.id = ?`
    )
    .bind(ident.makerId)
    .first<Row>();
  if (!row) return { state: 'out' };
  const kind = row.kind === 'card' ? 'card' : 'hosted';
  const email = await makerAddress(db, { id: Number(row.id), kind, siteKey: typeof row.site_key === 'string' ? row.site_key : null });
  // The link went to an address this maker no longer has: treated as signed out.
  if (!email || !sameAddress(email, ident.email)) return { state: 'out' };
  if (row.status !== 'listed') return { state: 'not_approved' };
  if (Number(row.blocked)) return { state: 'blocked' };
  return { state: 'in', maker: { id: Number(row.id), slug: str(row.slug), kind, name: str(row.name), shopUrl: str(row.shop_url), email } };
}

// ── Posts ─────────────────────────────────────────────────────────────────────────────────────────

export interface Post {
  id: number;
  makerId: number;
  makerName: string;
  makerSlug: string;
  shopUrl: string;
  title: string;
  body: string;
  crafts: CraftSlug[];
  hasPhoto: boolean;
  status: 'open' | 'closed';
  closedAt: string | null;
  /** Set while a report hides it (its poster and the owner still see it). */
  reportedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A post anyone on the board may see: not reported, its poster listed and not blocked. `p` and `m` are the aliases. */
export const VISIBLE = `p.reported_at IS NULL AND m.status = 'listed' AND NOT EXISTS (SELECT 1 FROM collab_blocks b WHERE b.maker_id = p.maker_id)`;

const SELECT_POST = `SELECT p.*, m.name AS maker_name, m.slug AS maker_slug, m.shop_url AS maker_shop FROM collab_posts p JOIN makers m ON m.id = p.maker_id`;

const toPost = (r: Row): Post => ({
  id: Number(r.id),
  makerId: Number(r.maker_id),
  makerName: str(r.maker_name),
  makerSlug: str(r.maker_slug),
  shopUrl: str(r.maker_shop),
  title: str(r.title),
  body: str(r.body),
  crafts: str(r.crafts).split(',').filter(isCraft),
  hasPhoto: typeof r.photo_key === 'string' && r.photo_key !== '',
  status: r.status === 'closed' ? 'closed' : 'open',
  closedAt: typeof r.closed_at === 'string' ? r.closed_at : null,
  reportedAt: typeof r.reported_at === 'string' ? r.reported_at : null,
  createdAt: str(r.created_at),
  updatedAt: str(r.updated_at),
});

/** The board: open posts anyone signed in may see, newest first; one craft's when given. Never the viewer's own. */
export async function boardPosts(db: Db, viewer: BoardMaker, craft?: CraftSlug): Promise<Post[]> {
  const { results } = await db
    .prepare(
      `${SELECT_POST} WHERE ${VISIBLE} AND p.status = 'open' AND p.maker_id != ?${craft ? ` AND (',' || p.crafts || ',') LIKE ?` : ''}
       ORDER BY p.created_at DESC, p.id DESC LIMIT 200`
    )
    .bind(viewer.id, ...(craft ? [`%,${craft},%`] : []))
    .all<Row>();
  return (results ?? []).map(toPost);
}

/** The viewer's own posts, whatever their state. */
export async function myPosts(db: Db, viewer: BoardMaker): Promise<Post[]> {
  const { results } = await db.prepare(`${SELECT_POST} WHERE p.maker_id = ? ORDER BY p.created_at DESC, p.id DESC`).bind(viewer.id).all<Row>();
  return (results ?? []).map(toPost);
}

/** One post the viewer may see: visible to all, or their own. Null is the same for missing, hidden or not allowed. */
export async function viewPost(db: Db, viewer: BoardMaker, id: number): Promise<Post | null> {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const row = await db.prepare(`${SELECT_POST} WHERE p.id = ? AND (p.maker_id = ? OR (${VISIBLE}))`).bind(id, viewer.id).first<Row>();
  return row ? toPost(row) : null;
}

/** The photo key of a post the viewer may see, for the gated photo route. */
export async function viewPhotoKey(db: Db, viewer: BoardMaker, id: number): Promise<string | null> {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const row = await db
    .prepare(`SELECT p.photo_key FROM collab_posts p JOIN makers m ON m.id = p.maker_id WHERE p.id = ? AND (p.maker_id = ? OR (${VISIBLE}))`)
    .bind(id, viewer.id)
    .first<{ photo_key: string | null }>();
  return row?.photo_key || null;
}

export interface PostFields {
  title: string;
  body: string;
  crafts: CraftSlug[];
}

// Control characters (lib/text-chars.ts, shared with code that runs in the browser).
export { CONTROL_CHARS };

/** Plain text on one line: no control characters, spaces squeezed. */
export const oneLine = (s: string) => s.replace(new RegExp(`${CONTROL_CHARS.source}+`, 'g'), ' ').replace(/\s+/g, ' ').trim();

/** Plain text with line breaks kept (at most two in a row), other control characters dropped. */
export const plainLines = (s: string) =>
  s
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Reads the post form, or says what is wrong. Text is plain; caps are cut, not refused. */
export function readPostForm(form: FormData): { ok: true; fields: PostFields } | { ok: false; error: string } {
  const title = oneLine(String(form.get('title') ?? '')).slice(0, LIMITS.title);
  const body = plainLines(String(form.get('body') ?? '')).slice(0, LIMITS.body);
  const crafts = [...new Set(form.getAll('crafts').map(String).filter(isCraft))];
  if (!title) return { ok: false, error: 'title' };
  if (!crafts.length) return { ok: false, error: 'crafts' };
  return { ok: true, fields: { title, body, crafts } };
}

const since = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

/** How many posts this maker made in the last 24 hours (deleted ones don't count). */
async function postsToday(db: Db, makerId: number, now: Date): Promise<number> {
  const r = await db.prepare('SELECT COUNT(*) AS n FROM collab_posts WHERE maker_id = ? AND created_at > ?').bind(makerId, since(now, 1)).first<{ n: number }>();
  return Number(r?.n ?? 0);
}

/**
 * Whether the maker may post now (the daily limit), counted two ways: the posts still on the board, and every post
 * made (rate_limits, so deleting one doesn't make room). Checked before a photo is stored.
 */
export async function canPost(db: Db, maker: BoardMaker, now = new Date()): Promise<boolean> {
  if ((await postsToday(db, maker.id, now)) >= LIMITS.postsPerDay) return false;
  return (await isRateLimited(db, 'collabPost', String(maker.id), now.getTime())).allowed;
}

/** A new post, shown at once. 'rate': the maker has posted the day's limit. */
export async function createPost(db: Db, maker: BoardMaker, f: PostFields, photoKey: string | null, now = new Date()): Promise<{ ok: true; id: number } | { ok: false; why: 'rate' }> {
  if (!(await canPost(db, maker, now))) return { ok: false, why: 'rate' };
  if (!(await checkRateLimit(db, 'collabPost', String(maker.id), now.getTime())).allowed) return { ok: false, why: 'rate' };
  const at = now.toISOString();
  const row = await db
    .prepare(`INSERT INTO collab_posts (maker_id, title, body, crafts, photo_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(maker.id, f.title, f.body, f.crafts.join(','), photoKey, at, at)
    .first<{ id: number }>();
  return { ok: true, id: Number(row?.id) };
}

/**
 * The poster's edit: words and crafts, and the photo when `photo` is given (a new key, or null to remove it). Only
 * their own post. Returns the photo key it replaced (to delete from R2), or false when nothing was theirs to edit.
 */
export async function editPost(db: Db, maker: BoardMaker, id: number, f: PostFields, photo: { key: string | null } | undefined, now = new Date()): Promise<{ oldPhoto: string | null } | false> {
  const old = await db.prepare('SELECT photo_key FROM collab_posts WHERE id = ? AND maker_id = ?').bind(id, maker.id).first<{ photo_key: string | null }>();
  if (!old) return false;
  const res = photo
    ? await db
        .prepare('UPDATE collab_posts SET title = ?, body = ?, crafts = ?, photo_key = ?, updated_at = ? WHERE id = ? AND maker_id = ?')
        .bind(f.title, f.body, f.crafts.join(','), photo.key, now.toISOString(), id, maker.id)
        .run()
    : await db
        .prepare('UPDATE collab_posts SET title = ?, body = ?, crafts = ?, updated_at = ? WHERE id = ? AND maker_id = ?')
        .bind(f.title, f.body, f.crafts.join(','), now.toISOString(), id, maker.id)
        .run();
  if (!changed(res)) return false;
  return { oldPhoto: photo && old.photo_key !== photo.key ? old.photo_key : null };
}

/** The poster closes (no more replies; deleted 90 days later) or reopens their own post. */
export async function setPostOpen(db: Db, maker: BoardMaker, id: number, open: boolean, now = new Date()): Promise<boolean> {
  const res = await db
    .prepare(`UPDATE collab_posts SET status = ?, closed_at = ?, updated_at = ? WHERE id = ? AND maker_id = ?`)
    .bind(open ? 'open' : 'closed', open ? null : now.toISOString(), now.toISOString(), id, maker.id)
    .run();
  return changed(res);
}

/** The poster deletes their own post (its reports and reply log go with it). Returns its photo key to delete. */
export async function deletePost(db: Db, maker: BoardMaker, id: number): Promise<{ photo: string | null } | false> {
  const row = await db.prepare('DELETE FROM collab_posts WHERE id = ? AND maker_id = ? RETURNING photo_key').bind(id, maker.id).first<{ photo_key: string | null }>();
  return row ? { photo: row.photo_key || null } : false;
}

/**
 * A maker reports a post: hidden from everyone but its poster at once, until the owner looks (the route emails the
 * owner). Once per maker per post, even after the owner restores it. Not their own post, and only one they can see.
 * 'rate': this maker has made the day's reports (RATE_POLICIES.collabReport).
 */
export async function reportPost(db: Db, maker: BoardMaker, id: number, now = new Date()): Promise<'ok' | 'already' | 'own' | 'gone' | 'rate'> {
  const post = await viewPost(db, maker, id);
  // Already reported by this maker (hidden from them now, or restored since): say so, and spend none of their reports.
  const mine = await db.prepare('SELECT 1 AS x FROM collab_reports WHERE post_id = ? AND maker_id = ?').bind(id, maker.id).first();
  if (!post) return mine ? 'already' : 'gone';
  if (post.makerId === maker.id) return 'own';
  if (mine) return 'already';
  // A few reports a day per maker (RATE_POLICIES.collabReport), counted atomically before anything hides, so one
  // maker can't empty the board by reporting every post.
  if (!(await checkRateLimit(db, 'collabReport', String(maker.id), now.getTime())).allowed) return 'rate';
  const at = now.toISOString();
  const res = await db.prepare('INSERT OR IGNORE INTO collab_reports (post_id, maker_id, created_at) VALUES (?, ?, ?)').bind(id, maker.id, at).run();
  if (!changed(res)) return 'already';
  await db.prepare('UPDATE collab_posts SET reported_at = COALESCE(reported_at, ?) WHERE id = ?').bind(at, id).run();
  return 'ok';
}

// ── Replies (the log only; the email is lib/collab-relay.ts) ──────────────────────────────────────

export type ReplyLimit = 'rate_maker' | 'rate_post' | 'rate_pair';

/** Which reply limit this would pass, or null when it may be sent. */
export async function replyLimit(db: Db, makerId: number, postId: number, now = new Date()): Promise<ReplyLimit | null> {
  const day = since(now, 1);
  const r = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM collab_replies WHERE maker_id = ? AND created_at > ?) AS by_maker,
         (SELECT COUNT(*) FROM collab_replies WHERE post_id = ? AND created_at > ?) AS to_post,
         (SELECT COUNT(*) FROM collab_replies WHERE maker_id = ? AND post_id = ? AND created_at > ?) AS pair`
    )
    .bind(makerId, day, postId, day, makerId, postId, day)
    .first<{ by_maker: number; to_post: number; pair: number }>();
  if (Number(r?.pair ?? 0) >= LIMITS.repliesPerPairDay) return 'rate_pair';
  if (Number(r?.by_maker ?? 0) >= LIMITS.repliesPerMakerDay) return 'rate_maker';
  if (Number(r?.to_post ?? 0) >= LIMITS.repliesPerPostDay) return 'rate_post';
  return null;
}

/**
 * Takes one reply's place in the log before the email goes, in one statement that holds only while every limit has
 * room (per pair, per maker, per post, in the last 24 hours), so replies sent at the same moment can't all pass a
 * count made before any of them was logged. Returns the row's id, or null when a limit is reached (replyLimit says
 * which). The row is who, which post and when; never the message. A send that fails before anything goes out gives it back (releaseReply).
 */
export async function claimReply(db: Db, makerId: number, postId: number, now = new Date()): Promise<number | null> {
  const day = since(now, 1);
  const row = await db
    .prepare(
      `INSERT INTO collab_replies (post_id, maker_id, created_at)
       SELECT ?, ?, ?
        WHERE (SELECT COUNT(*) FROM collab_replies WHERE maker_id = ? AND post_id = ? AND created_at > ?) < ?
          AND (SELECT COUNT(*) FROM collab_replies WHERE maker_id = ? AND created_at > ?) < ?
          AND (SELECT COUNT(*) FROM collab_replies WHERE post_id = ? AND created_at > ?) < ?
       RETURNING id`
    )
    .bind(postId, makerId, now.toISOString(), makerId, postId, day, LIMITS.repliesPerPairDay, makerId, day, LIMITS.repliesPerMakerDay, postId, day, LIMITS.repliesPerPostDay)
    .first<{ id: number }>();
  return row ? Number(row.id) : null;
}

/** Gives back a claimed place when its email surely didn't go (it failed before the send), so it doesn't use up a limit. */
export async function releaseReply(db: Db, id: number): Promise<void> {
  await db.prepare('DELETE FROM collab_replies WHERE id = ?').bind(id).run();
}

// ── The owner's Collab tab ────────────────────────────────────────────────────────────────────────

export interface Reporter {
  id: number;
  name: string;
  slug: string;
  blocked: boolean;
}

export interface ReportedPost extends Post {
  reports: number;
  posterBlocked: boolean;
  /** Who reported it, first report first, so the owner can block a maker who reports in bad faith. */
  reporters: Reporter[];
}

/** Every post a report is hiding, oldest report first, with who reported each. */
export async function reportedPosts(db: Db): Promise<ReportedPost[]> {
  const { results } = await db
    .prepare(
      `SELECT p.*, m.name AS maker_name, m.slug AS maker_slug, m.shop_url AS maker_shop,
              (SELECT COUNT(*) FROM collab_reports r WHERE r.post_id = p.id) AS reports,
              EXISTS (SELECT 1 FROM collab_blocks b WHERE b.maker_id = p.maker_id) AS blocked
         FROM collab_posts p JOIN makers m ON m.id = p.maker_id
        WHERE p.reported_at IS NOT NULL ORDER BY p.reported_at, p.id`
    )
    .all<Row>();
  const who = await db
    .prepare(
      `SELECT r.post_id, m.id, m.name, m.slug, EXISTS (SELECT 1 FROM collab_blocks b WHERE b.maker_id = m.id) AS blocked
         FROM collab_reports r JOIN makers m ON m.id = r.maker_id JOIN collab_posts p ON p.id = r.post_id
        WHERE p.reported_at IS NOT NULL ORDER BY r.created_at, m.id`
    )
    .all<Row>();
  const byPost = new Map<number, Reporter[]>();
  for (const r of who.results ?? []) {
    const list = byPost.get(Number(r.post_id)) ?? [];
    list.push({ id: Number(r.id), name: str(r.name), slug: str(r.slug), blocked: !!Number(r.blocked) });
    byPost.set(Number(r.post_id), list);
  }
  return (results ?? []).map((r) => ({ ...toPost(r), reports: Number(r.reports), posterBlocked: !!Number(r.blocked), reporters: byPost.get(Number(r.id)) ?? [] }));
}

/** The photo key of any post, whatever its state: for the platform owner judging a report (the gated photo route). */
export async function ownerPhotoKey(db: Db, id: number): Promise<string | null> {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const row = await db.prepare('SELECT photo_key FROM collab_posts WHERE id = ?').bind(id).first<{ photo_key: string | null }>();
  return row?.photo_key || null;
}

/**
 * The other hosted shops whose ledger address is this maker's address. The emailed link signs one maker row in per
 * address (lib/market-cards.ts signInMaker: a card first, else a listed shop, else the lowest id), so the board says
 * these can't use it on their own.
 */
export async function otherShopsOnAddress(db: Db, maker: BoardMaker): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT m.name FROM makers m JOIN hosted_sites h ON h.site_key = m.site_key
        WHERE m.kind = 'hosted' AND m.id != ? AND lower(trim(h.editor_email)) = lower(trim(?)) ORDER BY m.id`
    )
    .bind(maker.id, maker.email)
    .all<{ name: string }>();
  return (results ?? []).map((r) => str(r.name)).filter(Boolean);
}

export interface BlockedMaker {
  id: number;
  name: string;
  slug: string;
  blockedAt: string;
  posts: number;
}

/** Makers blocked from the board. */
export async function blockedMakers(db: Db): Promise<BlockedMaker[]> {
  const { results } = await db
    .prepare(
      `SELECT m.id, m.name, m.slug, b.blocked_at, (SELECT COUNT(*) FROM collab_posts p WHERE p.maker_id = m.id) AS posts
         FROM collab_blocks b JOIN makers m ON m.id = b.maker_id ORDER BY b.blocked_at DESC`
    )
    .all<Row>();
  return (results ?? []).map((r) => ({ id: Number(r.id), name: str(r.name), slug: str(r.slug), blockedAt: str(r.blocked_at), posts: Number(r.posts) }));
}

/** Listed makers not blocked from the board, for the owner's "Block a maker" list (a replier can be blocked too). */
export async function blockableMakers(db: Db): Promise<{ id: number; name: string }[]> {
  const { results } = await db
    .prepare(`SELECT m.id, m.name FROM makers m WHERE m.status = 'listed' AND NOT EXISTS (SELECT 1 FROM collab_blocks b WHERE b.maker_id = m.id) ORDER BY lower(m.name)`)
    .all<{ id: number; name: string }>();
  return (results ?? []).map((r) => ({ id: Number(r.id), name: str(r.name) }));
}

/** How many posts are on the board in all (for the tab's heading). */
export async function postCount(db: Db): Promise<number> {
  const r = await db.prepare('SELECT COUNT(*) AS n FROM collab_posts').first<{ n: number }>();
  return Number(r?.n ?? 0);
}

/** The owner's Restore: the post shows again. Its reports are kept, so the same makers can't hide it again. */
export async function restorePost(db: Db, id: number): Promise<boolean> {
  return changed(await db.prepare('UPDATE collab_posts SET reported_at = NULL WHERE id = ? AND reported_at IS NOT NULL').bind(id).run());
}

/** The owner's Delete: gone, with its reports and reply log. Returns its photo key to delete. */
export async function ownerDeletePost(db: Db, id: number): Promise<{ photo: string | null } | false> {
  const row = await db.prepare('DELETE FROM collab_posts WHERE id = ? RETURNING photo_key').bind(id).first<{ photo_key: string | null }>();
  return row ? { photo: row.photo_key || null } : false;
}

/** The owner blocks a maker from the board: their posts hide, and they can't post, reply or report. */
export async function blockMaker(db: Db, makerId: number, now = new Date()): Promise<boolean> {
  const exists = await db.prepare('SELECT 1 AS x FROM makers WHERE id = ?').bind(makerId).first();
  if (!exists) return false;
  await db.prepare('INSERT OR IGNORE INTO collab_blocks (maker_id, blocked_at) VALUES (?, ?)').bind(makerId, now.toISOString()).run();
  return true;
}

/** The owner lets a blocked maker back on the board. */
export async function unblockMaker(db: Db, makerId: number): Promise<boolean> {
  return changed(await db.prepare('DELETE FROM collab_blocks WHERE maker_id = ?').bind(makerId).run());
}
