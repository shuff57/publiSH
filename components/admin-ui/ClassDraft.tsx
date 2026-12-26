'use client';

// A class being added is kept on this device until it is saved, as a product is (NewProductDraft.tsx): the same locked
// storage, only for this admin and this site (lib/product-recovery.ts). There is one at a time.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { DayFields } from '@/lib/class-words';
import { productRecovery } from '@/lib/product-recovery';
import type { ClassFields } from './ClassForm';
import { useRecoveryKey } from './NewProductDraft';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './Classes.module.css';

export interface NewClass {
  f: ClassFields;
  days: DayFields[];
  url: string;
  /** The connection dropped while it was being added: it may be on the site already. */
  unsure?: true;
}
export interface KeptClass {
  /** Null when this browser can't keep it: then leaving the page asks first. */
  disk: Awaited<ReturnType<typeof productRecovery>> | null;
  draft: NewClass | null;
}

async function open(key: string): Promise<KeptClass> {
  const disk = await productRecovery(key, localStorage, 'class:new');
  const raw = await disk.read();
  return { disk, draft: raw ? (JSON.parse(raw) as NewClass) : null };
}

/** The class begun before on this device; null while it is being looked for. */
export function useKeptClass(): KeptClass | null {
  const key = useRecoveryKey();
  const [found, setFound] = useState<KeptClass | null>(key ? null : { disk: null, draft: null });
  useEffect(() => {
    if (!key) return;
    let here = true;
    open(key).catch(() => ({ disk: null, draft: null })).then((x) => { if (here) setFound(x); });
    return () => { here = false; };
  }, [key]);
  return found;
}

/** On Classes: the way back to a class that was begun and not added yet. */
export function UnfinishedClass() {
  const draft = useKeptClass()?.draft;
  if (!draft) return null;
  const name = draft.f.name.trim();
  return (
    <p className={styles.unfinished}>
      <Link href="/admin/classes/new" className={ui.secondary}>{draft.unsure ? `Open what you typed${name && ` for ${name}`}` : name ? `Finish adding ${name}` : 'Finish the class you started'}</Link>
      <span className={styles.quiet}>{draft.unsure ? 'It may be added already. Look for it in your classes below first.' : 'Only on this device. It is not on your site yet.'}</span>
    </p>
  );
}
