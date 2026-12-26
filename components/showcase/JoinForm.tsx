'use client';

// publiSH's invite-only intake form (/join, lib/join.ts). The invite code comes in the link's #fragment: this
// reads it, takes it out of the address bar at once (so history, screenshots and the page's own URL no longer
// hold it) and keeps it only in memory. It is sent in a POST body, never in an address.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { KINDS, KIND_LABELS, LIMITS, TONES, TONE_LABELS } from '@/lib/join-constants';
import styles from './JoinForm.module.css';

type Phase = 'checking' | 'none' | 'bad' | 'form' | 'done';

const BAD: Record<string, string> = {
  used: 'This invite link has already been used. Ask for a new one.',
  expired: 'This invite link has expired. Ask for a new one.',
  unknown: 'This invite link is not right. Check that you copied all of it, or ask for a new one.',
};

function clearFragment() {
  if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
}

export default function JoinForm() {
  const code = useRef('');
  const [phase, setPhase] = useState<Phase>('checking');
  const [why, setWhy] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [kind, setKind] = useState('');
  const [offer, setOffer] = useState('');
  const [tone, setTone] = useState('');
  const [city, setCity] = useState('');
  const [hours, setHours] = useState('');
  const [ownsDomain, setOwnsDomain] = useState(false);
  const [domain, setDomain] = useState('');
  const [website, setWebsite] = useState('');

  useEffect(() => {
    const m = /^#([A-Za-z0-9_-]{32})$/.exec(window.location.hash);
    // Out of the address bar. Next's router writes its own copy of the address (with the #fragment) back into
    // the history once it has hydrated, so this runs now, again after it settles, and once more after the
    // check; it keeps Next's own history state so the router is not confused.
    clearFragment();
    const later = [setTimeout(clearFragment, 0), setTimeout(clearFragment, 400)];
    if (!m) {
      setPhase('none');
      return () => later.forEach(clearTimeout);
    }
    code.current = m[1];
    (async () => {
      try {
        const res = await fetch('/api/publish/join', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: code.current, check: true }),
        });
        const json = (await res.json().catch(() => ({}))) as { data?: { state?: string }; error?: string };
        if (res.status === 429) throw new Error('Too many tries. Wait a little and open the link again.');
        const state = json.data?.state;
        if (state === 'ok') setPhase('form');
        else {
          setWhy(BAD[state ?? 'unknown'] ?? BAD.unknown);
          setPhase('bad');
        }
      } catch (err) {
        setWhy(err instanceof Error ? err.message : 'We couldn’t check the link just now. Open it again in a minute.');
        setPhase('bad');
      } finally {
        clearFragment();
      }
    })();
    return () => later.forEach(clearTimeout);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/publish/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.current, website, answers: { name, email, kind, offer, tone, city, hours, ownsDomain, domain } }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (!res.ok || !json.success) throw new Error(json.error || 'We couldn’t send that. Try again.');
      code.current = '';
      setPhase('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We couldn’t send that. Try again.');
      setBusy(false);
    }
  }

  return (
    <div className={styles.shell}>
      <div className={styles.card}>
        {phase === 'checking' && (
          <>
            <h1 className={styles.title}>Your site</h1>
            <p className={styles.lead} role="status">Checking your invite…</p>
          </>
        )}
        {phase === 'none' && (
          <>
            <h1 className={styles.title}>You need an invite</h1>
            <p className={styles.lead}>This page opens from a private link we send you. Open that link again. If you don’t have one, tell us about your site and we’ll write back.</p>
            <Link href="/start" className="btn">Ask about your site</Link>
          </>
        )}
        {phase === 'bad' && (
          <>
            <h1 className={styles.title}>This invite can’t be used</h1>
            <p className={styles.lead} role="alert">{why}</p>
          </>
        )}
        {phase === 'done' && (
          <>
            <h1 className={styles.title}>Thank you</h1>
            <p className={styles.lead} role="status">We have your answers. We’ll read them and write to <strong>{email}</strong> with what happens next.</p>
          </>
        )}
        {phase === 'form' && (
          <>
            <h1 className={styles.title}>Tell us about your business</h1>
            <p className={styles.lead}>A few answers is enough. We use them to build your site; you can change everything afterwards. Please don’t reload this page: your invite link works once.</p>
            <form onSubmit={submit}>
              <div className={styles.row}>
                <label htmlFor="j-name" className="form-label">Business name</label>
                <input id="j-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={LIMITS.name} autoComplete="organization" className="form-input" />
              </div>
              <div className={styles.row}>
                <label htmlFor="j-email" className="form-label">Your email</label>
                <input id="j-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={LIMITS.email} autoComplete="email" className="form-input" />
                <p className={styles.hint}>We write to you here. Use an address you read.</p>
              </div>
              <div className={styles.row}>
                <label htmlFor="j-kind" className="form-label">What kind of business is it?</label>
                <select id="j-kind" value={kind} onChange={(e) => setKind(e.target.value)} required className="form-input">
                  <option value="" disabled>Pick one</option>
                  {KINDS.map((k) => (
                    <option key={k} value={k}>{KIND_LABELS[k]}</option>
                  ))}
                </select>
              </div>
              <div className={styles.row}>
                <label htmlFor="j-offer" className="form-label">What do you sell or offer?</label>
                <textarea id="j-offer" value={offer} onChange={(e) => setOffer(e.target.value)} required maxLength={LIMITS.offer} rows={4} className="form-input" />
                <p className={styles.hint}>A sentence or two, in your own words.</p>
              </div>
              <fieldset className={styles.group}>
                <legend className="form-label">How should the site feel? (optional)</legend>
                {TONES.map((t) => (
                  <label key={t} className={styles.choice}>
                    <input type="radio" name="tone" value={t} checked={tone === t} onChange={() => setTone(t)} /> {TONE_LABELS[t]}
                  </label>
                ))}
              </fieldset>
              <div className={styles.row}>
                <label htmlFor="j-city" className="form-label">Where are you? (city, optional)</label>
                <input id="j-city" value={city} onChange={(e) => setCity(e.target.value)} maxLength={LIMITS.city} autoComplete="address-level2" className="form-input" />
              </div>
              <div className={styles.row}>
                <label htmlFor="j-hours" className="form-label">Opening hours (optional)</label>
                <textarea id="j-hours" value={hours} onChange={(e) => setHours(e.target.value)} maxLength={LIMITS.hours} rows={3} className="form-input" />
                <p className={styles.hint}>One line for each, like “Mon–Fri 9–5”.</p>
              </div>
              <div className={styles.row}>
                <label className={styles.choice}>
                  <input type="checkbox" checked={ownsDomain} onChange={(e) => setOwnsDomain(e.target.checked)} /> I already own a domain name
                </label>
                {ownsDomain && (
                  <>
                    <label htmlFor="j-domain" className="form-label">Your domain (optional)</label>
                    <input id="j-domain" value={domain} onChange={(e) => setDomain(e.target.value)} maxLength={LIMITS.domain} placeholder="example.com" className="form-input" />
                  </>
                )}
              </div>
              {/* A field people never see: a form that fills it in is a bot. */}
              <div className={styles.trap} aria-hidden="true">
                <label htmlFor="j-website">Leave this empty</label>
                <input id="j-website" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" />
              </div>
              {error && <p className={`form-error ${styles.error}`} role="alert">{error}</p>}
              <button type="submit" disabled={busy} className={`btn ${styles.submit}`}>
                {busy ? 'Sending…' : 'Send to publiSH'}
              </button>
            </form>
            <p className={styles.note}>
              We keep these answers for up to 90 days. <Link href="/privacy">How we handle them</Link>.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
