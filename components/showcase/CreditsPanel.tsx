// "Made together" credits (lib/credits.ts) as a signed-in maker sees them: requests to answer, credits they're on,
// and (for a free card) asking another maker about one of their pieces. Plain forms to app/api/publish/card/credit;
// no script. Never an address: only the other maker's name and their page on the directory.
import Link from 'next/link';
import type { OwnCredit } from '@/lib/credits';
import { makerPath } from '@/lib/market-crafts';
import { REMOVED_NOTE } from '@/lib/credits-words';
import { cardStyles as styles } from './CardShell';
import local from './CreditsPanel.module.css';

const ACTION = '/api/publish/card/credit';

/** What the last action came to (the `credit` word in the address). */
export const CREDIT_NOTES: Record<string, { tone: 'ok' | 'error'; text: string }> = {
  sent: { tone: 'ok', text: 'Asked. We’ve emailed them; it shows once they say yes.' },
  accepted: { tone: 'ok', text: 'Done. It shows on the piece and in the directory now.' },
  declined: { tone: 'ok', text: 'Declined. Nothing shows, and they can’t ask about that piece again for 30 days.' },
  removed: { tone: 'ok', text: REMOVED_NOTE },
  gone: { tone: 'error', text: 'That request is already gone (answered, withdrawn or out of time).' },
  not_listed: { tone: 'error', text: 'Your card needs to be on the market first. We look at every card before it shows.' },
  no_partner: { tone: 'error', text: 'That maker isn’t on the market now.' },
  self: { tone: 'error', text: 'Pick another maker.' },
  exists: { tone: 'error', text: 'You’ve already asked that maker about this piece.' },
  busy: { tone: 'error', text: 'That’s a lot of requests for one day. Try again tomorrow.' },
  not_sent: { tone: 'error', text: 'The email didn’t go out. Try again in a minute.' },
  bad: { tone: 'error', text: 'Something didn’t match. Try again.' },
};

export function CreditNote({ word }: { word: unknown }) {
  const n = typeof word === 'string' ? CREDIT_NOTES[word] : undefined;
  if (!n) return null;
  return n.tone === 'ok' ? (
    <p className={styles.ok} role="status">{n.text}</p>
  ) : (
    <p className={`form-error ${styles.error}`} role="alert">{n.text}</p>
  );
}

function Button({ action, id, label, back, outline = true }: { action: string; id: number; label: string; back?: 'card'; outline?: boolean }) {
  return (
    <form method="post" action={ACTION} className={local.inline}>
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="id" value={id} />
      {back && <input type="hidden" name="back" value={back} />}
      <button type="submit" className={outline ? 'btn-outline' : 'btn'}>{label}</button>
    </form>
  );
}

function Row({ c, children, lead }: { c: OwnCredit; children?: React.ReactNode; lead: React.ReactNode }) {
  return (
    <li className={local.row}>
      <div className={styles.shot}>
        {c.photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- the piece's photo, served by publiSH
          <img src={c.photo} alt="" width={112} height={112} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
        ) : null}
      </div>
      <div className={local.body}>
        <p className={local.piece}>
          <a href={c.url} rel="noopener">{c.pieceName}</a>
        </p>
        <p className={styles.hint}>{lead}</p>
        {children && <div className={styles.actions}>{children}</div>}
      </div>
    </li>
  );
}

const other = (c: OwnCredit) => (c.other.listed ? <Link href={makerPath(c.other.slug)}>{c.other.name}</Link> : <>{c.other.name}</>);

/** Requests made to this maker, and credits they're on as the partner. */
export function ReceivedCredits({ items, back }: { items: OwnCredit[]; back?: 'card' }) {
  if (!items.length) return <p className={styles.hint}>Nobody has asked you yet.</p>;
  return (
    <ul className={local.list}>
      {items.map((c) =>
        c.state === 'pending' ? (
          <Row key={c.id} c={c} lead={<>{other(c)} says you made this with them, and asked to show “Made with” and your name on it.</>}>
            <Button action="accept" id={c.id} label="Accept" back={back} outline={false} />
            <Button action="decline" id={c.id} label="Decline" back={back} />
          </Row>
        ) : (
          <Row key={c.id} c={c} lead={<>Sold by {other(c)}. {c.hidden ? HIDDEN[c.why ?? 'off_market'] : 'Showing on the piece and in the directory.'}</>}>
            <Button action="remove" id={c.id} label="Remove" back={back} />
          </Row>
        )
      )}
    </ul>
  );
}

const SENT_STATE = {
  pending: 'Waiting for their answer.',
  accepted: 'Showing on the piece and in the directory.',
  declined: 'They said no.',
  expired: 'No answer in 30 days.',
  removed: 'They took their name off. You can ask them about this piece again after 30 days.',
} as const;

/** Why an accepted credit isn't showing. */
const HIDDEN = {
  off_market: 'Not showing while one of you is off the market.',
  piece_gone: 'Not showing: the piece is no longer on the shop.',
} as const;

/** Requests this maker made, as the seller. */
export function SentCredits({ items, back }: { items: OwnCredit[]; back?: 'card' }) {
  if (!items.length) return null;
  return (
    <ul className={local.list}>
      {items.map((c) => (
        <Row key={c.id} c={c} lead={<>Made with {other(c)}. {c.state === 'accepted' && c.hidden ? HIDDEN[c.why ?? 'off_market'] : SENT_STATE[c.state]}</>}>
          {(c.state === 'pending' || c.state === 'accepted') && <Button action="remove" id={c.id} label={c.state === 'pending' ? 'Withdraw' : 'Remove'} back={back} />}
        </Row>
      ))}
    </ul>
  );
}

/** A free card's maker asks a listed maker about one of their pieces. */
export function AskCredit({ pieces, makers, back }: { pieces: { key: string; name: string }[]; makers: { id: number; name: string }[]; back?: 'card' }) {
  if (!pieces.length) return <p className={styles.hint}>Add a piece to your card first.</p>;
  if (!makers.length) return <p className={styles.hint}>No other makers are on the market yet.</p>;
  return (
    <form method="post" action={ACTION}>
      <input type="hidden" name="action" value="ask" />
      {back && <input type="hidden" name="back" value={back} />}
      <div className={styles.two}>
        <div className={styles.row}>
          <label htmlFor="cr-piece" className="form-label">Piece</label>
          <select id="cr-piece" name="piece" required className="form-input">
            {pieces.map((p) => (
              <option key={p.key} value={p.key}>{p.name}</option>
            ))}
          </select>
        </div>
        <div className={styles.row}>
          <label htmlFor="cr-partner" className="form-label">Made with</label>
          <select id="cr-partner" name="partner" required className="form-input" defaultValue="">
            <option value="" disabled>Pick a maker</option>
            {makers.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </div>
      </div>
      <p className={styles.hint} style={{ marginBottom: 12 }}>We email them. Nothing shows until they say yes. You sell the piece; how you share the money is between you.</p>
      <button type="submit" className="btn">Ask them</button>
    </form>
  );
}
