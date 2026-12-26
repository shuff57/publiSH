'use client';

import { useEffect, useRef } from 'react';
import { useCart } from '@/lib/cart';
import { REMIND_HANDLE_KEY } from '@/lib/cart-tick-sync';

/**
 * Mounted on the order confirmation page to empty the cart once, after it has loaded from
 * storage (clearing before then would be undone by the load). Renders nothing. It also forgets the
 * cart reminder's handle (lib/cart-tick-sync.ts): paying deleted that reminder, so a later checkout in
 * this tab starts with the box unticked.
 */
export default function CartClearOnMount() {
  const { clear, hydrated } = useCart();
  const done = useRef(false);
  useEffect(() => {
    if (!hydrated || done.current) return;
    done.current = true;
    clear();
    try {
      sessionStorage.removeItem(REMIND_HANDLE_KEY);
    } catch {}
  }, [clear, hydrated]);
  return null;
}
