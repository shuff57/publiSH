import { resolveSiteKey } from '@/lib/sites';
import { currentOwner, ownerEnv, sameOrigin } from '@/lib/publish-owner';
import { boardRows, stageFromBoard } from '@/lib/publish-owner-sites';
import { applyAction, blankSite, readFields, readLedger, type TrialAction } from '@/lib/trials';
import { syncAfterChange } from '@/lib/billing-addons';
import { clearTakenDown } from '@/lib/search-takedown';
import { launchIssue, needsLaunchReview, readLaunchReadiness } from '@/lib/launch-readiness';
import { readDomains } from '@/lib/custom-domains';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// The trial buttons on publiSH's own /admin (showcase Worker only): form POST { site, action }. Needs the
// owner session (lib/publish-owner.ts). Changes the ledger row for one hosted site (lib/trials.ts) and
// goes back to /admin. Before a board-managed site goes live, read its launch requirements.
// `sent` is "Mark as sent": which message was sent is read from the row here (lib/trials.ts markSent), never from the form.
// Pause, Take down and Customer also bring the client's monthly add-on items on their hosting subscription in line
// (lib/billing-addons.ts): none while paused or taken down, back once a paying customer again. Take down also takes
// the client's Google Search Console access off (lib/search-takedown.ts); a failure says so here and is retried nightly.
const ACTIONS: TrialAction[] = ['track', 'preview', 'start', 'pause', 'takedown', 'customer', 'save', 'sent'];
const back = (origin: string, query: string) => new Response(null, { status: 303, headers: { location: `${origin}/admin${query}`, 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return back(origin, '?error=signed_out');
  const form = await req.formData().catch(() => null);
  const key = resolveSiteKey(String(form?.get('site') ?? ''));
  const action = String(form?.get('action') ?? '') as TrialAction;
  const db = getD1();
  const row = form && ACTIONS.includes(action) ? await boardRows(db).then((rows) => rows.find((r) => r.key === key && !r.staging) ?? rows.find((r) => r.key === key), () => undefined) : undefined;
  if (!form || !row) return back(origin, '?error=trial_failed');
  const fields = action === 'save' ? readFields(form) : null;
  // The site and what was pressed come back with every answer, so the board says what happened, on that card.
  const at = `&site=${encodeURIComponent(key)}&did=${encodeURIComponent(action)}#site-${encodeURIComponent(key)}`;
  if (siteContactScope(publishLoginEnv()).active && ['pause', 'takedown', 'customer'].includes(action)) return back(origin, `?error=trial_scoped${at}`);
  if (action === 'save' && !fields) return back(origin, `?error=trial_failed${at}`);
  try {
    if (action === 'customer' && (row.provisioned || stageFromBoard(key))) {
      const current = (await readLedger(db)).get(key) ?? blankSite(key);
      if (needsLaunchReview(true, current)) {
        const base = siteContactScope(publishLoginEnv()).base(key, row.url);
        if (!base) return back(origin, `?error=launch_scoped${at}`);
        const [readiness, domains] = await Promise.all([readLaunchReadiness(base), readDomains(db)]);
        const problem = launchIssue(readiness, domains.get(key)?.status, form.get('contact_tested') === 'on', form.get('hosted_approved') === 'on');
        if (problem) return back(origin, `?error=${problem}${at}`);
      }
    }
    await applyAction(db, key, action, fields);
  } catch {
    return back(origin, `?error=trial_failed${at}`);
  }
  if ((action === 'pause' || action === 'takedown' || action === 'customer') && (await syncAfterChange(getD1(), key)) === 'failed') return back(origin, `?error=billing_addons${at}`);
  if (action === 'takedown') {
    const done = await clearTakenDown(getD1(), ownerEnv(), key).catch(() => ({ cleared: 0, failed: 1 }));
    if (done.failed) return back(origin, `?error=search_takedown${at}`);
  }
  return back(origin, `?saved=${encodeURIComponent(key)}${at}`);
}
