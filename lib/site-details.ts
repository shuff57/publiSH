// A site owner's own business details (docs/policy-picker-design.md, slice 3b): the name, support email and
// mailing address the policy pages and every email footer print, and the three day counts the policies promise.
// Stored in site_details (migration 0086); LEGAL (lib/legal.ts) reads them through lib/site-details-store.ts, so the
// hundred places that read LEGAL synchronously need no change.
//
// What the owner types is now input, not a constant in code: it is checked here (one line, no markup, no {{braces}}
// that a policy copy would expand), and the places that build HTML from a string escape it.
//
// A policy lock (Left Hand Dev's, in lib/sites.ts policyLock or from the owner board) covers the details too: while it
// holds, the stored values are not used anywhere and the form is read-only. Lifting the lock gives them back.
import { cleanEmail } from './owner-input';
import { site } from './site';
import { cachedDetails, DETAIL_KEYS, setDetails, TTL_MS, type DetailKey, type DetailOverrides } from './site-details-store';

export const MAX_NAME = 80;
export const MAX_EMAIL = 120;
export const MAX_ADDRESS = 200;
export const MIN_DAYS = 1;
export const MAX_DAYS = 60;

export const DETAIL_LABEL: Record<DetailKey, string> = {
  businessName: 'Business name',
  supportEmail: 'Support email',
  mailingAddress: 'Mailing address',
  damageReportDays: 'Report a damaged item within (days)',
  pickupHoldDays: 'Pickup orders held for (days)',
  inStockShipDays: 'In-stock items leave within (business days)',
};

/** What the owner sent: text per field, '' meaning "use the standard one". */
export type DetailsInput = Partial<Record<DetailKey, unknown>>;

export type Checked = { ok: true; values: DetailOverrides } | { ok: false; error: string; field: DetailKey };

/** One line of plain text: no control characters, no markup, no {{braces}} (a policy copy would expand them). */
function plain(label: string, v: string, max: number): string | { error: string } {
  const s = v.replace(/\s+/g, ' ').trim();
  if (s.length > max) return { error: `${label} can be up to ${max} characters.` };
  if (/[\u0000-\u001f\u007f]/.test(s)) return { error: `${label} can only be plain text on one line.` };
  if (/[<>]/.test(s) || /\{\{|\}\}/.test(s)) return { error: `${label} cannot contain < > or double curly braces.` };
  return s;
}

/**
 * Checks and cleans what the details form sent. An empty field is "use the standard one" and stores nothing for it.
 * `days` fields are whole numbers from 1 to 60.
 */
export function checkDetails(input: DetailsInput): Checked {
  const out: DetailOverrides = {};
  const text = (k: DetailKey) => (typeof input[k] === 'string' ? (input[k] as string).trim() : input[k] == null ? '' : String(input[k]));
  const name = plain(DETAIL_LABEL.businessName, text('businessName'), MAX_NAME);
  if (typeof name !== 'string') return { ok: false, error: name.error, field: 'businessName' };
  if (name) out.businessName = name;

  const rawEmail = text('supportEmail');
  if (rawEmail) {
    const email = cleanEmail(rawEmail);
    if (!email || email.length > MAX_EMAIL || /[{}]/.test(email)) return { ok: false, error: 'That isn’t one email address yet. Nothing was saved.', field: 'supportEmail' };
    out.supportEmail = email;
  }

  const address = plain(DETAIL_LABEL.mailingAddress, text('mailingAddress'), MAX_ADDRESS);
  if (typeof address !== 'string') return { ok: false, error: address.error, field: 'mailingAddress' };
  // A leading "[" is how the site's files say "not set yet": the pages and emails hide it.
  if (address.startsWith('[')) return { ok: false, error: 'Write the address itself. Leave it empty if you would rather not show one.', field: 'mailingAddress' };
  if (address) out.mailingAddress = address;

  for (const k of ['damageReportDays', 'pickupHoldDays', 'inStockShipDays'] as const) {
    const raw = text(k);
    if (!raw) continue;
    const n = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(n) || n < MIN_DAYS || n > MAX_DAYS) return { ok: false, error: `${DETAIL_LABEL[k].replace(/ \(.*\)$/, '')} must be a whole number from ${MIN_DAYS} to ${MAX_DAYS}.`, field: k };
    out[k] = n;
  }
  return { ok: true, values: out };
}

/** True when a detail that says who the policies speak for (name or support email) is changing: it needs a confirm. */
export function changesIdentity(before: DetailOverrides, after: DetailOverrides): boolean {
  return (before.businessName ?? '') !== (after.businessName ?? '') || (before.supportEmail ?? '') !== (after.supportEmail ?? '');
}

interface Row {
  business_name: string | null;
  support_email: string | null;
  mailing_address: string | null;
  damage_report_days: number | null;
  pickup_hold_days: number | null;
  in_stock_ship_days: number | null;
}

function fromRow(r: Row | null): DetailOverrides {
  const out: DetailOverrides = {};
  if (!r) return out;
  if (r.business_name) out.businessName = r.business_name;
  if (r.support_email) out.supportEmail = r.support_email;
  if (r.mailing_address) out.mailingAddress = r.mailing_address;
  if (r.damage_report_days) out.damageReportDays = r.damage_report_days;
  if (r.pickup_hold_days) out.pickupHoldDays = r.pickup_hold_days;
  if (r.in_stock_ship_days) out.inStockShipDays = r.in_stock_ship_days;
  return out;
}

/** What the site owner saved, whatever the lock says (the form shows it). Null before migration 0086. */
export async function readStoredDetails(db: D1Database): Promise<DetailOverrides | null> {
  try {
    const r = await db
      .prepare('SELECT business_name, support_email, mailing_address, damage_report_days, pickup_hold_days, in_stock_ship_days FROM site_details WHERE id = 1')
      .first<Row>();
    return fromRow(r);
  } catch {
    return null;
  }
}

/** Left Hand Dev's lock on this site's policy (the code's or the board's): the stored details are not used while it holds. */
export async function detailsLocked(db: D1Database): Promise<boolean> {
  if (site().policyLock) return true;
  try {
    const r = await db.prepare('SELECT locked_kind FROM site_policy WHERE id = 1').first<{ locked_kind: string | null }>();
    return !!r?.locked_kind;
  } catch {
    return false;
  }
}

/** The owner's saved details as they apply right now: none while locked. */
async function effectiveDetails(db: D1Database): Promise<DetailOverrides | null> {
  const stored = await readStoredDetails(db);
  if (stored === null) return null;
  return (await detailsLocked(db)) ? {} : stored;
}

/**
 * Brings this isolate's copy up to date (at most once every TTL_MS unless `force`), for the Worker entry's requests and
 * cron runs. Never on publiSH's own site. A failed read keeps what was there, or the lib/sites.ts values.
 */
export async function loadSiteDetails(db: D1Database, force = false, now = Date.now()): Promise<void> {
  const s = site();
  if (s.showcase) return;
  const have = cachedDetails(s.key);
  if (!force && have && now - have.at < TTL_MS) return;
  try {
    const values = await effectiveDetails(db);
    if (values) setDetails(s.key, values, now);
    else if (!have) setDetails(s.key, {}, now);
  } catch (err) {
    console.error('[details] read failed; keeping what the site had', err instanceof Error ? err.name : 'error');
  }
}

export type SaveResult = { ok: true; values: DetailOverrides } | { ok: false; error: string; locked?: true };

/** Saves the checked details and makes this isolate use them at once. Refused while Left Hand Dev's lock holds. */
export async function saveSiteDetails(db: D1Database, values: DetailOverrides, now = new Date()): Promise<SaveResult> {
  if (site().showcase) return { ok: false, error: 'This site has no details to edit.' };
  if (await detailsLocked(db)) return { ok: false, error: 'Left Hand Dev chose this site’s policy wording and details. Ask them if you want a change.', locked: true };
  try {
    await db
      .prepare(
        `INSERT INTO site_details (id, business_name, support_email, mailing_address, damage_report_days, pickup_hold_days, in_stock_ship_days, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET business_name = excluded.business_name, support_email = excluded.support_email, mailing_address = excluded.mailing_address,
           damage_report_days = excluded.damage_report_days, pickup_hold_days = excluded.pickup_hold_days, in_stock_ship_days = excluded.in_stock_ship_days, updated_at = excluded.updated_at`
      )
      .bind(
        values.businessName ?? null,
        values.supportEmail ?? null,
        values.mailingAddress ?? null,
        values.damageReportDays ?? null,
        values.pickupHoldDays ?? null,
        values.inStockShipDays ?? null,
        now.toISOString()
      )
      .run();
  } catch (err) {
    console.error('[details] save failed', err instanceof Error ? err.name : 'error');
    return { ok: false, error: 'That couldn’t be saved just now, and nothing changed. Try again.' };
  }
  setDetails(site().key, values, now.getTime());
  return { ok: true, values };
}

export { DETAIL_KEYS };
