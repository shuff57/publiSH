'use client';

import { useEffect, useRef } from 'react';
import { useCart } from '@/lib/cart';

/**
 * Mounted on the order confirmation page to empty the cart once, after it has loaded from
 * storage (clearing before then would be undone by the load). Renders nothing.
 */
export default function CartClearOnMount() {
  const { clear, hydrated } = useCart();
  const done = useRef(false);
  useEffect(() => {
    if (!hydrated || done.current) return;
    done.current = true;
    clear();
  }, [clear, hydrated]);
  return null;
}
