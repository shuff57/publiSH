import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', () => ({ getD1: () => d1(sqlite) }));
vi.mock('@/lib/email/send', () => ({
  sendPrivacyRequestConfirm: async () => ({ success: true, error: null }),
  sendPrivacyRequestAlert: async () => ({ success: true, error: null }),
}));

import { POST as requestPOST } from '@/app/api/privacy/request/route';
import { POST as confirmPOST } from '@/app/api/privacy/confirm/route';
import { requestDataDeletion, deleteDataConfirm } from '@/lib/delete-data-action';

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('missing migration 0037', () => {
  it('POST /api/privacy/request answers JSON the form can show', async () => {
    sqlite.exec('DROP TABLE privacy_request_confirmations');
    const res = await requestPOST(
      new Request('http://localhost/api/privacy/request', {
        method: 'POST',
        body: JSON.stringify({ email: 'a@x.com', type: 'export' }),
        headers: { origin: 'http://localhost:3000', 'cf-connecting-ip': '203.0.113.50' },
      })
    );
    expect(res.status).toBe(500);
    const json = (await res.json()) as { success: boolean; error: string };
    expect(json.success).toBe(false);
    expect(json.error).toMatch(/try again later/);
  });

  it('POST /api/privacy/confirm shows an HTML error page', async () => {
    sqlite.exec('DROP TABLE privacy_request_confirmations');
    const fd = new FormData();
    fd.set('token', 'x'.repeat(64));
    const res = await confirmPOST(
      new Request('http://localhost/api/privacy/confirm', { method: 'POST', body: fd, headers: { 'cf-connecting-ip': '203.0.113.51' } })
    );
    expect(res.status).toBe(500);
    expect(await res.text()).toContain('Something went wrong');
  });
});

describe('requestDataDeletion (DeleteDataButton)', () => {
  const ok = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
  it('does nothing when the admin cancels the confirm dialog', async () => {
    const f = vi.fn();
    const confirm = vi.fn(() => false);
    expect(await requestDataDeletion(7, 'a@x.com', { confirm, fetch: f as unknown as typeof fetch })).toEqual({ status: 'cancelled' });
    expect(confirm).toHaveBeenCalledWith(deleteDataConfirm('a@x.com'))
    expect(deleteDataConfirm('a@x.com')).toContain('a@x.com');
    expect(f).not.toHaveBeenCalled();
  });
  it('posts to the delete-data route and reports success', async () => {
    const f = vi.fn(ok({ success: true }));
    expect(await requestDataDeletion(7, 'a@x.com', { confirm: () => true, fetch: f as unknown as typeof fetch })).toEqual({ status: 'done' });
    expect(f).toHaveBeenCalledWith('/api/admin/privacy-requests/7/delete-data', { method: 'POST' });
  });
  it('surfaces the server error and network failures', async () => {
    expect(await requestDataDeletion(7, 'a@x.com', { confirm: () => true, fetch: ok({ success: false, error: 'No' }) })).toEqual({ status: 'error', message: 'No' });
    expect(await requestDataDeletion(7, 'a@x.com', { confirm: () => true, fetch: ok({ success: false }) })).toEqual({ status: 'error', message: 'Failed' });
    const boom = (async () => { throw new Error('x'); }) as unknown as typeof fetch;
    expect(await requestDataDeletion(7, 'a@x.com', { confirm: () => true, fetch: boom })).toEqual({ status: 'error', message: 'Network error' });
  });
});
