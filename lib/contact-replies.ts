// Answering a message from Admin → Messages. The reply goes out from the site's own address (lib/email/send.ts), with the
// owner's address as Reply-To, so what the person answers lands in the owner's own inbox.
//
// A sent reply is kept beside the owner's private notes (contact_notes), told apart by one control character that nobody
// can type into a note (addNote strips it). It goes with the messages after 90 days and with a deletion request
// (lib/retention.ts, lib/account-deletion.ts).
import { contactKey, initials, normEmail, type ContactStatus } from './contacts';

export const REPLY_MARK = '\u0002';
export const REPLY_MAX = 5000;
/** A brake on a stolen sign-in, far above what a person types in a day. */
export const REPLIES_A_DAY = 200;

export interface Thread {
  email: string;
  key: string;
  name: string;
  initials: string;
  /** The newest words, theirs or the owner's. */
  text: string;
  at: string;
  /** Their first words that nobody answered: how long they wait. */
  since: string;
  unread: number;
  /** The owner had the last word. */
  answered: boolean;
  /** The owner has said how it stands with them (Talking, Customer, Closed) since their newest message, so nobody is
   *  waiting: answers sent from their own mail are not known here. */
  settled: boolean;
}

export type Line = { from: 'them' | 'you'; id: string; at: string; text: string; answers: { label: string; value: string }[]; unread: boolean };

/** Has the owner said how it stands with someone since what they last wrote? */
export const isSettled = (who: { status: ContactStatus; updated_at: string | null } | undefined, wroteAt: string): boolean =>
  !!who && who.status !== 'new' && !!who.updated_at && who.updated_at >= wroteAt;

/** Somebody is waiting for an answer: opening a message is not answering it. */
export const needsAnswer = (t: Pick<Thread, 'answered' | 'settled'>): boolean => !t.answered && !t.settled;

/** How many people wait for an answer: the number beside Messages. The same rule as needsAnswer, asked of the database
 *  because every admin page shows it. */
export async function countToAnswer(db: D1Database): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM (SELECT lower(trim(email)) AS email, MAX(created_at) AS at FROM contact_messages WHERE email LIKE '%@%' GROUP BY 1) m
        WHERE NOT EXISTS (SELECT 1 FROM contact_notes r WHERE r.email = m.email AND substr(r.body, 1, 1) = ? AND r.created_at >= m.at)
          AND NOT EXISTS (SELECT 1 FROM contact_people p WHERE p.email = m.email AND p.status <> 'new' AND p.updated_at >= m.at)`
    )
    .bind(REPLY_MARK)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** One row per person who wrote, the newest first. */
export async function listThreads(db: D1Database, max = 200): Promise<Thread[]> {
  const [messages, replies, people] = await Promise.all([
    db.prepare('SELECT name, email, message, created_at, read_at FROM contact_messages WHERE email LIKE ? ORDER BY created_at DESC, id DESC LIMIT 2000').bind('%@%')
      .all<{ name: string; email: string; message: string; created_at: string; read_at: string | null }>(),
    db.prepare('SELECT email, body, MAX(created_at) AS at FROM contact_notes WHERE substr(body, 1, 1) = ? GROUP BY email').bind(REPLY_MARK)
      .all<{ email: string; body: string; at: string }>(),
    db.prepare("SELECT email, status, updated_at FROM contact_people").all<{ email: string; status: ContactStatus; updated_at: string }>(),
  ]);
  const standing = new Map((people.results ?? []).map((p) => [normEmail(p.email), p]));
  const lastReply = new Map((replies.results ?? []).map((r) => [r.email, r.at]));
  /** Dealt with up to here: an answer from here, or the owner said how it stands with them. */
  const doneUntil = (email: string) => {
    const who = standing.get(email), said = who && who.status !== 'new' ? who.updated_at ?? '' : '', reply = lastReply.get(email) ?? '';
    return said > reply ? said : reply;
  };
  const threads = new Map<string, Thread>();
  for (const m of messages.results ?? []) {
    const email = normEmail(m.email);
    const t = threads.get(email);
    if (t) {
      if (!m.read_at) t.unread += 1;
      if (!t.name) t.name = m.name.trim();
      if (m.created_at > doneUntil(email)) t.since = m.created_at;
      continue;
    }
    threads.set(email, { email, key: contactKey(email), name: m.name.trim(), initials: '', text: m.message, at: m.created_at, since: m.created_at, unread: m.read_at ? 0 : 1, answered: false, settled: isSettled(standing.get(email), m.created_at) });
  }
  for (const r of replies.results ?? []) {
    const t = threads.get(r.email);
    if (t && r.at >= t.at) Object.assign(t, { text: r.body.slice(1), at: r.at, answered: true });
  }
  const all = [...threads.values()]
    .map((t) => ({ ...t, initials: initials(t.name, t.email), text: t.text.replace(/\s+/g, ' ').trim() }))
    .sort((a, b) => (b.at > a.at ? 1 : b.at < a.at ? -1 : a.email.localeCompare(b.email)));
  if (all.length <= max) return all;
  // A long list is cut at people who have their answer, never at whoever has waited longest.
  const kept = new Set([...waitingFirst(all), ...all.filter((t) => !needsAnswer(t))].slice(0, max));
  return all.filter((t) => kept.has(t));
}

/** Who still waits, the longest wait first: the owner works from the top. */
export const waitingFirst = (threads: Thread[]): Thread[] => threads.filter(needsAnswer).sort((a, b) => (a.since > b.since ? 1 : a.since < b.since ? -1 : a.email.localeCompare(b.email)));

export async function listReplies(db: D1Database, email: string): Promise<{ id: number; body: string; createdAt: string }[]> {
  const { results } = await db.prepare('SELECT id, body, created_at FROM contact_notes WHERE email = ? AND substr(body, 1, 1) = ? ORDER BY created_at, id')
    .bind(normEmail(email), REPLY_MARK).all<{ id: number; body: string; created_at: string }>();
  return (results ?? []).map((r) => ({ id: r.id, body: r.body.slice(1), createdAt: r.created_at }));
}

export async function saveReply(db: D1Database, email: string, body: string): Promise<void> {
  await db.prepare('INSERT INTO contact_notes (email, body) VALUES (?, ?)').bind(normEmail(email), REPLY_MARK + body).run();
}

export async function repliesToday(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM contact_notes WHERE substr(body, 1, 1) = ? AND created_at > datetime('now', '-1 day')").bind(REPLY_MARK).first<{ n: number }>();
  return row?.n ?? 0;
}
