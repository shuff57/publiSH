// The page editor saves through a store (components/builder/editor-store.ts). The admin's store must
// carry each confirmed page revision into the next write.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiStore, EditConflictError } from '@/components/builder/editor-store';

const doc = { version: 1, sections: [] };
const ok = (data?: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });

afterEach(() => vi.unstubAllGlobals());

describe('apiStore', () => {
  it('saves, publishes, schedules, unschedules, discards and loads versions on the page API', async () => {
    const calls: [string, string, unknown][] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push([init.method ?? 'GET', url, init.body ? JSON.parse(String(init.body)) : undefined]);
      if (url.endsWith('/schedule') && init.method === 'PUT') return ok({ scheduledAt: '2027-01-01T09:00:00.000Z' });
      if (url.includes('/versions/')) return ok(doc);
      if (init.method === 'POST') return ok({ versions: [{ id: 1 }], revision: 'published' });
      if (init.method === 'PUT') return ok({ revision: 'saved' });
      if (init.method === 'DELETE' && !url.endsWith('/schedule')) return ok({ revision: 'discarded' });
      return ok();
    }));
    const s = apiStore('/api/admin/pages/home');
    await s.saveDraft(doc);
    expect(await s.publish(doc)).toEqual({ versions: [{ id: 1 }] });
    expect(await s.schedule(doc, '2027-01-01T09:00:00.000Z')).toEqual({ scheduledAt: '2027-01-01T09:00:00.000Z' });
    await s.unschedule();
    await s.discard();
    expect(await s.version(7)).toEqual(doc);
    expect(calls.map(([m, u]) => `${m} ${u}`)).toEqual([
      'PUT /api/admin/pages/home',
      'POST /api/admin/pages/home',
      'PUT /api/admin/pages/home/schedule',
      'DELETE /api/admin/pages/home/schedule',
      'DELETE /api/admin/pages/home',
      'GET /api/admin/pages/home/versions/7',
    ]);
    expect(calls[0][2]).toEqual({ doc, revision: null });
    expect(calls[1][2]).toEqual({ doc, revision: 'saved' });
    expect(calls[4][2]).toEqual({ revision: 'published' });
    expect(calls[2][2]).toEqual({ doc, at: '2027-01-01T09:00:00.000Z' });
  });

  it('keeps the old revision after a conflict so a retry cannot overwrite newer edits', async () => {
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ success: false, error: 'This page changed.' }), { status: 409 });
    }));
    const s = apiStore('/x', 'first');
    await expect(s.saveDraft(doc)).rejects.toBeInstanceOf(EditConflictError);
    await expect(s.saveDraft(doc)).rejects.toBeInstanceOf(EditConflictError);
    expect(sent).toEqual([{ doc, revision: 'first' }, { doc, revision: 'first' }]);
  });

  it('passes the API’s own error message on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, error: 'Heading: too long' }), { status: 400 })));
    const s = apiStore('/x');
    await expect(s.saveDraft(doc)).rejects.toThrow('Heading: too long');
    await expect(s.publish(doc)).rejects.toThrow('Heading: too long');
    expect(await s.version(1)).toBeNull();
  });
});
