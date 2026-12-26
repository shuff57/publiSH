// The SEO tracking job's list for the month, on publiSH's board (app/api/publish/seo-targets; signing:
// lib/signed-seo-targets.ts): every client with SEO tracking ticked, its domain, the competitor watched and its search
// phrases. The phrases live on each site (Get started, lib/site-profile.ts), so the board asks each ticked site for them
// over a signed request when the job asks; nothing about them is kept on the board. Only those three things go to
// openSEO, and from it to DataForSEO (the hosting terms' SEO tracking part says so). No visitor or customer data.
// Relative imports only.
import { readDomains, readHostname } from './custom-domains';
import { marketingSites } from './marketing';
import { siteReportKey } from './signed-report';
import { stableSiteKey } from './sites';
import { checkPhrasesAnswer, H, SEO_PHRASES_PATH, signPhrasesRequest, sitePhrasesKey } from './signed-seo-targets';
import { typedLine } from './text-chars';
import { readCapped } from './body-size';

/** The most phrases a site sends (the add-on's 10, lib/site-profile.ts PHRASES_MAX_SEO). */
export const TARGET_PHRASES_MAX = 10;
const PHRASE_MAX = 80;
/** The most a site's answer may be: 10 phrases of 80 characters, quoted, with room to spare. */
export const PHRASES_ANSWER_MAX = 4 * 1024;

/**
 * The domain a site is checked as: the board's rankings domain when one is set (`override`, marketing_clients.seo_domain:
 * for a site whose own address only forwards elsewhere; checked when saved, rankingsDomainFor), else its own domain once
 * that is in use (without "www."), else the address it runs at. Null for a site only at a workers.dev address: Google
 * ranks nothing there worth tracking, so the job skips it until its own domain is in use. The results route takes a
 * month only for this domain. SEO tracking only: nothing else (custom domains, Search Console, sitemaps) reads this.
 */
export function seoDomain(siteUrl: string, own: { hostname: string; inUseAt: string | null } | null | undefined, override?: string | null): string | null {
  if (override) return override;
  if (own?.inUseAt) return own.hostname.replace(/^www\./, '');
  const host = new URL(siteUrl).hostname;
  return host.endsWith('.workers.dev') ? null : host;
}

/** A site's answer, checked: up to TARGET_PHRASES_MAX one-line phrases, no repeats. Null for anything else. */
export function readPhrases(raw: unknown): string[] | null {
  const o = raw && typeof raw === 'object' ? (raw as { phrases?: unknown }) : null;
  if (!o || !Array.isArray(o.phrases) || o.phrases.length > TARGET_PHRASES_MAX) return null;
  const out: string[] = [];
  for (const p of o.phrases) {
    if (typeof p !== 'string') return null;
    const t = typedLine(p);
    if (!t || t.length > PHRASE_MAX) return null;
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}

/** Asks one site for its phrases, signed with its phrases key; null when it can't be asked or doesn't answer signed. */
export async function fetchSitePhrases(baseUrl: string, siteKey: string, reportMaster: string, fetcher: typeof fetch = fetch): Promise<string[] | null> {
  try {
    const key = await sitePhrasesKey(await siteReportKey(reportMaster, siteKey));
    const { headers, nonce } = await signPhrasesRequest(key, siteKey);
    if (!baseUrl.startsWith('https://')) return null;
    const res = await fetcher(`${baseUrl.replace(/\/$/, '')}${SEO_PHRASES_PATH}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const read = await readCapped(res, PHRASES_ANSWER_MAX);
    if (!read.ok) return null;
    const body = read.text;
    if (!(await checkPhrasesAnswer(key, nonce, body, res.headers.get(H.sig) ?? ''))) return null;
    return readPhrases(JSON.parse(body));
  } catch {
    return null;
  }
}

export interface SeoTarget {
  site: string;
  /** The domain to check (a site with none yet isn't listed). */
  domain: string;
  /** The competitor watched (a host name), or null for none. */
  competitor: string | null;
  /** The site's phrases; null when the site couldn't be asked just now (the job skips it and tries again later). */
  phrases: string[] | null;
}

/**
 * Every client with SEO tracking ticked and a domain to check, with what the job checks for it. A site only at a
 * workers.dev address is left out (nothing there to track) until its own domain is in use.
 */
export async function seoTargets(db: D1Database, reportMaster: string, fetcher: typeof fetch = fetch): Promise<SeoTarget[]> {
  const [sites, domains] = await Promise.all([marketingSites(db), readDomains(db)]);
  const ticked = sites
    .filter((s) => s.client.seo)
    .map((s) => {
      const d = domains.get(s.key);
      return { s, domain: seoDomain(s.url, d ? { hostname: d.hostname, inUseAt: d.inUseAt } : null, s.client.seoDomain) };
    })
    .filter((x): x is { s: (typeof sites)[number]; domain: string } => x.domain !== null)
    .sort((a, b) => a.s.key.localeCompare(b.s.key));
  return Promise.all(
    ticked.map(async ({ s, domain }) => ({
      // The key the job signs its results with (lib/signed-seo-results.ts); the results route resolves it back.
      site: stableSiteKey(s.key),
      domain,
      competitor: s.client.seoCompetitor || null,
      phrases: await fetchSitePhrases(s.url, s.key, reportMaster, fetcher),
    }))
  );
}

export type RankingsDomainRefusal = 'seo_domain_bad' | 'seo_domain_not_served' | 'seo_domain_unreachable';

/**
 * The board's check before a rankings domain is saved: "" (none) always; else a host name the site really serves, which
 * is its own domain in use, or the host its own address redirects to (one GET, redirect not followed, 5 seconds). So a
 * typo, or a domain the site doesn't answer for (another lefthanddev.com address included), is refused. Never a
 * workers.dev or pages.dev address.
 */
export async function rankingsDomainFor(
  typed: unknown,
  site: { url: string; own: { hostname: string; inUseAt: string | null } | null | undefined },
  fetchImpl: typeof fetch = fetch
): Promise<{ host: string } | { refused: RankingsDomainRefusal }> {
  const raw = String(typed ?? '').trim();
  if (!raw) return { host: '' };
  const read = readHostname(raw);
  // Our own zone is allowed here (lefthanddev.com), but only as the place the site redirects to (below).
  if ('refused' in read && read.refused !== 'domain_own') return { refused: 'seo_domain_bad' };
  // The URL-normalised form (lower case, IDN as xn--, no trailing dot), as a redirect's Location is compared.
  const host = 'host' in read ? read.host : normalHost(raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#:]/)[0]);
  if (!host || /(^|\.)(workers|pages)\.dev$/.test(host) || host === 'localhost' || host.endsWith('.localhost')) return { refused: 'seo_domain_bad' };
  // What the site is checked as anyway (its own domain in use, else its address): nothing to store.
  const base = seoDomain(site.url, site.own);
  if (base && (host === base || host.replace(/^www\./, '') === base)) return { host: '' };
  let res: Response;
  try {
    res = await fetchImpl(site.url.replace(/\/?$/, '/'), { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000) });
  } catch {
    return { refused: 'seo_domain_unreachable' };
  }
  const location = res.headers.get('location');
  // Only a real redirect, to an https address.
  if (![301, 302, 303, 307, 308].includes(res.status) || !location) return { refused: 'seo_domain_not_served' };
  let to: URL;
  try {
    to = new URL(location, site.url);
  } catch {
    return { refused: 'seo_domain_not_served' };
  }
  return to.protocol === 'https:' && normalHost(to.hostname) === host ? { host } : { refused: 'seo_domain_not_served' };
}

/** A host as the URL parser writes it (lower case, IDN as xn--), without a trailing dot; '' when it isn't one. */
function normalHost(raw: string): string {
  try {
    return new URL(`https://${raw}`).hostname.replace(/\.$/, '');
  } catch {
    return '';
  }
}
