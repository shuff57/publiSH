// Shared plumbing for the Admin → Contacts tag routes (app/api/admin/contacts/tags): every write is an admin from the
// sign-in address (guardWrite → isSessionOrigin) with a small JSON body, refused before it is read when it is too big.
import { fail, guardWrite } from './admin-api';
import { bodyTooBig } from './body-size';
import { isGroup, type GroupKey } from './contact-groups';
import { CONTACT_STATUSES } from './contacts';

/** A tag write is a few short fields. */
export const TAG_BODY_MAX = 4096;

/** The admin gate and the body, or a response to send. */
export async function tagWrite(req: Request): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; res: Response }> {
  const denied = await guardWrite(req);
  if (denied) return { ok: false, res: denied };
  const big = bodyTooBig(req, TAG_BODY_MAX);
  if (big) return { ok: false, res: big };
  const raw = await req.text().catch(() => '');
  if (new TextEncoder().encode(raw).length > TAG_BODY_MAX) return { ok: false, res: fail('That is too large.', 413) };
  try {
    const body = JSON.parse(raw);
    return body && typeof body === 'object' && !Array.isArray(body) ? { ok: true, body } : { ok: false, res: fail('Invalid JSON') };
  } catch {
    return { ok: false, res: fail('Invalid JSON') };
  }
}

/** A posted tag id, or null. */
export const tagIdOf = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 1e10 ? v : null);

/** Contacts' filter as the page sends it (the same names as its URL), checked: one of status, group or tag, and a search. */
export interface ContactFilter {
  status: string;
  group?: GroupKey;
  tag?: number;
  q: string;
}

const STATUSES = ['all', 'unread', 'newsletter', ...CONTACT_STATUSES] as const;

export function readFilter(v: unknown): ContactFilter {
  const f = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const q = typeof f.q === 'string' ? f.q.slice(0, 254) : '';
  if (isGroup(f.group)) return { status: 'all', group: f.group, q };
  const tag = typeof f.tag === 'string' && /^[1-9][0-9]{0,9}$/.test(f.tag) ? Number(f.tag) : tagIdOf(f.tag);
  if (tag) return { status: 'all', tag, q };
  const status = typeof f.status === 'string' && (STATUSES as readonly string[]).includes(f.status) ? f.status : 'all';
  return { status, q };
}
