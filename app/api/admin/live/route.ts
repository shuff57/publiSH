import { getD1 } from '@/lib/db';
import { goLiveProblems, setShopStatus } from '@/lib/go-live';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';

// PUT /api/admin/live: the Go Live switch and the offline message. Going live is refused while
// checkout cannot take payments (goLiveProblems); going offline always works.
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { live?: unknown; offlineMessage?: unknown };
  const update: { live?: boolean; offlineMessage?: string } = {};
  if (b.live !== undefined) {
    if (typeof b.live !== 'boolean') return fail('live must be true or false.');
    if (b.live) {
      const problems = goLiveProblems();
      if (problems.length) return fail(`Not ready to go live: ${problems.join(' ')}`, 409);
    }
    update.live = b.live;
  }
  if (b.offlineMessage !== undefined) {
    if (typeof b.offlineMessage !== 'string') return fail('The offline message must be text.');
    const m = b.offlineMessage.trim();
    if (!m) return fail('Write a short message for the offline page.');
    if (m.length > 300) return fail('The offline message can be at most 300 characters.');
    update.offlineMessage = m;
  }
  await setShopStatus(getD1(), update);
  return ok(update);
}
