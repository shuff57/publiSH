'use client';

// The setup fee on a card's Billing: typed the way people write money ("$1,500.50", "250 dollars", "1 500"),
// read live with the same reader the route uses (lib/owner-input.ts), and tidied on leaving the field so the
// box's own $ never shows twice. A refused value comes back here from the route, ready to fix.
import { useId, useState } from 'react';
import { dollars, readDollars } from '@/lib/owner-input';

// `form` joins the box to a form elsewhere on the card (the setup fee is asked under its note and in Billing, one
// form); `required` is off then, so an empty twin never blocks the one that was filled (the route refuses an empty amount).
export default function AmountField({ initial = '', invalid = false, className, hintClass, moneyClass, form, required = true }: { initial?: string; invalid?: boolean; className?: string; hintClass?: string; moneyClass?: string; form?: string; required?: boolean }) {
  const [value, setValue] = useState(initial);
  const hintId = useId();
  const cents = value.trim() ? readDollars(value) : null;
  const tidy = () => {
    if (cents) setValue((cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }));
  };
  const hint = !value.trim()
    ? 'Like 250 or 1,500.50.'
    : cents
      ? `Reads as ${dollars(cents)}.`
      : 'Not read as dollars yet: write it like 250 or 1,500.50.';
  return (
    <>
      <span className={moneyClass}><input
        className={className}
        name="amount"
        form={form}
        inputMode="decimal"
        required={required}
        placeholder="e.g. 250"
        maxLength={24}
        value={value}
        aria-invalid={(invalid && value === initial) || (Boolean(value.trim()) && !cents) || undefined}
        aria-describedby={hintId}
        onChange={(e) => setValue(e.target.value)}
        onBlur={tidy}
      /></span>
      <span id={hintId} className={hintClass} data-bad={(Boolean(value.trim()) && !cents) || undefined}>{hint}</span>
    </>
  );
}
