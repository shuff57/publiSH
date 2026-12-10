// The site's social accounts (marketing plan, Phase 0): Instagram, Facebook, TikTok, Bluesky, Mastodon and
// YouTube. Shown as icons in the footer and listed as `sameAs` in the site's structured data
// (lib/structured-data.ts), so search engines can tie the accounts to the business. Edited in Admin →
// Settings; until the owner saves them, the Instagram and Facebook answers from Get started are used.
//
// Stored as one row of site_menus (key 'social', data { links: { network: url } }), so no migration is
// needed and the site export already carries it. Every link is checked here: https only, on the
// network's own address (any server for Mastodon), no password or port in it. A bare handle is turned
// into the network's profile address.

export const NETWORKS = [
  { key: 'instagram', label: 'Instagram', example: '@yourname or instagram.com/yourname' },
  { key: 'facebook', label: 'Facebook', example: 'facebook.com/yourpage' },
  { key: 'tiktok', label: 'TikTok', example: '@yourname' },
  { key: 'bluesky', label: 'Bluesky', example: 'yourname.bsky.social' },
  { key: 'mastodon', label: 'Mastodon', example: '@yourname@mastodon.social' },
  { key: 'youtube', label: 'YouTube', example: '@yourchannel' },
] as const;

export type Network = (typeof NETWORKS)[number]['key'];
export type SocialLinks = Partial<Record<Network, string>>;
export interface SocialLink {
  network: Network;
  label: string;
  url: string;
}

const MAX = 200;
const HOSTS: Record<Exclude<Network, 'mastodon'>, string[]> = {
  instagram: ['instagram.com', 'www.instagram.com'],
  facebook: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.com'],
  tiktok: ['tiktok.com', 'www.tiktok.com'],
  bluesky: ['bsky.app'],
  youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com'],
};
/** A user name as the networks allow it (letters, digits, dot, dash, underscore). */
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
/** A host name (for a Bluesky handle or a Mastodon server). */
const HOST = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export const isNetwork = (k: unknown): k is Network => NETWORKS.some((n) => n.key === k);

/** A checked https address, or null. Refuses a password, a port, or any scheme but https. */
function httpsUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (!HOST.test(u.hostname)) return null;
  return u;
}

/**
 * What the owner typed, as the network's profile address: a full address on the network's own site, or a
 * handle (`@name`, `name`; Bluesky `name.bsky.social`; Mastodon `@name@server`). '' for an empty box.
 * Null when it can't be one of this network's addresses.
 */
export function normalizeSocial(network: Network, input: string): string | null {
  const v = input.trim();
  if (!v) return '';
  if (v.length > MAX) return null;
  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:/i.test(v) || /^(www\.)?[a-z0-9-]+\.[a-z]{2,}\//i.test(v) || (network !== 'bluesky' && /^[a-z0-9.-]+\.[a-z]{2,}\/./i.test(v));
  if (looksLikeUrl) {
    const u = httpsUrl(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
    if (!u) return null;
    if (network === 'mastodon') return /^\/@[A-Za-z0-9_]{1,30}\/?$/.test(u.pathname) ? `https://${u.hostname.toLowerCase()}${u.pathname.replace(/\/$/, '')}` : null;
    if (!HOSTS[network].includes(u.hostname.toLowerCase()) || u.pathname.length < 2) return null;
    return `https://${u.hostname.toLowerCase()}${u.pathname.replace(/\/$/, '')}${u.search}`;
  }
  const handle = v.replace(/^@/, '');
  switch (network) {
    case 'instagram':
    case 'facebook':
      return NAME.test(handle) ? `https://www.${network}.com/${handle}` : null;
    case 'tiktok':
      return NAME.test(handle) ? `https://www.tiktok.com/@${handle}` : null;
    case 'youtube':
      return NAME.test(handle) ? `https://www.youtube.com/@${handle}` : null;
    case 'bluesky':
      return HOST.test(handle) ? `https://bsky.app/profile/${handle.toLowerCase()}` : null;
    case 'mastodon': {
      const m = /^([A-Za-z0-9_]{1,30})@([^@\s]+)$/.exec(handle);
      return m && HOST.test(m[2]) ? `https://${m[2].toLowerCase()}/@${m[1]}` : null;
    }
  }
}

/** Checks the Settings form: every network's address, or the first problem in words. Unknown keys are dropped. */
export function validateSocialLinks(body: unknown): { ok: true; value: SocialLinks } | { ok: false; error: string } {
  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const out: SocialLinks = {};
  for (const n of NETWORKS) {
    const raw = o[n.key];
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== 'string') return { ok: false, error: `${n.label}: type the address or the name.` };
    const url = normalizeSocial(n.key, raw);
    if (url === null) return { ok: false, error: `${n.label}: “${raw.trim().slice(0, 60)}” is not ${/^[AEIOU]/.test(n.label) ? 'an' : 'a'} ${n.label} address. Try ${n.example}.` };
    if (url) out[n.key] = url;
  }
  return { ok: true, value: out };
}

/** The saved links in the networks' order, as the footer and the structured data use them. */
export function socialList(links: SocialLinks): SocialLink[] {
  return NETWORKS.flatMap((n) => {
    const url = links[n.key];
    // Saved values were checked on the way in; checked again here so an old or hand-edited row can't put
    // a bad link on every page.
    const ok = url ? normalizeSocial(n.key, url) : null;
    return ok ? [{ network: n.key, label: n.label, url: ok }] : [];
  });
}

/** Instagram and Facebook from the Get started answers (lib/site-profile.ts), for a site that has not saved any. */
export function fromProfile(p: { instagram?: unknown; facebook?: unknown }): SocialLinks {
  const out: SocialLinks = {};
  for (const k of ['instagram', 'facebook'] as const) {
    const v = typeof p[k] === 'string' ? normalizeSocial(k, p[k] as string) : null;
    if (v) out[k] = v;
  }
  return out;
}

// ── The database ─────────────────────────────────────────────────────────────────────────────

const TTL_MS = 15_000;
let cached: { links: SocialLinks; saved: boolean; at: number } | null = null;

export function resetSocialCache() {
  cached = null;
}

const parse = (s: unknown): unknown => {
  try {
    return typeof s === 'string' ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

/**
 * The site's links (`saved`: the owner saved them in Settings; otherwise they come from Get started). Every
 * page's footer reads this, so it is cached per isolate for a few seconds, like the menus. A database
 * error reads as no links rather than breaking the page.
 */
export async function getSocialLinks(db: D1Database, now = Date.now()): Promise<{ links: SocialLinks; saved: boolean }> {
  if (cached && now - cached.at < TTL_MS) return { links: cached.links, saved: cached.saved };
  let links: SocialLinks = {};
  let saved = false;
  try {
    const row = await db.prepare("SELECT data FROM site_menus WHERE key = 'social'").first<{ data: string }>();
    const d = parse(row?.data) as { links?: Record<string, unknown> } | null;
    if (d && d.links && typeof d.links === 'object') {
      saved = true;
      const v = validateSocialLinks(d.links);
      links = v.ok ? v.value : {};
    } else {
      const p = await db.prepare('SELECT data FROM site_profile WHERE id = 1').first<{ data: string }>().catch(() => null);
      links = fromProfile((parse(p?.data) as Record<string, unknown> | null) ?? {});
    }
  } catch (err) {
    console.error('[social] read failed; showing no social links', err);
  }
  cached = { links, saved, at: now };
  return { links, saved };
}

export async function saveSocialLinks(db: D1Database, links: SocialLinks): Promise<void> {
  await db
    .prepare(`INSERT INTO site_menus (key, data, updated_at) VALUES ('social', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`)
    .bind(JSON.stringify({ links }))
    .run();
  resetSocialCache();
}
