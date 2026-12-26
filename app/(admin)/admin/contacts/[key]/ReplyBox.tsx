'use client';

// Answer a message without leaving the admin (app/api/admin/contacts/reply). What was typed is never lost: it stays in
// the box until the email has gone, and the person's own address is there for anyone who would rather use their mail app.
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight, PaperPlaneRight } from '@phosphor-icons/react';
import { REPLY_MAX } from '@/lib/contact-replies';
import type { ContactStatus } from '@/lib/contacts';
import { answerKey } from '../AnswerMark';
import styles from '../contacts.module.css';

export default function ReplyBox({ email, name, first, answeredAs, next }: {
  email: string; name: string; first: boolean;
  /** They wrote last and nobody has answered: the status that says nothing more is due. */
  answeredAs?: ContactStatus;
  /** Whoever has waited longest after this one. `null`: nobody waits. Nothing: not known. */
  next?: { key: string; name: string } | null;
}) {
  const id = useId();
  const router = useRouter();
  const [text, setText] = useState('');
  const kept = answerKey(email);
  const [busy, setBusy] = useState<'' | 'send' | 'mark'>('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const who = name.split(/\s+/)[0] || email;

  // An answer half written is still here after a reload, until it has gone (this tab only).
  useEffect(() => {
    try {
      const was = sessionStorage.getItem(kept);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once, in the browser
      if (was) setText(was);
    } catch { /* storage is off: the box still works */ }
  }, [kept]);
  const type = (next: string) => {
    setText(next);
    try {
      if (next.trim()) sessionStorage.setItem(kept, next);
      else sessionStorage.removeItem(kept);
    } catch { /* storage is off */ }
  };

  // Words not sent yet are worth a question before the page goes away.
  useEffect(() => {
    if (!text.trim()) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [text]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!text.trim()) {
      setNote({ ok: false, text: 'Write your answer first.' });
      box.current?.focus();
      return;
    }
    // With no connection nothing leaves. A connection that drops on the way is different: the answer may have gone.
    const offline = navigator.onLine === false;
    setBusy('send');
    setNote(null);
    const res = await fetch('/api/admin/contacts/reply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, body: text }) }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { success?: boolean; error?: string } | null;
    setBusy('');
    if (res?.ok && json?.success) {
      type('');
      setNote({ ok: true, text: `Sent to ${who}. If they answer, it comes to your own email.` });
      router.refresh();
    } else setNote({ ok: false, text: json?.error || (!offline
      ? 'We could not check that your answer was sent. Reload this page to see if it is here before you send it again.'
      : 'Your answer was not sent. Check your internet and press Send again.') });
  }

  // Answered by phone or from their own mail, or a thank-you that asks nothing: they no longer wait in the list.
  async function answered() {
    if (busy) return;
    setBusy('mark');
    setNote(null);
    const res = await fetch('/api/admin/contacts', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, status: answeredAs }) }).catch(() => null);
    setBusy('');
    if (res?.ok) {
      setNote({ ok: true, text: `Done. ${who} is off your list to answer.` });
      router.refresh();
    } else setNote({ ok: false, text: 'That was not saved. Check your internet and press it again.' });
  }

  return (
    <form className={styles.reply} onSubmit={send} noValidate>
      <label htmlFor={id} className={styles.replyLabel}>{first ? `Write to ${who}` : `Answer ${who}`}</label>
      <textarea id={id} ref={box} rows={4} maxLength={REPLY_MAX} value={text} onChange={(e) => { type(e.target.value); if (note) setNote(null); }} aria-describedby={note ? `${id}-note` : undefined} />
      {note && <p id={`${id}-note`} className={styles.replyNote} data-ok={note.ok || undefined} role={note.ok ? 'status' : 'alert'}>{note.text}{note.ok && next === null && ' Nobody else is waiting.'}</p>}
      {note?.ok && next && <Link href={`/admin/contacts/${next.key}`} className={styles.nextPerson}>Next: {next.name} <ArrowRight size={20} weight="bold" aria-hidden="true" /></Link>}
      <div className={styles.replyRow}>
        <button type="submit" className={styles.send} disabled={!!busy} data-quiet={!text.trim() || undefined} data-working={busy === 'send' || undefined}>{busy === 'send' ? 'Sending…' : <>Send <PaperPlaneRight size={20} weight="bold" aria-hidden /></>}</button>
        <span className={styles.sendNote}>{who} gets this as an email.{text.trim() && !note && ' Your words are kept here until you send them.'}</span>
      </div>
      {answeredAs && !text.trim() && <button type="button" className={styles.ownMail} disabled={!!busy} data-working={busy === 'mark' || undefined} onClick={() => void answered()}>No answer needed</button>}
    </form>
  );
}
