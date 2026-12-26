'use client';

// Publish in the page editor: one question, then what happened. The page itself is the preview, so nothing else stands in
// the way. Everything an owner must know before visitors see a change is said here: what goes with it, what is missing.
import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle, WarningCircle } from '@phosphor-icons/react';
import type { PageCheck } from '@/lib/builder/types';
import { startLook } from '@/lib/owner-look';
import { OPEN_TIME } from '@/lib/open-time';
import { useAskToOpen } from '@/components/admin-ui/useAskToOpen';
import { SUPPORT } from '@/lib/support';
import css from './DesignerPanels.module.css';

export interface PublishDialogProps {
  open: boolean;
  close: () => void;
  pageName: string;
  /** The page has something visitors do not see yet. */
  changed: boolean;
  /** Never published, and nothing changed: it goes out as it is. */
  asItIs?: boolean;
  /** It carries new colors and letters for the whole site. */
  look: boolean;
  /** What happens to the logo at the top of every page. */
  logo?: 'new' | 'gone';
  /** Publish everything but the new colors (Home only, when both changed). */
  publishWithoutLook?: () => void;
  publish: () => void;
  busy: boolean;
  /** Why it could not be published. */
  error?: string;
  /** Set once it is published. */
  done?: { note: string; href: string | null } | null;
  /** The site is closed to visitors for now. */
  offline?: boolean;
  /** Not open to everyone yet: there are no visitors to speak of. */
  notPublic?: boolean;
  /** Nobody has asked for the site to be opened yet: the same press does that too. The page that says more. */
  openHref?: string;
  /** Said before publishing on such a site: what comes after it. */
  openNote?: string;
  /** What comes after it is the usual: three short lines say it, in the order of the box once it is sent. */
  openSteps?: boolean;
  /** The request has gone. */
  onAsked?: () => void;
  /** publiSH's sample: nothing leaves this tab. */
  sample?: boolean;
  warnings: PageCheck[];
  fix: (c: PageCheck) => void;
  /** No section shows right now. */
  empty: boolean;
  scheduled?: string;
  /** Shared sections with changes of their own. */
  sharedWaiting?: string;
  policy: boolean;
}

export default function PublishDialog(p: PublishDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (p.open && !d.open) d.showModal();
    if (!p.open && d.open) d.close();
  }, [p.open]);
  const finished = !!p.done;
  const open = useAskToOpen(p.onAsked);
  // An answer that came after the box was closed says nothing about the next Publish.
  const { reset } = open;
  useEffect(() => { if (p.open && !finished) reset(); }, [p.open, finished, reset]);
  // One press for the one thing they want: the page is published, then the site is asked to be opened. Opening waits for the
  // page to be there.
  const [opening, setOpening] = useState(false);
  const asked = useRef(false);
  const { ask } = open;
  useEffect(() => {
    if (!opening || !finished || asked.current) return;
    asked.current = true;
    void ask();
  }, [opening, finished, ask]);
  const press = (withOpening: boolean) => {
    asked.current = false;
    setOpening(withOpening);
    p.publish();
  };
  /** Publishing is not all they want yet: the site itself is still closed, and nobody was asked to open it. */
  const together = !!p.openHref && !p.sample && !p.offline;
  const sending = finished && !open.sent && !open.error && (opening || open.busy);
  // The answer takes the question's place: say it, and keep the keyboard in the box.
  useEffect(() => {
    if (p.open && (finished || open.sent)) title.current?.focus();
  }, [p.open, finished, open.sent, open.error]);

  /** What this Publish changes on the whole site, not only on this page. */
  const everyPage = [p.look && 'your new colors', p.logo === 'new' && 'your new logo', p.logo === 'gone' && 'your business name instead of a logo'].filter(Boolean).join(' and ');
  const heading = open.sent ? 'Well done!'
    : p.done
      ? p.sample ? 'Done! Your sample is updated' : p.offline ? 'Saved for when you open' : sending ? 'One moment…' : p.notPublic ? 'Your changes are on your site' : 'Published! Your site is up to date'
      : p.changed
        ? p.offline ? 'Update your page?' : together ? 'Open your site to everyone?' : p.asItIs ? 'Publish this page?' : 'Publish your changes?'
        : p.offline ? 'Nothing new to update' : together ? 'Open your site to everyone?' : 'This page is up to date';
  const answered = finished || open.sent;
  return (
    <dialog ref={ref} className={css.publish} aria-labelledby="publish-title" data-publish-dialog=""
      onCancel={(e) => { if (p.busy || sending) e.preventDefault(); }} onClose={() => { open.reset(); setOpening(false); p.close(); }}>
      <div className={css.publishHead}>
        {answered && !sending && <CheckCircle size={44} weight="fill" className={css.tick} aria-hidden="true" />}
        <h2 id="publish-title" ref={title} tabIndex={-1} role={answered ? 'status' : undefined}>{heading}</h2>
      </div>
      {answered ? (
        <>
          {open.sent && <p>Your part is done. {OPEN_TIME} Until then, people can’t see your site.</p>}
          {open.sent && (
            <ol className={css.stages}>
              <li data-done=""><span aria-hidden="true"><Check size={16} weight="bold" /></span> Your page is ready</li>
              <li><span aria-hidden="true">2</span> We check your site, then open it to everyone</li>
              <li><span aria-hidden="true">3</span> We email you when it is open</li>
            </ol>
          )}
          {!open.sent && <p>{sending ? 'Your page is on your site. We are asking for your site to be opened.'
            : open.error ? 'But your site is not open yet.' : p.done?.note}</p>}
          {open.sent && <p className={css.small}>A question, or no email? Write to us: <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a>.</p>}
          {open.error && <p role="alert" className={css.error}>{open.error} <a href={p.openHref}>Other ways to ask</a></p>}
          {together && !open.sent && !open.unsure && <button type="button" className={`${css.main} ${css.open}`} disabled={sending || open.busy} data-working={(sending || open.busy) || undefined} onClick={() => void open.ask()}>{sending ? 'Sending…' : open.error ? 'Try again' : 'Open my site to everyone'}</button>}
          <div className={css.dialogActions}>
            {p.done?.href && <a className={together && !open.sent ? css.second : css.main} href={p.done.href} onClick={() => startLook({ href: window.location.pathname, to: 'editing' })}>See my site</a>}
            <button type="button" className={p.done?.href || (together && !open.sent) ? css.second : css.main} disabled={sending} onClick={p.close}>Keep editing</button>
          </div>
        </>
      ) : !p.changed ? (
        <>
          <p>{p.sharedWaiting ?? (together ? `All your changes are on your site, but visitors can’t come in yet. ${p.openNote ?? ''}` : 'You have no new changes. Change something, then come back here.')}</p>
          {open.error && <p role="alert" className={css.error}>{open.error} <a href={p.openHref}>Other ways to ask</a></p>}
          <div className={css.dialogActions}>
            {together && !open.unsure && <button type="button" className={css.main} disabled={open.busy} data-working={open.busy || undefined} onClick={() => void open.ask()}>{open.busy ? 'Sending…' : open.error ? 'Try again' : 'Open my site to everyone'}</button>}
            <button type="button" className={together ? css.second : css.main} onClick={p.close}>Keep editing</button>
          </div>
        </>
      ) : (
        <>
          {p.openSteps && together ? (
            <ol className={css.stages}>
              <li><span aria-hidden="true">1</span> <div>{p.asItIs ? `Your ${p.pageName} page goes on your site` : 'Your changes go on your site'}{everyPage && <>, and {everyPage} on <strong>every page</strong></>}</div></li>
              <li><span aria-hidden="true">2</span> We check your site, then open it to everyone</li>
              <li><span aria-hidden="true">3</span> We email you when it is open</li>
            </ol>
          ) : <p>{p.sample ? 'This changes only the sample in this tab.' : p.offline ? 'Your site is closed to visitors for now. They see this page when you open it.' : p.notPublic ? `${p.asItIs ? `Your ${p.pageName} page goes on your site as it is now.` : 'Your changes go on your site.'} ${p.openNote ?? ''}` : `Everyone who visits your site will see the new ${p.pageName} page.`}</p>}
          {everyPage && !(p.openSteps && together) && <p>{everyPage[0].toUpperCase() + everyPage.slice(1)} show{p.logo && !p.look ? 's' : ''} on <strong>every page</strong>.</p>}
          {p.policy && !p.sample && <p>Your privacy page gets matching wording too.</p>}
          {p.scheduled && <p>You also set a version to go out on {p.scheduled}. It will replace this one then.</p>}
          {p.sharedWaiting && <p>{p.sharedWaiting}</p>}
          {(p.empty || p.warnings.length > 0) && (
            <div className={css.warn}>
              <strong><WarningCircle size={20} weight="fill" aria-hidden="true" /> {p.empty || p.warnings.length === 1 ? 'One thing to look at first' : `${p.warnings.length} things to look at first`}</strong>
              {p.empty ? <p>The page is empty. Visitors would see a blank page.</p> : (
                <ul>{p.warnings.map((c) => (
                  <li key={c.id}><span>{c.text}</span>
                    {(c.section || c.fix) && <button type="button" onClick={() => p.fix(c)}>{c.fix && !c.section ? c.fix.label : 'Show me'}</button>}
                  </li>
                ))}</ul>
              )}
            </div>
          )}
          {p.error && <p role="alert" className={css.error}><strong>It didn’t go through.</strong> {p.error} Your changes are safe here.</p>}
          <div className={css.dialogActions}>
            <button type="button" className={css.main} disabled={p.busy} data-working={p.busy || undefined} onClick={() => press(together)}>
              {p.busy ? (p.offline ? 'Updating…' : 'Publishing…') : p.error ? 'Try again' : p.offline ? 'Update page' : p.warnings.length || p.empty ? (together ? 'Publish and open anyway' : 'Publish anyway') : together ? 'Yes, open my site' : 'Yes, publish'}
            </button>
            <button type="button" className={css.second} disabled={p.busy} onClick={p.close}>Keep editing</button>
          </div>
          {together && <button type="button" className={css.quiet} disabled={p.busy} onClick={() => press(false)}>Put it on my site, but don’t open it yet</button>}
          {p.look && p.publishWithoutLook && (
            <button type="button" className={css.quiet} disabled={p.busy} onClick={() => { setOpening(false); p.publishWithoutLook?.(); }}>Leave the colors as they were. Publish the rest.</button>
          )}
        </>
      )}
    </dialog>
  );
}
