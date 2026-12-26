// The rows on publiSH's own /admin (lib/publish-owner.ts): every hosted site in lib/sites.ts, live and
// staging. A live site with `publishLogin` opens its admin through the owner handoff (the platform owner
// group, app/api/publish/owner/open), with that site's own secret (lib/handoff-secret.ts). A staging COPY (a second
// Worker beside a live one, e.g. 4u3d-staging) is never given a handoff secret, so its row is a plain link to its
// /admin and its own sign-in. A site whose one Worker is named -staging but serves its live address is a live
// row, not a copy. Kept out of lib/sites.ts on purpose.
import { SITES, type SiteKey } from '@/lib/sites';
import { isSafeSiteKey } from '@/lib/site-config';
import { readLedger, type Db } from '@/lib/trials';

export interface OwnerSiteRow {
  key: string;
  name: string;
  url: string;
  /** 'handoff': "Open admin" posts to /api/publish/owner/open. 'link': a plain link to url + /admin. */
  open: 'handoff' | 'link';
  staging: boolean;
  /** A site made by scripts/provision-site.ts: no entry in lib/sites.ts, it lives only in the ledger. */
  provisioned?: true;
}

import { stagingUrl } from './hosted-stage';
export { stagingEnv, stagingUrl } from './hosted-stage';

export function ownerSiteRows(): OwnerSiteRow[] {
  const rows: OwnerSiteRow[] = [];
  for (const key of Object.keys(SITES) as SiteKey[]) {
    const s = SITES[key] as (typeof SITES)[SiteKey] & { showcase?: boolean; publishLogin?: boolean };
    if (s.showcase) continue;
    const live = s.legal.siteUrl.replace(/\/$/, '');
    const staging = stagingUrl(key);
    // A site still on its staging address (its siteUrl is the workers.dev one) has one row.
    if (live !== staging) rows.push({ key, name: s.name, url: live, open: s.publishLogin ? 'handoff' : 'link', staging: false });
    // A client site that moved off workers.dev (it is in previousHosts, so it only redirects) is one site at one
    // address from preview to live (lib/site-stage.ts): no second row.
    if (live !== staging && ((s as { previousHosts?: readonly string[] }).previousHosts ?? []).includes(new URL(staging).host)) continue;
    rows.push({ key, name: `${s.name} staging`, url: staging, open: 'link', staging: true });
  }
  return rows;
}

/**
 * Sites provisioned without a build (scripts/provision-site.ts) are not in lib/sites.ts: the ledger is what
 * lists them (a row is made when a /join request is marked Built, or by the board's Add form). One row each,
 * at its workers.dev address. A ledger key that is built in, unsafe, or ends in -staging is never listed.
 */
export function provisionedRows(ledger: ReadonlyMap<string, { client: string }>): OwnerSiteRow[] {
  const rows: OwnerSiteRow[] = [];
  for (const [key, s] of ledger) {
    if (Object.prototype.hasOwnProperty.call(SITES, key) || !isSafeSiteKey(key)) continue;
    // Opened through the owner handoff, like a built-in site with publishLogin: its own secret is set at setup
    // (scripts/provision-site.ts), and the board's line says if it's missing (lib/sign-in-status.ts).
    rows.push({ key, name: s.client || key, url: stagingUrl(key), open: 'handoff', staging: false, provisioned: true });
  }
  return rows.sort((a, b) => a.key.localeCompare(b.key));
}

/** Every site on the board: the built-in ones, then the provisioned ones from the ledger. */
export async function boardRows(db: Db): Promise<OwnerSiteRow[]> {
  return [...ownerSiteRows(), ...provisionedRows(await readLedger(db))];
}

export type Reach = 'up' | 'down' | 'unknown' | 'skipped';

/**
 * A cheap look at whether each row answers (its home page, 2.5 seconds). A Worker fetching another
 * workers.dev Worker can fail for platform reasons, so anything but an answer is 'unknown', never 'down'
 * unless the site itself answered with a server error.
 */
export async function reachability(rows: OwnerSiteRow[], fetchImpl: typeof fetch = fetch, scope?: { base(key: string, normal: string): string | null }): Promise<Reach[]> {
  const out = await Promise.allSettled(
    rows.map(async (r): Promise<Reach> => {
      const url = scope ? scope.base(r.key, r.url) : r.url;
      if (!url) return 'skipped';
      const res = await fetchImpl(`${url}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(2500) });
      return res.status >= 500 ? 'down' : 'up';
    })
  );
  return out.map((o) => (o.status === 'fulfilled' ? o.value : 'unknown'));
}

/**
 * The last 30 days of visits for each address (a free-trial site's /api/publish/views, one number), or
 * null where it can't be read: not a trial, not answering, or an odd answer. 2.5 seconds, never throws.
 */
export async function visitTotals(urls: (string | null)[], fetchImpl: typeof fetch = fetch): Promise<(number | null)[]> {
  const out = await Promise.allSettled(
    urls.map(async (u) => {
      if (!u) return null;
      const res = await fetchImpl(`${u}/api/publish/views`, { redirect: 'manual', signal: AbortSignal.timeout(2500) });
      if (!res.ok) return null;
      const total = ((await res.json()) as { total?: unknown }).total;
      return typeof total === 'number' && Number.isInteger(total) && total >= 0 ? total : null;
    })
  );
  return out.map((o) => (o.status === 'fulfilled' ? o.value : null));
}

/** Whether the board's stage buttons reach this site (it takes its stage from the board, lib/site-stage.ts). */
export const stageFromBoard = (key: string) => Boolean((SITES as Record<string, { stageFromBoard?: true }>)[key]?.stageFromBoard);

export interface SetupProgress {
  stepsDone: number;
  steps: number;
  answered: number;
  questions: number;
}

/**
 * How far each address's client is with Get started (a preview's /api/publish/progress, four numbers), or null
 * where it can't be read: not a preview, not answering, or an odd answer. 2.5 seconds, never throws.
 */
export async function setupProgress(urls: (string | null)[], fetchImpl: typeof fetch = fetch): Promise<(SetupProgress | null)[]> {
  const n = (v: unknown, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : null);
  const out = await Promise.allSettled(
    urls.map(async (u) => {
      if (!u) return null;
      const res = await fetchImpl(`${u}/api/publish/progress`, { redirect: 'manual', signal: AbortSignal.timeout(2500) });
      if (!res.ok) return null;
      const b = (await res.json()) as Record<string, unknown>;
      const p = { stepsDone: n(b.stepsDone, 20), steps: n(b.steps, 20), answered: n(b.answered, 50), questions: n(b.questions, 50) };
      return p.stepsDone === null || p.steps === null || p.answered === null || p.questions === null || p.stepsDone > p.steps || p.answered > p.questions ? null : (p as SetupProgress);
    })
  );
  return out.map((o) => (o.status === 'fulfilled' ? o.value : null));
}
