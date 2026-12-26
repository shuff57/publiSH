'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { bodyOf, resolveShared, sameBody, type SharedBody, type SharedInfo } from '@/lib/builder/shared';
import type { PageDoc, Section } from '@/lib/builder/types';

export interface SharedSetup {
  /** False: the site has no shared sections table yet (it needs an update). */
  ready: boolean;
  items: SharedInfo[];
  /** JSON API (app/api/admin/shared). */
  api: string;
}

async function call<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: T };
  if (!res.ok || !json.success) throw new Error(json.error || 'Could not save the shared section');
  return json.data as T;
}

/**
 * The editor's side of shared sections (lib/builder/shared.ts). Words typed into a shared section on the
 * page are its own draft: saved here by themselves, apart from the page's draft, and published with
 * `publish`, never with the page.
 */
export function useShared(setup: SharedSetup | undefined, doc: PageDoc) {
  const api = setup?.api ?? '';
  const [items, setItems] = useState<SharedInfo[]>(setup?.items ?? []);
  /** Each shared section's body as last saved (draft, else published). */
  const saved = useRef<Record<string, SharedBody>>(Object.fromEntries((setup?.items ?? []).map((i) => [i.id, i.body])));
  const [saving, setSaving] = useState<'idle' | 'pending' | 'saving' | 'error'>('idle');
  const [error, setError] = useState('');
  const failedDoc = useRef<PageDoc | null>(null);
  /** The last save's error, for Publish (state is a render behind). */
  const errorRef = useRef('');
  const inflight = useRef<Promise<boolean> | null>(null);
  const docRef = useRef(doc);
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  /** Shared sections on the page whose words differ from what was last saved. */
  const pendingIn = (d: PageDoc) => d.sections.filter((s): s is Section & { shared: string } => !!s.shared && !!saved.current[s.shared] && !sameBody(bodyOf(s), saved.current[s.shared]));

  const saveNow = useCallback(async (): Promise<boolean> => {
    while (inflight.current) if (!(await inflight.current)) return false;
    const todo = pendingIn(docRef.current);
    if (!todo.length) return true;
    setSaving('saving');
    const run = (async () => {
      try {
        for (const s of todo) {
          const body = bodyOf(s);
          const r = await call<{ hasDraft: boolean }>(`${api}/${s.shared}`, 'PUT', { body });
          saved.current[s.shared] = body;
          setItems((list) => list.map((i) => (i.id === s.shared ? { ...i, body, hasDraft: r.hasDraft } : i)));
        }
        setError('');
        failedDoc.current = null;
        errorRef.current = '';
        setSaving(pendingIn(docRef.current).length ? 'pending' : 'idle');
        return true;
      } catch (e) {
        failedDoc.current = docRef.current;
        errorRef.current = e instanceof Error ? e.message : 'Could not save the shared section';
        setError(errorRef.current);
        setSaving('error');
        return false;
      }
    })();
    inflight.current = run;
    try {
      return await run;
    } finally {
      if (inflight.current === run) inflight.current = null;
    }
  }, [api]);

  // Autosave, like the page's draft.
  useEffect(() => {
    if (!pendingIn(doc).length) {
      if (saving === 'pending' && !inflight.current) setSaving('idle');
      return;
    }
    if (saving === 'saving' || (saving === 'error' && failedDoc.current === doc)) return;
    setSaving('pending');
    const t = setTimeout(() => void saveNow(), 900);
    return () => clearTimeout(t);
  }, [doc, saveNow, saving]);

  /** Saves any shared words now: before leaving the page, or before Publish. */
  const flush = useCallback(async () => {
    // Edits can arrive while a request is in flight. Keep saving until the latest committed document is clean.
    do {
      if (!(await saveNow())) return false;
    } while (pendingIn(docRef.current).length);
    return true;
  }, [saveNow]);

  /** A doc loaded from elsewhere (Discard, History) with each shared section's words as they are now. */
  const fresh = useCallback(
    (d: PageDoc) => resolveShared(d, Object.fromEntries(Object.entries(saved.current).map(([id, body]) => [id, { type: d.sections.find((s) => s.shared === id)?.type ?? '', body }])), 'keep'),
    []
  );

  /** A copy of shared section `item` to add to the page, with its words as the editor has them now. */
  const sectionFor = useCallback((item: SharedInfo, id: string): Section => ({ id, type: item.type, shared: item.id, ...structuredClone(saved.current[item.id] ?? item.body) }), []);

  /** "Share this section": the new shared section's id. */
  const create = useCallback(
    async (name: string, s: Section): Promise<SharedInfo> => {
      const item = await call<SharedInfo>(api, 'POST', { name, type: s.type, body: bodyOf(s) });
      saved.current[item.id] = item.body;
      setItems((list) => [...list, item].sort((a, b) => a.name.localeCompare(b.name)));
      return item;
    },
    [api]
  );

  /** Its own Publish: every published page that uses it shows it now. */
  const publish = useCallback(
    async (id: string) => {
      if (!(await saveNow())) throw new Error(errorRef.current || 'Could not save the shared section');
      // The server publishes its stored draft: the newest, whichever editor saved it.
      await call(`${api}/${id}`, 'POST', {});
      setItems((list) => list.map((i) => (i.id === id ? { ...i, hasDraft: false } : i)));
    },
    [api, saveNow]
  );

  /** After this page is published: it now shows the shared sections it uses. */
  const pagePublished = useCallback((d: PageDoc, pageName: string) => {
    const on = new Set(d.sections.map((s) => s.shared).filter(Boolean));
    setItems((list) =>
      list.map((i) => {
        const here = on.has(i.id);
        const live = i.usage.live.filter((n) => n !== pageName);
        const draft = i.usage.draft.filter((n) => n !== pageName);
        return { ...i, usage: { live: here ? [...live, pageName] : live, draft } };
      })
    );
  }, []);

  const pending = pendingIn(doc).map((s) => s.shared);
  /** Has changes visitors don't see: saved as a draft, or typed and not saved yet. */
  const waiting = (id: string) => pending.includes(id) || !!items.find((i) => i.id === id)?.hasDraft;

  return { ready: !!setup?.ready, items, saving, error, flush, fresh, sectionFor, create, publish, pagePublished, waiting };
}
