'use client';

// "Make it yours" progress (lib/make-it-yours.ts) as Get started and the editor's step bar change it.
import { useState } from 'react';
import type { TourAction, TourView } from '@/lib/make-it-yours';

const SAVE_FAILED = 'Your progress couldn’t be saved just now. Try again.';

export function useTour(initial: TourView) {
  const [tour, setTour] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /** Saves one action; resolves to the new tour, or null when it could not be saved (the old one stays). */
  async function act(action: TourAction): Promise<TourView | null> {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/profile/tour', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) });
      const json = (await res.json().catch(() => null)) as { success?: boolean; data?: TourView; error?: string } | null;
      if (!res.ok || !json?.success || !json.data) throw new Error(json?.error || SAVE_FAILED);
      setTour(json.data);
      return json.data;
    } catch (err) {
      // A dropped connection says "Failed to fetch": say it plainly instead.
      setError(err instanceof TypeError ? SAVE_FAILED : (err as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  return { tour, busy, error, act };
}
