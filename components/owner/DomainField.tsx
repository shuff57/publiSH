'use client';

// The client's domain on a card's Own domain fold. Whatever the owner pastes (a whole URL, a mixed-case name, a
// trailing dot or port) is read live by the same reader the route uses (lib/site-domain.ts readDomainInput), so the
// owner sees what will be set up before pressing Add; what was typed stays in the box and the route reads it again.
import { useState } from 'react';
import { domainHint } from '@/lib/site-domain';

export default function DomainField({ label, disabled, describedBy, className, labelClass, fieldClass, hintClass }: { label: string; disabled: boolean; describedBy?: string; className?: string; labelClass?: string; fieldClass?: string; hintClass?: string }) {
  const [value, setValue] = useState('');
  const hint = domainHint(value);
  return (
    <label className={fieldClass}>
      <span className={labelClass}>{label}</span>
      <input className={className} name="hostname" placeholder={disabled ? 'Domain setup unavailable' : 'www.example.com'} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={253} required={!disabled} disabled={disabled} aria-describedby={describedBy} value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={hint.bad || undefined} />
      <span className={hintClass} data-bad={hint.bad || undefined} aria-live="polite" data-part="domain-hint">
        {hint.text}
      </span>
    </label>
  );
}
