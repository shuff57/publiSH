import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { ownFlags, setClientReportOff, setTick, tickAllowed, todoMonth } from '@/lib/marketing-todo';
import { isHandTick } from '@/lib/marketing-todo-items';

export const dynamic = 'force-dynamic';

// PUT /api/admin/marketing, the client's own to-do on Admin → Report (lib/marketing-todo.ts), signed-in admin only:
// - { tick, done }: one hand tick for THIS month (the server picks the month, on the site's calendar). Only the
//   ticks the client sets by hand, and only for items that show on this site: the ones the site ticks itself
//   (reviews, Checks) can't be set from here.
// - { reportOff }: the client's own off switch for the monthly report email.
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = (json.body ?? {}) as { tick?: unknown; done?: unknown; reportOff?: unknown };
  const db = getD1();
  if (typeof body.reportOff === 'boolean' && body.tick === undefined) {
    await setClientReportOff(db, body.reportOff);
    return ok({ reportOff: body.reportOff });
  }
  if (!isHandTick(body.tick) || typeof body.done !== 'boolean') return fail('That isn’t something you tick by hand.');
  if (!(await tickAllowed(db, body.tick, await ownFlags()))) return fail('That isn’t on your list this month.');
  const month = todoMonth();
  await setTick(db, month, body.tick, body.done);
  return ok({ month, tick: body.tick, done: body.done });
}
