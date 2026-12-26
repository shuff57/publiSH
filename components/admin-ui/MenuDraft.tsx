'use client';

import { createContext, useContext, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import { browserDraft } from '@/lib/admin-drafts';
import { productRecovery } from '@/lib/product-recovery';
import { ACCENT_PRESETS, type Menu } from '@/lib/catalog-types';
import { LastSavedProduct, NewProductLink, useProductDraft, useRecoveryKey } from './NewProductDraft';

// Products is also the way back to private menu edits. Only count copies
// this admin can reopen, including a new menu that has no database id yet.
type DraftMenu = { id: string; title: string; discard: () => Promise<boolean> };
const DraftMenus = createContext<readonly DraftMenu[]>([]);
const changed = 'publish:menu-drafts';
export const useDraftMenus = () => useContext(DraftMenus);
export function menuCopiesChanged() {
  window.dispatchEvent(new Event(changed));
}

export function MenuDraftProvider({ ids, children }: { ids: number[] | null; children: ReactNode }) {
  const key = useRecoveryKey();
  const [menus, setMenus] = useState<DraftMenu[]>([]);
  useEffect(() => {
    if (!key || !ids) return;
    let revision = 0;
    const refresh = async () => {
      const ticket = ++revision;
      try {
        // Never use the existence of a storage key alone as evidence of a draft.
        const present = new Set(Object.keys(localStorage).map(name => /^publish\.page\.v1\.menu%3A(new|\d+)\./.exec(name)?.[1]));
        const candidates = ['new', ...ids.map(String)].filter(id => present.has(id));
        const copies = await Promise.all(candidates.map(async id => {
          try {
            const disk = await productRecovery(key, localStorage, 'menu:' + id);
            const raw = await disk.read();
            if (!raw) return null;
            const copy: Copy = JSON.parse(raw);
            const original: ReturnType<typeof menuFields> = JSON.parse(copy.base);
            return { id, title: copy.fields.title.trim() || original.title.trim(), discard: () => disk.write(null) };
          } catch { return null; }
        }));
        if (ticket === revision) setMenus(copies.filter(id => id !== null));
      } catch {
        if (ticket === revision) setMenus([]);
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith('publish.page.v1.menu%3A')) void refresh();
    };
    void refresh();
    window.addEventListener(changed, refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      revision++;
      window.removeEventListener(changed, refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, [key, ids]);
  return <DraftMenus.Provider value={key && ids ? menus : []}>{children}</DraftMenus.Provider>;
}

export function useShopDraftList() {
  const menus = useDraftMenus();
  const { parked, unfinishedCount } = useProductDraft();
  return (menus.length > 0 && unfinishedCount > 0) || parked.length > 0 || unfinishedCount > 1;
}

export function ProductStart(props: Omit<ComponentProps<typeof NewProductLink>, 'multiple'>) {
  const multiple = useShopDraftList();
  // Keep a direct shortcut for a lone active product. When several edits
  // compete for attention, Unfinished work is the one place to choose.
  return <>
    <LastSavedProduct />
    <div className={ui.productStart}>
      <NewProductLink {...props} multiple={multiple} />
    </div>
  </>;
}

export function menuFields(menu?: Menu) {
  return {
    title: menu?.title ?? '',
    served: menu?.served ?? '',
    note: menu?.note ?? '',
    status: menu?.status ?? 'draft',
    accent: menu?.accent ?? ACCENT_PRESETS[0].hex,
    cover: menu?.cover ? [menu.cover] : [],
    courses: menu?.courses ?? [],
  };
}

type Copy = { base: string; fields: ReturnType<typeof menuFields>; task: number };
type Recovery = { disk: Awaited<ReturnType<typeof productRecovery>>; copy: Copy | null };

// The list and the editor use the same per-admin, per-shop storage slot.
// A new menu has a slot of its own until the server assigns an id.
export function useMenuDraft(id?: number) {
  const key = useRecoveryKey();
  const [result, setResult] = useState<Recovery | null>();
  useEffect(() => {
    if (!key) return;
    let active = true;
    async function load(material: string) {
      try {
        const disk = await productRecovery(material, localStorage, 'menu:' + (id ?? 'new'));
        const raw = await disk.read();
        if (active) setResult({ disk, copy: raw ? JSON.parse(raw) : null });
      } catch {
        if (active) setResult(null);
      }
    }
    void load(key);
    return () => { active = false; };
  }, [key, id]);
  return key ? result : null;
}

export function MenuDraftHint({ id, noun, title }: { id?: number; noun: string; title?: string }) {
  const recovery = useMenuDraft(id);
  if (id === undefined) return recovery?.copy
    ? <span data-resume-new>Resume new {noun} · {recovery.copy.fields.title.trim() || 'Untitled'}</span>
    : 'New ' + noun;
  if (!recovery?.copy) return null;
  const pending = recovery.copy.fields.title.trim();
  return <>
    <span data-menu-title>{browserDraft}</span>
    <strong data-menu-resume>Resume {noun} · {pending || title}</strong>
  </>;
}
