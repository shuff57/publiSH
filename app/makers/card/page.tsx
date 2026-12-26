import type { Metadata } from 'next';
import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { ownCard, sessionEmail } from '@/lib/market-cards';
import { makerPath } from '@/lib/market-crafts';
import CardEditor from '@/components/showcase/CardEditor';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { makersLink } from '@/lib/makers-menu';
import { creditsOf, pickableMakers } from '@/lib/credits';
import { AskCredit, CreditNote, SentCredits } from '@/components/showcase/CreditsPanel';

// The signed-in card maker's own card (lib/market-cards.ts): make it, edit it, delete it, sign out. Only ever the
// session's own card. publiSH's own site only; never cached or indexed (lib/showcase.ts). No Ask AI here: nothing a
// card maker writes is ever sent to an AI.
export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return site().showcase ? { title: 'Your card', robots: { index: false, follow: false }, referrer: 'same-origin' } : {};
}

const STATUS = {
  pending: { label: 'Waiting for a look', text: 'We look at every card before it shows on the market, and again when a shop or piece link changes. Yours is waiting.' },
  listed: { label: '✓ On the market', text: 'Your card is on the market. Changes you save show at once; a changed shop or piece link waits for a look first.' },
  hidden: { label: 'Not showing', text: 'Your card isn’t showing on the market right now. You can still edit it.' },
} as const;

type Props = { searchParams?: Promise<Record<string, string | string[] | undefined>> };

export default async function YourCardPage({ searchParams }: Props) {
  if (!site().showcase) notFound();
  const db = getD1();
  const email = await sessionEmail(db, (await headers()).get('cookie'));
  if (!email) redirect('/makers/new?error=signed_out');
  const card = await ownCard(db, email);
  const q = (await searchParams) ?? {};
  const st = card ? STATUS[card.status] : null;
  // "Made together" credits (lib/credits.ts): only a listed card can ask, about a piece on its own card.
  const [credits, makers] = card ? await Promise.all([creditsOf(db, card.id), card.status === 'listed' ? pickableMakers(db, card.id) : []]) : [null, []];
  return (
    <CardShell wide makers={await makersLink()}>
      <div className={styles.card}>
        <h1 className={styles.title}>{card ? 'Your card' : 'Make your card'}</h1>
        {card && st ? (
          <>
            <span className={styles.status} data-tone={card.status === 'listed' ? 'ok' : undefined}>{st.label}</span>
            <p className={styles.lead}>
              {st.text} {card.status === 'listed' && <Link href={makerPath(card.slug)}>See it on the market</Link>}
            </p>
          </>
        ) : (
          <p className={styles.lead}>A free card on publiSH’s makers market, with a link to your shop. Signed in as {email}.</p>
        )}
        <CardEditor initial={card} isNew={!card} />
      </div>

      {card && credits && (
        <div className={styles.card} id="made-with">
          <h2 className={styles.sub}>Made with another maker</h2>
          <p className={styles.hint} style={{ marginBottom: 14 }}>
            Made a piece with another maker on the market? Ask them, and once they say yes, “Made with” and their name show on that piece here.{' '}
            {credits.received.length > 0 && <Link href="/makers/credits">Requests made to you</Link>}
          </p>
          <CreditNote word={q.credit} />
          {card.status === 'listed' ? (
            <AskCredit pieces={card.pieces.map((p) => ({ key: p.photoKey, name: p.name }))} makers={makers} back="card" />
          ) : (
            <p className={styles.hint}>Once your card is on the market, you can ask here.</p>
          )}
          {credits.sent.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <SentCredits items={credits.sent} back="card" />
            </div>
          )}
        </div>
      )}

      <div className={`${styles.card} ${styles.move}`}>
        <p className={styles.hint}>Want your whole shop here, with your own checkout and no fees to a marketplace?</p>
        <Link href="/join" className="btn-outline">Move your shop to publiSH</Link>
      </div>

      <div className={styles.card}>
        <h2 className={styles.sub}>Sign out or delete</h2>
        <form method="post" action="/api/publish/card/signout" style={{ marginBottom: 20 }}>
          <button type="submit" className="btn-outline">Sign out</button>
        </form>
        {/* Always here, saved card or not: photos added but never saved, and the address, go too. */}
        <form method="post" action="/api/publish/card/delete">
          <p className={styles.hint} style={{ marginBottom: 10 }}>
            {card
              ? 'Deleting removes your card, its pieces and its photos at once. It can’t be undone.'
              : 'Nothing is saved yet. Deleting removes any photos you’ve added, and your email, at once.'}
          </p>
          <label className={styles.hint} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
            <input type="checkbox" name="confirm" value="yes" required /> {card ? 'Yes, delete my card' : 'Yes, delete what I’ve added'}
          </label>
          {q.error === 'confirm' && <p className={`form-error ${styles.error}`} role="alert">Tick the box to delete.</p>}
          <button type="submit" className={`btn-outline ${styles.danger}`}>{card ? 'Delete my card' : 'Delete'}</button>
        </form>
      </div>
    </CardShell>
  );
}
