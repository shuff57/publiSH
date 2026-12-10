import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { boardRows } from '@/lib/publish-owner-sites';
import { applyAction, readFields, type TrialAction } from '@/lib/trials';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';

// The trial buttons on publiSH's own /admin (showcase Worker only): form POST { site, action }. Needs the
// owner session (lib/publish-owner.ts). Changes the ledger row for one hosted site (lib/trials.ts) and
// goes back to /admin; it never reaches the site itself, so nothing here pauses or takes down a Worker.
// `sent` is "Mark as sent": which message was sent is read from the row here (lib/trials.ts markSent), never from the form.
const ACTIONS: TrialAction[] = ['track', 'preview', 'start', 'pause', 'takedown', 'customer', 'save', 'sent'];
const back = (origin: string, query: string) => new Response(null, { status: 303, headers: { location: `${origin}/admin${query}`, 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return back(origin, '?error=signed_out');
  const form = await req.formData().catch(() => null);
  const key = String(form?.get('site') ?? '');
  const action = String(form?.get('action') ?? '') as TrialAction;
  const known = form && ACTIONS.includes(action) ? await boardRows(getD1()).then((rows) => rows.some((r) => r.key === key), () => false) : false;
  if (!form || !known) return back(origin, '?error=trial_failed');
  const fields = action === 'save' ? readFields(form) : null;
  // The site and what was pressed come back with every answer, so the board says what happened, on that card.
  const at = `&site=${encodeURIComponent(key)}&did=${encodeURIComponent(action)}#site-${encodeURIComponent(key)}`;
  if (action === 'save' && !fields) return back(origin, `?error=trial_failed${at}`);
  try {
    await applyAction(getD1(), key, action, fields);
  } catch {
    return back(origin, `?error=trial_failed${at}`);
  }
  return back(origin, `?saved=${encodeURIComponent(key)}${at}`);
}
