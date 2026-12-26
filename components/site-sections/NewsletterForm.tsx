'use client';

// The email sign-up section's form (lib/newsletter.ts). In the page editor it does nothing; in
// publiSH's template demos it shows a note instead of sending (the sample business is made up). On
// a client's preview the server answers with a note too (app/api/newsletter).
import { useContext, useId, useState } from 'react';
import { usePathname } from 'next/navigation';
import { SampleFormContext } from '@/components/ContactEmbed';
import { emailWords } from '@/lib/form-help';
import s from './sections.module.css';

type State = { tone: 'idle' } | { tone: 'busy' } | { tone: 'ok'; text: string } | { tone: 'error'; text: string };

export default function NewsletterForm({ button, done, editing }: { button: string; done: string; editing: boolean }) {
  const sample = useContext(SampleFormContext);
  const path = usePathname();
  const id = useId();
  const [state, setState] = useState<State>({ tone: 'idle' });

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (editing) return;
    const form = new FormData(e.currentTarget);
    if (sample) {
      setState({ tone: 'ok', text: 'This is a sample site, so nothing was sent. On a real site, a confirmation email goes to that address.' });
      return;
    }
    setState({ tone: 'busy' });
    try {
      const res = await fetch('/api/newsletter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: form.get('email'), website: form.get('website'), page: path }),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (res.ok && json?.success) setState({ tone: 'ok', text: done });
      else setState({ tone: 'error', text: json?.error ?? 'Something went wrong. Please try again.' });
    } catch {
      setState({ tone: 'error', text: 'Could not reach the site. Check your connection and try again.' });
    }
  }

  if (state.tone === 'ok') {
    return (
      <p className={s.signupDone} role="status">
        {state.text}
      </p>
    );
  }
  return (
    <form className={s.signup} onSubmit={submit} noValidate={false}>
      <label htmlFor={`${id}-email`} className="sr-only">
        Email address
      </label>
      <input id={`${id}-email`} {...emailWords} name="email" type="email" required autoComplete="email" placeholder="you@example.com" maxLength={254} className={s.signupInput} />
      {/* Hidden from people; a bot that fills it in is ignored (app/api/newsletter). */}
      <input name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className={s.signupTrap} />
      <button type="submit" className="btn" disabled={state.tone === 'busy'} aria-disabled={editing || undefined}>
        {button || 'Sign up'}
      </button>
      {state.tone === 'error' && (
        <p className={s.signupError} role="alert">
          {state.text}
        </p>
      )}
    </form>
  );
}
