// A client site whose stage is chosen on publiSH's owner board (wrangler var STAGE_FROM = "publish"):
// preview, trial or live, switched with one button and followed within a minute or two, with no redeploy.
// The same Worker, address and database carry a client from preview to live, so nothing is copied at launch.
//
// The stage only sets the variables the rest of the code already reads (PREVIEW, TRIAL, SHOP_ENV, BILLING),
// once, in the Worker entry (custom-worker.js), so every page and route follows it without knowing about it.
//
// Never changes a stage by mistake: if publiSH can't be asked, the site keeps the last stage it was given
// (this Worker's memory, then its own database, table site_stage), and with neither it keeps its wrangler
// vars. 4U3D, its staging copy and every site without STAGE_FROM are untouched.
//
// Runs in the Worker entry, outside Next.js: relative imports only.
import { siteStatus, type SiteStatus } from './trial-state';
import { cleanDomain, NO_DOMAIN, type SiteDomainInfo } from './site-domain';

export type Stage = 'preview' | 'trial' | 'live';
export const STAGES: readonly Stage[] = ['preview', 'trial', 'live'];
export const isStage = (s: unknown): s is Stage => typeof s === 'string' && (STAGES as readonly string[]).includes(s);

type Env = Record<string, unknown> & { STAGE_FROM?: string; SITE?: string; DB?: unknown };

export const takesStageFromPublish = (env: { STAGE_FROM?: string }) => env.STAGE_FROM === 'publish';

/**
 * The variables a stage sets. Preview: hidden from search, some parts held back (lib/preview.ts). Trial:
 * findable, visits counted. Live: a real production site, its Go Live switch on (syncStage), and it obeys
 * a pause from publiSH (a lapsed payment, lib/site-pause.ts).
 */
export function stageVars(stage: Stage): Record<'PREVIEW' | 'TRIAL' | 'SHOP_ENV' | 'BILLING', string> {
  if (stage === 'live') return { PREVIEW: '', TRIAL: '', SHOP_ENV: 'production', BILLING: 'live' };
  return { PREVIEW: 'open', TRIAL: stage === 'trial' ? 'live' : '', SHOP_ENV: 'staging', BILLING: '' };
}

type Db = {
  prepare: (sql: string) => {
    bind: (...v: unknown[]) => { first: <T>() => Promise<T | null>; run: () => Promise<unknown> };
    first: <T>() => Promise<T | null>;
  };
};

/** The stage this site last stored, or null (none yet, or no table before migration 0069). */
export async function storedStage(db: Db): Promise<Stage | null> {
  try {
    const row = await db.prepare('SELECT stage FROM site_stage WHERE id = 1').first<{ stage: string }>();
    return isStage(row?.stage) ? row.stage : null;
  } catch {
    return null;
  }
}

/**
 * Stores a new stage and sets the Go Live switch to match: on for live, off before it, so a live site's
 * shop and search listing open and a preview or trial never takes an order. Quiet before migration 0069.
 */
export async function syncStage(db: Db, stage: Stage): Promise<void> {
  try {
    await db
      .prepare(`INSERT INTO site_stage (id, stage, changed_at) VALUES (1, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(id) DO UPDATE SET stage = excluded.stage, changed_at = excluded.changed_at`)
      .bind(stage)
      .run();
    await db.prepare('UPDATE shop_settings SET live = ?, live_changed_at = CURRENT_TIMESTAMP WHERE id = 1 AND live != ?').bind(stage === 'live' ? 1 : 0, stage === 'live' ? 1 : 0).run();
  } catch (err) {
    console.error('[stage] could not store the stage', (err as { name?: string })?.name ?? 'error');
  }
}

/** The site's own domain this site last stored (migration 0081), or null: none, no row, or no column yet. */
export async function storedDomain(db: Db): Promise<string | null> {
  try {
    const row = await db.prepare('SELECT domain FROM site_stage WHERE id = 1').first<{ domain: unknown }>();
    return cleanDomain(row?.domain);
  } catch {
    return null;
  }
}

/** Stores the last domain so the shop can serve it during an outage. Quiet before 0081. */
export async function syncDomain(db: Db, domain: string | null): Promise<void> {
  try {
    await db.prepare('UPDATE site_stage SET domain = ? WHERE id = 1').bind(domain).run();
  } catch (err) {
    console.error('[stage] could not store the domain', (err as { name?: string })?.name ?? 'error');
  }
}

/** How long one Worker reuses an answer before asking again (publiSH's answer is also cached for 60 s at the edge). */
export const STAGE_MEMO_MS = 30_000;
/** Even with a 60-second edge cache, a stale redirect expires before the 120-second removal drain. */
export const DOMAIN_STATUS_MAX_AGE_MS = 45_000;

interface Memo {
  at: number;
  status: SiteStatus;
  /** The stage in force: publiSH's, or the last one known when it couldn't be asked. */
  stage: Stage | null;
  /** What this Worker knows is in the site's database (undefined: not read yet). */
  stored?: Stage | null;
  /** The site's own domain in force (lib/site-domain.ts): publiSH's, or the last one known. */
  domain: SiteDomainInfo;
  domainUntil: number;
  storedDomain?: string | null;
}

let memo: Memo | null = null;

/** For tests. */
export function resetStageMemo() {
  memo = null;
}

/**
 * This request's status (open, paused or down) and stage. One question to publiSH answers both; it is
 * asked at most every STAGE_MEMO_MS per Worker. A changed stage is stored (and the Go Live switch set) before
 * the request goes on, so the first page of a site just made live is already open (rare: once per change).
 */
export async function currentStage(
  env: Env,
  now = Date.now(),
  fetchImpl: typeof fetch = fetch
): Promise<{ status: SiteStatus; stage: Stage | null; domain: SiteDomainInfo }> {
  if (memo && now - memo.at < STAGE_MEMO_MS && (!memo.domain.domain || now < memo.domainUntil)) {
    return { status: memo.status, stage: memo.stage, domain: memo.domain };
  }
  const db = env.DB as Db | undefined;
  const stored = memo?.stored !== undefined ? memo.stored : db ? await storedStage(db) : null;
  const keptDomain = memo?.storedDomain !== undefined ? memo.storedDomain : db ? await storedDomain(db) : null;
  const status = await siteStatus(env as { TRIAL_STATUS_URL?: string }, String(env.SITE ?? ''), fetchImpl);
  // publiSH's stage when it gave one; otherwise the last one known (this Worker, then the database).
  const stage = status.stage ?? memo?.stage ?? stored;
  let nextStored = stored;
  if (status.stage && status.stage !== stored && db) {
    nextStored = status.stage;
    await syncStage(db, status.stage);
  }
  // The board includes the stage when it answers for a shop. Its generic open response also covers failures.
  const domainAnswered = status.answered && status.stage !== null;
  const domainUntil = domainAnswered ? Math.min(now + DOMAIN_STATUS_MAX_AGE_MS, status.domainExpiresAt ?? Infinity) : (memo?.domainUntil ?? 0);
  const canonical = now < domainUntil ? status.domain : null;
  const serving = status.serving ?? (canonical ? null : status.domain);
  const routedDomain: SiteDomainInfo = domainAnswered ? {
    domain: canonical, waiting: status.waiting,
    ...(serving ? { serving } : {}), ...(status.serveWaiting ? { serveWaiting: true } : {}),
  } : memo && now < domainUntil ? memo.domain : { ...NO_DOMAIN, ...(keptDomain ? { serving: keptDomain } : {}) };
  // Keep a previously active origin while a request fails or the board still serves that host during withdrawal.
  const nextDomain = domainAnswered ? status.domain ?? (status.serving === keptDomain ? keptDomain : null) : keptDomain;
  const domain = nextDomain && !routedDomain.domain ? { ...routedDomain, originHost: nextDomain } : routedDomain;
  if (domainAnswered && nextDomain !== keptDomain && db && (nextStored || stored)) {
    await syncDomain(db, nextDomain);
  }
  memo = { at: now, status, stage, stored: nextStored, domain, domainUntil, storedDomain: nextDomain };
  return { status, stage, domain };
}
