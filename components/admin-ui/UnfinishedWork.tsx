'use client';

import Link from 'next/link';
import { menuPrice } from '@/lib/format';
import { useEffect, useState, type ReactNode } from 'react';
import { CaretRight, FileText, Package, ListBullets, ListChecks, FolderOpen } from '@phosphor-icons/react';
import { productRecovery } from '@/lib/product-recovery';
import { menuCopiesChanged, useDraftMenus, useShopDraftList } from './MenuDraft';
import { SaveAccountCopy, type Draft, useProductCopies, useProductDraft, useRecoveryKey } from './NewProductDraft';
import { DraftHint, draftText, resumeProductLabel } from './ProductCopies';
import Choices from './Choices';
import { useSetupDestination } from './SetupHint';
import styles from './Choices.module.css';

export function UnfinishedLink({ from, pages, menuIds, productCount, setup }: {
  from: 'pages' | 'pieces' | 'menus'; pages: Page[]; menuIds: string[]; productCount: number; setup: number;
}) {
  const localPages = useBrowserPages(pages);
  const material = useRecoveryKey();
  const menus = useDraftMenus();
  const { unfinishedCount, backup, saved } = useProductDraft();
  const multiple = useShopDraftList();
  const copies = useProductCopies();
  // In Products, only products and what holds them: a page's changes are said where pages are.
  const shop = from === 'pieces';
  const count = Number(!shop && setup > 0) + productCount + unfinishedCount + new Set([...menuIds, ...menus.map(menu => menu.id)]).size
    + (shop ? 0 : pages.filter(page => page.shared || localPages?.has(page.key)).length);
  const ready = backup !== 'loading' && (!material || localPages) && !copies?.checking && !copies?.error;
  // Server drafts are already known while local and account checks finish.
  // Nothing unfinished: nothing to say. A count of 0 still being checked stays quiet too.
  if (!count && !copies?.error) return null;
  const label = !count ? 'Look again' : (ready ? '' : 'At least ') + count + (count === 1 ? ' thing' : ' things');
  // In Products, when that is all there is, say what they are.
  const products = from === 'pieces' && count > 0 && count === productCount + unfinishedCount;
  const title = products ? 'Not in your shop yet' : 'Not finished yet';
  const description = ready || count
    ? (ready ? '' : 'At least ') + count + (count === 1 ? ' item' : ' items') + (shop ? '' : ' across the site')
    : label;
  return <Link href={'/admin/pages?view=unfinished&from=' + from} className={styles.unfinished}
    aria-label={title} aria-description={description} data-pending={count > 0 || undefined}
    data-multiple={from === 'pieces' && ready && multiple && !saved && !copies?.conflict && backup !== 'memory' || undefined}>
    <FolderOpen size={20} aria-hidden />{title}
    <span aria-hidden>{products ? label.replace(/things?$/, count === 1 ? 'product' : 'products') : label}</span><CaretRight size={16} aria-hidden />
  </Link>;
}

function productLabel(draft: Draft) {
  const name = resumeProductLabel(draft);
  return !draft.name.trim() ? name + ' · Add a name' : !draft.price.trim() ? name + ' · Add a price' : name;
}

type Page = { key: string; name: string; shared: boolean };
type Item = { kind: 'Page' | 'Product' | 'Menu' | 'Setup'; name: string; href: string; audience: string; location: string; note?: string; open?: () => void; manage?: ReactNode; id?: string };

// Read only recovery slots for pages this owner can edit. The page editor
// still checks compatibility and asks before applying an interrupted edit.
function useBrowserPages(pages: Page[]) {
  const key = useRecoveryKey();
  const [result, setResult] = useState<{ key: string; ids: Set<string> }>();
  useEffect(() => {
    if (!key) return;
    let revision = 0;
    const refresh = async () => {
      const ticket = ++revision;
      const ids = new Set<string>();
      try {
        const slots = Object.keys(localStorage);
        await Promise.allSettled(pages.map(async page => {
          const path = '/api/admin/pages/' + page.key;
          if (!slots.some(slot => slot.startsWith('publish.page.v1.' + encodeURIComponent(path) + '.'))) return;
          const disk = await productRecovery(key, localStorage, path);
          if (await disk.read()) ids.add(page.key);
        }));
      } catch { /* Keep online drafts available if storage is blocked. */ }
      if (ticket === revision) setResult({ key, ids });
    };
    void refresh();
    window.addEventListener('storage', refresh);
    return () => { revision++; window.removeEventListener('storage', refresh); };
  }, [key, pages]);
  return key && result?.key === key ? result.ids : null;
}

export default function UnfinishedWork({ pages, products, menus, menuName, setup, siteName }: {
  siteName: string;
  pages: Page[]; products: { id: number; name: string; price: number; needsPhoto: number }[]; menus: { id: number; title: string }[]; menuName: string; setup: number;
}) {
  const localPages = useBrowserPages(pages);
  const material = useRecoveryKey();
  const privateMenus = useDraftMenus();
  const { section } = useSetupDestination(siteName, setup > 0);
  const { draft, parked, backup, remember } = useProductDraft();
  const copies = useProductCopies();
  const [notice, setNotice] = useState('');
  const rows: Item[] = [];
  function accountRemoval(id: string, item?: Draft) {
    return <button type="button" disabled={copies?.busy} onClick={() => copies?.remove(id, item)}>Remove it from my other devices</button>;
  }
  const productPath = '/admin/pieces/new';
  const browser = { audience: 'We kept what you typed', location: 'Only on this device' };
  const account = { audience: 'We kept what you typed', location: 'On all your devices' };
  const online = { audience: 'Saved for later', location: 'Customers can’t see it yet' };
  const local = new Set<string>();
  for (const item of draft ? [draft, ...parked] : parked) {
    const text = draftText(item);
    local.add(text);
    const synced = copies?.items.find(copy => draftText(copy.draft) === text && (!item.source || item.source.id === copy.id));
    const title = item.name.trim() || 'New product';
    const storage = synced ? account : backup === 'stored' ? browser :
      { audience: 'We kept what you typed', location: backup === 'saving' ? 'Only on this device' : 'Only until you close this page' };
    rows.push({ kind: 'Product', name: productLabel(item), href: productPath,
      ...storage, note: item === draft ? undefined : 'Started earlier', id: item.localId,
      manage: <>
        <DraftHint draft={item} />
        {synced ? accountRemoval(synced.id, item) : item === draft && copies?.canSave && <SaveAccountCopy showError={false} />}
        <button type="button" disabled={copies?.busy || copies?.syncing || backup === 'saving'} onClick={() => {
          if (!window.confirm('Throw away “' + title + '”? What you typed on this device goes. Products you already saved stay.')) return;
          if (item === draft) remember(null);
          else remember(draft, parked.filter(other => other !== item));
          setNotice('“' + title + '” is gone from this device.');
        }}>{synced ? 'Remove it from this device' : 'Throw it away'}</button>
      </>,
      open: item === draft ? undefined : () => {
        const others = parked.filter(other => other !== item);
        remember(item, draft ? [draft, ...others] : others);
      } });
  }
  for (const { id, payload, draft: remote } of copies?.items ?? []) {
    if (!remote || local.has(draftText(remote))) continue;
    rows.push({ kind: 'Product', name: productLabel(remote), href: productPath, ...account, id, manage: <><DraftHint draft={remote} />{accountRemoval(id)}</>,
      open: () => copies?.restore({ ...remote, source: { id, payload }, localId: crypto.randomUUID() }) });
  }
  for (const { id, title, discard } of privateMenus) {
    const name = title || 'new ' + menuName;
    rows.push({ kind: 'Menu', name: 'Finish ' + name, href: '/admin/menus/' + id, ...browser,
      manage: <button type="button" onClick={async () => {
        if (!window.confirm('Throw away your changes to “' + name + '”? Your shop stays as it is.')) return;
        try {
          if (await discard()) setNotice('Your changes to “' + name + '” are gone.');
        } catch {
          setNotice('That didn’t work. Open it to check, then try again.');
        }
        menuCopiesChanged();
      }}>Throw away my changes</button> });
  }
  if (setup > 0) {
    rows.push({ kind: 'Setup', name: 'Finish telling us about your business', href: '/admin/get-started?setup=1',
      audience: 'Not sent yet', location: setup + ' of 4 parts answered',
      note: section ? 'Next · ' + section : 'Look over your answers and send them' });
  }
  for (const { key, name, shared } of pages) {
    const interrupted = localPages?.has(key);
    if (!shared && !interrupted) continue;
    rows.push({ kind: 'Page', name: 'Finish ' + name, href: '/admin/pages/' + key,
      ...(interrupted ? browser : { ...online, location: 'Visitors can’t see it yet' }), note: interrupted ? (shared ? 'There is an older saved one too. You choose which to keep.' : 'Open it to save it') : undefined });
  }
  for (const { id, title } of menus) {
    if (privateMenus.some(item => item.id === String(id))) continue;
    rows.push({ kind: 'Menu', name: 'Finish ' + title, href: '/admin/menus/' + id, ...online });
  }
  for (const { id, name, price, needsPhoto } of products) {
    rows.push({ kind: 'Product', name: 'Finish ' + name, href: '/admin/pieces/' + id,
      ...online, note: menuPrice(price) + (needsPhoto ? ' · Needs a photo' : '') });
  }

  const checking = backup === 'loading' || (material && !localPages) || copies?.checking;
  const kindLabel = (kind: Item['kind']) => kind === 'Menu' ? menuName : kind;
  return <>
    {notice && <p role="status">{notice}</p>}
    {copies?.error && <p role="alert">{copies.error}</p>}
    {copies?.items.some(copy => !copy.draft) && <p role="alert">One product you started on another device won’t open here. Look in Products.</p>}
    {!checking && rows.length > 0 && <p>{copies?.error && 'At least '}{rows.length} {rows.length === 1 ? 'thing' : 'things'} to finish</p>}
    {checking ? <p role="status">Looking for what is not finished…</p> : !rows.length ?
      <p>Everything is finished.</p> :
      <Choices noun="things to finish" labels={rows.map(row => [kindLabel(row.kind), row.name, row.audience, row.location, row.note].join(' '))}>
        {rows.map(({ kind, name, audience, location, note, href, open, manage, id }) => {
          const Icon = kind === 'Setup' ? ListChecks : kind === 'Page' ? FileText : kind === 'Menu' ? ListBullets : Package;
          return <div key={id ?? href} className={styles.draftRow}>
            <Link href={href} onNavigate={open} className={styles.card}>
              <Icon aria-hidden /><span><small>{kindLabel(kind)} · {audience}</small><strong>{name}</strong>
                <small>{location}{note && ' · ' + note}</small></span><CaretRight aria-hidden />
            </Link>
            {manage && <details name="draft-actions">
              <summary>More about this one<span className="sr-only">: {name.slice('Finish '.length)}</span></summary>
              <div>{manage}</div>
            </details>}
          </div>;
        })}
      </Choices>}
  </>;
}
