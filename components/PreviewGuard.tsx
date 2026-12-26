'use client';

// An open preview (lib/preview.ts): links to what is not set up yet are greyed out, and following one
// opens a short note instead of a page that would not work. A "Preview" tag in the corner lists them all.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import type { PreviewOff } from '@/lib/preview';
import { PREVIEW_HOME_ALT, PREVIEW_HOME_COOKIE } from '@/lib/preview-home-cookie';
import type { PreviewHomes } from '@/lib/sites';
import PreviewNotes from './PreviewNotes';
import styles from './PreviewGuard.module.css';

const covers = (o: PreviewOff, pathname: string) => o.paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/** CSS that greys out every link to a held-back path (exact, below it, or with a query or hash). */
function greyCss(off: PreviewOff[]): string {
  const sel = off.flatMap((o) => o.paths.flatMap((p) => [`a[href="${p}"]`, `a[href^="${p}/"]`, `a[href^="${p}?"]`, `a[href^="${p}#"]`]));
  return `${sel.join(',')}{opacity:.45;cursor:help;}`;
}

const noSubscribe = () => () => {};
const readAlt = () => document.cookie.split('; ').includes(`${PREVIEW_HOME_COOKIE}=${PREVIEW_HOME_ALT}`);

/**
 * Two homes on this preview (SiteConfig.previewHomes): a switch on the home page only. The choice is a cookie the
 * home page reads (lib/preview-home.ts), kept a month, so a club member comparing them sees the same one again.
 */
function HomeSwitch({ homes }: { homes: PreviewHomes }) {
  const router = useRouter();
  // The cookie as the page was loaded (null while rendered on the server), then the visitor's own pick.
  const stored = useSyncExternalStore(noSubscribe, readAlt, () => null);
  const [picked, setAlt] = useState<boolean | null>(null);
  const alt = picked ?? stored;
  const pick = (next: boolean) => {
    if (next === alt) return;
    document.cookie = next ? `${PREVIEW_HOME_COOKIE}=${PREVIEW_HOME_ALT}; path=/; max-age=2592000; SameSite=Lax` : `${PREVIEW_HOME_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
    setAlt(next);
    router.refresh();
  };
  return (
    <div className={styles.switch} role="group" aria-label="Home page">
      <button type="button" className={styles.switchBtn} aria-pressed={alt === false} onClick={() => pick(false)}>
        {homes.main}
      </button>
      <button type="button" className={styles.switchBtn} aria-pressed={alt === true} onClick={() => pick(true)}>
        {homes.alt}
      </button>
    </div>
  );
}

/** Where "Try the editor" lands after signing in: the Home page in the page editor. */
const EDITOR = '/admin/pages/home';

const FORGOT: PreviewOff = { paths: ['/forgot-password'], title: 'Forgot your password?', text: 'Ask the person who sent you this preview. They can give you a new one.' };

/**
 * `notes`: this preview takes the client's notes (lib/preview-notes-store.ts notesOnHere: a preview, never a
 * trial, a live site or 4U3D). The tag itself shows only to the signed-in client (components/PreviewNotes.tsx).
 */
export default function PreviewGuard({ off, name, login, notes = false, homes = null }: { off: PreviewOff[]; name: string; login: string; notes?: boolean; homes?: PreviewHomes | null }) {
  const editor = useRef<HTMLDialogElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  // null: the list of everything held back; otherwise the one that was clicked.
  const [shown, setShown] = useState<PreviewOff | null>(null);
  // The page editor's canvas (/builder) is the owner's, not a visitor's: no tag, no held-back links.
  const pathname = usePathname() ?? '';
  const inEditor = pathname.startsWith('/builder');
  // The owner looking at their own site: they have an editor already, and know it is not open yet.
  const { data: session } = useSession();
  const owner = session?.user?.role === 'admin';

  useEffect(() => {
    if (inEditor) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      const hit = off.find((o) => covers(o, url.pathname));
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      // The owner signs in on this page too: they need a way to a new password, not news about customer accounts.
      setShown(url.pathname === '/forgot-password' ? FORGOT : hit);
      dialog.current?.showModal();
    };
    // Capture: before Next's <Link> starts a navigation.
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [off, inEditor]);

  if (inEditor) return null;

  const showAll = () => {
    setShown(null);
    dialog.current?.showModal();
  };

  return (
    <>
      {/* Signing in is one job: nothing floats over it, and its few links are not faded. */}
      {pathname !== '/login' && <style dangerouslySetInnerHTML={{ __html: greyCss(off) }} />}
      {pathname !== '/login' && <div className={styles.tags} data-preview-tags="">
        {!owner && <><button type="button" className={styles.tag} onClick={showAll}>
          Preview
        </button>
        <button type="button" className={`${styles.tag} ${styles.try}`} onClick={() => editor.current?.showModal()}>
          Try the editor
        </button></>}
        {notes && <PreviewNotes />}
        {homes && pathname === '/' && <HomeSwitch homes={homes} />}
      </div>}
      <dialog ref={editor} className={styles.dialog} aria-labelledby="editor-title" onClick={(e) => e.target === editor.current && editor.current?.close()}>
        <div className={styles.body}>
          <p className={styles.eyebrow}>Preview of {name}</p>
          <h2 id="editor-title" className={styles.title}>Try the editor</h2>
          <p className={styles.text}>
            Change any words or photos on your site and press Publish to see them here.{notes && ' Or leave a note on any part of a page for us to change.'} Sign in with the login you were sent:
          </p>
          <dl className={styles.login}>
            <dt>Email</dt>
            <dd>{login}</dd>
            <dt>Password</dt>
            <dd>The one sent with this link</dd>
          </dl>
          <div className={styles.actions}>
            {/* A navigation, not a link: the guard holds back links to /login, which is for visitors' accounts. */}
            <button type="button" className="btn" onClick={() => location.assign(`/login?callbackUrl=${encodeURIComponent(EDITOR)}`)}>
              Sign in to the editor
            </button>
            {notes && (
              <button type="button" className="btn-outline" onClick={() => location.assign(`/login?callbackUrl=${encodeURIComponent(location.pathname)}`)}>
                Sign in to leave notes
              </button>
            )}
            <form method="dialog">
              <button className="btn-outline">Not now</button>
            </form>
          </div>
        </div>
      </dialog>
      <dialog ref={dialog} className={styles.dialog} aria-labelledby="preview-title" onClick={(e) => e.target === dialog.current && dialog.current?.close()}>
        <div className={styles.body}>
          <p className={styles.eyebrow}>Preview of {name}</p>
          {shown ? (
            <>
              <h2 id="preview-title" className={styles.title}>{shown === FORGOT ? shown.title : `${shown.title}: not in this preview yet`}</h2>
              <p className={styles.text}>{shown.text}</p>
            </>
          ) : (
            <>
              <h2 id="preview-title" className={styles.title}>This is a preview</h2>
              <p className={styles.text}>Everything you see is real, but a few parts are switched off until the site launches:</p>
              <ul className={styles.list}>
                {off.map((o) => (
                  <li key={o.title}>
                    <strong>{o.title}.</strong> {o.text}
                  </li>
                ))}
              </ul>
            </>
          )}
          <form method="dialog">
            <button className="btn" autoFocus>
              {shown === FORGOT ? 'Close' : 'Keep looking'}
            </button>
          </form>
        </div>
      </dialog>
    </>
  );
}
