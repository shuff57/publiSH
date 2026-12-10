'use client';

import { useEffect } from 'react';

// A share link with ?code=SPRING15 (Admin → Discounts → Copy share link): the code is kept in this
// browser and filled in at checkout. Read in the browser only, so pages stay cacheable.
export const CODE_KEY = 'discountCode';

export function storedCode(): string {
  try {
    return window.localStorage.getItem(CODE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function storeCode(code: string | null) {
  try {
    if (code) window.localStorage.setItem(CODE_KEY, code);
    else window.localStorage.removeItem(CODE_KEY);
  } catch {
    /* private window or blocked storage: the buyer types the code instead */
  }
}

export default function DiscountLink() {
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('code');
    if (code && /^[A-Za-z0-9_-]{3,30}$/.test(code.trim())) storeCode(code.trim().toUpperCase());
  }, []);
  return null;
}
