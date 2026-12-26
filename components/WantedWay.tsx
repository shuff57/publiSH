'use client';

// On the card over the contact form (render-pages.tsx) for something ordered by message: "pick it up" or "send it". The form
// comes from another service and takes no questions of ours here, so the answer goes into the message as a plain sentence.
import { useEffect, useRef, useState } from 'react';
import styles from '@/app/custom/custom.module.css';

export const WAYS = [
  { label: 'I will pick it up', says: 'I will pick it up.', next: 'We write back to say when you can pick it up.' },
  { label: 'Please send it to me', says: 'Please send it to me.', next: 'We write back to ask where to send it. We also say what sending costs, before you pay.' },
] as const;

/** The message with this way in it, and any other way taken out. Their own words stay as they are. */
export function withWay(message: string, says: string): string {
  const rest = WAYS.reduce((m, w) => m.replace(`${w.says} `, '').replace(w.says, ''), message).trimEnd();
  return `${rest}${rest ? ' ' : ''}${says} `;
}

export default function WantedWay() {
  const box = useRef<HTMLDivElement>(null);
  const [way, setWay] = useState('');
  const [missed, setMissed] = useState(false);
  // Asked only while there is a message to write the answer in: the form is drawn later, is gone after sending, and a
  // site without one never asks. A new form starts without an answer.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const form = box.current?.closest('#form');
    if (!form) return;
    const look = () => {
      const there = !!form.querySelector('textarea[name="message"]');
      setReady(there);
      if (!there) {
        setWay('');
        setMissed(false);
      }
    };
    const watch = new MutationObserver(look);
    watch.observe(form, { childList: true, subtree: true });
    look();
    return () => watch.disconnect();
  }, []);
  // Sent without an answer, the owner would have to write back and ask. It is heard before the form's own checks
  // (lib/contact-help.ts), which still say what else is missing. A site with its own CSS does not show this question.
  useEffect(() => {
    const form = box.current?.closest('#form');
    if (!form || !ready || way) return;
    const ask = (e: Event) => {
      if (document.documentElement.hasAttribute('data-own-css')) return;
      e.preventDefault();
      setMissed(true);
      box.current?.querySelector('input')?.focus();
    };
    form.addEventListener('submit', ask, true);
    return () => form.removeEventListener('submit', ask, true);
  }, [ready, way]);
  const choose = (says: string) => {
    setWay(says);
    setMissed(false);
    const message = box.current?.closest('#form')?.querySelector<HTMLTextAreaElement>('textarea[name="message"]');
    if (!message) return;
    message.value = withWay(message.value, says);
    message.dispatchEvent(new Event('input', { bubbles: true }));
  };
  return <div ref={box}>{ready && (
    <fieldset data-ways="" className={styles.ways} aria-describedby={missed ? 'wanted-way-e' : undefined}>
      <legend>How do you want to get it?</legend>
      {missed && <p id="wanted-way-e" className={styles.wayMissed} role="alert">Not sent yet. Choose one.</p>}
      {WAYS.map((w) => (
        <label key={w.says}>
          <input type="radio" name="wanted-way" checked={way === w.says} onChange={() => choose(w.says)} />
          <span>{w.label}</span>
        </label>
      ))}
      <p role="status">{WAYS.find((w) => w.says === way)?.next}</p>
    </fieldset>
  )}</div>;
}
