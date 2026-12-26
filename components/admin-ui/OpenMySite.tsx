'use client';

// Admin → Open my site (lib/open-site.ts): one answer to "how do people see this?". Reached from the pill at the top, from
// Home, and from the editor after the page is published.
import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { CheckCircle, Eye, PencilSimple } from '@phosphor-icons/react';
import type { OpenRequestMode } from '@/lib/open-site';
import { SUPPORT } from '@/lib/support';
import { OPEN_TIME } from '@/lib/open-time';
import SeeOnSite from './SeeOnSite';
import { useAskToOpen } from './useAskToOpen';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OpenMySite.module.css';

const EDIT_SITE = '/admin/pages/home';

export default function OpenMySite({ siteName, initial }: { siteName: string; initial: OpenRequestMode | 'open' }) {
  const { sent, busy, error, ask } = useAskToOpen();
  const state = sent ? 'sent' : initial;
  const title = useRef<HTMLHeadingElement>(null);
  // The answer takes the button's place: the keyboard and a screen reader go to it.
  useEffect(() => {
    if (sent) title.current?.focus();
  }, [sent]);

  const mail = `mailto:${SUPPORT}?subject=${encodeURIComponent(`Please open ${siteName}`)}&body=${encodeURIComponent(`${siteName} is ready. Please open it for everyone.`)}`;
  const look = <SeeOnSite href="/" to="the last step" className={styles.second}><Eye size={20} aria-hidden="true" /> See my site</SeeOnSite>;
  const edit = <Link href={EDIT_SITE} className={styles.second}><PencilSimple size={20} aria-hidden="true" /> Edit my site</Link>;

  return (
    <section className={styles.page} aria-labelledby="open-title">
      {(state === 'sent' || state === 'open') && <CheckCircle size={56} weight="fill" className={styles.tick} aria-hidden="true" />}
      <h1 id="open-title" ref={title} tabIndex={-1} className={ui.title}>
        {state === 'open' ? 'Your site is open' : state === 'sent' ? 'We are opening your site' : 'Open your site to everyone'}
      </h1>
      {state === 'open' ? <p>Anyone can visit it.</p>
        : state === 'sent' ? <p>We look at it first. {OPEN_TIME} You get an email when everyone can visit. There is nothing else you need to do, and you can keep changing it.</p>
        : <>
          <p>{state === 'early' ? 'Visitors can’t come in yet. Publish your Home page first, and then we can open your site.' : 'Visitors can’t come in yet. Happy with it? Press the button. We check your site, open it to everyone, and send you an email.'}</p>
        </>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        {state === 'direct' && <button type="button" className={styles.main} disabled={busy} data-working={busy || undefined} onClick={ask}>{busy ? 'Sending…' : 'Open my site to everyone'}</button>}
        {state === 'manual' && <a className={styles.main} href={mail}>Email us to open it</a>}
        {state === 'early' ? <Link href={EDIT_SITE} className={styles.main}><PencilSimple size={20} aria-hidden="true" /> Edit my site</Link> : <>{look}{edit}</>}
      </div>
      {state === 'sent' && <p className={styles.small}>A question, or no email? Write to <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a>.</p>}
      {(state === 'direct' || state === 'sent') && <p className={styles.small}>We are publiSH, the people who look after your site.</p>}
      {state === 'direct' && <p className={styles.small}>Want to show it to a friend first? Anyone you give the address to can see it.</p>}
      {state === 'manual' && <p className={styles.small}>Or write to {SUPPORT}.</p>}
    </section>
  );
}
