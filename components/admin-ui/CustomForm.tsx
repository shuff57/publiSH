'use client';

import Tasks from './Tasks';
import { validateListing } from '@/lib/catalog-validate';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Copy, ArrowSquareOut } from '@phosphor-icons/react';
import PhotoPicker from './PhotoPicker';
import type { ListingStatus } from '@/lib/private-listings';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './CustomForm.module.css';

export interface CustomFormValue {
  id: number;
  token: string;
  name: string;
  story: string;
  price: number;
  images: string[];
  forNote: string;
  expiresOn: string | null;
  status: ListingStatus;
}

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Admin → Custom: a private listing the maker sends to one customer as a secret link. */
export default function CustomForm({ listing, defaultDays, origin = '' }: { listing?: CustomFormValue; defaultDays: number; origin?: string }) {
  const router = useRouter();
  const [task, setTask] = useState(0);
  const editing = Boolean(listing);
  const [name, setName] = useState(listing?.name ?? '');
  const [forNote, setForNote] = useState(listing?.forNote ?? '');
  const [story, setStory] = useState(listing?.story ?? '');
  const [price, setPrice] = useState(listing ? String(listing.price) : '');
  const [images, setImages] = useState<string[]>(listing?.images ?? []);
  const [expires, setExpires] = useState(listing ? (listing.expiresOn ?? '') : inDays(defaultDays));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const url = listing ? `${origin}/p/${listing.token}` : '';

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (e.currentTarget.querySelector('[data-uploading]')) {
      setMsg({ tone: 'error', text: 'Your photo is uploading. Wait for it to finish, then save again.' });
      return;
    }
    const body = { name, forNote, story, price, images, expiresOn: expires || null };
    const check = validateListing(body);
    if (!check.ok) {
      const field = check.error.startsWith('Price')
        ? 'cf-price'
        : check.error.startsWith('Title')
          ? 'cf-name'
          : check.error.startsWith('Description')
            ? 'cf-story'
            : check.error.startsWith('Who')
              ? 'cf-for'
              : 'cf-exp';
      setTask(/photo/i.test(check.error) ? 1 : field === 'cf-for' || field === 'cf-exp' ? 2 : 0);
      setMsg({ tone: 'error', text: check.error });
      requestAnimationFrame(() => document.getElementById(field)?.focus());
      return;
    }
    setSaving(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch(editing ? `/api/admin/custom/${listing!.id}` : '/api/admin/custom', {
      method: editing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (!res) {
      setSaving(false);
      setMsg({ tone: 'error', text: 'Could not connect. Try saving again.' });
      return;
    }
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { id: number } };
    setSaving(false);
    if (!res.ok || !json.success) {
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
      return;
    }
    if (!editing && json.data) {
      router.push(`/admin/custom/${json.data.id}`);
      return;
    }
    setMsg({ tone: 'ok', text: 'Saved.' });
    router.refresh();
  }

  async function remove() {
    if (!listing || !window.confirm(`Delete "${listing.name}"? Its link stops working. Orders already paid are kept.`)) return;
    setSaving(true);
    const res = await fetch(`/api/admin/custom/${listing.id}`, { method: 'DELETE' }).catch(() => null);
    if (res?.ok) {
      router.push('/admin/custom');
      router.refresh();
    } else {
      setSaving(false);
      setMsg({ tone: 'error', text: 'Could not delete it.' });
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setMsg({ tone: 'error', text: 'Copy failed. Press and hold the link to copy it.' });
    }
  }

  return (
    <form className={ui.form} onSubmit={save} onChange={() => setMsg(null)} noValidate>
      <div>
        <Link href="/admin/custom" className={ui.back}>
          <ArrowLeft size={14} aria-hidden="true" /> Custom
        </Link>
        <h1 className={ui.title}>{editing ? listing!.name : 'New private listing'}</h1>
        <p className={ui.sub}>A piece only one customer can see. Send them the link; they pay through the normal cart.</p>
      </div>

      {listing && (
        <section className={`${ui.section} ${styles.linkCard}`} data-status={listing.status} aria-labelledby="cf-link">
          <h2 id="cf-link" className={ui.sectionTitle}>
            {listing.status === 'paid' ? 'Paid' : listing.status === 'expired' ? 'Link expired' : 'Link to send'}
          </h2>
          {listing.status === 'open' && (
            <>
              <p className={styles.url} translate="no">
                {url}
              </p>
              <div className={styles.linkActions}>
                <button type="button" className={ui.primary} onClick={copy}>
                  <Copy size={15} aria-hidden="true" /> {copied ? 'Copied' : 'Copy link'}
                </button>
                <a href={`/p/${listing.token}`} target="_blank" rel="noopener" className={ui.secondary}>
                  <ArrowSquareOut size={15} aria-hidden="true" /> Open
                </a>
              </div>
              <p className={ui.help}>Anyone with this link can buy it, once. Paste it into your reply to the customer.</p>
            </>
          )}
          {listing.status === 'paid' && <p className={ui.help}>The customer paid. You&rsquo;ll find the order under Orders.</p>}
          {listing.status === 'expired' && <p className={ui.help}>Set a later expiry date below and save to open the link again.</p>}
        </section>
      )}

      <Tasks active={task} onChange={setTask} label="Private listing" names={['Details', 'Photos', 'Buyer']}>
        <section className={ui.section} aria-labelledby="cf-what">
          <h2 id="cf-what" className={ui.sectionTitle}>
            The print
          </h2>
          <div className={ui.field}>
            <label htmlFor="cf-name" className={ui.label}>
              Title
            </label>
            <input
              id="cf-name"
              className={ui.input}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder="Custom lattice vase, teal"
            />
          </div>
          <div className={ui.field}>
            <label htmlFor="cf-price" className={ui.label}>
              Price
            </label>
            <div className={ui.money}>
              <input id="cf-price" className={ui.input} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
            </div>
            <p className={ui.help}>Shipping or pickup is added at checkout, as for any piece.</p>
          </div>
          <div className={ui.field}>
            <label htmlFor="cf-story" className={ui.label}>
              Description <span className={ui.optional}>optional</span>
            </label>
            <textarea
              id="cf-story"
              className={ui.textarea}
              value={story}
              onChange={(e) => setStory(e.target.value)}
              maxLength={2000}
              placeholder="What you agreed: size, color, timing…"
            />
          </div>
        </section>
        <section className={ui.section}>
          <div className={ui.field}>
            <span className={ui.label}>
              Photos <span className={ui.optional}>optional</span>
            </span>
            <PhotoPicker value={images} onChange={setImages} folder={`custom-${name || 'print'}`} />
          </div>
        </section>

        <section className={ui.section} aria-labelledby="cf-who">
          <h2 id="cf-who" className={ui.sectionTitle}>
            Who and how long
          </h2>
          <div className={ui.field}>
            <label htmlFor="cf-for" className={ui.label}>
              For <span className={ui.optional}>only you see this</span>
            </label>
            <input
              id="cf-for"
              className={ui.input}
              value={forNote}
              onChange={(e) => setForNote(e.target.value)}
              maxLength={200}
              placeholder="Avery, avery@example.com"
              autoComplete="off"
            />
          </div>
          <div className={ui.field}>
            <label htmlFor="cf-exp" className={ui.label}>
              Link works until
            </label>
            <input id="cf-exp" className={ui.input} type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
            <p className={ui.help}>
              {expires ? 'After this day the link says the quote has expired.' : 'No end date: the link works until it is paid or deleted.'}
            </p>
            {expires && (
              <div>
                <button type="button" className={ui.ghost} onClick={() => setExpires('')}>
                  No end date
                </button>
              </div>
            )}
          </div>
        </section>
      </Tasks>
      {editing && (
        <details className={ui.disclosure}>
          <summary>Remove this listing</summary>
          <button type="button" className={ui.danger} onClick={remove} disabled={saving}>
            Delete
          </button>
        </details>
      )}
      <div className={ui.saveBar}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">
          {msg?.text}
        </span>
        <button type="submit" className={ui.primary} disabled={saving}>
          {editing ? 'Save changes' : 'Create link'}
        </button>
      </div>
    </form>
  );
}
