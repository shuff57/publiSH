// Where the collab board (lib/collab.ts) meets the makers' own sign-in: the emailed one-time link that free link cards
// use (lib/market-cards.ts, /makers/new). The board keeps no session of its own and makes no cookie; everything it
// takes from that sign-in is in this one file.
//
// Two kinds of sign-in come through the same cookie (lib/market-cards.ts requestSignInLink):
// - a card maker's: the board signs them in as their card's maker row, found by the address the card signed up with;
// - a hosted shop's owner's: the session names their shop's maker row (made only for the ledger address,
//   hosted_sites.editor_email, never a preview's). It is for the board only and never opens or edits a card.
// lib/collab.ts boardAccess then checks the row against the database on every request.
//
// Relative imports only: lib/collab.ts imports this, and anything custom-worker.js might reach must not use '@/'.
import { sessionSignIn } from './market-cards';
import { marketBucket } from './market-bucket';

/**
 * Who is signed in, as the board needs it: the one maker row the emailed link was for, and the address it was sent
 * to. lib/collab.ts checks both against the database on every request (still listed, not blocked, the address still
 * belongs to that maker), so a Hide, a Block or a changed address takes effect at once.
 */
export interface BoardIdentity {
  makerId: number;
  email: string;
}

/** The signed-in maker from this request's cookies, or null. */
export async function boardIdentity(db: D1Database, cookieHeader: string | null | undefined): Promise<BoardIdentity | null> {
  const s = await sessionSignIn(db, cookieHeader);
  if (!s) return null;
  if (s.makerId !== null) return { makerId: s.makerId, email: s.email };
  // A card maker: their card's row, whatever its status (boardAccess says what that status allows).
  const card = await db
    .prepare(`SELECT id FROM makers WHERE kind = 'card' AND owner_email = ?`)
    .bind(s.email)
    .first<{ id: number }>()
    .catch(() => null);
  return card ? { makerId: Number(card.id), email: s.email } : null;
}

/** The address a free link card's maker signed up with (makers.owner_email, migration 0093), or null. */
export async function cardMakerEmail(db: D1Database, makerId: number): Promise<string | null> {
  const row = await db.prepare(`SELECT owner_email FROM makers WHERE id = ? AND kind = 'card'`).bind(makerId).first<{ owner_email: string | null }>();
  return row?.owner_email ?? null;
}

/** Where a signed-out visitor goes to get the emailed sign-in link (the free card's own page). */
export const BOARD_SIGN_IN = '/makers/new';

/** The makers' own photo bucket (binding MARKET: publish-market, publish-market-staging), or null where it is not bound: then posts take no photo. */
export const collabBucket = marketBucket;
