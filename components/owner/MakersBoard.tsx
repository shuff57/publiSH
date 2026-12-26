// The owner board's Makers tab (publiSH's /admin/makers, lib/market.ts): every maker the daily pull found and every
// free link card (lib/market-cards.ts, labelled "Card" with its maker's email), waiting ones first, with Approve and Hide. Nothing shows on /makers until it is approved here. Plain forms, no client
// script; the board's own look (OwnerAdmin.module.css): one card per maker.
import Link from 'next/link';
import type { OwnerSession } from '@/lib/publish-owner';
import type { BoardMaker as Maker } from '@/lib/market';
import { craftOf, makerPath } from '@/lib/market-crafts';
import { CARD_PHOTO_PATH } from '@/lib/market-cards-shared';
import { Frame } from './OwnerAdmin';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';

const STATE: Record<string, { label: string; tone?: 'ok' | 'warn' | 'alert' }> = {
  pending: { label: 'Waiting for you', tone: 'warn' },
  listed: { label: '✓ Listed', tone: 'ok' },
  owner: { label: 'Hidden by you' },
  site: { label: 'Off: the shop stopped listing' },
};
const stateOf = (m: Maker) => (m.status === 'hidden' ? STATE[m.hiddenBy ?? 'owner'] : STATE[m.status]);

/** How many of a card's piece photos the board shows. */
const THUMBS_MAX = 8;

/**
 * A free card's piece photos, small, with their names, so the owner can see "a real photo of the real piece" before
 * pressing Approve. They load from publiSH's own /makers/photo, which shows the signed-in owner any photo a saved card
 * uses, whatever its status (only those paths show). Each opens full size in a new tab. Hosted shops are unchanged:
 * their photos live on their own sites.
 */
function Thumbs({ m }: { m: Maker }) {
  const pieces = m.pieces.filter((p) => p.photo.startsWith(CARD_PHOTO_PATH)).slice(0, THUMBS_MAX);
  if (!pieces.length) return null;
  return (
    <ul aria-label={`${m.name}: piece photos`} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
      {pieces.map((p, i) => (
        <li key={i} style={{ width: 76, minWidth: 0 }}>
          <a href={p.photo} target="_blank" rel="noreferrer" title={`${p.name}: open the photo full size`} style={{ display: 'block' }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a small private thumbnail, served only to the signed-in owner, never cached */}
            <img
              src={p.photo}
              alt={p.name}
              width={76}
              height={76}
              loading="lazy"
              decoding="async"
              style={{ display: 'block', width: 76, height: 76, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)' }}
            />
          </a>
          <span className={styles.address} style={{ display: 'block', marginTop: 4, fontSize: '0.75rem', lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p.name}>
            {p.name}
          </span>
        </li>
      ))}
    </ul>
  );
}

const DID = { approve: 'Approved. It shows on the makers market now.', hide: 'Hidden. It is off the makers market now, and stays off until you approve it again, whatever the shop or card maker changes.' };

function Card({ m, did }: { m: Maker; did?: 'approve' | 'hide' }) {
  const s = stateOf(m);
  const canApprove = m.status !== 'listed' && !(m.status === 'hidden' && m.hiddenBy === 'site' && m.approvedAt);
  return (
    <li id={`maker-${m.id}`} className={styles.site} data-tone={s.tone} style={{ scrollMarginTop: 80 }}>
      <div className={styles.siteHead}>
        <div className={styles.siteId}>
          <span className={styles.siteName}>
            {m.name}
            {m.kind === 'card' && <span className={styles.stage} style={{ marginLeft: 8 }}>Card</span>}
          </span>
          <a className={styles.address} href={m.shopUrl} target="_blank" rel="noreferrer">{m.shopUrl.replace(/^https:\/\//, '')} ↗</a>
        </div>
        <span className={styles.stage} data-tone={s.tone}>{s.label}</span>
      </div>
      {did && <p className={styles.note} data-kind="ok" role="status">✓ {DID[did]}</p>}
      <p className={styles.address}>
        {craftOf(m.craft)?.label ?? m.craft}
        {m.town && ` · ${m.town}`} · {m.pieces.length} {m.pieces.length === 1 ? 'piece' : 'pieces'}
        {m.refreshedAt && ` · read ${m.refreshedAt.slice(0, 10)}`}
      </p>
      {m.kind === 'card' && m.ownerEmail && (
        <p className={styles.address}>
          Free card · <a href={`mailto:${m.ownerEmail}`}>{m.ownerEmail}</a>
        </p>
      )}
      {m.kind === 'card' && <Thumbs m={m} />}
      {m.blurb && <p style={{ margin: 0 }}>{m.blurb}</p>}
      <p style={{ margin: 0 }}>
        <b>How it’s made:</b> {m.toolsNote || <span className={styles.address}>Nothing written yet.</span>}
      </p>
      {m.status === 'hidden' && m.hiddenBy === 'site' && (
        <p className={styles.quiet}>
          The shop turned its listing off, or didn’t answer the last daily read. It comes back {m.approvedAt ? 'by itself' : 'to you to approve'} when it answers with its card again.
        </p>
      )}
      <div className={styles.actions}>
        {m.status === 'listed' ? (
          <a href={makerPath(m.slug)} target="_blank" rel="noreferrer" className={styles.quietAction}>See its page ↗</a>
        ) : (
          <span />
        )}
        <span style={{ display: 'flex', gap: 8 }}>
          {canApprove && (
            <form method="post" action="/api/publish/owner/makers">
              <input type="hidden" name="id" value={m.id} />
              <input type="hidden" name="action" value="approve" />
              <button type="submit" className={ui.primary} data-busy="Approving…">Approve</button>
            </form>
          )}
          {!(m.status === 'hidden' && m.hiddenBy === 'owner') && (
            <form method="post" action="/api/publish/owner/makers">
              <input type="hidden" name="id" value={m.id} />
              <input type="hidden" name="action" value="hide" />
              <button type="submit" className={ui.secondary} data-busy="Hiding…">Hide</button>
            </form>
          )}
        </span>
      </div>
    </li>
  );
}

export default function MakersBoard({ owner, makers, did, id, error, scoped = false }: { owner: OwnerSession; makers: Maker[] | null; did?: 'approve' | 'hide'; id?: number; error?: boolean; scoped?: boolean }) {
  const waiting = makers?.filter((m) => m.status === 'pending').length ?? 0;
  return (
    <Frame owner={owner}>
      <div className={`${ui.head} ${styles.pageHead}`}>
        <h1 className={ui.title}>Makers</h1>
        <p className={ui.sub}>
          Shops and free cards that asked to be on the makers market. Nothing shows until you approve it. <Link href="/admin" className={styles.quietAction}>← Hosted sites</Link>{' '}
          {!scoped && <><a href="/makers" target="_blank" rel="noreferrer" className={styles.quietAction}>Open /makers ↗</a>{' '}
          <Link href="/admin/collab" className={styles.quietAction}>Collab board →</Link></>}
        </p>
      </div>
      {error && <p className={styles.note} data-kind="alert" role="alert">That couldn’t be saved just now, and nothing changed. Try again.</p>}
      {scoped ? <p role="status">Test scope is on. Copied maker cards are hidden.</p> : makers === null ? (
        <p className={styles.note} data-kind="warn">The makers list couldn’t be read. Its tables come with migration 0089.</p>
      ) : makers.length === 0 ? (
        <div className={ui.empty}>
          <p>No shop has asked to be listed yet.</p>
          <p className={ui.help}>A client ticks “List my shop” on their Admin → Settings. publiSH reads every hosted site once a day, and the shop shows here. A free card shows here as soon as its maker sends it from /makers/new.</p>
        </div>
      ) : (
        <section aria-labelledby="makers-all" className={styles.group}>
          <h2 id="makers-all" className={styles.groupTitle}>
            Makers <span className={styles.groupCount}>{makers.length}</span>
            {waiting > 0 && <span className={styles.address}>· {waiting} waiting</span>}
          </h2>
          <ul className={styles.list}>
            {makers.map((m) => (
              <Card key={m.id} m={m} did={id === m.id ? did : undefined} />
            ))}
          </ul>
        </section>
      )}
    </Frame>
  );
}
