'use client';

import { useId, useRef, useState } from 'react';
import { TextAUnderline } from '@phosphor-icons/react';
import type { GrammarField } from '@/lib/ai/grammar';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

interface Props {
  field: GrammarField;
  value: string;
  available: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
}

export default function GrammarButton({ field, value, available, disabled, onChange }: Props) {
  const statusId = useId();
  const latest = useRef(value);
  latest.current = value;
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');
  const [change, setChange] = useState<{ before: string; after: string } | null>(null);

  async function check() {
    const before = latest.current;
    setChecking(true);
    setMessage('');
    try {
      const res = await fetch('/api/admin/ai/grammar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ field, text: before }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { text?: unknown } };
      if (!res.ok || !json.success || typeof json.data?.text !== 'string') {
        throw new Error(json.error || 'Could not check the grammar. Try again.');
      }
      const after = json.data.text;
      if (latest.current !== before) {
        setMessage('You edited this description while it was being checked. Run Fix grammar again to check the current wording.');
      } else if (after === before) {
        setMessage('No grammar changes needed.');
      } else {
        setChange({ before, after });
        onChange(after);
        setMessage('Review the corrected wording before you save.');
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not check the grammar. Try again.');
    } finally {
      setChecking(false);
    }
  }

  // When AI writing is off the button cannot work, so it is not shown at all.
  if (!available) return null;

  return (
    <div className={ui.fieldActions}>
      <button type="button" className={ui.secondary} onClick={check} disabled={disabled || checking || !value.trim()} aria-describedby={statusId}>
        <TextAUnderline size={16} aria-hidden="true" />
        {checking ? 'Checking grammar…' : 'Fix grammar'}
      </button>
      {change && value === change.after && (
        <button type="button" className={ui.ghost} onClick={() => {
          onChange(change.before);
          setChange(null);
          setMessage('Original wording restored.');
        }}>
          Undo grammar changes
        </button>
      )}
      <p id={statusId} className={ui.help} role="status">{message}</p>
    </div>
  );
}
