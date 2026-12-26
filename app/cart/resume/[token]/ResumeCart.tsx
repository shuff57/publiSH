'use client';

// Puts a reminder's pieces back in the cart (app/api/cart/resume), then opens checkout. Pieces already in the cart
// stay; the same piece with the same options just gets its quantity added.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCart, type CartItem } from '@/lib/cart';
import styles from '@/app/review/[token]/review.module.css';

type State = { phase: 'loading' } | { phase: 'error'; text: string } | { phase: 'done'; added: number; left: number };

export default function ResumeCart({ token }: { token: string }) {
  const router = useRouter();
  const { addItem, hydrated } = useCart();
  const [state, setState] = useState<State>({ phase: 'loading' });

  // Once the cart has loaded from this browser. Only the effect still current applies its answer (React runs it twice in
  // development), so the pieces are added once.
  useEffect(() => {
    if (!hydrated) return;
    let live = true;
    void (async () => {
      const res = await fetch('/api/cart/resume', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => null);
      const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { items: CartItem[]; left: number } } | undefined;
      if (!live) return;
      if (!res || !res.ok || !json?.success || !json.data) {
        setState({ phase: 'error', text: json?.error || 'This link could not be opened. Please try again.' });
        return;
      }
      for (const item of json.data.items) addItem(item);
      setState({ phase: 'done', added: json.data.items.length, left: json.data.left });
      if (json.data.items.length && !json.data.left) router.push('/checkout');
    })();
    return () => {
      live = false;
    };
    // addItem changes with the cart; the answer must be applied once, for this token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, token]);

  if (state.phase === 'loading') return <p className={styles.intro} role="status">Putting your pieces back in your cart…</p>;
  if (state.phase === 'error')
    return (
      <p className={styles.note} role="alert">
        {state.text} <Link href="/">Back to the shop</Link>
      </p>
    );
  return (
    <div role="status">
      <p className={styles.intro}>
        {state.added === 0
          ? 'None of these pieces can be ordered any more.'
          : `${state.added} ${state.added === 1 ? 'piece is' : 'pieces are'} back in your cart.`}
        {state.left > 0 && ` ${state.left} ${state.left === 1 ? 'piece is' : 'pieces are'} no longer available with the same options.`}
      </p>
      {state.added > 0 ? (
        <Link className="btn" href="/checkout">Go to checkout</Link>
      ) : (
        <Link className="btn" href="/">Back to the shop</Link>
      )}
    </div>
  );
}
