'use client';

// An open preview (lib/preview.ts): links to what is not set up yet are greyed out, and following one
// opens a short note instead of a page that would not work. A "Preview" tag in the corner lists them all.
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import type { PreviewOff } from '@/lib/preview';
import styles from './PreviewGuard.module.css';

const covers = (o: PreviewOff, pathname: string) => o.paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/** CSS that greys out every link to a held-back path (exact, below it, or with a query or hash). */
function greyCss(off: PreviewOff[]): string {
  const sel = off.flatMap((o) => o.paths.flatMap((p) => [`a[href="${p}"]`, `a[href^="${p}/"]`, `a[href^="${p}?"]`, `a[href^="${p}#"]`]));
  return `${sel.join(',')}{opacity:.45;cursor:help;}`;
}

/** Where "Try the editor" lands after signing in: the Home page in the page editor. */
const EDITOR = '/admin/pages/home';

export default function PreviewGuard({ off, name, login }: { off: PreviewOff[]; name: string; login: string }) {
  const editor = useRef<HTMLDialogElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  // null: the list of everything held back; otherwise the one that was clicked.
  const [shown, setShown] = useState<PreviewOff | null>(null);
  // The page editor's canvas (/builder) is the owner's, not a visitor's: no tag, no held-back links.
  const inEditor = usePathname()?.startsWith('/builder') ?? false;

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
      setShown(hit);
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
      <style dangerouslySetInnerHTML={{ __html: greyCss(off) }} />
      <div className={styles.tags}>
        <button type="button" className={styles.tag} onClick={showAll}>
          Preview
        </button>
        <button type="button" className={`${styles.tag} ${styles.try}`} onClick={() => editor.current?.showModal()}>
          Try the editor
        </button>
      </div>
      <dialog ref={editor} className={styles.dialog} aria-labelledby="editor-title" onClick={(e) => e.target === editor.current && editor.current?.close()}>
        <div className={styles.body}>
          <p className={styles.eyebrow}>Preview of {name}</p>
          <h2 id="editor-title" className={styles.title}>Try the editor</h2>
          <p className={styles.text}>Change any words or photos on your site and press Publish to see them here. Sign in with the login you were sent:</p>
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
              <h2 id="preview-title" className={styles.title}>{shown.title}: not in this preview yet</h2>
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
              Keep looking
            </button>
          </form>
        </div>
      </dialog>
    </>
  );
}
