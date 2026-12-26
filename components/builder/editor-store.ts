// Where the page editor keeps a page: the admin's JSON API (apiStore, app/api/admin/pages/[key]) for
// real sites, or the visitor's browser tab for publiSH's sandbox (components/showcase/SandboxEditor).
// Every method throws an Error with a message the editor can show.
import { LOGO_CHANGED } from '@/lib/builder/logo';
import type { PageDoc } from '@/lib/builder/types';
import type { PageVersion } from '@/lib/builder/store';

export class EditConflictError extends Error {}
/** Publish refused: another logo is on the site since this one was picked (lib/builder/logo.ts). */
export class LogoChangedError extends Error {}

export interface EditorStore {
  saveDraft(doc: PageDoc): Promise<void>;
  /** Makes the draft live; the page's published versions afterwards, when the store keeps them. */
  publish(doc: PageDoc, draftLook?: PageDoc['look']): Promise<{ versions?: PageVersion[] }>;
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
export function apiStore(api: string, initialRevision: string | null = null): EditorStore {
  let revision = initialRevision;
  const checked = (data: { revision?: unknown } | undefined) => {
    if (!data || !(data.revision === null || typeof data.revision === 'string')) throw new Error('Could not confirm the save. Reload to see the latest page.');
    revision = data.revision;
  };
  return {
    async saveDraft(doc) {
      const res = await fetch(api, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc, revision }) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { revision?: unknown } };
      if (!res.ok || !json.success) throw res.status === 409 ? new EditConflictError(json.error || 'This page changed. Reload to see the latest page.') : new Error(json.error || 'Could not save the draft');
      checked(json.data);
    },
    async publish(doc, draftLook) {
      const res = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc, draftLook, revision }) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; code?: string; data?: { versions: PageVersion[]; revision?: unknown } };
      if (json.code === LOGO_CHANGED && json.error) throw new LogoChangedError(json.error);
      if (!res.ok || !json.success) throw res.status === 409 ? new EditConflictError(json.error || 'This page changed. Reload to see the latest page.') : new Error(json.error || 'Could not publish');
      checked(json.data);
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
      const res = await fetch(api, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision }) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { revision?: unknown } };
      if (!res.ok || !json.success) throw res.status === 409 ? new EditConflictError(json.error || 'This page changed. Reload to see the latest page.') : new Error(json.error || 'Could not discard the draft');
      checked(json.data);
    },
    async version(id) {
      const data = await call<PageDoc>(`${api}/versions/${id}`, {}, 'Could not load that version').catch(() => undefined);
      return data ?? null;
    },
  };
}
