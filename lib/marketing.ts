import { siteStatement } from './site-key-db';
// The owner board's Marketing tab, on publiSH's own database (migrations 0075, 0085). Since the owner's direction
// change of 2026-12-10, clients do their own marketing (their to-do list is on their own Admin → Report,
// lib/marketing-todo.ts); publiSH sells tools (add-ons near cost) plus a setup call and help when asked. So here:
// - which sites are Live, and whether each one's monthly report is on (a site with no row counts as on);
// - the add-ons the owner switched on for a client (haSHtag, email newsletters, own mail server, SEO tracking), which only the site itself reads (signed: app/api/publish/marketing-flags);
//   SEO tracking also keeps the one competitor watched (migration 0101), and its monthly results arrive signed (lib/seo-tracking.ts);
// - the setup prices: flat, one-time, per part (owner, 2026-12-10), as one table here (SETUP_PARTS), and the monthly
//   add-on prices (ADDON_MONTHLY), both read from lib/hosting-plans.ts so the board, the Pricing page and the terms
//   can never say different prices. Not settings: they change with a code change, like the hosting prices;
// - the minutes log, each row for one part, and the owner's hourly rate (a board setting, $35 until changed). Per part,
//   the board shows the minutes logged next to the minutes its flat price pays for (price ÷ rate × 60), so a price
//   running under cost shows.
// The old operator checklist (marketing_tasks) and report note (marketing_reports.note) stay in the database, unused.
// Relative imports only: the cron (lib/monthly-report-send.ts) reads the same list of sites.
import { resolveSiteKey, SITES } from './sites';
import { isSafeSiteKey } from './site-config';
import { siteState, stageFor, stagingUrl, type StageFields } from './hosted-stage';
import { DEFAULT_MAIL_BUDGET, DEFAULT_MAIL_CAP, DEFAULT_MAIL_DAY_BUDGET, isMailCapStep, MAX_MAIL_BUDGET, MAX_MAIL_DAY_BUDGET, type Addon, type MarketingFlags } from './marketing-todo-items';
import { readDollars } from './owner-input';
import { ADD_ONS, SETUP_FEE } from './hosting-plans';
import { newsDomain, readMail, readMailOne, sendingRecordsGreen } from './site-mail';

export const NOTE_MAX = 2000;
export const MINUTES_NOTE_MAX = 300;
/** A single log row: more than a long day is a typo. */
export const MINUTES_MAX = 600;

/** What a minutes row was for: one setup part with a flat price, or general help (not charged). */
// 'newsletters' and 'seo' need migration 0121 (marketing_minutes' CHECK); before it, saving one fails and the board says so.
export const PART_IDS = ['site', 'shop', 'google', 'hashtag', 'mail', 'newsletters', 'seo', 'help'] as const;
export type PartId = (typeof PART_IDS)[number];
export const isPartId = (v: unknown): v is PartId => (PART_IDS as readonly string[]).includes(v as string);

/** The flat one-time setup prices, in cents (owner, 2026-12-10), from lib/hosting-plans.ts like the Pricing page and terms. General help has none. */
export const SETUP_PARTS: readonly { id: PartId; label: string; cents: number | null }[] = [
  { id: 'site', label: 'Site setup', cents: SETUP_FEE.site * 100 },
  { id: 'shop', label: 'Shop setup', cents: SETUP_FEE.shop * 100 },
  { id: 'google', label: ADD_ONS.google.name, cents: ADD_ONS.google.setup * 100 },
  { id: 'hashtag', label: 'haSHtag setup', cents: ADD_ONS.hashtag.setup * 100 },
  { id: 'mail', label: 'Own mail server setup', cents: ADD_ONS.mail.setup * 100 },
  { id: 'newsletters', label: `${ADD_ONS.newsletters.name} setup`, cents: ADD_ONS.newsletters.setup * 100 },
  { id: 'seo', label: `${ADD_ONS.seo.name} setup`, cents: ADD_ONS.seo.setup * 100 },
  { id: 'help', label: 'General help', cents: null },
];
export const partOf = (id: PartId) => SETUP_PARTS.find((p) => p.id === id)!;

/** The add-ons' monthly prices, in cents (lib/hosting-plans.ts). */
export const ADDON_MONTHLY: Record<Addon, number> = { hashtag: ADD_ONS.hashtag.monthly * 100, newsletters: ADD_ONS.newsletters.monthly * 100, mail: ADD_ONS.mail.monthly * 100, seo: ADD_ONS.seo.monthly * 100 };

/** The hourly basis the prices were set at; the board's rate until the owner saves another. */
export const DEFAULT_RATE_CENTS = 3500;

export interface MarketingClient {
  key: string;
  /** The monthly report is on (the board's switch). A site with no row is on. */
  enabled: boolean;
  reportEmail: string;
  notes: string;
  hashtag: boolean;
  /** Email newsletters (migration 0096): campaigns and automatic emails through the shared server. */
  newsletters: boolean;
  ownMail: boolean;
  /** SEO tracking (migration 0101): the monthly rankings, keyword ideas and audit. */
  seo: boolean;
  /** The one competitor's address watched for the same phrases (a host name such as "example.com"), or "". */
  seoCompetitor: string;
  /**
   * SEO tracking's rankings domain (migration 0123): the domain the rankings are checked for when the site's own address
   * only forwards there (lib/seo-targets.ts rankingsDomainFor), or "" to use the site's own. SEO tracking only.
   */
  seoDomain: string;
  /** The owner-set hourly cap for campaigns (migration 0091; one of MAIL_CAP_STEPS); null: the default (200). */
  mailCap: number | null;
}

const ON_BY_DEFAULT = (key: string): MarketingClient => ({ key, enabled: true, reportEmail: '', notes: '', hashtag: false, newsletters: false, ownMail: false, seo: false, seoCompetitor: '', seoDomain: '', mailCap: null });

/** "2027-01" for `now` (UTC). */
export const monthOf = (now: Date = new Date()) => now.toISOString().slice(0, 7);

type ClientRow = { site_key: string; enabled: number; report_email: string; notes: string; hashtag?: number; newsletters?: number; own_mail?: number; seo?: number; seo_competitor?: string; seo_domain?: string; mail_cap?: number | null };

export async function listMarketing(db: D1Database): Promise<Map<string, MarketingClient>> {
  const out = new Map<string, MarketingClient>();
  try {
    const { results } = await db.prepare('SELECT * FROM marketing_clients').all<ClientRow>();
    for (const r of results ?? []) {
      const key = resolveSiteKey(r.site_key);
      out.set(key, { key, enabled: !!r.enabled, reportEmail: r.report_email, notes: r.notes, hashtag: !!r.hashtag, newsletters: !!r.newsletters, ownMail: !!r.own_mail, seo: !!r.seo, seoCompetitor: r.seo_competitor ?? '', seoDomain: r.seo_domain ?? '', mailCap: typeof r.mail_cap === 'number' ? r.mail_cap : null });
    }
  } catch (err) {
    console.error('[marketing] read failed (migration 0075 applied?)', err instanceof Error ? err.name : 'error');
  }
  return out;
}

/** A client's settings, or the defaults (report on, no add-ons) when the site has no row. */
export async function clientOf(db: D1Database, key: string): Promise<MarketingClient> {
  return (await listMarketing(db)).get(key) ?? ON_BY_DEFAULT(key);
}

/**
 * The board's cap card: one of MAIL_CAP_STEPS for a client (the route checks the step and the add-on). A site with no
 * row yet gets the defaults (report on), so setting a cap never turns a report off. It reaches the site in its signed
 * flags (marketingFlagsFor).
 */
export async function saveMailCap(db: D1Database, key: string, cap: number): Promise<void> {
  await siteStatement(
    db,
    `INSERT INTO marketing_clients (site_key, enabled, report_email, notes, mail_cap, updated_at) VALUES (?site, 1, '', '', ?, CURRENT_TIMESTAMP)
       ON CONFLICT(site_key) DO UPDATE SET mail_cap = excluded.mail_cap, updated_at = CURRENT_TIMESTAMP`,
    key, cap,
  )
    .run();
}

export interface MailBudget {
  hour: number;
  day: number;
}

/** The shared newsletter address's budget, all clients together, an hour and a day: the owner's, else week 1's. */
export async function mailBudget(db: D1Database): Promise<MailBudget> {
  const ok = (n: unknown, max: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= max;
  try {
    const r = await db.prepare('SELECT mail_hour_budget, mail_day_budget FROM marketing_settings WHERE id = 1').first<{ mail_hour_budget: number | null; mail_day_budget: number | null }>();
    return {
      hour: ok(r?.mail_hour_budget, MAX_MAIL_BUDGET) ? r!.mail_hour_budget! : DEFAULT_MAIL_BUDGET,
      day: ok(r?.mail_day_budget, MAX_MAIL_DAY_BUDGET) ? r!.mail_day_budget! : DEFAULT_MAIL_DAY_BUDGET,
    };
  } catch {
    return { hour: DEFAULT_MAIL_BUDGET, day: DEFAULT_MAIL_DAY_BUDGET };
  }
}

export async function saveMailBudget(db: D1Database, b: MailBudget): Promise<void> {
  await db
    .prepare(
      `INSERT INTO marketing_settings (id, mail_hour_budget, mail_day_budget, updated_at) VALUES (1, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET mail_hour_budget = excluded.mail_hour_budget, mail_day_budget = excluded.mail_day_budget, updated_at = CURRENT_TIMESTAMP`
    )
    .bind(b.hour, b.day)
    .run();
}

/** A whole number of emails for the shared budget, 1 to `max`; else null. */
export function cleanMailBudget(raw: unknown, max = MAX_MAIL_BUDGET): number | null {
  const t = String(raw ?? '').trim().replace(/,/g, '');
  if (!/^\d{1,7}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= max ? n : null;
}

/** The pair as typed on the board: each a whole number in range, and the day at least the hour. Else null. */
export function cleanMailBudgets(hourRaw: unknown, dayRaw: unknown): MailBudget | null {
  const hour = cleanMailBudget(hourRaw, MAX_MAIL_BUDGET);
  const day = cleanMailBudget(dayRaw, MAX_MAIL_DAY_BUDGET);
  return hour !== null && day !== null && day >= hour ? { hour, day } : null;
}

/**
 * Every client's newsletters go from one shared address (owner, 2026-12-12), so one budget, an hour and a day, covers
 * them all (mailBudget), as Stalwart enforces on the newsletter IP. Each client with the add-on on and its records green
 * gets a share of each in proportion to its own cap: the hour min(its cap, floor(hour budget × its cap ÷ the sum of
 * those clients' caps)), the day floor(day budget × its cap ÷ that sum). The shares never add up to more than the
 * budget, whatever each site does with its own; a client sending nothing leaves its share unused. 0 for a client not
 * among them.
 */
export async function mailShare(db: D1Database, key: string, now = new Date()): Promise<MailBudget> {
  const { budget, caps } = await greenCaps(db, now);
  const mine = caps.find((c) => c.key === key);
  if (!mine) return { hour: 0, day: 0 };
  const sum = caps.reduce((t, c) => t + c.cap, 0);
  // Both shares are fixed for their UTC hour and UTC day (review #80): each period's budget is the one in force at its
  // first allocation, the first share a site gets in it stands, and a site that turns green later in it gets its
  // proportional share only out of what is still unallocated (one statement each, so two sites asking at once can't
  // both take the remainder). So shares never add up to more than a period's budget, whoever turns green when, and a
  // changed budget applies from the next hour or day for everyone.
  const iso = now.toISOString();
  const hourPeriod = `H${iso.slice(0, 13)}`;
  const dayPeriod = `D${iso.slice(0, 10)}`;
  const cutoff = new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
  const take = (period: string, budgetNow: number) => [
    db.prepare(`INSERT OR IGNORE INTO mail_share_budgets (period, budget) VALUES (?, ?)`).bind(period, budgetNow),
    siteStatement(
      db,
      `INSERT OR IGNORE INTO mail_shares (period, site_key, share)
         SELECT ?1, ?2site, MAX(0, MIN(
           CASE WHEN ?4 = 'hour' THEN MIN(?5, CAST((b.budget * ?5) / ?6 AS INTEGER)) ELSE CAST((b.budget * ?5) / ?6 AS INTEGER) END,
           b.budget - COALESCE((SELECT SUM(share) FROM mail_shares WHERE period = ?1), 0)))
           FROM mail_share_budgets b WHERE b.period = ?1`,
      period, key, budgetNow, period.startsWith('H') ? 'hour' : 'day', mine.cap, sum,
    ),
  ];
  await db.batch([
    db.prepare(`DELETE FROM mail_shares WHERE substr(period, 2, 10) < ?`).bind(cutoff),
    db.prepare(`DELETE FROM mail_share_budgets WHERE substr(period, 2, 10) < ?`).bind(cutoff),
    ...take(hourPeriod, budget.hour),
    ...take(dayPeriod, budget.day),
  ]);
  const got = (await siteStatement(db, 'SELECT period, share FROM mail_shares WHERE site_key = ?site AND period IN (?, ?)', key, hourPeriod, dayPeriod).all<{ period: string; share: number }>()).results ?? [];
  const of = (period: string) => got.find((r) => r.period === period)?.share ?? 0;
  return { hour: of(hourPeriod), day: of(dayPeriod) };
}

type LedgerStateRow = { site_key: string; status: string; trial_ends_at: string | null; billing: string | null; stripe_subscription_id: string | null };
const stageFields = (r: LedgerStateRow): StageFields => ({ status: r.status, trialEndsAt: r.trial_ends_at, billing: r.billing ?? '', stripeSubscriptionId: r.stripe_subscription_id ?? '' });
const LEDGER_STATE = 'SELECT site_key, status, trial_ends_at, billing, stripe_subscription_id FROM hosted_sites';

/**
 * The sites that may not send newsletters now: their ledger state isn't open (lib/hosted-stage.ts siteState: paused,
 * taken down, or a trial past its last day). That includes a lapsed customer (overdue, then paused or taken down),
 * whose add-on stays billed by design: it sends nothing until it is open again. A paused or taken-down customer keeps
 * the stage "live", so the stage alone can't tell. A site with no ledger row (a built-in one) is open. Not caught: a
 * failed read fails closed (the callers lock the site or hide the board's numbers), never open.
 */
async function closedSites(db: D1Database, now: Date): Promise<Set<string>> {
  const rows = (await db.prepare(LEDGER_STATE).all<LedgerStateRow>()).results ?? [];
  return new Set(rows.filter((r) => siteState(stageFields(r), now) !== 'open').map((r) => resolveSiteKey(r.site_key)));
}

/**
 * The budget and every client with Email newsletters on, its records green and its site open (closedSites), with its
 * cap (the share basis). A closed site takes no share, so the open ones share the whole budget.
 */
async function greenCaps(db: D1Database, now: Date): Promise<{ budget: MailBudget; caps: { key: string; cap: number }[] }> {
  const budget = await mailBudget(db);
  const rows = (await db.prepare('SELECT site_key, mail_cap FROM marketing_clients WHERE newsletters = 1').all<{ site_key: string; mail_cap: number | null }>()).results ?? [];
  const mail = await readMail(db);
  const closed = await closedSites(db, now);
  const caps = rows
    .filter((r) => {
      const m = mail.get(resolveSiteKey(r.site_key));
      return !!m && sendingRecordsGreen(m) && !closed.has(resolveSiteKey(r.site_key));
    })
    .map((r) => ({ key: resolveSiteKey(r.site_key), cap: isMailCapStep(r.mail_cap) ? r.mail_cap : DEFAULT_MAIL_CAP }));
  return { budget, caps };
}

/**
 * What each green client has, or would get if it asked now, in this UTC hour and on this UTC day: the same numbers
 * mailShare hands the site, worked out the same way (its share already handed out, else its proportional share out of
 * what is left of the period's budget, the hour never above its cap), but READ ONLY: mailShare writes the shares it
 * hands out, so the board must never call it just to show them. Only clients with Email newsletters on and their
 * records green are in the map; any other client's share is 0.
 */
export async function previewMailShares(db: D1Database, now = new Date()): Promise<Map<string, MailBudget & { cap: number }>> {
  const { budget, caps } = await greenCaps(db, now);
  const sum = caps.reduce((t, c) => t + c.cap, 0);
  // What each client has, or would get now, in this hour and on this day: its share already handed out, else its
  // proportional share out of what is left of the period's budget (fixed at its first allocation) (review #80).
  const iso = now.toISOString();
  const periods = [`H${iso.slice(0, 13)}`, `D${iso.slice(0, 10)}`];
  // No catch here: a failed read must not look like "nothing handed out yet" (confident numbers on the board). The
  // board's caller catches it and leaves the share line out.
  const [rows, budgets] = await Promise.all([
    db.prepare('SELECT period, site_key, share FROM mail_shares WHERE period IN (?, ?)').bind(...periods).all<{ period: string; site_key: string; share: number }>(),
    db.prepare('SELECT period, budget FROM mail_share_budgets WHERE period IN (?, ?)').bind(...periods).all<{ period: string; budget: number }>(),
  ]);
  const shareOf = (period: string, c: { key: string; cap: number }) => {
    const given = (rows.results ?? []).find((r) => r.period === period && resolveSiteKey(r.site_key) === c.key);
    if (given) return given.share;
    const hour = period.startsWith('H');
    const b = (budgets.results ?? []).find((r) => r.period === period)?.budget ?? (hour ? budget.hour : budget.day);
    const used = (rows.results ?? []).filter((r) => r.period === period).reduce((t, r) => t + r.share, 0);
    const proportional = Math.floor((b * c.cap) / sum);
    return Math.max(0, Math.min(hour ? Math.min(c.cap, proportional) : proportional, b - used));
  };
  return new Map(caps.map((c) => [c.key, { cap: c.cap, hour: shareOf(periods[0], c), day: shareOf(periods[1], c) }]));
}

/**
 * The green clients the budget is too small for: their rounded-down share is 0 an hour or 0 a day, so they send
 * nothing (the board warns beside the budget). Read only; nothing is handed out.
 */
export async function zeroShareClients(db: D1Database, now = new Date()): Promise<string[]> {
  return [...(await previewMailShares(db, now))].filter(([, s]) => s.hour < 1 || s.day < 1).map(([key]) => key);
}

export async function saveClient(db: D1Database, key: string, patch: Partial<Omit<MarketingClient, 'key' | 'mailCap'>>): Promise<void> {
  // No row yet: the defaults, so saving an email or an add-on never turns a report off.
  const next = { ...(await clientOf(db, key)), ...patch };
  await siteStatement(
    db,
    `INSERT INTO marketing_clients (site_key, enabled, report_email, notes, hashtag, newsletters, own_mail, seo, seo_competitor, seo_domain, updated_at) VALUES (?site, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(site_key) DO UPDATE SET enabled = excluded.enabled, report_email = excluded.report_email, notes = excluded.notes,
         hashtag = excluded.hashtag, newsletters = excluded.newsletters, own_mail = excluded.own_mail, seo = excluded.seo,
         seo_competitor = excluded.seo_competitor, seo_domain = excluded.seo_domain, updated_at = CURRENT_TIMESTAMP`,
    key, next.enabled ? 1 : 0, next.reportEmail, next.notes.slice(0, NOTE_MAX), next.hashtag ? 1 : 0, next.newsletters ? 1 : 0, next.ownMail ? 1 : 0, next.seo ? 1 : 0, next.seoCompetitor, next.seoDomain,
  )
    .run();
}

/**
 * When a site's own domain comes off the board: a rankings domain that was that domain (either form) is cleared, so an
 * old override never wins over what the site is checked as now (lib/seo-targets.ts seoDomain). One that points where
 * the site's address redirects is left alone.
 */
export async function forgetRankingsDomain(db: D1Database, site: string, hostname: string): Promise<void> {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  await siteStatement(db, "UPDATE marketing_clients SET seo_domain = '', updated_at = CURRENT_TIMESTAMP WHERE site_key = ?site AND seo_domain IN (?, ?)", site, host, host.replace(/^www\./, ''))
    .run();
}

/** What the site reads about itself over its signed request (app/api/publish/marketing-flags): its add-ons and the board's report switch. */
export async function marketingFlagsFor(db: D1Database, key: string): Promise<MarketingFlags> {
  try {
    const r = await siteStatement(db, 'SELECT * FROM marketing_clients WHERE site_key = ?site', key).first<{ enabled: number; hashtag: number; newsletters?: number; own_mail: number; seo?: number; mail_cap?: number | null }>();
    if (!r) return { addons: [], boardReportOff: false };
    const addons: Addon[] = [];
    if (r.hashtag) addons.push('hashtag');
    if (r.newsletters) addons.push('newsletters');
    if (r.own_mail) addons.push('mail');
    if (r.seo) addons.push('seo');
    if (!r.newsletters) return { addons, boardReportOff: !r.enabled };
    // A site that isn't open (paused, taken down, a trial past its end, a lapsed customer) sends nothing: no mailReady
    // and no share, so its campaign lock holds (lib/campaign-locks.ts) whatever its own Worker's cron does. It is told
    // why (mailClosed), so its Admin → Email names the pause, not the records. Checked first, before the records.
    const now = new Date();
    try {
      if ((await closedSites(db, now)).has(key)) return { addons, boardReportOff: !r.enabled, mailClosed: true };
    } catch {
      // The ledger couldn't be read: sending stays locked, but the add-ons and the report switch still go out as they
      // are, so the site's to-do and report don't change for a passing fault. The site is told it couldn't be checked.
      return { addons, boardReportOff: !r.enabled, mailUnchecked: true };
    }
    // Newsletters need the client domain's sending records all in DNS (lib/site-mail.ts). A failed read isn't red
    // records: the site is told it couldn't be checked.
    let mail: Awaited<ReturnType<typeof readMailOne>>;
    try {
      mail = await readMailOne(db, key);
    } catch {
      return { addons, boardReportOff: !r.enabled, mailUnchecked: true };
    }
    // The domain newsletters are sent from: news.<mail domain> (Phase 3). The site sends only From exactly that domain.
    const ready = mail && sendingRecordsGreen(mail) ? newsDomain(mail.mailDomain) : null;
    if (!ready) return { addons, boardReportOff: !r.enabled };
    try {
      // Ready to send: always with its hourly number, its share of the shared address's budget (0 when it gets none).
      // Each share stamped with the UTC hour and day it is for: the site uses it only in that hour and on that day, so
      // an older answer it still holds can never carry a share into another hour or day (review #80).
      const share = await mailShare(db, key, now);
      return { addons, boardReportOff: !r.enabled, mailCap: share.hour, mailHourFor: now.toISOString().slice(0, 13), mailDay: share.day, mailDayFor: now.toISOString().slice(0, 10), mailReady: ready };
    } catch {
      // The shares couldn't be read or handed out: locked for now, the add-ons kept, as above.
      return { addons, boardReportOff: !r.enabled, mailUnchecked: true };
    }
  } catch {
    // Before migration 0085 (no add-on columns), or any trouble: nothing is switched on, and the report stays on. Marked
    // unchecked, so the site never reads this as the client switching the add-on off (lib/campaign-stall.ts).
    return { addons: [], boardReportOff: false, mailUnchecked: true };
  }
}

// --- which sites, and which are Live ------------------------------------------------------------------

export interface MarketingSite {
  key: string;
  /** The client's name on the ledger, else the site's. */
  name: string;
  /** The site's lefthanddev address (where its admin and sign-in are). */
  url: string;
  stage: 'preview' | 'trial' | 'live' | null;
  /** Live and open (not paused or taken down): the monthly report goes to these, unless switched off. */
  live: boolean;
  /** Open (lib/hosted-stage.ts siteState): not paused, taken down or past its trial. Only an open site sends newsletters. */
  open: boolean;
  editorEmail: string;
  client: MarketingClient;
}

type LedgerRow = { site_key: string; client: string; editor_email: string; status: string; trial_ends_at: string | null; billing: string | null; stripe_subscription_id: string | null };

/**
 * Every hosted site on the board (the built-in ones at their own address, then those provisioned from the ledger),
 * with its stage and its Marketing settings. The board and the cron both read this, so "Live" means one thing.
 */
export async function marketingSites(db: D1Database, now: Date = new Date()): Promise<MarketingSite[]> {
  let ledger: LedgerRow[] = [];
  try {
    ledger = (await db.prepare('SELECT site_key, client, editor_email, status, trial_ends_at, billing, stripe_subscription_id FROM hosted_sites').all<LedgerRow>()).results ?? [];
  } catch {}
  const byKey = new Map(ledger.map((r) => [resolveSiteKey(r.site_key), r]));
  const clients = await listMarketing(db);
  const out: MarketingSite[] = [];
  const add = (key: string, name: string, url: string) => {
    const row = byKey.get(key);
    const fields: StageFields | null = row ? { status: row.status, trialEndsAt: row.trial_ends_at, billing: row.billing ?? '', stripeSubscriptionId: row.stripe_subscription_id ?? '' } : null;
    const stage = stageFor(fields);
    const open = siteState(fields, now) === 'open';
    out.push({ key, name: row?.client || name, url: url.replace(/\/$/, ''), stage, live: stage === 'live' && open, open, editorEmail: row?.editor_email ?? '', client: clients.get(key) ?? ON_BY_DEFAULT(key) });
  };
  for (const [key, cfg] of Object.entries(SITES) as [string, { name: string; showcase?: boolean; legal: { siteUrl: string } }][]) {
    // Like the board (lib/publish-owner-sites.ts): a site still only at its staging address isn't a hosted client yet.
    if (cfg.showcase || cfg.legal.siteUrl.replace(/\/$/, '') === stagingUrl(key)) continue;
    add(key, cfg.name, cfg.legal.siteUrl);
  }
  for (const r of [...ledger].sort((a, b) => a.site_key.localeCompare(b.site_key))) {
    if (Object.prototype.hasOwnProperty.call(SITES, r.site_key) || !isSafeSiteKey(r.site_key)) continue;
    add(r.site_key, r.client || r.site_key, stagingUrl(r.site_key));
  }
  return out;
}

// --- the minutes log and the setup fee ----------------------------------------------------------------

export interface MinutesRow {
  id: number;
  key: string;
  /** "2026-12-10". */
  day: string;
  part: PartId;
  minutes: number;
  note: string;
}

export async function listMinutes(db: D1Database): Promise<MinutesRow[]> {
  try {
    const { results } = await db
      .prepare('SELECT id, site_key, day, part, minutes, note FROM marketing_minutes ORDER BY day DESC, id DESC')
      .all<{ id: number; site_key: string; day: string; part: PartId; minutes: number; note: string }>();
    return (results ?? []).map((r) => ({ id: r.id, key: resolveSiteKey(r.site_key), day: r.day, part: r.part, minutes: r.minutes, note: r.note }));
  } catch {
    return [];
  }
}

export async function addMinutes(db: D1Database, row: Omit<MinutesRow, 'id'>): Promise<void> {
  await siteStatement(db, 'INSERT INTO marketing_minutes (site_key, day, part, minutes, note) VALUES (?site, ?, ?, ?, ?)', row.key, row.day, row.part, row.minutes, row.note.slice(0, MINUTES_NOTE_MAX))
    .run();
}

/** Removes one row, only if it belongs to that site. */
export async function removeMinutes(db: D1Database, key: string, id: number): Promise<void> {
  await siteStatement(db, 'DELETE FROM marketing_minutes WHERE id = ? AND site_key = ?site', id, key).run();
}

/** A minutes field: whole minutes from 1 to MINUTES_MAX, else null. */
export function cleanMinutes(raw: unknown): number | null {
  const s = String(raw ?? '').trim();
  if (!/^\d{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= MINUTES_MAX ? n : null;
}

/** The owner's hourly rate in cents: the one saved on the board, else DEFAULT_RATE_CENTS. */
export async function hourlyRate(db: D1Database): Promise<number> {
  try {
    const r = await db.prepare('SELECT hourly_rate_cents FROM marketing_settings WHERE id = 1').first<{ hourly_rate_cents: number | null }>();
    return r?.hourly_rate_cents && r.hourly_rate_cents > 0 ? r.hourly_rate_cents : DEFAULT_RATE_CENTS;
  } catch {
    return DEFAULT_RATE_CENTS;
  }
}

export async function saveHourlyRate(db: D1Database, cents: number | null): Promise<void> {
  await db
    .prepare(`INSERT INTO marketing_settings (id, hourly_rate_cents, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET hourly_rate_cents = excluded.hourly_rate_cents, updated_at = CURRENT_TIMESTAMP`)
    .bind(cents)
    .run();
}

/**
 * The hourly rate as typed, read like every money box on the board (lib/owner-input.ts readDollars: "$40", "42.50",
 * "40 dollars"). Empty goes back to DEFAULT_RATE_CENTS (null is saved); anything readDollars refuses is undefined.
 */
export function cleanRate(raw: unknown): number | null | undefined {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  return readDollars(s) ?? undefined;
}

/** The minutes a flat price pays for at the hourly rate: price ÷ rate × 60, to the nearest minute ($45 at $35/h: 77). */
export const paidMinutes = (priceCents: number, rateCents: number) => Math.round((priceCents / rateCents) * 60);

export interface PartTime {
  id: PartId;
  label: string;
  /** Minutes logged for this part. */
  logged: number;
  /** Its flat price, and the minutes that pays for; null for general help. */
  cents: number | null;
  paid: number | null;
  /** More minutes logged than the price pays for. */
  under: boolean;
}

/** Per part that has rows (in SETUP_PARTS order): the minutes logged next to the minutes its price pays for. */
export function partTimes(rows: readonly Pick<MinutesRow, 'part' | 'minutes'>[], rateCents: number): PartTime[] {
  const out: PartTime[] = [];
  for (const p of SETUP_PARTS) {
    const mine = rows.filter((r) => r.part === p.id);
    if (!mine.length) continue;
    const logged = mine.reduce((n, r) => n + r.minutes, 0);
    const paid = p.cents === null ? null : paidMinutes(p.cents, rateCents);
    out.push({ id: p.id, label: p.label, logged, cents: p.cents, paid, under: paid !== null && logged > paid });
  }
  return out;
}

export { dollars } from './owner-input';

// --- the monthly report's send record ------------------------------------------------------------------

/** Recorded (instead of sending) when the client has the report off on their Admin → Report. */
export const CLIENT_OFF = 'Not sent: the client turned the report off on their Admin → Report.';

export interface ReportRecord {
  sentAt: string | null;
  error: string | null;
}

export async function reportRecord(db: D1Database, key: string, month: string): Promise<ReportRecord> {
  const r = await siteStatement(db, 'SELECT sent_at, error FROM marketing_reports WHERE site_key = ?site AND month = ?', key, month)
    .first<{ sent_at: string | null; error: string | null }>()
    .catch(() => null);
  return { sentAt: r?.sent_at ?? null, error: r?.error ?? null };
}

/**
 * Claims a month's report before it is sent, so two runs (or a retry) never email twice. A claim that never
 * finished (a crash) can be taken again after a day.
 */
export async function claimReport(db: D1Database, key: string, month: string): Promise<boolean> {
  await siteStatement(db, 'INSERT OR IGNORE INTO marketing_reports (site_key, month) VALUES (?site, ?)', key, month).run();
  const r = (await siteStatement(
    db,
    `UPDATE marketing_reports SET claimed_at = CURRENT_TIMESTAMP, error = NULL
        WHERE site_key = ?site AND month = ? AND sent_at IS NULL AND (claimed_at IS NULL OR claimed_at < datetime('now', '-1 day'))`,
    key, month,
  )
    .run()) as { meta?: { changes?: number } };
  return (r.meta?.changes ?? 0) === 1;
}

export async function finishReport(db: D1Database, key: string, month: string, error: string | null): Promise<void> {
  await siteStatement(
    db,
    error
        ? 'UPDATE marketing_reports SET claimed_at = NULL, error = ? WHERE site_key = ?site AND month = ?'
        : 'UPDATE marketing_reports SET sent_at = CURRENT_TIMESTAMP, error = ? WHERE site_key = ?site AND month = ?',
    error ? error.slice(0, 300) : null, key, month,
  )
    .run();
}
