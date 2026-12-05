'use client';

import { createContext, useContext, useState } from 'react';
import Script from 'next/script';
import { useSite } from '@/components/SiteProvider';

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

export default function ContactEmbed({ message = '', values }: { message?: string; values?: Record<string, string> }) {
  const { contactForm, contactFields, contactButton, supportEmail } = useSite();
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
  return (
    <>
      <div
        data-lhd-contact=""
        data-site={contactForm}
        data-button={contactButton}
        {...(fields.length ? { 'data-fields': JSON.stringify(fields) } : {})}
        {...(message ? { 'data-message': message } : {})}
      />
      <Script src={`${CONTACT_ORIGIN}/embed.js`} strategy="afterInteractive" />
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
