'use client';

// The emailed link's page (/makers/signin): the one-time token is in the #fragment, so no server ever logs it and a
// mail scanner that opens the link can't use it up. It is taken out of the address bar at once, and sent only when
// the person presses Sign in.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { cardStyles as styles } from './CardShell';
import { shopSignInPath } from '@/lib/market-shop-pilot';

function clearFragment() {
  if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
}

export default function CardSignIn({ shop = false, next = '' }: { shop?: boolean; next?: string } = {}) {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const t = new URLSearchParams(window.location.hash.slice(1)).get('t');
    // Out of the address bar, now and again once Next's router has written its own copy back (as JoinForm does).
    clearFragment();
    const later = [setTimeout(clearFragment, 0), setTimeout(clearFragment, 400), setTimeout(() => setToken(t && /^[A-Za-z0-9_-]{40,60}$/.test(t) ? t : null), 0)];
    return () => later.forEach(clearTimeout);
  }, []);
  if (token === undefined) return <p className={styles.lead} role="status">Opening your link…</p>;
  if (token === null)
    return (
      <>
        <h1 className={styles.title}>This link is missing its code</h1>
        <p className={styles.lead}>Open the link from your email again, or <Link href={shop ? shopSignInPath(next) : '/makers/new'}>ask for a new one</Link>.</p>
      </>
    );
  return (
    <>
      <h1 className={styles.title}>Sign in to the makers market</h1>
      <p className={styles.lead}>{next ? 'This link opens your private conversation. It works once.' : shop
        ? 'This link signs you in to your test shop. It works once.'
        : 'This link signs you in to your card or the makers’ collab board. It works once, so press Sign in to go on.'}</p>
      <form method="post" action="/api/publish/card/signin">
        <input type="hidden" name="token" value={token} />
        {shop && <input type="hidden" name="shop" value="1" />}
        {next && <input type="hidden" name="next" value={next} />}
        <button type="submit" className={`btn ${styles.submit}`}>Sign in</button>
      </form>
    </>
  );
}
