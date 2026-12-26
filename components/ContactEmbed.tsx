'use client';

import { createContext, useCallback, useContext, useState, useSyncExternalStore } from 'react';
import Script from 'next/script';
import { useSite } from '@/components/SiteProvider';
import { helpContactForm } from '@/lib/contact-help';
import StartRequest, { groupStartQuestions } from '@/components/showcase/StartRequest';

/**
 * The shared Left Hand Dev contact form (contact.lefthanddev.com, repo lhd-contact), with this site's
 * entry and extra questions (lib/sites.ts contactForm, contactFields). The questions must match that
 * entry in lhd-contact's src/sites.js: the service checks every answer against its own list, so the
 * page cannot add questions of its own.
 */
export const CONTACT_ORIGIN = process.env.NEXT_PUBLIC_CONTACT_ORIGIN || 'https://contact.lefthanddev.com';

/**
 * Inside publiSH's template demos (components/showcase/DemoSite.tsx) the form is a sample that sends
 * nothing: the sample business is made up. publiSH's own pages, on the same Worker, get the real form.
 */
export const SampleFormContext = createContext(false);

/**
 * The script tag says it failed once, to the form that asked first. Forms opened while it was still loading, or after,
 * have to know it too.
 */
let failed = false;
const waiting = new Set<() => void>();
const onFail = (tell: () => void) => { waiting.add(tell); return () => { waiting.delete(tell); }; };
const scriptFailed = () => { failed = true; waiting.forEach(tell => tell()); };

/** Scoped staging uses sample forms throughout the site, including nested sections. */
export function SampleForms({ active, children }: { active: boolean; children: React.ReactNode }) {
  return active ? <SampleFormContext.Provider value={true}>{children}</SampleFormContext.Provider> : children;
}

export default function ContactEmbed({ message = '', button, values, next }: { message?: string; /** What the button says, when it does something more exact than sending a message. */ button?: string; values?: Record<string, string>; /** One way on after sending (lib/next-stop.ts). */ next?: { label: string; href: string } | null }) {
  const { contactForm, contactFields, contactButton, supportEmail } = useSite();
  const { href: nextHref, label: nextLabel } = next ?? {};
  // Says what to fix beside the box it is about, before anything is sent (lib/contact-help.ts).
  const help = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    // A site with its own CSS stays as it was made: its own button words, set before the form is drawn.
    const form = el.querySelector<HTMLElement>('[data-lhd-contact]');
    if (button && form && document.documentElement.hasAttribute('data-own-css')) {
      if (contactButton) form.dataset.button = contactButton;
      else delete form.dataset.button;
    }
    return helpContactForm(el, nextHref && nextLabel ? { href: nextHref, label: nextLabel } : null);
  }, [button, contactButton, nextHref, nextLabel]);
  // The form comes from another service: when it can't be fetched, say so and give the address instead of an empty box.
  const missing = useSyncExternalStore(onFail, () => failed, () => false);
  if (useContext(SampleFormContext)) return <SampleForm />;
  // A site without its own form yet: the support email, never another site's form.
  if (!contactForm) {
    return (
      <p>
        Write to us at <a href={`mailto:${supportEmail}`}>{supportEmail}</a>.
      </p>
    );
  }
  // A preselected answer must be one of the listed options (e.g. the template a visitor picked).
  const fields = contactFields.map((f) => (values?.[f.name] && f.options?.includes(values[f.name]) ? { ...f, value: values[f.name] } : f));
  const start = contactForm === 'publish';
  const host = (
    <div
      ref={start ? groupStartQuestions : undefined}
      data-lhd-contact=""
      // Its room is kept while the form is on its way; the words take its place when it is not coming.
      style={missing ? { display: 'none' } : undefined}
      data-site={contactForm}
      data-button={button ?? contactButton}
      {...(fields.length ? { 'data-fields': JSON.stringify(fields) } : {})}
      {...(message ? { 'data-message': message } : {})}
    />
  );
  return (
    <>
      {start ? <StartRequest>{host}</StartRequest> : <div ref={help}>{host}</div>}
      <Script src={`${CONTACT_ORIGIN}/embed.js`} strategy="afterInteractive" onError={scriptFailed} />
      {missing && <p role="alert">The message form did not open. Load this page again{supportEmail ? <>, or write to us at <a href={`mailto:${supportEmail}`}>{supportEmail}</a></> : ''}.</p>}
    </>
  );
}

/** The demo's contact form: the same fields a real site gets, and a note instead of sending. */
function SampleForm() {
  const [sent, setSent] = useState(false);
  const field = { display: 'grid', gap: 6, font: 'inherit' } as const;
  const input = { font: 'inherit', padding: '10px 12px', color: 'var(--text)', background: 'var(--bg-raised)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-box)' } as const;
  return (
    <form
      onSubmit={(e) => {
        // Something over the form is not answered yet (components/WantedWay.tsx), and says so.
        if (e.isDefaultPrevented()) return;
        e.preventDefault();
        setSent(true);
      }}
      style={{ display: 'grid', gap: 14, textAlign: 'left' }}
    >
      <label style={field}>Name<input name="name" autoComplete="off" style={input} /></label>
      <label style={field}>Email<input name="email" type="email" autoComplete="off" style={input} /></label>
      <label style={field}>Message<textarea name="message" rows={4} style={input} /></label>
      <div>
        <button type="submit" className="btn">Send message</button>
      </div>
      {sent && <p role="status">This is a sample site, so nothing was sent. On your own site, messages arrive in your inbox.</p>}
    </form>
  );
}
