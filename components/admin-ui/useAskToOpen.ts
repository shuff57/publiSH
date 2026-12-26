'use client';

// "Ask them to open my site", from its own page (OpenMySite.tsx) and from the editor right after Publish (PublishDialog.tsx).
import { useCallback, useState } from 'react';
import { noteAsked } from '@/lib/owner-look';

/** Said on `window` once the team has been asked, so the words at the top of the admin follow without a reload. */
export const OPEN_ASKED_EVENT = 'publish:open-asked';

/** `onSent`: told once the request has gone. */
export function useAskToOpen(onSent?: () => void) {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function ask() {
    setBusy(true);
    setError('');
    try {
      // The box waits for the answer, so a line that hangs may not hold it for ever.
      const res = await Promise.race([
        fetch('/api/admin/open-site', { method: 'POST' }),
        new Promise<never>((_, no) => { setTimeout(() => no(new Error('no answer')), 20_000); }),
      ]);
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
      if (res.ok && json?.success) {
        setSent(true);
        noteAsked();
        onSent?.();
        window.dispatchEvent(new Event(OPEN_ASKED_EVENT));
      } else setError(json?.error || 'It did not go through. Try again.');
    } catch {
      setError('We could not check if it went through. Load this page again to see.');
    } finally {
      setBusy(false);
    }
  }
  /** It may have arrived: asking again could send it twice. */
  const unsure = error.startsWith('We could not check');
  /** The box it was said in is closed: the next one starts clean. */
  const reset = useCallback(() => { setSent(false); setError(''); }, []);
  return { sent, busy, error, unsure, ask, reset };
}
