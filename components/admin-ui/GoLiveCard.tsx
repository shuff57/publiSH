'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { LaunchLink, useLaunchProgress } from './LaunchNext';
import { useRouter } from 'next/navigation';
import type { ShopStatus } from '@/lib/go-live';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './GoLiveCard.module.css';
import { useSetupReminder } from './useSetupReminder';
import PaymentSetupRequest, { paymentEmail, usePaymentRequest } from './PaymentSetupRequest';
import type { PaymentRequestMode } from '@/lib/payment-setup';

/** Admin → Settings: take the shop live or offline, and the message shown while it is offline. */
export default function GoLiveCard({ siteName, status, problems, shop = true, cart = shop, requestMode, connectSetup = false }: {
  siteName: string; shop?: boolean; cart?: boolean; status: ShopStatus; problems: string[]; requestMode?: PaymentRequestMode; connectSetup?: boolean;
}) {
  const router = useRouter();
  const [checking, refresh] = useTransition();
  const [checked, setChecked] = useState('');
  const [following, setFollowing] = useState(false);
  const [composing, setComposing] = useState(false);
  const request = paymentEmail(siteName);
  const [copyNotice, setCopyNotice] = useState('');
  async function copyEmail(part: 'address' | 'message') {
    try {
      await navigator.clipboard.writeText(request[part]);
      setCopyNotice(part === 'address' ? 'Address copied.' : 'Message copied.');
    } catch {
      setCopyNotice('Select the text above and choose Copy.');
    }
  }
  const copyTools = <>
    <p>Send to {request.address}</p>
    <button type="button" className={ui.secondary} onClick={() => copyEmail('address')}>Copy address</button>
    <blockquote>{request.message}</blockquote>
    <button type="button" className={ui.secondary} onClick={() => copyEmail('message')}>Copy message</button>
    <span role="status">{copyNotice}</span>
  </>;
  const subject = shop ? 'shop' : 'site';
  const [message, setMessage] = useState(status.offlineMessage);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
  const blocked = !status.live && problems.length > 0;
  const owners = problems.filter((problem) => !/^The Stripe .* (?:key|secret) /.test(problem));

  const offerSupportRequest = blocked && requestMode !== undefined;
  const { marked, mark } = useSetupReminder(offerSupportRequest);
  const [sent, setSent] = useState(false);
  const requested = usePaymentRequest().requested || sent || requestMode === 'sent';
  const waiting = requested || marked;
  const checkedEmail = requestMode !== 'direct' && following && !!checked && !waiting;
  const progress = useLaunchProgress(blocked);
  // After a request or a local reminder, lead with the checklist.
  const emailLink = <a className={following && (!checkedEmail || composing) ? ui.secondary : ui.primary}
    onClick={() => { setComposing(true); setFollowing(true); }} href={request.href}>Open payment email draft</a>;
  const checkSetup = useCallback(() => {
    refresh(() => { setChecked(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })); router.refresh(); });
  }, [router, refresh]);

  // A mail app may switch tabs or leave the browser. Recheck the server on
  // return without assuming that the message was sent or opening the shop.
  useEffect(() => {
    if (!blocked || !composing) return;
    const onReturn = () => {
      if (document.visibilityState === 'visible') checkSetup();
    };
    window.addEventListener('focus', onReturn);
    return () => window.removeEventListener('focus', onReturn);
  }, [blocked, composing, checkSetup]);

  // Check again only while the owner is actively following setup.
  useEffect(() => {
    if (!blocked || (!following && !waiting) || checking) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') checkSetup();
    }, 60000);
    return () => window.clearInterval(timer);
  }, [blocked, following, waiting, checking, checkSetup]);

  const checkResult = checked && (
    <div role="status" className={styles.paymentStatus}>
      <strong>Payments aren’t connected yet.</strong>
      <p>{checking ? 'Checking now…' : 'Checked at ' + checked + '.'} We check every minute while you edit.</p>
      <p>{composing ? 'Check your email app’s Sent folder. We can’t verify delivery.' : 'To request setup, open the draft and press Send in your email app.'}</p>
    </div>
  );
  const sentReminder = <>
    <button className={composing ? ui.primary : ui.secondary} type="button" aria-describedby="reminder-scope" onClick={() => { mark(true); checkSetup(); }}>Remember I sent it</button>
    <p id="reminder-scope">This device will remember you sent it. You can undo the reminder.</p>
  </>;
  const checkButton = (
    <button className={checking ? styles.checking : following && !waiting && !checked ? ui.primary : ui.secondary}
      type="button" aria-disabled={checking} aria-live="polite" onClick={checking ? undefined : () => { setFollowing(true); checkSetup(); }}>
      {checking ? 'Checking payments…' : checkedEmail ? 'Check again' : 'Check payment connection'}
    </button>
  );
  const followUp = <a className={ui.secondary} href={request.href}>Follow up with support · Open email app</a>;

  async function send(body: { live?: boolean; offlineMessage?: string }, done: string) {
    setBusy(true);
    setMsg(null);
    const res = await fetch('/api/admin/live', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (!res) {
      setBusy(false);
      setMsg({ tone: 'error', text: 'Could not connect. Reload to check your site before trying again.' });
      return;
    }
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (res.ok && json.success) {
      setMsg({ tone: 'ok', text: done });
      router.refresh();
    } else {
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
    }
  }

  function toggle() {
    const goingLive = !status.live;
    const question = goingLive
      ? cart ? 'Open the shop? Everyone will be able to see the menu and buy.' : 'Make the site visible to everyone?'
      : shop ? 'Take the shop offline? Visitors will see your offline message and checkout stops. You can still use the admin.' : 'Take the site offline? Visitors will see your offline message instead.';
    if (!window.confirm(question)) return;
    send({ live: goingLive, offlineMessage: message }, `The ${subject} is ${goingLive ? 'live' : 'offline'}.`);
  }

  return (
    <section id="launch" className={`${ui.section} ${styles.card}`} data-live={status.live} aria-labelledby="gl-title">
      <div className={styles.head}>
        <span className={styles.dot} aria-hidden="true" />
        <h2 id="gl-title" className={ui.sectionTitle}>Your {subject} is {status.live ? 'live' : 'offline'}</h2>
      </div>
      <p className={ui.sectionHelp}>
        {status.live
          ? cart ? 'Anyone can see the menu and place orders.' : 'Anyone can see your published pages.'
          : 'You can edit your site while visitors see the message below.'}
      </p>

      {offerSupportRequest && (
        <div className={styles.blocked} role="note">
          <strong className={styles.phase}>{progress?.total ? 'Launch task ' + progress.total + ' of ' + progress.total : 'Final launch task'} · {!shop ? 'Open your site'
            : progress?.nextNumber && progress.nextNumber < progress.total && !waiting ? 'You can start early' : 'Connect payments, then open'}</strong>
          {!waiting && !checkedEmail && <strong>{shop ? 'Request payment setup' : 'Finish setup'}</strong>}
          {requested || (requestMode === 'direct' && !marked) ? (
            <PaymentSetupRequest mode={requested ? 'sent' : 'direct'} onSent={() => { setSent(true); checkSetup(); }} />
          ) : marked ? <>
            <p>✓ You marked the email sent on this device</p>
            <button className={ui.secondary} type="button" onClick={() => { mark(false); setComposing(false); setFollowing(false); setChecked(''); }}>Undo sent reminder</button>
          </> : <>
            {checkedEmail ? <>
              {checkResult}
              {!composing && emailLink}
              {composing && sentReminder}
              {checkButton}
              <details className={ui.disclosure}>
                <summary>Email options</summary>
                <div>
                  {!composing && sentReminder}
                  {composing ? emailLink : followUp}
                  <details className={ui.disclosure}>
                    <summary>Copy the email instead</summary>
                    <div>{copyTools}</div>
                  </details>
                </div>
              </details>
            </> : <>
              {!following && <>
                <p>Send the request in your email app. You can check payments here at any time.</p>
                {emailLink}
              </>}
              {checkButton}
              <details className={ui.disclosure} open={composing}>
                <summary>Email options</summary>
                <div>
                  <details className={ui.disclosure} open={composing}>
                    <summary>Copy the email instead</summary>
                    <div>{copyTools}</div>
                  </details>
                  {sentReminder}
                  {following && emailLink}
                </div>
              </details>
            </>}
          </>}
          {waiting && <>
            <div role="status" className={styles.paymentStatus}>
              <strong>Waiting for support to connect payments</strong>
              <p>{checking ? 'Checking now…' : checked ? 'Checked at ' + checked + '.' : 'First check pending.'} We check every minute while you edit.</p>
              <p>When you see “Payments ready”, you can open your shop.</p>
            </div>
            <details className={ui.disclosure}>
              <summary>Payment status and follow-up</summary>
              <div>
                {checkButton}
                {followUp}
              </div>
            </details>
          </>}
          {!waiting && <p className={styles.next}>You decide when to open{shop && ' after payments are connected'}.</p>}
        </div>
      )}

      {blocked && !offerSupportRequest && (
        <div className={styles.blocked} role="note">
          <strong>Card payments are not set up yet</strong>
          {/* Keys and webhooks are the team's to fix, so they are not named here (lib/go-live.ts goLiveProblems). */}
          {owners.length ? <ul>{owners.map(problem => <li key={problem}>{problem}</li>)}</ul> : <p>We set them up for you. Write to <a href={request.href}>{request.address}</a> if you are waiting for us.</p>}
          {connectSetup && <a className={ui.primary} href="#stripe-connect">See Stripe setup</a>}
        </div>
      )}
      {blocked && <LaunchLink progress={progress} primary={offerSupportRequest && waiting} />}
      {offerSupportRequest && (waiting || checkedEmail) && (
        <Link className={ui.secondary} href="/admin/pages">Continue editing · Pages</Link>
      )}

      <div className={blocked ? [ui.field, styles.offline].join(' ') : ui.field}>
        <label htmlFor="gl-msg" className={ui.label}>Message while offline</label>
        <small className={ui.help}>{message.trim() === status.offlineMessage ? '✓ Saved' : 'Unsaved changes'}</small>
        <textarea id="gl-msg" className={ui.textarea} value={message} maxLength={300} onChange={(e) => setMessage(e.target.value)} />
        {message.trim() !== status.offlineMessage && (
          <div>
            <button type="button" className={ui.secondary} disabled={busy || !message.trim()} onClick={() => send({ offlineMessage: message }, 'Message saved.')}>
              Save message
            </button>
          </div>
        )}
      </div>

      {cart && !blocked && !status.live && <p className={ui.help}>✓ Payments connected · Ready to go live</p>}
      <div className={styles.actions}>
        {!blocked && <button type="button" className={status.live ? ui.danger : ui.primary} disabled={busy || blocked} onClick={toggle}>
          {status.live ? `Take the ${subject} offline` : 'Go live'}
        </button>}
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
      </div>
      {!blocked && <p className={ui.help}>Changes reach every visitor within about a minute.</p>}
    </section>
  );
}
