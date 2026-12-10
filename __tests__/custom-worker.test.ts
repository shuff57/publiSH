import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// custom-worker.js is the deployed Worker entry (wrangler.toml `main`). The privacy page promises the
// retention cleanup "runs automatically once a day", so the scheduled() handler and the cron must exist.
// The real thing was also run under `wrangler dev --test-scheduled` against a local D1 (REMEDIATION_PLAN M8).
const { purge, digest } = vi.hoisted(() => ({
  purge: vi.fn(async () => ({ emailLog: 1 })),
  digest: vi.fn(async () => ({ sent: false, reason: 'nothing due', items: 0 })),
}));

vi.mock('../lib/retention.ts', () => ({ purgeExpiredData: purge }));
vi.mock('../lib/owner-digest.ts', () => ({ sendOwnerDigest: digest }));
vi.mock('../lib/review-requests.ts', () => ({ sendReviewRequests: vi.fn(async () => ({ sent: 0, failed: 0 })) }));
vi.mock('../lib/review-links.ts', () => ({ sendClassReviewRequests: vi.fn(async () => ({ sent: 0, failed: 0 })) }));
vi.mock('../lib/class-reminders.ts', () => ({ sendClassReminders: vi.fn(async () => ({ sent: 0, failed: 0 })) }));
vi.mock('../lib/newsletter-policy.ts', () => ({ listPolicy: vi.fn(async () => ({ on: false, changedAt: null })) }));
vi.mock('../lib/classes-policy.ts', () => ({ classesPolicy: vi.fn(async () => ({ on: false, changedAt: null })) }));
const { due } = vi.hoisted(() => ({ due: vi.fn(async () => 0) }));
vi.mock('../lib/builder/store.ts', () => ({ publishDueSchedules: due }));
const { views } = vi.hoisted(() => ({ views: vi.fn(async () => {}) }));
vi.mock('../lib/page-views.ts', async (orig) => ({ ...(await orig<typeof import('../lib/page-views.ts')>()), purgeViews: views }));

describe('custom-worker.js', () => {
  it('scheduled() runs the retention purge and the owner digest with the DB binding', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const waits: Promise<unknown>[] = [];
    const env = { DB: {} };
    await worker.scheduled({}, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect(purge).toHaveBeenCalledWith(env.DB);
    expect(digest).toHaveBeenCalledWith(env.DB, env);
    expect(due).toHaveBeenCalledWith(env.DB);
    // Visit counts are purged on every site now, not only free trials (lib/page-views.ts).
    expect(views).toHaveBeenCalledWith(env.DB);
    expect(waits).toHaveLength(7); // scheduled pages, visit counts, retention, class reminders, review requests, class review requests, owner digest
  });

  it('a failing purge does not stop the digest and is logged, not thrown', async () => {
    purge.mockRejectedValueOnce(new Error('d1 down'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { default: worker } = await import('../custom-worker.js');
    const waits: Promise<unknown>[] = [];
    await worker.scheduled({}, { DB: {} }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await expect(Promise.all(waits)).resolves.toBeDefined();
    expect(digest).toHaveBeenCalled();
    expect(err).toHaveBeenCalledWith('[retention] purge failed', expect.any(Error));
    err.mockRestore();
  });

  it('wrangler.toml points main at it and schedules a daily cron', () => {
    const toml = readFileSync(join(process.cwd(), 'wrangler.toml'), 'utf8');
    expect(toml).toMatch(/^main = "custom-worker\.js"/m);
    expect(toml).toMatch(/^crons = \["\d+ \d+ \* \* \*"\]/m);
  });
});

describe('a renamed site', () => {
  it('its old address sends every page to the same page on the new one', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const res = await worker.fetch(new Request('https://3d4u.lefthanddev.com/menus/winter?x=1'), { SITE: '3d4u', DB: {}, ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, { waitUntil: () => {} });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://4u3d.lefthanddev.com/menus/winter?x=1');
  });
});
