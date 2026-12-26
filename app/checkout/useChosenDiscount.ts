'use client';

import { useCallback, useEffect, useState } from 'react';
import type { DiscountPreview } from '@/app/api/checkout/discount/route';
import type { ApiResponse } from '@/lib/types';

/**
 * The one discount this cart gets (app/api/checkout/discount): the shop's automatic rules and the typed code, whichever
 * leaves the lowest total, worked out on the server so the page shows what will be charged. The code goes as the code
 * check's pass, never as typed (lib/checkout/code-token.ts). Null until known (and when
 * it can't be asked: the page then counts the code alone, and the server's own total is checked again at Pay).
 * `refresh` asks again (after Pay found a different total).
 */
export function useChosenDiscount(lineItems: unknown[], fulfillment: 'ship' | 'pickup', codePass: string | null) {
  const [preview, setPreview] = useState<DiscountPreview | null>(null);
  const [version, setVersion] = useState(0);
  const key = JSON.stringify({ lineItems, fulfillment, codePass, version });
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/checkout/discount', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: lineItems, fulfillment, ...(codePass ? { codePass } : {}) }),
        });
        const json = (await res.json().catch(() => ({}))) as ApiResponse<DiscountPreview>;
        if (!cancelled) setPreview(res.ok && json.success && json.data ? json.data : null);
      } catch {
        if (!cancelled) setPreview(null);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // The key holds everything the answer depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  return { preview, refresh };
}
