import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { stripeBrowserKeys } from '@/lib/stripe';
import { isOpenPreview } from '@/lib/preview';
import { site } from '@/lib/site';
import { listPassTypes, passesOffered } from '@/lib/class-passes';
import { passSize, passTerms } from '@/lib/email/templates/class-pass';
import PassBuy, { type BuyType } from './PassBuy';
import styles from '../classes.module.css';

// Buying a class pass (lib/class-passes.ts): a pack of classes or a time-limited pass, paid by card on the site. The
// code is only ever emailed, never shown here.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Class passes' };

export default async function ClassPassesPage() {
  const db = getD1();
  if (!(await passesOffered(db)) || isOpenPreview()) notFound();
  const types = await listPassTypes(db);
  const stripe = await stripeBrowserKeys();
  const names = new Map(
    ((await db.prepare(`SELECT id, name FROM classes WHERE archived_at IS NULL`).all<{ id: number; name: string }>()).results ?? []).map((c) => [c.id, c.name])
  );
  const offered: BuyType[] = types.map((t) => ({
    id: t.id,
    name: t.name,
    size: passSize(t.kind, t.credits, t.termDays),
    priceCents: t.priceCents,
    covers:
      t.scope === 'all'
        ? 'Any class (not multi-week courses).'
        : `For ${t.classIds.map((id) => names.get(id)).filter(Boolean).join(', ') || 'chosen classes'}.`,
    terms: passTerms(t.kind, t.termDays),
  }));
  return (
    <div className={`site-container ${styles.page}`} style={{ maxWidth: 760 }}>
      <p className={styles.eyebrow}>Classes</p>
      <h1 className={styles.title}>Class passes</h1>
      <p className={styles.lede}>Pay once and book classes at {site().name} with your pass instead of paying each time.</p>
      {offered.length ? <PassBuy types={offered} publishableKey={stripe.publishableKey} stripeAccount={stripe.connectedAccount} /> : <p className={styles.note}>No passes are on sale right now.</p>}
      <p className={styles.note} style={{ marginTop: 24 }}>
        <Link href="/classes">All classes</Link> · <Link href="/classes/passes/lost">Lost your pass code?</Link>
      </p>
    </div>
  );
}
