import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { stripeBrowserKeys } from '@/lib/stripe';
import { getTaxSettings } from '@/lib/tax';
import { getQuote, quoteState, readQuoteLink } from '@/lib/quotes';
import { fromSql } from '@/lib/zoned-time';
import { menuPrice } from '@/lib/format';
import { sellsOrSold } from '@/lib/site';
import QuotePay from './QuotePay';
import styles from '@/app/checkout/checkout.module.css';

// A quote's pay page (lib/quotes.ts). Its link is the quote's id and a MAC; it shows only the site (in the layout), what
// the quote is for, the price, how it's delivered and until when, and the payment form: never the name or email it was
// made for. Never indexed or cached, and it sends no Referer (next.config.ts headers).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your quote', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function QuotePage({ params }: { params: Promise<{ link: string }> }) {
  const { link } = await params;
  const id = await readQuoteLink(link);
  const db = getD1();
  const q = id && sellsOrSold() ? await getQuote(db, id) : null;
  if (!q) notFound();
  const state = quoteState(q);
  const expires = fromSql(q.expiresAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const taxOn = (await getTaxSettings(db)).enabled;
  const stripe = await stripeBrowserKeys();
  return (
    <div className={`site-container ${styles.page}`}>
      <h1 className={styles.title}>Your quote</h1>
      <section className={styles.section} aria-labelledby="q-what">
        <h2 id="q-what" className={styles.sectionTitle}>What it&rsquo;s for</h2>
        {q.description.split(/\n\s*\n/).map((p, i) => (
          <p key={i} style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{p}</p>
        ))}
        <p style={{ margin: 0, fontSize: 22 }}><strong>{menuPrice(q.amountCents / 100)}</strong>{taxOn ? ' + sales tax' : ''}</p>
        <p className={styles.muted}>
          {q.fulfillment === 'ship' ? (state === 'open' ? 'Shipping is included: give the address below.' : 'Shipping included.') : 'For pickup.'} {state === 'open' ? `You can pay until ${expires}.` : ''}
        </p>
      </section>
      {state === 'open' ? (
        <QuotePay link={link} amountCents={q.amountCents} ship={q.fulfillment === 'ship'} taxOn={taxOn} publishableKey={stripe.publishableKey} stripeAccount={stripe.connectedAccount} />
      ) : (
        <p className={styles.muted} role="status" style={{ marginTop: 16 }}>
          {state === 'paid' ? 'This quote is paid. Thank you!' : state === 'expired' ? 'This quote has expired. Reply to the email it came in to ask for a new one.' : 'This quote was withdrawn.'}
        </p>
      )}
    </div>
  );
}
