'use client';

// "Write with AI" in the piece form: fills in the menu line and description from what is typed so far
// (lib/ai/product-text.ts). One credit; the owner can change or undo what it wrote.
import { useState } from 'react';
import { Sparkle } from '@phosphor-icons/react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

interface Props {
  credits: { left: number; limit: number };
  input: { name: string; course: string; material: string; short: string; story: string };
  onWrite: (text: { short: string; story: string }) => void;
}

export default function ProductAi({ credits: initial, input, onWrite }: Props) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [credits, setCredits] = useState(initial);
  const [previous, setPrevious] = useState<{ short: string; story: string } | null>(null);

  async function write() {
    setBusy(true);
    setMsg('');
    try {
      const res = await fetch('/api/admin/ai/product', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { short: string; story: string; credits: { left: number; limit: number } } };
      if (!res.ok || !json.success || !json.data) throw new Error(json.error || 'Ask AI failed. Try again.');
      setPrevious({ short: input.short, story: input.story });
      onWrite({ short: json.data.short || input.short, story: json.data.story || input.story });
      setCredits(json.data.credits);
      setMsg('Written. Change anything you like before saving.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Ask AI failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
      <button type="button" className={ui.secondary} onClick={write} disabled={busy || !input.name.trim()}>
        <Sparkle size={14} aria-hidden="true" /> {busy ? 'Writing…' : 'Write with AI'}
      </button>
      {previous && (
        <button type="button" className={ui.ghost} onClick={() => { onWrite(previous); setPrevious(null); setMsg('Put back what was there.'); }}>
          Undo
        </button>
      )}
      <span className={ui.help} role="status">{msg || `${credits.left} of ${credits.limit} AI credits left this month.`}</span>
    </div>
  );
}
