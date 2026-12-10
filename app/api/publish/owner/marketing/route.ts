import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { ownerSiteRows } from '@/lib/publish-owner-sites';
import { cleanEmail } from '@/lib/owner-input';
import { isTask, saveClient, saveReportNote, setTask, TASKS } from '@/lib/marketing';
import { MONTH } from '@/lib/signed-report';
import { getD1 } from '@/lib/db';
import { site, siteTimeZone } from '@/lib/site';
import { localDay } from '@/lib/monthly-report';

// The Marketing tab's forms (publiSH's /admin/marketing, lib/marketing.ts): form POST { site, action, ... }.
// Needs the owner session. Records only: nothing here reaches a client site.
const ACTIONS = ['enable', 'disable', 'tasks', 'note', 'client'] as const;
type Action = (typeof ACTIONS)[number];
const back = (origin: string, key: string, query: string) =>
  new Response(null, { status: 303, headers: { location: `${origin}/admin/marketing?site=${encodeURIComponent(key)}&${query}#mk-${encodeURIComponent(key)}`, 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return new Response(null, { status: 303, headers: { location: `${origin}/admin?error=signed_out` } });
  const form = await req.formData().catch(() => null);
  const key = String(form?.get('site') ?? '');
  const action = String(form?.get('action') ?? '') as Action;
  if (!form || !ownerSiteRows().some((r) => r.key === key && !r.staging) || !ACTIONS.includes(action)) {
    return new Response(null, { status: 303, headers: { location: `${origin}/admin/marketing?error=failed` } });
  }
  const db = getD1();
  try {
    if (action === 'enable' || action === 'disable') await saveClient(db, key, { enabled: action === 'enable' });
    else if (action === 'tasks') {
      const ticked = new Set(form.getAll('task').map(String).filter(isTask));
      const month = localDay(new Date(), siteTimeZone()).month;
      for (const t of TASKS) await setTask(db, key, month, t.id, ticked.has(t.id));
    } else if (action === 'note') {
      const month = String(form.get('month') ?? '');
      if (!MONTH.test(month)) return back(origin, key, 'error=failed');
      await saveReportNote(db, key, month, String(form.get('note') ?? '').trim());
    } else {
      const raw = String(form.get('email') ?? '').trim();
      const email = raw ? cleanEmail(raw) : '';
      if (email === null) return back(origin, key, 'error=email');
      await saveClient(db, key, { reportEmail: email, notes: String(form.get('notes') ?? '').trim() });
    }
  } catch (err) {
    console.error('[marketing] save failed', err instanceof Error ? err.name : 'error');
    return back(origin, key, 'error=failed');
  }
  return back(origin, key, `did=${action}`);
}
