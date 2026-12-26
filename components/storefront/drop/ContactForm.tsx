'use client';

import { useState } from 'react';
import { CONTACT_LIMITS } from '@/lib/contact-limits';
import styles from './Contact.module.css';

export default function ContactForm() {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    const form = e.currentTarget;
    const data = new FormData(form);
    const payload = Object.fromEntries(['name', 'email', 'message', 'website'].map((k) => [k, String(data.get(k) ?? '')]));

    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!json.success) {
        setError(json.error ?? 'Something went wrong. Please try again.');
      } else {
        setSent(true);
        form.reset();
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (sent) {
    return (
      <p role="status" className={styles.success}>
        Thanks — your message is on its way. We&apos;ll get back to you soon.
      </p>
    );
  }

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      <div>
        <label htmlFor="contact-name" className="form-label">Name</label>
        <input id="contact-name" type="text" name="name" required maxLength={CONTACT_LIMITS.name} autoComplete="name" className="form-input" />
      </div>

      <div>
        <label htmlFor="contact-email" className="form-label">Email</label>
        <input id="contact-email" type="email" name="email" required maxLength={CONTACT_LIMITS.email} autoComplete="email" className="form-input" />
      </div>

      <div>
        <label htmlFor="contact-message" className="form-label">Message</label>
        <textarea id="contact-message" name="message" rows={6} required maxLength={CONTACT_LIMITS.message} className="form-input form-textarea--resize-y" />
      </div>

      <input name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className={styles.trap} />

      {error && <p role="alert" className="form-error">{error}</p>}

      <button type="submit" className={`btn ${styles.submit}`} disabled={submitting}>
        {submitting ? 'Sending…' : 'Send Message'}
      </button>
    </form>
  );
}
