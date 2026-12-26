'use client';

// The kept preview password on a card, hidden until the owner asks (shoulder-surfing, screen share). Show / Hide
// is a real button, so a screen reader reaches the text the same way: press Show, and the text is read out.
// Copy works whether it is shown or not. Nothing here asks the server for anything: the text is what the card already has.
import { useState } from 'react';
import CopyButton from './CopyButton';

const MASK = '••••••••••';

export default function SecretValue({ text, id, who, wrapClass, codeClass, buttonClass }: { text: string; id: string; /** Whose it is, for the button's name: "Show the password for Juniper". */ who: string; wrapClass?: string; codeClass?: string; buttonClass?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <span className={wrapClass}>
      {/* Hidden: the dots are for the eye only; the real text is not in the page until Show is pressed. */}
      <code id={id} className={codeClass} aria-live="polite" data-shown={shown || undefined}>
        {shown ? text : <span aria-hidden="true">{MASK}</span>}
      </code>
      <button type="button" className={buttonClass} onClick={() => setShown((s) => !s)} aria-pressed={shown} aria-label={`${shown ? 'Hide' : 'Show'} the password for ${who}`}>
        {shown ? 'Hide' : 'Show'}
      </button>
      <CopyButton text={text} targetId={id} className={buttonClass}>Copy</CopyButton>
    </span>
  );
}
