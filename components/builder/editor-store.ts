// Where the page editor keeps a page: the admin's JSON API (apiStore, app/api/admin/pages/[key]) for
// real sites, or the visitor's browser tab for publiSH's sandbox (components/showcase/SandboxEditor).
// Every method throws an Error with a message the editor can show.
import type { PageDoc } from '@/lib/builder/types';
import type { PageVersion } from '@/lib/builder/store';

export interface EditorStore {
  saveDraft(doc: PageDoc): Promise<void>;
  /** Makes the draft live; the page's published versions afterwards, when the store keeps them. */
  publish(doc: PageDoc): Promise<{ versions?: PageVersion[] }>;
  schedule(doc: PageDoc, at: string): Promise<{ scheduledAt: string }>;
  unschedule(): Promise<void>;
  /** Throws the draft away. */
  discard(): Promise<void>;
  version(id: number): Promise<PageDoc | null>;
}

async function call<T>(url: string, init: RequestInit, fallback: string): Promise<T | undefined> {
  const res = await fetch(url, init.body ? { ...init, headers: { 'Content-Type': 'application/json' } } : init);
  const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: T };
  if (!res.ok || json.success === false) throw new Error(json.error || fallback);
  return json.data;
}

/** The admin's JSON API for one page. */
export function apiStore(api: string): EditorStore {
  return {
    async saveDraft(doc) {
      const res = await fetch(api, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc }) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not save the draft');
    },
    async publish(doc) {
      const res = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc }) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { versions: PageVersion[] } };
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not publish');
      return { versions: json.data?.versions };
    },
    async schedule(doc, at) {
      const res = await fetch(`${api}/schedule`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc, at }) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { scheduledAt: string } };
      if (!res.ok || !json.success || !json.data) throw new Error(json.error || 'Could not schedule');
      return json.data;
    },
    async unschedule() {
      const res = await fetch(`${api}/schedule`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not cancel the schedule');
    },
    async discard() {
      const res = await fetch(api, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not discard the draft');
    },
    async version(id) {
      const data = await call<PageDoc>(`${api}/versions/${id}`, {}, 'Could not load that version').catch(() => undefined);
      return data ?? null;
    },
  };
}
