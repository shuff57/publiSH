'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useSite } from '@/components/SiteProvider';

// An owner's reminder, independent of both email delivery and the actual Stripe check.
const changed = 'publish:setup-reminder';
const inTab = new Map<string, boolean>();

function subscribe(refresh: () => void) {
  window.addEventListener(changed, refresh);
  window.addEventListener('storage', refresh);
  return () => {
    window.removeEventListener(changed, refresh);
    window.removeEventListener('storage', refresh);
  };
}

function read(key: string): boolean {
  const fallback = inTab.get(key);
  if (fallback !== undefined) return fallback;
  try { return localStorage.getItem(key) === 'sent'; } catch { return false; }
}

function write(key: string, value: boolean) {
  try {
    if (value) localStorage.setItem(key, 'sent');
    else localStorage.removeItem(key);
    inTab.delete(key);
  } catch {
    inTab.set(key, value);
  }
  window.dispatchEvent(new Event(changed));
}

export function useSetupReminder(pending: boolean | undefined) {
  const key = 'publish:setup-email:' + useSite().key;
  const marked = useSyncExternalStore(subscribe, () => read(key), () => false);
  useEffect(() => {
    if (pending === false && marked) write(key, false);
  }, [key, marked, pending]);
  return { marked: pending && marked, mark: (value: boolean) => write(key, value) };
}
