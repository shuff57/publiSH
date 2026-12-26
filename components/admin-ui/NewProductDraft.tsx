'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Plus } from '@phosphor-icons/react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSite } from '@/components/SiteProvider';
import { savedMessage, type SavedProduct } from '@/lib/product-state';
import { productGroup } from '@/lib/shop-words';
import { AccountCopies, AccountDraftStatus, DraftHint, draftText, resumeProductLabel, useAccountCopies } from './ProductCopies';
import type { StockKind } from '@/lib/catalog-types';
import SeeOnSite from './SeeOnSite';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

import { productRecovery } from '@/lib/product-recovery';

// Keep raw form fields separate from the catalogue. Visibility is never restored.
export type Draft = {
  // Local recovery metadata is never part of the product or its account payload.
  localId?: string;
  source?: { id: string; payload: string };
  images: string[];
  name: string;
  price: string;
  was?: string;
  short: string;
  story: string;
  menuId: string;
  course: string;
  newCourse: boolean;
  /** It goes in no group. Kept so that copies from before still match. */
  noGroup?: boolean;
  stockKind: StockKind;
  /** The stock is the owner's own answer. Older copies lack this, and hold a made-to-order nobody chose. */
  stockAsked?: boolean;
  total: string;
  remaining: string;
  qty: string;
  leadDays: string;
  name1: string;
  name2: string;
  finishes: { name: string; hex: string; priceDelta: string }[];
  swatches: boolean;
  sizes: { label: string; note: string; priceDelta: string }[];
  persoOn: boolean;
  persoLabel: string;
  persoMax: string;
  persoPrice: string;
  persoRequired: boolean;
  material: string;
  care: string;
  /** A drop store's line by the buy button and quick facts, one per line. */
  note?: string;
  facts?: string;
  offerChoice: boolean;
};
const RecoveryContext = createContext<string | null>(null);
export const useRecoveryKey = () => useContext(RecoveryContext);

const CopiesContext = createContext<ReturnType<typeof useAccountCopies> | null>(null);
const DraftContext = createContext<{
  draft: Draft | null;
  backup: 'loading' | 'memory' | 'saving' | 'stored';
  parked: Draft[];
  unfinishedCount: number;
  remember: (draft: Draft | null, parked?: Draft[]) => void;
  saved: SavedProduct | null;
  recordSave: (product: SavedProduct | null) => void;
}>({ draft: null, parked: [], unfinishedCount: 0, backup: 'memory', remember: () => {}, saved: null, recordSave: () => {} });
export const useProductDraft = () => useContext(DraftContext);

export function ProductDraftProvider({ children, recovery, shop }: { children: ReactNode; recovery: string | null; shop: boolean }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [parked, setParked] = useState<Draft[]>([]);
  const [saved, recordSave] = useState<SavedProduct | null>(null);
  // What the last save did is news on the products list once. It is gone after the owner moves on.
  const path = usePathname();
  const [last, setLast] = useState(path);
  if (path !== last) {
    setLast(path);
    if (last === '/admin/pieces') recordSave(null);
  }
  const [backup, setBackup] = useState<'loading' | 'memory' | 'saving' | 'stored'>(recovery ? 'loading' : 'memory');
  const store = useRef<Awaited<ReturnType<typeof productRecovery>> | null>(null);
  const latest = useRef<string | null>(null);
  const working = useRef<{ active: Draft | null; parked: Draft[] }>({ active: null, parked: [] });
  useEffect(() => {
    if (!recovery) return;
    let active = true;
    async function restore(key: string) {
      try {
        const disk = await productRecovery(key, localStorage);
        const text = await disk.read();
        if (!active) return;
        // Previous versions stored just the active product.
        const data: Draft | { active: Draft | null; parked: Draft[] } | null = text ? JSON.parse(text) : null;
        const item = data && 'parked' in data ? data.active : data;
        const rest = data && 'parked' in data ? data.parked : [];
        if (item && !item.localId) item.localId = crypto.randomUUID();
        working.current = { active: item, parked: rest };
        setParked(rest);
        latest.current = text;
        store.current = disk;
        setDraft(item);
        setBackup('stored');
      } catch {
        if (active) setBackup('memory');
      }
    }
    void restore(recovery);
    return () => { active = false; };
  }, [recovery]);

  const remember = useCallback((item: Draft | null, shelf?: Draft[]) => {
    const rest = shelf ?? working.current.parked;
    // Form edits retain identity. Switching products always supplies a shelf.
    if (item) {
      const current = shelf ? item : working.current.active;
      item = { ...item, localId: current?.localId ?? crypto.randomUUID(), source: current?.source };
    }
    const text = rest.length ? JSON.stringify({ active: item, parked: rest }) : item ? JSON.stringify(item) : null;
    if (latest.current === text) return;
    latest.current = text;
    working.current = { active: item, parked: rest };
    setDraft(item);
    setParked(rest);
    if (!store.current) return;
    setBackup('saving');
    store.current.write(text).then((current) => {
      if (current) setBackup('stored');
    }).catch(() => {
      if (latest.current === text) setBackup('memory');
    });
  }, []);

  const linkCopy = useCallback((localId: string, source: Draft['source']) => {
    // A receipt may arrive after more typing, setting this product aside or discarding it.
    const { active, parked } = working.current;
    if (active?.localId === localId) remember({ ...active, source }, parked);
    else if (parked.some(item => item.localId === localId)) {
      remember(active, parked.map(item => item.localId === localId ? { ...item, source } : item));
    }
  }, [remember]);
  const pending = (!!draft || parked.length > 0) && backup !== 'stored';
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);
  const copies = useAccountCopies(shop ? recovery : null, draft, item => {
    const rest = parked.filter(other => draftText(other) !== draftText(item));
    remember(item, draft && draftText(draft) !== draftText(item) ? [draft, ...rest] : rest);
  }, linkCopy);
  // A resumed account snapshot and its local working copy represent the same work.
  const local = new Set([draft, ...parked].filter(Boolean).map(item => draftText(item)));
  const accountOnly = copies.items.filter(item => item.draft && !local.has(draftText(item.draft)));
  const unfinishedCount = parked.length + Number(!!draft) + accountOnly.length;
  return (
    <RecoveryContext.Provider value={recovery}>
      <DraftContext.Provider value={{ draft, parked, backup, remember, saved, recordSave, unfinishedCount }}>
        <CopiesContext.Provider value={copies}>{children}</CopiesContext.Provider>
      </DraftContext.Provider>
    </RecoveryContext.Provider>
  );
}

export function SaveAccountCopy({ showError = true }: { showError?: boolean }) {
  const copies = useContext(CopiesContext);
  if (!copies || copies.savedHere) return null;
  return (
    <>
      {copies.canSave && <button type="button" className={ui.secondary + ' ' + ui.savePersonalCopy} disabled={copies.busy}
        onClick={copies.save}>{copies.busy ? 'Saving…' : <>Keep it on all my devices<small>Carry on from another phone or computer</small></>}</button>}
      {showError && copies.error && <p role="alert">{copies.error}</p>}
    </>
  );
}

export function useProductCopies() {
  return useContext(CopiesContext);
}

export function NewProductLink({ href, multiple, actionsClassName, addClassName, children }: {
  href: string;
  multiple: boolean;
  actionsClassName: string;
  addClassName: string;
  children: ReactNode;
}) {
  const { draft: local, parked, backup, remember } = useProductDraft();
  const copies = useContext(CopiesContext);
  if (!copies) throw new Error('NewProductLink requires ProductDraftProvider');
  if (backup === 'loading') return <small role="status">Looking for what you typed last time…</small>;
  // A single account draft has the same resume card on the second device.
  // Viewing or setting aside an account copy never starts syncing changes.
  const available = copies.items.filter(copy => !copy.draft || !parked.some(item => draftText(item) === draftText(copy.draft)));
  const remote = !local && available.length === 1 ? available[0] : null;
  const draft = local ?? remote?.draft;
  // A synced product has one resume action, even with management expanded.
  // Keep a different account version reachable if this browser's edit is stale.
  const accountId = remote?.id ?? (copies.savedHere ? copies.savedId : undefined);
  const savedToAccount = !!accountId;
  const otherCopies = available.filter(item => item.id !== accountId);
  const resumable = remote && draft ? { ...draft, source: { id: remote.id, payload: remote.payload } } : draft;
  const shortcut = !!draft && (!multiple || copies.conflict || backup === 'memory');
  return (
    <>
      <div className={`${ui.shopActions} ${actionsClassName}`}>
        <Link href={href} aria-label="Add a product" aria-describedby={draft ? 'keep-current-product' : undefined}
          className={`${ui.primary} ${addClassName}`} onNavigate={() => {
            if (!resumable) return;
            const item = remote ? { ...resumable, localId: crypto.randomUUID() } : resumable;
            remember(null, [item, ...parked]);
          }}>
          <Plus size={16} aria-hidden /> Add a product
        </Link>
      </div>
      {draft && <small className="sr-only" id="keep-current-product">{multiple ? 'The ones you started are kept' :
        (draft.name.trim() || 'The one you started') + ' is kept'}</small>}
      <div className={ui.productWork}>
        {children}
        {!draft && <AccountCopies {...copies} items={available.filter(item => !item.draft)} />}
        {draft && resumable && (
          <div className={ui.productActions}>
            {shortcut && <div>
              <h2 className={ui.workingPlace}>We kept what you typed</h2>
              {!savedToAccount && <small>
                {backup === 'memory' ? 'Only until you close this page. Finish it first.' : 'Only on this device. Customers can’t see it.'}
              </small>}
            </div>}
            {shortcut && savedToAccount && <AccountDraftStatus time={remote?.time ?? copies.savedAt} />}
            {remote && copies.error && <p role="alert">{copies.error}</p>}
            {copies.syncing && <small role="status">Saving…</small>}
            {copies.conflict && <p role="alert">You also changed this on another device. Open “More about this one” to keep both.</p>}
            {shortcut && <Link href="/admin/pieces/new" className={ui.secondary} onNavigate={remote ? () => copies.restore({
              ...resumable, localId: crypto.randomUUID(),
            }) : undefined}>
              {resumeProductLabel(draft)}
            </Link>}
            {(copies.conflict || backup === 'memory' || !!copies.error) && <details className={ui.disclosure} key={savedToAccount ? 'saved' : 'local'}>
              <summary>
                <span>More about this one</span>
              </summary>
              <div>
                <DraftHint draft={draft} />
                {accountId && (
                  <button type="button" className={ui.ghost} disabled={copies.busy} onClick={() => copies.remove(accountId)}>
                    Remove it from my other devices
                  </button>
                )}
                {!remote && (
                  <>
                    <SaveAccountCopy />
                    <button
                      type="button"
                      className={ui.ghost}
                      disabled={copies.busy}
                      onClick={() => {
                        if (window.confirm('Throw away “' + (draft.name.trim() || 'New product') + '”? What you typed on this device goes. Products you already saved stay.')) remember(null);
                      }}
                    >
                      {savedToAccount ? 'Remove it from this device' : 'Throw it away'}
                    </button>
                  </>
                )}
              </div>
              {local && <AccountCopies {...copies} items={otherCopies} />}
            </details>}
          </div>
        )}
      </div>
    </>
  );
}

/** What the last save did, at the top of the list, with the next step. The cursor lands here after a save. */
export function LastSavedProduct() {
  const { saved } = useProductDraft();
  const { noun } = productGroup(useSite());
  const box = useRef<HTMLDivElement>(null);
  const id = saved?.id;
  useEffect(() => {
    if (id) box.current?.focus();
  }, [id]);
  if (!saved) return null;
  const { title, detail } = savedMessage(saved, noun);
  const next = !saved.visible ? { href: '/admin/pieces/' + saved.id + (saved.needsPhoto ? '?edit=photos' : ''), text: saved.needsPhoto ? 'Add a photo' : 'Open it again' }
    : saved.inShop ? saved.slug && { href: '/piece/' + saved.slug, text: 'See it on my site', out: true }
    : { href: saved.menuId ? '/admin/menus/' + saved.menuId : '/admin/pieces/' + saved.id, text: saved.menuId ? 'Open its ' + noun : 'Choose a ' + noun };
  return (
    <div className={ui.lastSaved} ref={box} tabIndex={-1} role="group" aria-labelledby="last-saved">
      <span id="last-saved" role="status">✓ <strong>{title}</strong>{detail && <small style={{ display: 'block' }}>{detail}</small>}</span>
      {next && ('out' in next ? <SeeOnSite className={ui.secondary} href={next.href} back="/admin/pieces" to="my products">{next.text}</SeeOnSite>
        : <Link className={ui.secondary} href={next.href}>{next.text}</Link>)}
      {/* It starts at 1, which is easily left as it is: say so while it is one press to put right. */}
      {saved.what === 'new' && saved.inShop && saved.have !== undefined && <Link className={ui.secondary} href={`/admin/pieces/${saved.id}?edit=count`}>Have more? Type how many</Link>}
    </div>
  );
}
