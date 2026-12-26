'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { piecePrice } from '@/lib/admin-price';
import { productRecovery } from '@/lib/product-recovery';
import type { ApiResponse } from '@/lib/types';
import type { Draft } from './NewProductDraft';
import Choices from './Choices';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

const url = '/api/admin/product-backups';
type Stored = { id: string; payload: string; saved_at: number };
type Copy = { id: string; payload: string; draft: Draft | null; time: number };

export function draftText(draft: Draft | null) {
  return JSON.stringify(draft && { ...draft, localId: undefined, source: undefined });
}

// Use the existing recovery format with an independent scope for each copy.
// A failed account write must leave the browser's recovery slot untouched.
async function snapshot(key: string, id: string, initial: string | null = null) {
  let value = initial;
  const codec = await productRecovery(key, {
    getItem: () => value,
    setItem: (_, text) => { value = text; },
    removeItem: () => { value = null; },
  }, 'product-copy/' + id);
  return {
    async read(): Promise<Draft> { return JSON.parse((await codec.read())!); },
    async write(text: string) { await codec.write(text); return value; },
  };
}

export function useAccountCopies(key: string | null, draft: Draft | null, restore: (item: Draft) => void, link: (localId: string, source: Draft['source']) => void) {
  const path = usePathname();
  const draftList = path === '/admin/pieces' || path === '/admin/pages' || path === '/admin/menus' ? path : null;
  const [items, setItems] = useState<Copy[]>([]);
  const [available, setAvailable] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(0);
  const pending = useRef<{ identity: string; body: string } | null>(null);
  const [stale, setStale] = useState<string | null>(null);
  const text = draftText(draft);
  const source = draft?.source;
  const remote = source && items.find(item => item.id === source.id);
  const conflict = !!source && available && (stale === source.payload || remote?.payload !== source.payload);
  const matchingCopy = draft && items.find(item =>
    (!source || source.id === item.id) && draftText(item.draft) === text);
  const savedHere = !!matchingCopy && !conflict;
  const syncing = !!source && available && !conflict && !savedHere && !error;

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const started = revision.current;
    async function load(material: string) {
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (res.status === 403) return;
      if (!res.ok) throw new Error();
      const { data } = await res.json() as { data: Stored[] };
      const list = await Promise.all(data.map(async ({ id, saved_at, payload }) => {
        const codec = await snapshot(material, id, payload);
        return { id, payload, time: saved_at * 1000, draft: await codec.read().catch(() => null) };
      }));
      if (!controller.signal.aborted && started === revision.current) {
        setItems(list);
        setAvailable(true);
      }
    }
    load(key).catch(() => {
      if (!controller.signal.aborted && started === revision.current) setError('Couldn’t look for products you started on another device. Open Products again to try once more.');
    }).finally(() => {
      if (!controller.signal.aborted) setChecked(true);
    });
    return () => controller.abort();
  }, [key, draftList]);

  const save = useCallback(async () => {
    if (!draft?.localId || !key || busy || savedHere) return;
    const base = conflict ? undefined : source;
    const identity = JSON.stringify([draft.localId, base?.payload, text]);
    setBusy(true);
    setError('');
    try {
      if (pending.current?.identity !== identity) {
        const id = base?.id ?? crypto.randomUUID();
        const payload = await (await snapshot(key, id)).write(text);
        pending.current = { identity, body: JSON.stringify({ id, payload, previous: base?.payload }) };
      }
      const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: pending.current.body });
      const result = await res.json() as ApiResponse<{ id: string }>;
      const id = result.data?.id;
      if (!res.ok || !result.success || !id) {
        if (res.status === 409 && base) {
          setStale(base.payload);
          return;
        }
        setError(result.error || 'Couldn’t keep it on your other devices. Try again.');
        return;
      }
      // A slower Products refresh must not replace this receipt with an older list.
      revision.current++;
      const { payload } = JSON.parse(pending.current.body) as { payload: string };
      setItems(old => [{ id, payload, draft: JSON.parse(text), time: Date.now() }, ...old.filter(item => item.id !== id)]);
      link(draft.localId, { id, payload });
      pending.current = null;
    } catch {
      setError('Couldn’t keep it on your other devices. What you typed is still here. Try again.');
    } finally {
      setBusy(false);
    }
  }, [draft, key, busy, savedHere, conflict, source, text, link]);

  // Only sync after an explicit account save or resume. Serialize requests so
  // rapid edits build on the last acknowledged version, even across navigation.
  useEffect(() => {
    if (!syncing || busy) return;
    const timer = window.setTimeout(() => void save(), 650);
    return () => window.clearTimeout(timer);
  }, [syncing, busy, save]);

  async function remove(id: string, local?: Draft) {
    const name = items.find(copy => copy.id === id)?.draft?.name.trim();
    if (busy || !window.confirm('Remove ' + (name ? '“' + name + '”' : 'this unfinished product') + ' from your other devices? What you typed on this device, and products you saved, stay.')) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(url + '?id=' + encodeURIComponent(id), { method: 'DELETE' });
      if (!res.ok || !(await res.json() as ApiResponse<unknown>).success) throw new Error();
      revision.current++;
      setItems(old => old.filter(item => item.id !== id));
      if (source?.id === id && draft?.localId) link(draft.localId, undefined);
      else if (local?.source?.id === id && local.localId) link(local.localId, undefined);
    } catch {
      setError('Couldn’t remove it. Open Products again to check.');
    } finally {
      setBusy(false);
    }
  }
  return { items, checking: !!key && !checked, savedHere, syncing, conflict, savedId: matchingCopy?.id, savedAt: matchingCopy?.time, hasLocal: !!draft, canSave: available && draft && !savedHere && !syncing, busy, error, save, remove, restore };
}

export function needsPriceCorrection(draft: Draft) {
  const price = piecePrice(draft.price);
  return !!draft.price.trim() && !(price > 0 && price <= 100000);
}

export function resumeProductLabel(draft: Draft) {
  const fixPrice = needsPriceCorrection(draft);
  return 'Finish ' + (draft.name.trim() || 'your new product') + (fixPrice ? ' · Fix price' : '');
}

export function DraftHint({ draft }: { draft: Draft }) {
  const price = piecePrice(draft.price);
  const next = !draft.name.trim() ? 'Add a name' : !draft.price.trim() ? 'Add a price' :
    !(price > 0 && price <= 100000) ? 'Fix the price' : 'Look it over';
  return next === 'Fix the price'
    ? <small>“{draft.price}” isn’t a price. Type it like 14 or 14.50.</small>
    : <strong>{next} to finish this product.</strong>;
}

export function AccountDraftStatus({ time }: { time?: number | null }) {
  return <div role="status">
    <strong>✓ Kept on all your devices{time != null && <time dateTime={new Date(time).toISOString()}>
      {new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
    </time>}</strong>
    <p className={ui.help}>Customers can’t see it. Sign in on any device to finish it.</p>
  </div>;
}

export function AccountCopies({ items, hasLocal, remove, error, busy }: ReturnType<typeof useAccountCopies>) {
  return <>
    {!hasLocal && error && <p role="alert">{error}</p>}
    {items.length > 0 && <details className={ui.disclosure}>
      <summary>Kept on all your devices ({items.length})</summary>
      <p className={ui.help}>Removing one here leaves what you typed on this device alone.</p>
      <Choices noun="unfinished products" pageSize={1} labels={items.map(item => item.draft?.name ?? '')}>
        {items.map(({ id, draft, time }) => <div className={ui.resumeProduct} key={id}>
          <strong>{draft ? draft.name.trim() || 'Untitled product' : 'This one can’t be opened with the way you signed in.'}</strong>
          <small>Kept {new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</small>
          <button className={ui.ghost} type="button" disabled={busy} onClick={() => remove(id)}>Remove it from my other devices</button>
        </div>)}
      </Choices>
    </details>}
  </>;
}
