// Ready-made groups and tags as sets of addresses (customer tools 2, migration 0103). THE one definition of each group:
// Admin → Contacts filters by these (lib/contacts.ts listPeople) and a campaign's run enqueues by them
// (lib/campaign-run.ts), so the two can never disagree. Each is a SQL fragment selecting one column, `email`, normalized
// (lower, trimmed), from what the site already keeps; nothing is copied.
// A campaign's audience only ever NARROWS the email list: the run enqueues confirmed list members that are also in the
// set. A NULL audience is the whole list; any other value that doesn't resolve (an unknown key, a deleted tag) resolves
// to nothing at all, never to the whole list.
// Runs in the Worker's cron too: relative imports only.
import { NOT_PAID_SQL_LIST } from './types';

/** The ready-made groups (the email list itself is Contacts' existing "Email list" filter). */
export const GROUPS = ['first', 'repeat', 'lapsed', 'classes'] as const;
export type GroupKey = (typeof GROUPS)[number];
export const isGroup = (v: unknown): v is GroupKey => (GROUPS as readonly string[]).includes(v as string);
export const GROUP_LABEL: Record<GroupKey, string> = {
  first: 'First-time buyers',
  repeat: 'Repeat buyers',
  lapsed: 'No order in 90 days',
  classes: 'Class-goers',
};
/** "No order in 90 days": fixed (owner, 2026-12-12). */
export const LAPSED_DAYS = 90;

/** Paid orders per address, with a HAVING condition. The same rows listPeople counts as orders. */
const buyers = (having: string) =>
  `SELECT lower(trim(c.email)) AS email FROM orders o JOIN customers c ON c.id = o.customer_id
    WHERE o.status NOT IN (${NOT_PAID_SQL_LIST}) AND c.email NOT LIKE 'deleted-%@deleted.invalid'
    GROUP BY lower(trim(c.email)) HAVING ${having}`;

const sqlTime = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

export interface Fragment {
  sql: string;
  args: unknown[];
}

/** A group's addresses. `now` sets "90 days ago". */
export function groupFragment(key: GroupKey, now = new Date()): Fragment {
  switch (key) {
    case 'first':
      return { sql: buyers('COUNT(*) = 1'), args: [] };
    case 'repeat':
      return { sql: buyers('COUNT(*) >= 2'), args: [] };
    case 'lapsed':
      // Bought before, and the latest paid order is more than LAPSED_DAYS old.
      return { sql: buyers('MAX(o.created_at) < ?'), args: [sqlTime(new Date(now.getTime() - LAPSED_DAYS * 86_400_000))] };
    case 'classes':
      // A booking that went through: not waiting for payment, not cancelled, not scrubbed by a deletion.
      return { sql: `SELECT lower(trim(email)) AS email FROM bookings WHERE status = 'booked' AND scrubbed_at IS NULL`, args: [] };
  }
}

/** A tag's addresses (stored normalized). */
export const tagFragment = (id: number): Fragment => ({ sql: 'SELECT email FROM contact_tag_people WHERE tag_id = ?', args: [id] });

/** A campaign's audience as stored: 'group:<key>' or 'tag:<id>'. NULL (not this type) is the whole list. */
export type Audience = { kind: 'group'; key: GroupKey } | { kind: 'tag'; id: number };

/** Reads a stored or posted audience; null for anything that isn't one. */
export function parseAudience(v: unknown): Audience | null {
  if (typeof v !== 'string') return null;
  const g = /^group:([a-z]+)$/.exec(v);
  if (g && isGroup(g[1])) return { kind: 'group', key: g[1] };
  const t = /^tag:([1-9][0-9]{0,9})$/.exec(v);
  if (t) return { kind: 'tag', id: Number(t[1]) };
  return null;
}

export const audienceKey = (a: Audience): string => (a.kind === 'group' ? `group:${a.key}` : `tag:${a.id}`);

/**
 * The extra condition a campaign's run adds to "confirmed on the list": '' for the whole list (audience NULL), the
 * group's or tag's set otherwise, or null when the audience doesn't resolve (unknown, or its tag was deleted): then
 * the run must not start. Never '' for a non-NULL audience.
 */
export async function audienceCondition(db: D1Database, audience: string | null, now = new Date()): Promise<Fragment | null> {
  if (audience === null) return { sql: '', args: [] };
  const f = await audienceSet(db, audience, now);
  return f ? { sql: ` AND lower(trim(email)) IN (SELECT email FROM (${f.sql}))`, args: f.args } : null;
}

/** The set of addresses a stored audience names (a group, or a tag that exists), or null when it doesn't resolve. */
export async function audienceSet(db: D1Database, audience: string, now = new Date()): Promise<Fragment | null> {
  const a = parseAudience(audience);
  if (!a) return null;
  if (a.kind === 'tag' && !(await db.prepare('SELECT 1 AS x FROM contact_tags WHERE id = ?').bind(a.id).first())) return null;
  return a.kind === 'group' ? groupFragment(a.key, now) : tagFragment(a.id);
}

/** The addresses in a group or with a tag (Admin → Contacts' filter). */
export async function fragmentEmails(db: D1Database, f: Fragment): Promise<Set<string>> {
  const r = await db.prepare(`SELECT DISTINCT email FROM (${f.sql})`).bind(...f.args).all<{ email: string }>();
  return new Set((r.results ?? []).map((x) => x.email));
}
