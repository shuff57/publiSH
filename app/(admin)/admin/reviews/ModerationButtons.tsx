'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import ui from '../admin-ui.module.css';

interface Target {
  reviewId: number;
  replyId: number | null;
}

/** One moderation write (app/api/admin/product-reviews), then the page is read again. */
function useModerate() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function send(url: string, body: object) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = (await res.json()) as { success?: boolean; error?: string };
      if (json.success) router.refresh();
      else setError(json.error || 'Could not save');
    } catch {
      setError('Could not save');
    }
    setBusy(false);
  }
  return { busy, error, send };
}

export function HideButton({ reviewId, replyId, hidden }: Target & { hidden: boolean }) {
  const { busy, error, send } = useModerate();
  const toggle = () => {
    if (!hidden && !window.confirm('Hide this? Only for one that breaks the review rules, never because the rating is low.')) return;
    void send(`/api/admin/product-reviews/${reviewId}/hide`, { hidden: !hidden, ...(replyId ? { replyId } : {}) });
  };
  return (
    <>
      <button type="button" className={hidden ? ui.secondary : ui.danger} disabled={busy} onClick={toggle}>
        {hidden ? 'Show again' : 'Hide'}
      </button>
      {error && <span role="alert" className={ui.help}>{error}</span>}
    </>
  );
}

/** Closes the open reports on this target without hiding it. */
export function DismissButton({ reviewId, replyId }: Target) {
  const { busy, error, send } = useModerate();
  return (
    <>
      <button type="button" className={ui.ghost} disabled={busy} onClick={() => send(`/api/admin/product-reviews/${reviewId}/dismiss`, replyId ? { replyId } : {})}>
        Dismiss reports
      </button>
      {error && <span role="alert" className={ui.help}>{error}</span>}
    </>
  );
}
