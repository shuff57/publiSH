'use client';

import { useState } from 'react';
import { ShareFat } from '@phosphor-icons/react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

interface ChannelView {
  id: string;
  name: string;
  network: string;
  supported: boolean;
}

/** haSHtag's own address, to check and schedule a draft (lib/hashtag.ts HASHTAG_ORIGIN). */
const HASHTAG = 'https://hashtag.lefthanddev.com';

type Status = { tone: 'error' | 'ok' | 'info'; text: string } | null;

/**
 * "Post this" (lib/hashtag.ts): makes a DRAFT in the client's haSHtag workspace for a piece, a class or a page, with its
 * photo, the owner's caption (or one Ask AI suggests) and its address tagged for the monthly report. Only shown where the
 * server said it may be (lib/post-this.ts postThisKey). It never schedules or posts: the draft waits in haSHtag.
 */
export default function PostThis({ kind, item: id, title, aiOn }: { kind: 'piece' | 'class' | 'page'; item: string; title: string; aiOn: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [channels, setChannels] = useState<ChannelView[] | null>(null);
  const [target, setTarget] = useState<{ url: string; photo: boolean } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [caption, setCaption] = useState('');
  const [msg, setMsg] = useState<Status>(null);
  const [done, setDone] = useState<{ count: number; photo: string } | null>(null);
  const base = `pt-${kind}-${id}`;

  async function load() {
    setOpen(true);
    if (channels) return;
    setBusy(true);
    setMsg({ tone: 'info', text: 'Asking haSHtag for your channels…' });
    const res = await fetch(`/api/admin/post-this?kind=${kind}&ref=${encodeURIComponent(id)}`);
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { channels: ChannelView[]; target: { url: string; photo: boolean } } };
    setBusy(false);
    if (res.ok && json.success && json.data) {
      setChannels(json.data.channels);
      setTarget(json.data.target);
      setMsg(null);
    } else setMsg({ tone: 'error', text: json.error || 'Could not reach haSHtag.' });
  }

  async function suggest() {
    setBusy(true);
    setMsg({ tone: 'info', text: 'Writing a caption…' });
    const res = await fetch('/api/admin/post-this/caption', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, ref: id }) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { caption: string } };
    setBusy(false);
    if (res.ok && json.success && json.data) {
      setCaption(json.data.caption);
      setMsg({ tone: 'ok', text: 'Suggested. Change it however you like.' });
    } else setMsg({ tone: 'error', text: json.error || 'Could not suggest a caption.' });
  }

  async function makeDraft() {
    setBusy(true);
    setMsg({ tone: 'info', text: 'Making the draft in haSHtag…' });
    const res = await fetch('/api/admin/post-this', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, ref: id, caption, channels: [...picked] }) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { drafts: string[]; photo: string } };
    setBusy(false);
    if (res.ok && json.success && json.data) {
      setDone({ count: json.data.drafts.length, photo: json.data.photo });
      setMsg(null);
    } else setMsg({ tone: 'error', text: json.error || 'Could not make the draft. Nothing was posted.' });
  }

  if (!open) {
    return (
      <button type="button" className={ui.secondary} onClick={load}>
        <ShareFat size={16} aria-hidden="true" /> Post this
      </button>
    );
  }

  const usable = channels?.filter((c) => c.supported) ?? [];
  return (
    <section className={ui.section} aria-labelledby={`${base}-title`}>
      <h2 id={`${base}-title`} className={ui.sectionTitle}>Post “{title}”</h2>
      <p className={ui.sectionHelp}>
        Makes a draft in your haSHtag. Nothing is posted until you schedule it there. Each post links to this page, tagged so
        your monthly report counts the visits{target?.photo ? ', with its photo' : ''}.
      </p>
      {done ? (
        <p className={ui.help} role="status">
          {done.count === 1 ? 'The draft is' : `${done.count} drafts are`} in haSHtag
          {done.photo === 'too_big' ? ' (without the photo: it was too large to send)' : done.photo === 'unprocessed' ? ' (without the photo: it could not be prepared here, so add it in haSHtag)' : ''}. Open{' '}
          <a href={HASHTAG} target="_blank" rel="noopener noreferrer">haSHtag</a> to check {done.count === 1 ? 'it' : 'them'} and choose when{' '}
          {done.count === 1 ? 'it goes' : 'they go'} out.
        </p>
      ) : (
        <>
          {channels && channels.length === 0 && (
            <p className={ui.help}>
              No channels are connected in haSHtag yet. Connect one there (<a href={HASHTAG} target="_blank" rel="noopener noreferrer">haSHtag</a>), then try again.
            </p>
          )}
          {channels && channels.length > 0 && (
            <fieldset className={ui.field} style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className={ui.label}>Channels</legend>
              {channels.map((c) => (
                <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, color: c.supported ? undefined : 'var(--text-muted)' }}>
                  <input
                    type="checkbox"
                    disabled={!c.supported || busy}
                    checked={picked.has(c.id)}
                    onChange={(e) =>
                      setPicked((s) => {
                        const next = new Set(s);
                        if (e.target.checked) next.add(c.id);
                        else next.delete(c.id);
                        return next;
                      })
                    }
                  />
                  <span>
                    {c.name} <span className={ui.optional}>{c.network}{c.supported ? '' : ': not from here yet, post it in haSHtag'}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {usable.length > 0 && (
            <div className={ui.field}>
              <label htmlFor={`${base}-caption`} className={ui.label}>Caption <span className={ui.optional}>you can change it in haSHtag too</span></label>
              <textarea id={`${base}-caption`} className={`${ui.input} ${ui.textarea}`} maxLength={2000} rows={4} value={caption} onChange={(e) => setCaption(e.target.value)} />
              {aiOn && (
                <div>
                  <button type="button" className={ui.ghost} onClick={suggest} disabled={busy}>Suggest a caption (1 AI credit)</button>
                </div>
              )}
            </div>
          )}
        </>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
        <button type="button" className={ui.ghost} onClick={() => setOpen(false)}>Close</button>
        {!done && usable.length > 0 && (
          <button type="button" className={ui.primary} disabled={busy || picked.size === 0} onClick={makeDraft}>Make a draft in haSHtag</button>
        )}
      </div>
    </section>
  );
}
