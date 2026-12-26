'use client';

import { Picker } from './Tasks';
import Choices from '@/components/admin-ui/Choices';
import { useEffect, useId, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash } from '@phosphor-icons/react';
import type { Block } from '@/lib/campaign-blocks';
import type { Automatic, Campaign, CardOption } from '@/lib/campaigns';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from '@/app/(admin)/admin/email/email.module.css';
import PhotoPicker from './PhotoPicker';

type Editing = { id: number | null; status: Campaign['status']; subject: string; preheader: string; blocks: Block[]; campaign: Campaign | null; kind: Campaign['kind']; audience: string | null };
/** A choice for "Who gets it": a ready-made group or a tag (lib/contact-groups.ts); '' is the whole list. */
export type AudienceOption = { value: string; label: string };
type Tone = 'ok' | 'error' | '';

const ADD: { type: Block['type']; label: string }[] = [
  { type: 'heading', label: 'Heading' },
  { type: 'text', label: 'Text' },
  { type: 'photo', label: 'Photo' },
  { type: 'button', label: 'Button' },
  { type: 'product', label: 'Piece card' },
  { type: 'class', label: 'Class card' },
];

const blank = (type: Block['type']): Block => {
  switch (type) {
    case 'heading':
    case 'text':
      return { type, text: '' };
    case 'photo':
      return { type, src: '', alt: '' };
    case 'button':
      return { type, label: '', href: '' };
    default:
      return { type, slug: '' };
  }
};

const STATUS: Record<Campaign['status'], string> = { draft: 'Draft', scheduled: 'Scheduled', sending: 'Sending', sent: 'Sent', failed: 'Stopped' };
const EVERY: Record<Campaign['repeat'], string> = { none: '', week: 'every week', month: 'every month' };
/** A stored UTC time on the site's clock: "Sat, Jan 9, 10:00 AM". */
const onSiteClock = (s: string | null, tz: string) => {
  if (!s) return '';
  const d = new Date(`${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime())
    ? ''
    : new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
};
const heldWords = (n: number) => (n === 1 ? '1 person' : `${n.toLocaleString('en-US')} people`);
/** One line about where a campaign is: scheduled for when, how far it has got, or why it stopped. */
function whereItIs(c: Campaign, tz: string): string {
  switch (c.status) {
    case 'scheduled':
      return `Goes ${onSiteClock(c.sendAt, tz)}${c.repeat !== 'none' ? `, then ${EVERY[c.repeat]}` : ''}${c.failNote ? `. ${c.failNote}` : ''}`;
    case 'sending':
      if (c.held) return `Waiting for you: ${heldWords(c.waiting)} not sent yet`;
      return c.progress && c.progress.total ? `Sending: ${c.progress.done} of ${c.progress.total}` : 'Starting to send…';
    case 'sent':
      // A note from the run (nobody in the group, or the rest dropped after sending was off for two days) follows.
      return `Sent to ${c.counts.sent} · bounced ${c.counts.bounced} · left ${c.counts.left}${c.unconfirmed ? ` · ${c.unconfirmed} couldn’t be confirmed sent` : ''}${c.failNote ? ` · ${c.failNote}` : ''}`;
    case 'failed':
      return c.failNote ?? 'Sending stopped.';
    default:
      // A one-off that came due while sending was off and was too late to send says so.
      return c.failNote ? `Draft · ${c.failNote}` : `Draft · ${when(c.updatedAt)}`;
  }
}
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(2027, 0, 1, h)));
const when = (s: string) => {
  const d = new Date(s.replace(' ', 'T') + (s.includes('T') || s.endsWith('Z') ? '' : 'Z'));
  return Number.isNaN(d.getTime())
    ? ''
    : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
};

async function call<T>(url: string, method: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; data?: T; error?: string };
    return res.ok && json.success ? { ok: true, data: json.data as T } : { ok: false, error: json.error || 'Something went wrong. Please try again.' };
  } catch {
    return { ok: false, error: 'You seem to be offline. Please try again.' };
  }
}

/**
 * Admin → Email's drafts (lib/campaigns.ts). The email is made on the server from checked blocks and shown in a
 * sandboxed frame (no scripts, its own origin); nothing typed here is ever put into this page as HTML.
 */
const AUTO_HELP: Record<Automatic['kind'], string> = {
  welcome: 'Goes to each person once, the hour after they confirm their sign-up.',
  order_thanks: 'Goes to the buyer, once per order, if they are on your list.',
  class_followup: 'Goes to everyone who booked, the day after a class (after a course’s last date), if they are on your list.',
};
const DAYS = Array.from({ length: 14 }, (_, i) => i + 1);
const AUTO_LABEL_UI: Record<Automatic['kind'], string> = { welcome: 'Welcome', order_thanks: 'Thank you for your order', class_followup: 'After a class' };

export default function EmailCampaigns({
  initial,
  automatics: initialAutos = [],
  locked,
  products,
  classes,
  timeZone,
  audiences = [],
}: {
  initial: Campaign[];
  automatics?: Automatic[];
  locked: boolean;
  products: CardOption[];
  classes: CardOption[];
  timeZone: string;
  audiences?: AudienceOption[];
}) {
  const uid = useId();
  const [campaigns, setCampaigns] = useState(initial);
  const [autos, setAutos] = useState(initialAutos);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'' | 'save' | 'preview' | 'test' | 'delete' | 'schedule'>('');
  const [plan, setPlan] = useState<{ day: string; hour: number; repeat: Campaign['repeat'] }>({ day: '', hour: 9, repeat: 'none' });
  const [status, setStatus] = useState<{ tone: Tone; text: string }>({ tone: '', text: '' });
  /** The result of Send the rest / Drop them, shown beside the held emails whatever else is on the page. */
  const [heldStatus, setHeldStatus] = useState<{ tone: Tone; text: string }>({ tone: '', text: '' });
  const [preview, setPreview] = useState('');
  /** How many people an audience reaches now (on the list, and in the group at all), or why it can't be counted; `for` is which. */
  const [counted, setCounted] = useState<{ for: string | null; n: { onList: number; inGroup: number } | { error: string } } | null>(null);
  const audience = editing?.kind === 'campaign' ? editing.audience : null;
  const editingOpen = !!editing;
  // A count for another audience (or none yet) shows as "Counting…".
  const reach = counted && counted.for === audience ? counted.n : null;

  useEffect(() => {
    if (!editingOpen) return;
    let live = true;
    void call<{ onList: number; inGroup: number }>(`/api/admin/email/audience${audience ? `?audience=${encodeURIComponent(audience)}` : ''}`, 'GET').then((r) => {
      if (live) setCounted({ for: audience, n: r.ok ? r.data : { error: r.error } });
    });
    return () => {
      live = false;
    };
  }, [audience, editingOpen]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const change = (patch: Partial<Editing>) => {
    setEditing((e) => (e ? { ...e, ...patch } : e));
    setDirty(true);
  };
  const setBlock = (i: number, b: Block) => editing && change({ blocks: editing.blocks.map((x, j) => (j === i ? b : x)) });
  const move = (i: number, by: number) => {
    if (!editing) return;
    const next = [...editing.blocks];
    const [b] = next.splice(i, 1);
    next.splice(i + by, 0, b);
    change({ blocks: next });
  };

  async function refresh() {
    const r = await call<{ campaigns: Campaign[] }>('/api/admin/email/campaigns', 'GET');
    if (r.ok) setCampaigns(r.data.campaigns);
  }

  function open(c: Campaign | null) {
    setEditing(
      c
        ? { id: c.id, status: c.status, subject: c.subject, preheader: c.preheader, blocks: c.blocks, campaign: c, kind: c.kind, audience: c.audience ?? null }
        : { id: null, status: 'draft', subject: '', preheader: '', blocks: [blank('heading'), blank('text')], campaign: null, kind: 'campaign', audience: null }
    );
    setDirty(false);
    setPreview('');
    setStatus({ tone: '', text: '' });
  }

  async function openAuto(a: Automatic) {
    const r = await call<Campaign>(`/api/admin/email/campaigns/${a.id}`, 'GET');
    if (r.ok) open(r.data);
    else setStatus({ tone: 'error', text: r.error });
  }

  async function saveAuto(a: Automatic, patch: { on?: boolean; days?: number }) {
    const next = { ...a, ...patch };
    const r = await call('/api/admin/email/automatic', 'PUT', { kind: a.kind, on: next.on, days: next.days });
    if (!r.ok) return setStatus({ tone: 'error', text: r.error });
    setAutos((list) => list.map((x) => (x.kind === a.kind ? next : x)));
  }

  function close() {
    if (dirty && !window.confirm('Leave without saving your changes?')) return;
    setEditing(null);
    setDirty(false);
    void refresh();
  }

  const draft = () => editing && { subject: editing.subject, preheader: editing.preheader, blocks: editing.blocks, audience: editing.kind === 'campaign' ? editing.audience : null };
  /** Who it goes to, in words: "everyone on your list" or "the people on your list in Repeat buyers". */
  const whoWords = () => {
    const a = editing?.audience ? audiences.find((o) => o.value === editing.audience) : null;
    return a ? `the people on your list in “${a.label}”` : 'everyone on your list';
  };

  async function save(): Promise<number | null> {
    if (!editing) return null;
    setBusy('save');
    setStatus({ tone: '', text: 'Saving…' });
    const r =
      editing.id === null
        ? await call<{ id: number }>('/api/admin/email/campaigns', 'POST', draft())
        : await call<{ id: number }>(`/api/admin/email/campaigns/${editing.id}`, 'PUT', draft());
    setBusy('');
    if (!r.ok) {
      setStatus({ tone: 'error', text: r.error });
      return null;
    }
    setEditing((e) => (e ? { ...e, id: r.data.id } : e));
    setDirty(false);
    setStatus({ tone: 'ok', text: 'Draft saved.' });
    return r.data.id;
  }

  async function showPreview() {
    setBusy('preview');
    const r = await call<{ html: string }>('/api/admin/email/preview', 'POST', draft());
    setBusy('');
    if (!r.ok) return setStatus({ tone: 'error', text: r.error });
    setPreview(r.data.html);
    setStatus({ tone: '', text: '' });
  }

  async function sendTest() {
    const id = dirty || editing?.id == null ? await save() : editing.id;
    if (!id) return;
    setBusy('test');
    setStatus({ tone: '', text: 'Sending a test…' });
    const r = await call<{ sentTo: string }>(`/api/admin/email/campaigns/${id}/test`, 'POST', {});
    setBusy('');
    setStatus(r.ok ? { tone: 'ok', text: `Test sent to ${r.data.sentTo}.` } : { tone: 'error', text: r.error });
  }

  /** Send now (the next hourly run) or at a day and hour on the site's clock, after saving any changes. */
  async function schedule(now: boolean) {
    if (!now && !plan.day) return setStatus({ tone: 'error', text: 'Choose a day first.' });
    const id = dirty || editing?.id == null ? await save() : editing.id;
    if (!id) return;
    const n = reach && 'onList' in reach ? ` (${reach.onList} now)` : '';
    const what = now
      ? `Send this email to ${whoWords()}${n} when it starts sending (within the hour)? It goes out a little at a time; people who join after that won’t get it.`
      : `Schedule this email? It goes to ${whoWords()} when it starts sending.`;
    if (!window.confirm(what)) return;
    setBusy('schedule');
    const body = now ? { when: 'now' } : { when: 'later', local: `${plan.day}T${String(plan.hour).padStart(2, '0')}:00`, repeat: plan.repeat };
    const r = await call<{ sendAt: string }>(`/api/admin/email/campaigns/${id}/schedule`, 'POST', body);
    setBusy('');
    if (!r.ok) return setStatus({ tone: 'error', text: r.error });
    setEditing(null);
    setDirty(false);
    void refresh();
  }

  /** A scheduled email back to a draft (only before it starts sending). */
  async function callBack() {
    if (!editing?.id || !window.confirm('Call this email back to a draft? It won’t go out until you schedule it again.')) return;
    setBusy('schedule');
    const r = await call(`/api/admin/email/campaigns/${editing.id}/schedule`, 'DELETE');
    setBusy('');
    if (!r.ok) return setStatus({ tone: 'error', text: r.error });
    setEditing(null);
    void refresh();
  }

  /** A held campaign (lib/campaign-stall.ts): the client sends the rest, or drops them. */
  async function chooseHeld(c: Campaign, choice: 'send' | 'drop') {
    const who = heldWords(c.waiting);
    const ask =
      choice === 'send'
        ? `Send “${c.subject}” to the ${who} it hasn’t reached yet? It goes out as soon as sending is possible, a little at a time.`
        : `Don’t send “${c.subject}” to the ${who} it hasn’t reached yet? This can’t be undone.`;
    if (!window.confirm(ask)) return;
    setBusy('schedule');
    const r = await call(`/api/admin/email/campaigns/${c.id}/held`, 'POST', { choice });
    setBusy('');
    if (!r.ok) return setHeldStatus({ tone: 'error', text: r.error });
    setHeldStatus({ tone: 'ok', text: choice === 'send' ? `The rest of “${c.subject}” will go out as soon as sending is possible.` : `The rest of “${c.subject}” won’t be sent.` });
    void refresh();
  }

  async function remove() {
    if (!editing?.id || !window.confirm('Delete this draft? This can’t be undone.')) return;
    setBusy('delete');
    const r = await call(`/api/admin/email/campaigns/${editing.id}`, 'DELETE');
    setBusy('');
    if (!r.ok) return setStatus({ tone: 'error', text: r.error });
    setEditing(null);
    setDirty(false);
    void refresh();
  }

  if (!editing) {
    return (
      <>
      {autos.length > 0 && (
        <section className={`${ui.section} ${styles.narrow}`} aria-labelledby={`${uid}-auto`}>
          <h2 id={`${uid}-auto`} className={ui.sectionTitle}>Automatic emails</h2>
          <p className={ui.help}>Each is off until you switch it on{locked ? ', and nothing goes until sending is set up (see above)' : ''}. Switching one on never sends for anything before that moment.</p>
          <ul className={ui.rows}>
            {autos.map((a) => (
              <li key={a.kind} className={ui.row}>
                <span className={ui.rowText}>
                  <span className={ui.rowName}>{AUTO_LABEL_UI[a.kind]}</span>
                  <span className={ui.rowMeta}>{AUTO_HELP[a.kind]} {a.sent ? `Sent ${a.sent}.` : ''}</span>
                </span>
                <span className={styles.autoControls}>
                  {a.kind === 'order_thanks' && (
                    <label className={styles.inline}>
                      <span className={ui.label}>Days after</span>
                      <select className={ui.input} value={a.days} onChange={(e) => void saveAuto(a, { days: Number(e.target.value) })}>
                        {DAYS.map((d) => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button type="button" className={a.on ? ui.primary : ui.secondary} aria-pressed={a.on} onClick={() => void saveAuto(a, { on: !a.on })}>
                    {a.on ? 'On' : 'Off'}
                  </button>
                  <button type="button" className={ui.secondary} onClick={() => void openAuto(a)}>Edit</button>
                </span>
              </li>
            ))}
          </ul>
          <p className={ui.saveStatus} data-tone={status.tone || undefined} role="status" aria-live="polite">{status.text}</p>
        </section>
      )}
      <section className={`${ui.section} ${styles.narrow}`} aria-labelledby={`${uid}-list`}>
        <div className={styles.listHead}>
          <h2 id={`${uid}-list`} className={ui.sectionTitle}>
            Emails
          </h2>
          <button type="button" className={ui.primary} onClick={() => open(null)}>
            <Plus size={14} aria-hidden="true" /> New email
          </button>
        </div>
        {campaigns
          .filter((c) => c.held)
          .map((c) => (
            <div key={`held-${c.id}`} className={styles.locks} role="group" aria-label={`${c.subject}: waiting for your choice`}>
              <p style={{ margin: 0 }}>
                <strong>{heldWords(c.waiting)} still waiting from “{c.subject}”.</strong> Sending couldn’t go on for more than two days, so it stopped before them. Send it to them now, or leave them out.
              </p>
              <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                <button type="button" className={ui.secondary} disabled={busy !== ''} onClick={() => void chooseHeld(c, 'send')}>Send the rest</button>
                <button type="button" className={ui.ghost} disabled={busy !== ''} onClick={() => void chooseHeld(c, 'drop')}>Drop them</button>
              </div>
            </div>
          ))}
        {(heldStatus.text || campaigns.some((c) => c.held)) && (
          <p className={ui.saveStatus} data-tone={heldStatus.tone || undefined} role="status" aria-live="polite">{heldStatus.text}</p>
        )}
        {campaigns.length === 0 ? (
          <p className={ui.help}>No emails yet. Start one, and save it as a draft.</p>
        ) : (
          <Choices as="ul" noun="emails" className={ui.rows} labels={campaigns.map((c) => c.subject || 'No subject yet')}>
            {campaigns.map((c) => (
              <li key={c.id} className={ui.row}>
                <span className={ui.rowText}>
                  <span className={`${ui.rowName} ${styles.subject}`}>{c.subject || 'No subject yet'}</span>
                  <span className={ui.rowMeta}>
                    {c.status === 'scheduled' || c.status === 'failed' ? `${STATUS[c.status]} · ` : ''}
                    {whereItIs(c, timeZone)}
                  </span>
                </span>
                <button type="button" className={`${ui.secondary} ${styles.rowButton}`} onClick={() => open(c)}>
                  {c.status === 'draft' ? 'Edit' : 'View'}
                </button>
              </li>
            ))}
          </Choices>
        )}
      </section>
      </>
    );
  }

  // Only a draft can change; anything else is shown as it was.
  const readOnly = editing.status !== 'draft';
  const field = (name: string) => `${uid}-${name}`;

  return (
    <div className={styles.workspace}>
      <form
        className={ui.section}
        aria-labelledby={field('title')}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        noValidate
      >
        <div className={styles.listHead}>
          <h2 id={field('title')} className={ui.sectionTitle}>{editing.kind !== 'campaign' ? 'Automatic email' : editing.id === null ? 'New email' : readOnly ? 'Email' : 'Edit draft'}</h2>
          <button type="button" className={ui.ghost} onClick={close}>Back to emails</button>
        </div>
        <fieldset className={styles.fields} disabled={readOnly}>
          <div className={ui.field}>
            <label htmlFor={field('subject')} className={ui.label}>
              Subject
            </label>
            <input
              id={field('subject')}
              name="subject"
              className={ui.input}
              value={editing.subject}
              maxLength={150}
              autoComplete="off"
              placeholder="New on the menu this week…"
              onChange={(e) => change({ subject: e.target.value })}
            />
          </div>
          <div className={ui.field}>
            <label htmlFor={field('pre')} className={ui.label}>
              Preview text <span className={ui.optional}>(optional)</span>
            </label>
            <input
              id={field('pre')}
              name="preheader"
              className={ui.input}
              value={editing.preheader}
              maxLength={150}
              autoComplete="off"
              placeholder="The line mail apps show after the subject…"
              onChange={(e) => change({ preheader: e.target.value })}
            />
          </div>
          {editing.kind === 'campaign' && (
            <div className={ui.field}>
              <label htmlFor={field('who')} className={ui.label}>Who gets it</label>
              <select id={field('who')} name="audience" className={ui.select} value={editing.audience ?? ''} aria-describedby={field('whoHelp')} onChange={(e) => change({ audience: e.target.value || null })}>
                <option value="">Everyone on your email list</option>
                {audiences.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
                {editing.audience && !audiences.some((o) => o.value === editing.audience) && <option value={editing.audience}>A deleted tag (choose again)</option>}
              </select>
              <p id={field('whoHelp')} className={ui.help} aria-live="polite">
                {reach === null
                  ? 'Counting…'
                  : 'error' in reach
                    ? reach.error
                    : editing.audience
                      ? `${reach.onList} ${reach.onList === 1 ? 'person' : 'people'} on your email list (of ${reach.inGroup} in it). Only people who joined your email list get it.`
                      : `${reach.onList} ${reach.onList === 1 ? 'person' : 'people'} on your email list.`}
              </p>
            </div>
          )}
        </fieldset>
        <Choices as="ol" noun="blocks" className={styles.blocks} followAdds>
          {editing.blocks.map((b, i) => (
            <li key={i} className={styles.block}>
              <fieldset className={styles.fields} disabled={readOnly}>
                <div className={styles.blockHead}>
                  <span id={field(`b${i}-kind`)} className={styles.blockKind}>
                    {ADD.find((a) => a.type === b.type)?.label}
                  </span>
                  <button type="button" className={ui.iconBtn} aria-label={`Move block ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={ui.iconBtn}
                    aria-label={`Move block ${i + 1} down`}
                    disabled={i === editing.blocks.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={ui.iconBtn}
                    aria-label={`Remove block ${i + 1}`}
                    onClick={() => change({ blocks: editing.blocks.filter((_, j) => j !== i) })}
                  >
                    <Trash size={16} aria-hidden="true" />
                  </button>
                </div>
                <BlockFields id={field(`b${i}`)} block={b} onChange={(nb) => setBlock(i, nb)} products={products} classes={classes} />
              </fieldset>
            </li>
          ))}
        </Choices>
        {!readOnly && (
          <Choices className={styles.add} noun="block types">
            {ADD.map((a) => (
              <button
                key={a.type}
                type="button"
                className={ui.secondary}
                disabled={editing.blocks.length >= 40}
                onClick={() => change({ blocks: [...editing.blocks, blank(a.type)] })}
              >
                <Plus size={12} aria-hidden="true" /> {a.label}
              </button>
            ))}
          </Choices>
        )}
        <div className={styles.actions}>
          {!readOnly && (
            <button type="submit" className={ui.primary} disabled={busy !== ''}>
              {busy === 'save' ? 'Saving…' : 'Save draft'}
            </button>
          )}
          <button type="button" className={ui.secondary} disabled={busy !== ''} onClick={() => void showPreview()}>
            {busy === 'preview' ? 'Making preview…' : 'Preview'}
          </button>
          {!readOnly && (
            <button
              type="button"
              className={ui.secondary}
              disabled={busy !== '' || locked}
              aria-describedby={locked ? field('lockedHelp') : undefined}
              onClick={() => void sendTest()}
            >
              {busy === 'test' ? 'Sending…' : 'Send test to me'}
            </button>
          )}
        </div>
        {locked && !readOnly && (
          <p id={field('lockedHelp')} className={ui.help}>
            The test send and sending open when every line above is sorted.
          </p>
        )}
        {editing.kind !== 'campaign' && <p className={ui.help}>This email goes by itself while it is switched on. Changes apply to the next ones it sends.</p>}
        {!readOnly && editing.id !== null && editing.kind === 'campaign' && (
          <details className={ui.disclosure}>
            <summary>Send or schedule</summary>
            <fieldset className={styles.sendBox} disabled={locked || busy !== ''} aria-describedby={locked ? field('lockedHelp') : undefined}>
              <legend className={ui.label}>Send to your list</legend>
              <div className={styles.sendRow}>
                <button type="button" className={ui.primary} onClick={() => void schedule(true)}>
                  {busy === 'schedule' ? 'Scheduling…' : 'Send now'}
                </button>
                <span className={ui.help}>or on a day and hour (times are {timeZone.replace(/_/g, ' ')}):</span>
              </div>
              <div className={styles.sendRow}>
                <label className={styles.inline}>
                  <span className={ui.label}>Day</span>
                  <input type="date" className={ui.input} value={plan.day} onChange={(e) => setPlan((p) => ({ ...p, day: e.target.value }))} />
                </label>
                <Picker
                  disabled={locked || busy !== ''}
                  label="Hour"
                  value={String(plan.hour)}
                  options={HOURS.map((h) => ({ value: String(h), label: hourLabel(h) }))}
                  onChange={(hour) => setPlan((p) => ({ ...p, hour: Number(hour) }))}
                />
                <label className={styles.inline}>
                  <span className={ui.label}>Repeat</span>
                  <select
                    className={ui.input}
                    value={plan.repeat}
                    onChange={(e) => setPlan((p) => ({ ...p, repeat: e.target.value as Campaign['repeat'] }))}
                  >
                    <option value="none">Once</option>
                    <option value="week">Every week</option>
                    <option value="month">Every month</option>
                  </select>
                </label>
                <button type="button" className={ui.secondary} onClick={() => void schedule(false)}>
                  Schedule
                </button>
              </div>
              <p className={ui.help}>
                It goes out a little at a time each hour, so mail apps learn to trust your server. A repeating email goes again with the same words each
                time until you call it back.
              </p>
            </fieldset>
          </details>
        )}
        {!readOnly && editing.id !== null && editing.kind === 'campaign' && (
          <details className={ui.disclosure}>
            <summary>Remove this draft</summary>
            <button type="button" className={ui.danger} disabled={busy !== ''} onClick={() => void remove()}>
              Delete draft
            </button>
          </details>
        )}
        {readOnly && editing.campaign && (
          <div className={styles.sendRow}>
            <p className={ui.help}>{whereItIs(editing.campaign, timeZone)}</p>
            {editing.status === 'scheduled' && (
              <button type="button" className={ui.secondary} disabled={busy !== ''} onClick={() => void callBack()}>
                Call back to draft
              </button>
            )}
          </div>
        )}
        <p className={ui.saveStatus} data-tone={status.tone || undefined} role="status" aria-live="polite">
          {status.text}
        </p>
      </form>
      <section className={styles.previewPane} aria-labelledby={field('pv')}>
        <h2 id={field('pv')} className={styles.previewTitle}>
          Preview
        </h2>
        {preview ? (
          // The email from the server, in a frame with no scripts and its own (empty) origin.
          <iframe title="Email preview" className={styles.frame} sandbox="" srcDoc={preview} />
        ) : (
          <p className={ui.help}>Press Preview to see the email as it will look, with your latest changes.</p>
        )}
      </section>
    </div>
  );
}

function BlockFields({
  id,
  block,
  onChange,
  products,
  classes,
}: {
  id: string;
  block: Block;
  onChange: (b: Block) => void;
  products: CardOption[];
  classes: CardOption[];
}) {
  switch (block.type) {
    case 'heading':
      // Named by the block's own title above it ("Heading"), so the words aren't labelled twice.
      return (
        <div className={ui.field}>
          <input
            id={id}
            aria-labelledby={`${id}-kind`}
            className={ui.input}
            value={block.text}
            maxLength={120}
            autoComplete="off"
            onChange={(e) => onChange({ ...block, text: e.target.value })}
          />
        </div>
      );
    case 'text':
      return (
        <div className={ui.field}>
          <textarea
            id={id}
            aria-labelledby={`${id}-kind`}
            aria-describedby={`${id}-help`}
            className={ui.textarea}
            rows={5}
            value={block.text}
            maxLength={3000}
            onChange={(e) => onChange({ ...block, text: e.target.value })}
          />
          <p id={`${id}-help`} className={ui.help}>
            Plain words. A blank line starts a new paragraph.
          </p>
        </div>
      );
    case 'photo':
      return (
        <div className={ui.field}>
          <span className={ui.label}>Photo</span>
          <PhotoPicker value={block.src ? [block.src] : []} onChange={(urls) => onChange({ ...block, src: urls[0] ?? '' })} folder="email" single />
          <label htmlFor={`${id}-alt`} className={ui.label}>
            Describe the photo <span className={ui.optional}>(for people who can’t see it)</span>
          </label>
          <input
            id={`${id}-alt`}
            className={ui.input}
            value={block.alt}
            maxLength={200}
            autoComplete="off"
            onChange={(e) => onChange({ ...block, alt: e.target.value })}
          />
        </div>
      );
    case 'button':
      return (
        <div className={`${ui.two} ${ui.stackPhone}`}>
          <div className={ui.field}>
            <label htmlFor={`${id}-label`} className={ui.label}>
              Button words
            </label>
            <input
              id={`${id}-label`}
              className={ui.input}
              value={block.label}
              maxLength={40}
              autoComplete="off"
              placeholder="See the menu…"
              onChange={(e) => onChange({ ...block, label: e.target.value })}
            />
          </div>
          <div className={ui.field}>
            <label htmlFor={`${id}-href`} className={ui.label}>
              Goes to
            </label>
            <input
              id={`${id}-href`}
              className={ui.input}
              value={block.href}
              maxLength={500}
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              inputMode="url"
              placeholder="/menus or https://…"
              onChange={(e) => onChange({ ...block, href: e.target.value })}
            />
          </div>
        </div>
      );
    case 'product':
    case 'class': {
      const options = block.type === 'product' ? products : classes;
      const what = block.type === 'product' ? 'piece' : 'class';
      return (
        <div className={ui.field}>
          {options.length === 0 ? (
            <p className={ui.help}>There’s no {what} on the site to show yet.</p>
          ) : (
            <Picker
              label={'Which ' + what}
              value={block.slug}
              onChange={(slug) => onChange({ ...block, slug })}
              options={[{ value: '', label: 'Choose a ' + what }, ...options.map((o) => ({ value: o.slug, label: o.name }))]}
            />
          )}
        </div>
      );
    }
  }
}
