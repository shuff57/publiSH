// The makers' collab board (app/makers/collab, lib/collab.ts), in the makers directory's look. Server components and
// plain forms; the only script is the photo field's resize (CollabPhotoInput). Photos come from publiSH itself,
// through the gated route, never from a public link.
import Link from 'next/link';
import { CRAFTS, craftOf, makerPath, type CraftSlug } from '@/lib/market-crafts';
import { LIMITS, type Access, type Post } from '@/lib/collab';
import { BOARD_SIGN_IN } from '@/lib/collab-wiring';
import CollabPhotoInput from './CollabPhotoInput';
import mk from './Makers.module.css';
import styles from './Collab.module.css';

export const BOARD = '/makers/collab';
export const postHref = (id: number) => `${BOARD}/p/${id}`;
const photoSrc = (id: number) => `/api/makers/collab/photo/${id}`;

const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
};

/** What the board says after a form comes back. */
export const DID: Record<string, string> = {
  posted: 'Posted. It’s on the board now.',
  saved: 'Saved.',
  closed: 'Closed. It no longer takes replies, and it’s deleted 90 days from now.',
  reopened: 'Open again. It takes replies now.',
  deleted: 'Deleted.',
  reported: 'Thanks. That post is hidden until publiSH looks at it.',
  already: 'You’ve already reported that post.',
  sent: 'Sent. They have your email now, so any answer comes straight to you.',
};
export const ERROR: Record<string, string> = {
  title: 'Give your idea a title.',
  crafts: 'Pick at least one craft you’re looking for.',
  rate: `You can post ${LIMITS.postsPerDay} ideas a day. Try again tomorrow.`,
  photo_big: 'That photo is over 5 MB. Pick a smaller one.',
  photo_type: 'That file isn’t a JPEG, PNG or WebP photo.',
  photo_off: 'Photos can’t be added yet. Post it without one.',
  gone: 'That post isn’t on the board any more.',
  own: 'That’s your own post.',
  closed: 'That post is closed, so it doesn’t take replies.',
  empty: 'Write a few words first.',
  rate_pair: 'You’ve already answered this idea today.',
  rate_maker: 'You’ve sent today’s replies. Try again tomorrow.',
  rate_post: 'This idea has had a lot of replies today. Try again tomorrow.',
  rate_report: 'You’ve reported a few posts today. If something needs us sooner, write to us from the address you sign in with.',
  no_address: 'That reply couldn’t be sent. Nothing went out.',
  failed: 'That didn’t go through, and nothing changed. Try again.',
  unsure: 'It may not have gone through. You can try again tomorrow.',
};

export function Notes({ did, error }: { did?: string; error?: string }) {
  const ok = did ? DID[did] : undefined;
  const bad = error ? ERROR[error] ?? ERROR.failed : undefined;
  return (
    <>
      {ok && <p className={styles.note} role="status">✓ {ok}</p>}
      {bad && <p className={styles.note} data-kind="alert" role="alert">{bad}</p>}
    </>
  );
}

export function BoardHead() {
  return (
    <header className={mk.head}>
      <p className={mk.eyebrow}>
        <Link href="/makers">Makers market</Link>
      </p>
      <h1 className={mk.title}>Collab board</h1>
      <p className={mk.lead}>
        Looking for a woodworker to make bases for your candles? Post it here. Makers in the directory can answer you by email.
      </p>
    </header>
  );
}

/** Everyone who can't use the board sees this, and nothing about any post. */
export function Gate({ access }: { access: Exclude<Access, { state: 'in' }> }) {
  if (access.state === 'blocked') {
    return (
      <section className={styles.gate} aria-labelledby="gate-title">
        <h2 id="gate-title">The board is closed to you</h2>
        <p>publiSH has stopped your shop from posting and answering here. Your listing in the directory is unchanged.</p>
        <p>If you think this is a mistake, write to us from the address you sign in with.</p>
      </section>
    );
  }
  if (access.state === 'not_approved') {
    return (
      <section className={styles.gate} aria-labelledby="gate-title">
        <h2 id="gate-title">Not open to you yet</h2>
        <p>The board is for makers listed in the directory. You’ll be able to use the board once your shop is approved.</p>
        <Link href="/makers" className="btn-outline">See the directory</Link>
      </section>
    );
  }
  return (
    <section className={styles.gate} aria-labelledby="gate-title">
      <h2 id="gate-title">For makers in the directory</h2>
      <p>The board is only for makers listed here. Sign in with the email your shop or your free card uses, and we’ll send you a link.</p>
      <Link href={BOARD_SIGN_IN} className="btn">Sign in with email</Link>
      <p className={styles.hint}>Not listed yet? <Link href="/makers/about">How listing works</Link>.</p>
    </section>
  );
}

export function CraftFilter({ current }: { current?: CraftSlug }) {
  return (
    <nav aria-label="Filter by craft">
      <ul className={mk.chips}>
        <li>
          <Link href={BOARD} aria-current={!current ? 'page' : undefined}>All</Link>
        </li>
        {CRAFTS.map((c) => (
          <li key={c.slug}>
            <Link href={`${BOARD}?craft=${c.slug}`} aria-current={current === c.slug ? 'page' : undefined}>{c.label}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Tags({ crafts }: { crafts: CraftSlug[] }) {
  return (
    <ul className={styles.tags} aria-label="Crafts wanted">
      {crafts.map((c) => (
        <li key={c}>{craftOf(c)?.label ?? c}</li>
      ))}
    </ul>
  );
}

function PostState({ p }: { p: Post }) {
  if (p.reportedAt) return <span className={styles.state} data-tone="warn">Hidden: reported</span>;
  if (p.status === 'closed') return <span className={styles.state}>Closed</span>;
  return null;
}

export function PostList({ posts, mine, empty }: { posts: Post[]; mine?: boolean; empty: string }) {
  if (!posts.length) {
    return (
      <div className={styles.empty}>
        <p>{empty}</p>
      </div>
    );
  }
  return (
    <ul className={styles.posts}>
      {posts.map((p) => (
        <li key={p.id} className={styles.post}>
          <div className={styles.postText}>
            <h3 className={styles.postTitle}>
              <Link href={postHref(p.id)}>{p.title}</Link>
            </h3>
            <p className={styles.meta}>
              {mine ? 'You' : p.makerName} · {day(p.createdAt)} {mine && <PostState p={p} />}
            </p>
            {p.body && <p className={styles.snippet}>{p.body}</p>}
            <Tags crafts={p.crafts} />
          </div>
          {p.hasPhoto && (
            <div className={styles.thumb}>
              {/* eslint-disable-next-line @next/next/no-img-element -- served by the board's own gated route */}
              <img src={photoSrc(p.id)} alt="" width={96} height={96} loading="lazy" decoding="async" />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The new-post form, and the edit form on a post (`post` given). */
export function PostForm({ post, photos }: { post?: Post; photos: boolean }) {
  const idp = post ? `edit-${post.id}` : 'new';
  return (
    <form method="post" action="/api/makers/collab" encType="multipart/form-data" className={styles.panel} id={post ? 'edit' : 'new'} style={post ? { border: 0, padding: 0, background: 'none' } : undefined}>
      {!post && <h2>Post an idea</h2>}
      <input type="hidden" name="action" value={post ? 'edit' : 'post'} />
      {post && <input type="hidden" name="id" value={post.id} />}
      <div className={styles.field}>
        <label htmlFor={`${idp}-title`}>What would you like to make?</label>
        <input id={`${idp}-title`} name="title" type="text" required maxLength={LIMITS.title} defaultValue={post?.title} placeholder="Wooden bases for my candles" />
      </div>
      <div className={styles.field}>
        <label htmlFor={`${idp}-body`}>A few lines</label>
        <textarea id={`${idp}-body`} name="body" maxLength={LIMITS.body} defaultValue={post?.body} aria-describedby={`${idp}-body-hint`} />
        <p id={`${idp}-body-hint`} className={styles.hint}>What you have in mind, roughly how many, and by when. Plain text, up to {LIMITS.body} characters.</p>
      </div>
      <fieldset className={styles.field}>
        <legend>Crafts you’re looking for</legend>
        <div className={styles.checks}>
          {CRAFTS.map((c) => (
            <label key={c.slug}>
              <input type="checkbox" name="crafts" value={c.slug} defaultChecked={post?.crafts.includes(c.slug)} /> {c.label}
            </label>
          ))}
        </div>
      </fieldset>
      {photos && (
        <div className={styles.field}>
          <label htmlFor={`${idp}-photo`}>{post?.hasPhoto ? 'A new photo (optional)' : 'One photo (optional)'}</label>
          <CollabPhotoInput id={`${idp}-photo`} />
          <p className={styles.hint}>A sketch or something you’ve made. JPEG, PNG or WebP, up to 5 MB. Only makers signed in here see it.</p>
          {post?.hasPhoto && (
            <label className={styles.inline}>
              <input type="checkbox" name="remove_photo" /> Remove the photo
            </label>
          )}
        </div>
      )}
      <div className={styles.actions}>
        <button type="submit" className="btn">{post ? 'Save' : 'Post it'}</button>
        {!post && <span className={styles.hint}>It shows at once. Up to {LIMITS.postsPerDay} a day.</span>}
      </div>
    </form>
  );
}

export function PostView({ p }: { p: Post }) {
  return (
    <article className={styles.article} aria-labelledby="post-title">
      <p className={mk.eyebrow}>
        {day(p.createdAt)} {p.status === 'closed' && '· Closed'}
      </p>
      <h1 id="post-title" className={mk.title} style={{ fontSize: 'clamp(1.9rem, 4.5vw, 2.8rem)', overflowWrap: 'anywhere' }}>
        {p.title}
      </h1>
      <p className={styles.by}>
        Posted by <Link href={makerPath(p.makerSlug)}>{p.makerName}</Link>
        {p.shopUrl && (
          <>
            {' · '}
            <a href={p.shopUrl} rel="noopener noreferrer" target="_blank">
              {p.shopUrl.replace(/^https:\/\//, '').replace(/\/$/, '')} ↗
            </a>
          </>
        )}
      </p>
      <Tags crafts={p.crafts} />
      {p.body && <p className={styles.body}>{p.body}</p>}
      {p.hasPhoto && (
        <figure className={styles.photo}>
          {/* eslint-disable-next-line @next/next/no-img-element -- served by the board's own gated route */}
          <img src={photoSrc(p.id)} alt={`Photo for “${p.title}”`} decoding="async" />
        </figure>
      )}
    </article>
  );
}

export function ReplyForm({ p }: { p: Post }) {
  if (p.status === 'closed') {
    return (
      <div className={styles.panel}>
        <h2>Closed</h2>
        <p className={styles.hint}>{p.makerName} closed this idea, so it doesn’t take replies.</p>
      </div>
    );
  }
  return (
    <form method="post" action="/api/makers/collab" className={styles.panel} id="reply">
      <h2>Reply to this idea</h2>
      <input type="hidden" name="action" value="reply" />
      <input type="hidden" name="id" value={p.id} />
      <div className={styles.field}>
        <label htmlFor="reply-message">Your message</label>
        <textarea id="reply-message" name="message" required maxLength={LIMITS.reply} placeholder="Hello! I turn maple and walnut. I could make…" />
      </div>
      <p className={styles.tell}>
        <strong>Your email goes to them so they can write back.</strong> We send your message with your shop’s name and link. We don’t keep the message.
      </p>
      <div className={styles.actions}>
        <button type="submit" className="btn">Send by email</button>
      </div>
    </form>
  );
}

export function ReportForm({ p }: { p: Post }) {
  return (
    <form method="post" action="/api/makers/collab" className={styles.actions}>
      <input type="hidden" name="action" value="report" />
      <input type="hidden" name="id" value={p.id} />
      <button type="submit" className={styles.plain}>Report this post</button>
      <span className={styles.hint}>It’s hidden until publiSH looks at it.</span>
    </form>
  );
}

/** The poster's own tools: edit, close or reopen, delete. */
export function OwnTools({ p, photos, editOpen }: { p: Post; photos: boolean; editOpen?: boolean }) {
  return (
    <div className={styles.side}>
      {p.reportedAt && (
        <p className={styles.note} data-kind="alert">
          Someone reported this post, so only you can see it until publiSH has looked. It comes back if it’s fine.
        </p>
      )}
      <div className={styles.panel}>
        <h2>Your post</h2>
        <p className={styles.hint}>
          {p.status === 'open' ? 'Makers can answer it by email. Close it when you’ve found someone.' : 'Closed: it no longer takes replies. It’s deleted 90 days after you closed it.'}
        </p>
        <div className={styles.actions}>
          <form method="post" action="/api/makers/collab">
            <input type="hidden" name="action" value={p.status === 'open' ? 'close' : 'reopen'} />
            <input type="hidden" name="id" value={p.id} />
            <button type="submit" className="btn-outline">{p.status === 'open' ? 'Close it' : 'Open it again'}</button>
          </form>
        </div>
        <details>
          <summary className={styles.plain} style={{ display: 'inline-flex', alignItems: 'center' }}>Delete…</summary>
          <form method="post" action="/api/makers/collab" className={styles.actions} style={{ marginTop: '0.5rem' }}>
            <input type="hidden" name="action" value="delete" />
            <input type="hidden" name="id" value={p.id} />
            <span className={styles.hint}>It’s gone for good, with its photo.</span>
            <button type="submit" className={`btn-outline ${styles.danger}`}>Delete this post</button>
          </form>
        </details>
      </div>
      <details className={styles.panel} open={editOpen}>
        <summary>Edit</summary>
        <PostForm post={p} photos={photos} />
      </details>
    </div>
  );
}
