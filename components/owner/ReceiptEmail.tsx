'use client';

// The customer's receipt email on a card's Billing: asked once, sent with whichever Stripe job is pressed.
// Pasted the way email apps copy it ("Jane Doe <jane@example.com>", mailto:, quotes), read live with the same
// reader the route uses (lib/owner-input.ts); what was typed stays in the box, the clean address is what is sent.
import { useState } from 'react';
import { cleanEmail } from '@/lib/owner-input';

export default function ReceiptEmail({ forms, initial, disabled, className, labelClass, fieldClass, hintClass }: { forms: string[]; initial: string; disabled: boolean; className?: string; labelClass?: string; fieldClass?: string; hintClass?: string }) {
  const [value, setValue] = useState(initial);
  const clean = value.trim() ? cleanEmail(value) : null;
  const hint = !value.trim()
    ? 'Where Stripe sends their receipts. Pasting “Name <address>” is fine.'
    : clean
      ? `Receipts go to ${clean}.`
      : 'That isn’t one email address yet: use something like name@example.com.';
  return (
    <label className={fieldClass}>
      <span className={labelClass}>Customer’s email (for Stripe receipts)</span>
      <input className={className} type="text" inputMode="email" autoComplete="email" maxLength={254} placeholder="client@example.com" value={value} onChange={(e) => setValue(e.target.value)} disabled={disabled} aria-invalid={(Boolean(value.trim()) && !clean) || undefined} />
      <span className={hintClass} data-bad={(Boolean(value.trim()) && !clean) || undefined}>{hint}</span>
      {forms.map((f) => (
        <input key={f} type="hidden" name="email" form={f} value={clean ?? value.trim()} />
      ))}
    </label>
  );
}
