import { expect, it, vi } from 'vitest';
import { GET } from '@/app/api/admin/live/route';

const { requireAdmin, goLiveProblems, stripeConnectStatus } = vi.hoisted(() => ({
  requireAdmin: vi.fn(), goLiveProblems: vi.fn(), stripeConnectStatus: vi.fn(),
}));
vi.mock('@/lib/auth/guards', () => ({ requireAdmin }));
vi.mock('@/lib/go-live', () => ({ goLiveProblems }));
vi.mock('@/lib/stripe-connect', async original => ({
  ...await original<typeof import('@/lib/stripe-connect')>(),
  stripeConnectStatus,
}));
vi.mock('@/lib/db', () => ({ getD1: vi.fn() }));

it('checks the admin session before looking at payment setup', async () => {
  requireAdmin.mockResolvedValue({ ok: false, res: new Response(null, { status: 401 }) });
  expect((await GET()).status).toBe(401);
  expect(goLiveProblems).not.toHaveBeenCalled();
});

it.each([true, false])('only returns the current readiness flag when ready is %s', async ready => {
  requireAdmin.mockResolvedValue({ ok: true });
  goLiveProblems.mockReturnValue(ready ? [] : ['internal setup details']);
  const res = await GET();
  expect(res.headers.get('Cache-Control')).toContain('no-store');
  expect(await res.json()).toEqual({ success: true, data: { paymentsReady: ready } });
});

it('reports payments unavailable until Stripe Connect enables card payments', async () => {
  requireAdmin.mockResolvedValue({ ok: true });
  goLiveProblems.mockReturnValue([]);
  stripeConnectStatus.mockResolvedValueOnce('pending').mockResolvedValueOnce('ready');
  expect(await (await GET()).json()).toEqual({ success: true, data: { paymentsReady: false } });
  expect(await (await GET()).json()).toEqual({ success: true, data: { paymentsReady: true } });
});
