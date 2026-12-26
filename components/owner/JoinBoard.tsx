'use client';

// The owner's side of the invite-only intake, on publiSH's /admin (lib/join.ts): make an invite link, read
// the requests people sent, approve one (you pick the template; the platform picks the site key) and copy
// the command that builds the site. Nothing here runs the command: a Worker cannot, and a token that could
// create Workers does not belong on the public site. An invite link is shown once, here, and never goes in
// an address.
import { useState } from 'react';
import CopyButton from './CopyButton';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './JoinBoard.module.css';

export interface BoardRequest {
  id: number;
  createdOn: string;
  status: 'new' | 'approved' | 'declined' | 'built';
  name: string;
  email: string;
  kindLabel: string;
  kind: string;
  offer: string;
  toneLabel: string;
  city: string;
  hours: string;
  domain: string;
  siteKey: string | null;
  template: string;
  /** For an approved request: the ready-to-paste command (no client text on the command line; see lib/join-request.ts). */
  command: string | null;
}

export interface TemplateGroup {
  key: string;
  label: string;
  options: { key: string; label: string }[];
}

const STATUS: Record<BoardRequest['status'], string> = { new: 'New', approved: 'Approved', declined: 'Declined', built: 'Built' };

async function call(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; link?: string; expiresAt?: string }> {
  try {
    const res = await fetch('/api/publish/owner/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return (await res.json()) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: 'Could not reach the server.' };
  }
}

export default function JoinBoard({ requests, groups, openInvites }: { requests: BoardRequest[]; groups: TemplateGroup[]; openInvites: number }) {
  const [note, setNote] = useState('');
  const [made, setMade] = useState<{ link: string; expiresAt: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<Record<number, string>>({});

  async function invite() {
    setBusy(true);
    setError('');
    const r = await call({ action: 'invite', note });
    setBusy(false);
    if (!r.ok || !r.link) return setError(r.error || 'Could not make an invite.');
    // No reload here: the link is shown once, and a reload would lose it.
    setMade({ link: r.link, expiresAt: r.expiresAt ?? '' });
    setNote('');
  }

  async function act(id: number, action: 'approve' | 'decline' | 'built', template?: string) {
    setBusy(true);
    setError('');
    const r = await call({ action, id, template });
    setBusy(false);
    if (!r.ok) return setError(r.error || 'That did not work.');
    window.location.reload();
  }

  return (
    <section aria-labelledby="join-title" className={styles.board}>
      <h2 id="join-title" className={styles.title}>Invites and requests</h2>
      <p className={ui.help}>
        An invite link works once and for 14 days. It opens the intake form on this site. Requests are deleted 90 days after they are made.
        {openInvites > 0 ? ` ${openInvites} invite${openInvites === 1 ? ' is' : 's are'} out and unused.` : ''}
      </p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.card}>
        <div className={ui.field}>
          <label htmlFor="join-note" className={ui.label}>Who is it for? (a note for you, up to 80 characters)</label>
          <input id="join-note" className={ui.input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} placeholder="Hanna’s bakery" />
        </div>
        <div>
          <button type="button" className={ui.primary} onClick={invite} disabled={busy}>Make an invite link</button>
        </div>
        {made && (
          <div className={styles.made} role="status">
            <p>Invite link made. It is shown only here, once{made.expiresAt ? `, and works until ${made.expiresAt} UTC` : ''}:</p>
            <input id="invite-link" className={ui.input} readOnly value={made.link} aria-label="Invite link" />
            <CopyButton text={made.link} targetId="invite-link" className={ui.secondary}>Copy link</CopyButton>
          </div>
        )}
      </div>

      {requests.length === 0 && <p className={ui.help}>No requests yet.</p>}
      <ul className={styles.list}>
        {requests.map((r) => (
          <li key={r.id} className={styles.card}>
            <div className={styles.head}>
              <span className={ui.rowName}>{r.status === 'built' ? `Request ${r.id}` : r.name}</span>
              <span className={styles.pill} data-status={r.status}>{STATUS[r.status]} · {r.createdOn}</span>
            </div>
            {r.status !== 'built' && (
              <p className={ui.help}>
                {r.email} · {r.kindLabel}{r.toneLabel ? ` · ${r.toneLabel}` : ''}{r.city ? ` · ${r.city}` : ''}
                <br />{r.offer}
                {r.hours && (<><br />Hours: {r.hours.replace(/\n/g, ' / ')}</>)}
                {r.domain && (<><br />Owns {r.domain}</>)}
              </p>
            )}
            {r.status === 'new' && (
              <div className={styles.fields}>
                <div className={ui.field}>
                  <label htmlFor={`pick-${r.id}`} className={ui.label}>Template</label>
                  <select id={`pick-${r.id}`} className={ui.select} value={pick[r.id] ?? ''} onChange={(e) => setPick({ ...pick, [r.id]: e.target.value })}>
                    <option value="" disabled>Pick one</option>
                    {[...groups].sort((a, b) => Number(b.key === r.kind) - Number(a.key === r.kind)).map((g) => (
                      <optgroup key={g.key} label={g.label}>
                        {g.options.map((o) => (
                          <option key={o.key} value={o.key}>{o.label}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
                <button type="button" className={ui.primary} disabled={busy || !pick[r.id]} onClick={() => act(r.id, 'approve', pick[r.id])}>Approve</button>
                <button type="button" className={ui.secondary} disabled={busy} onClick={() => act(r.id, 'decline')}>Decline</button>
              </div>
            )}
            {r.status === 'approved' && r.command && (
              <>
                <p className={ui.help}>
                  Site key <strong>{r.siteKey}</strong>, template <strong>{r.template}</strong>. Run this in the publiSH folder, after <code>npx opennextjs-cloudflare build</code>. Set <code>PUBLISH_PREVIEW_PASSWORD_MASTER_FILE</code> to the path of this board’s private password-master file. The command passes the client’s answers in a file.
                </p>
                <textarea id={`cmd-${r.id}`} className={`${ui.textarea} ${styles.command}`} readOnly rows={4} value={r.command} aria-label={`Command for ${r.name}`} />
                <div className={styles.fields}>
                  <CopyButton text={r.command} targetId={`cmd-${r.id}`} className={ui.secondary}>Copy command</CopyButton>
                  <button type="button" className={ui.secondary} disabled={busy} onClick={() => act(r.id, 'approve', r.template)} title="Use this if the command refused the key because it is taken">Pick a new key</button>
                  <button type="button" className={ui.secondary} disabled={busy} onClick={() => act(r.id, 'built')}>Mark built (adds the site to the board; removes their answers from here)</button>
                  <button type="button" className={ui.secondary} disabled={busy} onClick={() => act(r.id, 'decline')}>Decline</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
