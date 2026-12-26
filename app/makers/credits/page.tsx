import type { Metadata } from 'next';
import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { sessionSignIn } from '@/lib/market-cards';
import { creditsOf, signedInScope } from '@/lib/credits';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { makersLink } from '@/lib/makers-menu';
import { CreditNote, ReceivedCredits, SentCredits } from '@/components/showcase/CreditsPanel';

// "Made together" credits (lib/credits.ts) for the makers this sign-in acts for (signedInScope: the address's free card
// and the ONE hosted shop its link was for), one group each: the requests made to them (Accept or Decline), the
// credits they're on (Remove), and those they asked for. The address's other shops are named, each to be answered from
// the email we sent about it (or a link for it from here). The request email links here with ?for=<shop>, which goes
// on to the sign-in link; signed in for another shop, the page offers that link, for any id (it says nothing about
// which shops an address has). A free card's maker asks from their card's page; a hosted shop asks from its own
// admin. Sign-in is the makers' own emailed link. publiSH's own site only; never cached, indexed or referred
// (lib/showcase.ts).
export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return site().showcase ? { title: 'Made together', robots: { index: false, follow: false }, referrer: 'same-origin' } : {};
}

type Props = { searchParams?: Promise<Record<string, string | string[] | undefined>> };

export default async function CreditsPage({ searchParams }: Props) {
  if (!site().showcase) notFound();
  const db = getD1();
  const { acting: owned, others } = await signedInScope(db, await sessionSignIn(db, (await headers()).get('cookie')));
  const q = (await searchParams) ?? {};
  const forId = typeof q.for === 'string' && /^[1-9]\d{0,11}$/.test(q.for) ? q.for : null;
  if (!owned.length) {
    return (
      <CardShell makers={await makersLink()}>
        <div className={styles.card}>
          <h1 className={styles.title}>Made together</h1>
          <p className={styles.lead}>A maker on publiSH’s makers market asked to credit you on a piece you made together. Sign in with the address our email came to, and you can say yes or no.</p>
          <Link href={forId ? `/makers/new?for=${forId}` : '/makers/new'} className={`btn ${styles.submit}`}>Get a sign-in link</Link>
        </div>
      </CardShell>
    );
  }
  const groups = await Promise.all(owned.map(async (m) => ({ m, ...(await creditsOf(db, m.id)) })));
  const shop = owned.find((m) => m.kind === 'hosted');
  return (
    <CardShell wide makers={await makersLink()}>
      <div className={styles.card}>
        <h1 className={styles.title}>Made together</h1>
        <p className={styles.lead}>
          Pieces made with another maker. When you say yes, “Made with” and your name show on the piece where it’s sold, and on your page in the directory. Either of you can take it off at any time.
        </p>
        {shop && <p className={styles.hint}>Signed in as {shop.name}.</p>}
        {forId && !owned.some((m) => String(m.id) === forId) && (
          <p className={styles.hint} role="status">
            The email you came from is about another shop. <Link href={`/makers/new?for=${forId}`}>Get a sign-in link for it</Link>.
          </p>
        )}
        {others.length > 0 && (
          <p className={styles.hint}>
            Your address also looks after{' '}
            {others.map((m, k) => (
              <span key={m.id}>
                {k > 0 && ', '}
                <Link href={`/makers/new?for=${m.id}`}>{m.name}</Link>
              </span>
            ))}
            : answer its credits from the email we sent about it.
          </p>
        )}
        <CreditNote word={q.credit} />
      </div>
      {groups.map(({ m, sent, received }) => (
        <div className={styles.card} key={m.id}>
          <h2 className={styles.sub}>For {m.name}</h2>
          <h3 className={styles.hint}>Asked of you</h3>
          <ReceivedCredits items={received} />
          {(sent.length > 0 || m.kind === 'card') && (
            <>
              <h3 className={styles.hint} style={{ marginTop: 16 }}>You asked</h3>
              <SentCredits items={sent} />
              <p className={styles.hint} style={{ marginTop: 12 }}>
                {m.kind === 'card' ? (
                  <>To ask a maker about one of your pieces, go to <Link href="/makers/card">your card</Link>.</>
                ) : (
                  <>To ask a maker about one of your pieces, open it in your shop’s admin: Pieces → the piece → Made with….</>
                )}
              </p>
            </>
          )}
        </div>
      ))}
    </CardShell>
  );
}
