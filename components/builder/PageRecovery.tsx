'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useRecoveryKey } from '@/components/admin-ui/NewProductDraft';
import { productRecovery } from '@/lib/product-recovery';
import { stripShared, restoreShared } from '@/lib/builder/shared';
import type { PageDoc } from '@/lib/builder/types';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import css from './SimpleEditor.module.css';

type Disk = Awaited<ReturnType<typeof productRecovery>>;
type Session = { disk: Disk; path: string; key: string; pending: PageDoc | null };

// Never apply a browser copy without asking, even when the current page looks older.
export function usePageRecovery(path: string, doc: PageDoc, saved: RefObject<PageDoc>, saving: string,
  same: (a: PageDoc, b: PageDoc) => boolean, recover: (doc: PageDoc) => void) {
  const key = useRecoveryKey();
  const [session, setSession] = useState<Session | null>(null);
  const [stored, setStored] = useState<PageDoc | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const active = session?.key === key && session.path === path ? session : null;
  const pending = active?.pending;
  useEffect(() => {
    if (!key || !path) return;
    let disposed = false;
    async function load(material: string) {
      const disk = await productRecovery(material, localStorage, path);
      const raw = await disk.read();
      if (disposed) return;
      const server = saved.current;
      const copy: PageDoc | null = raw && JSON.parse(raw);
      const pending = copy && copy.version === server.version && !same(copy, server)
        ? restoreShared(copy, server) : null;
      setSession({ disk, path, key: material, pending });
    }
    void load(key).catch(() => { /* Server saves still work without device storage. */ });
    return () => { disposed = true; };
  }, [path, key, same, saved]);

  useEffect(() => {
    if (pending) dialog.current?.showModal();
  }, [pending]);

  useEffect(() => {
    if (!active || pending) return;
    const changed = !same(doc, saved.current);
    let disposed = false;
    void active.disk.write(changed ? JSON.stringify(stripShared(doc)) : null).then(ok => {
      if (ok && !disposed) setStored(changed ? doc : null);
    }).catch(() => { if (!disposed) setStored(null); });
    return () => { disposed = true; };
  }, [active, pending, doc, saved, saving, same]);

  return {
    backedUp: stored === doc && !!active,
    prompt: pending && active && (
      <dialog ref={dialog} className={css.confirm} aria-labelledby="recover-title" onCancel={e => e.preventDefault()}>
        <h2 id="recover-title">Recover your page edits?</h2>
        <p>This browser has a different copy. Recovering it replaces the current draft. You can undo it before publishing.</p>
        <button type="button" className={ui.primary} onClick={() => {
          recover(pending);
          setSession({ ...active, pending: null });
        }}>Recover edits</button>
        <button type="button" className={ui.secondary} onClick={() => setSession({ ...active, pending: null })}>
          Keep current page and discard copy
        </button>
      </dialog>
    ),
  };
}

/** Check the current owner's private copy before offering recovery on Pages. */
export function HomeDraftLabel({ children }: { children: ReactNode }) {
  const key = useRecoveryKey();
  const [localKey, setLocalKey] = useState<string | null>(null);
  useEffect(() => {
    if (!key) return;
    let active = true;
    async function check(material: string) {
      const disk = await productRecovery(material, localStorage, '/api/admin/pages/home');
      const copy = await disk.read();
      if (active) setLocalKey(copy ? material : null);
    }
    void check(key).catch(() => { /* Use the saved page if storage is unavailable. */ });
    return () => { active = false; };
  }, [key]);
  if (!key || localKey !== key) return children;
  return <><strong>Resume home page</strong><small>Saved in this browser only · Team save unconfirmed</small><small>Reopen to recover and save online</small></>;
}
