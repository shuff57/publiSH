import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { passesHeld, passesUsable } from '@/lib/class-passes';
import { getD1 } from '@/lib/db';
import styles from '../../classes.module.css';

// "I lost my pass code" (app/api/class-passes/lost): a new code and link go to the pass's email. Also where the pass
// page's "Send me a new code" lands, since that page's own link stops working. Works while passes can be used here
// (lib/class-passes.ts passesUsable), even once the client stops selling them, while any pass is active: a holder's pass
// is theirs.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Lost your pass code?', robots: { index: false, follow: false } };

export default async function LostPassPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await passesUsable(getD1())) && !(await passesHeld(getD1()))) notFound();
  const q = await searchParams;
  return (
    <div className={`site-container ${styles.page}`} style={{ maxWidth: 640 }}>
      <p className={styles.eyebrow}>Class passes</p>
      <h1 className={styles.title}>Lost your pass code?</h1>
      {q.sent ? (
        <div className={styles.done} role="status">
          <p className={styles.note} style={{ color: 'var(--text-strong)' }}>
            If there’s a pass on that email, a new code and a new link to it are on their way. The old code and link no longer work. Please check your spam
            folder too.
          </p>
        </div>
      ) : (
        <>
          {q.gone && <p className={styles.error} role="alert">That link to a pass no longer works. Ask for a new one here.</p>}
          <p className={styles.lede}>Enter the email you bought it with. We’ll send a new code and a new link to your pass there.</p>
          <form className={styles.panel} method="post" action="/api/class-passes/lost">
            <div className={styles.field}>
              <label className={styles.label} htmlFor="lost-email">Your email</label>
              <input id="lost-email" name="email" type="email" className={styles.input} autoComplete="email" required />
            </div>
            <div className={styles.actions}>
              <button type="submit" className="btn">Send a new code</button>
            </div>
          </form>
        </>
      )}
      <p className={styles.note} style={{ marginTop: 24 }}>
        <Link href="/classes">All classes</Link>
      </p>
    </div>
  );
}
