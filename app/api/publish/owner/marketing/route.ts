import { resolveSiteKey } from '@/lib/sites';
import { ADD_ON_READY } from '@/lib/hosting-plans';
import { applyNewPrices, clearHolds, ownerStripe, syncAfterChange } from '@/lib/billing-addons';
import { cleanCompetitor } from '@/lib/seo-tracking';
import { rankingsDomainFor } from '@/lib/seo-targets';
import { readDomains } from '@/lib/custom-domains';
import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { cleanEmail } from '@/lib/owner-input';
import { addMinutes, cleanMailBudgets, cleanMinutes, cleanRate, clientOf, isPartId, marketingSites, MINUTES_NOTE_MAX, removeMinutes, saveClient, saveHourlyRate, saveMailBudget, saveMailCap } from '@/lib/marketing';
import { isMailCapStep } from '@/lib/marketing-todo-items';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// The Marketing tab's forms (publiSH's /admin/marketing, lib/marketing.ts): form POST { action, site?, ... }.
// Needs the owner session. The owner never ticks a client's to-do (that's the client's, on their own site):
// - report: the monthly report on or off for one client;
// - addons: haSHtag, email newsletters and own mail server for one client (only the site itself reads them: app/api/publish/marketing-flags);
//   with SEO tracking's competitor and rankings domain (the latter checked against what the site really serves, when changed);
//   a ready monthly one ticked or unticked is added to or removed from the client's hosting subscription (lib/billing-addons.ts);
// - bill: "Bill it again" / "Bill now": forgets add-ons held after being removed in Stripe, and syncs the subscription;
// - apply_prices: "Apply new prices" (not about one site): every subscription's add-ons moved to today's prices, only with
//   the box ticked that says every subscriber was told 30 days before (owner, 2026-12-12; the terms promise it);
// - mailcap: the hourly campaign cap for one client, one of MAIL_CAP_STEPS, only while the newsletters add-on is for sale and on;
// - client: where the report goes, and the owner's notes;
// - minutes / unminutes: add or remove a row of the minutes log;
// - rate: the owner's hourly rate, the basis the flat setup prices are compared at (not about one site);
// - budget: the shared newsletter address's emails an hour and a day, all clients together (not about one site), only
//   while the newsletters add-on is for sale; the day at least the hour.
const ACTIONS = ['report', 'addons', 'bill', 'apply_prices', 'mailcap', 'client', 'minutes', 'unminutes', 'rate', 'budget'] as const;
type Action = (typeof ACTIONS)[number];
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const go = (location: string) => new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store' } });
const back = (origin: string, key: string, query: string) => go(`${origin}/admin/marketing?site=${encodeURIComponent(key)}&${query}#mk-${encodeURIComponent(key)}`);

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return go(`${origin}/admin?error=signed_out`);
  const form = await req.formData().catch(() => null);
  const action = String(form?.get('action') ?? '') as Action;
  if (!form || !ACTIONS.includes(action)) return go(`${origin}/admin/marketing?error=failed`);
  const db = getD1();
  const scope = siteContactScope(publishLoginEnv());
  if (scope.active && (action === 'bill' || action === 'apply_prices')) return go(`${origin}/admin/marketing?error=billing_scoped`);

  if (action === 'rate') {
    const typed = String(form.get('amount') ?? '').trim();
    const cents = cleanRate(typed);
    // A refused rate comes back to its box, ready to fix (the board's rule for money it can't read).
    if (cents === undefined) return go(`${origin}/admin/marketing?error=rate&rate=${encodeURIComponent(typed.slice(0, 24))}#mk-rate`);
    try {
      await saveHourlyRate(db, cents);
    } catch (err) {
      console.error('[marketing] rate not saved', err instanceof Error ? err.name : 'error');
      return go(`${origin}/admin/marketing?error=failed#mk-rate`);
    }
    return go(`${origin}/admin/marketing?did=rate#mk-rate`);
  }

  if (action === 'budget') {
    const b = cleanMailBudgets(form.get('budget'), form.get('day'));
    if (!ADD_ON_READY.newsletters || b === null) return go(`${origin}/admin/marketing?error=budget#mk-budget`);
    try {
      await saveMailBudget(db, b);
    } catch (err) {
      console.error('[marketing] budget not saved', err instanceof Error ? err.name : 'error');
      return go(`${origin}/admin/marketing?error=failed#mk-budget`);
    }
    return go(`${origin}/admin/marketing?did=budget#mk-budget`);
  }

  if (action === 'apply_prices') {
    if (form.get('confirm') !== 'on') return go(`${origin}/admin/marketing?error=prices_confirm#mk-prices`);
    const o = ownerStripe();
    if (!o) return go(`${origin}/admin/marketing?error=billing_off#mk-prices`);
    let r: Awaited<ReturnType<typeof applyNewPrices>>;
    try {
      r = await applyNewPrices(db, o);
    } catch (err) {
      // Its table (migration 0109) not there yet, or the database said no: nothing moved.
      console.error('[billing] new prices not applied', err instanceof Error ? err.name : 'error');
      return go(`${origin}/admin/marketing?error=prices_off#mk-prices`);
    }
    // Overdue sites move once they pay (their move waits in addon_price_moves): the board says so.
    return go(`${origin}/admin/marketing?${r.failed ? 'error=prices' : r.waiting ? 'did=prices_later' : 'did=apply_prices'}#mk-prices`);
  }

  const key = resolveSiteKey(String(form.get('site') ?? ''));
  const onBoard = (await marketingSites(db)).find((s) => s.key === key);
  if (!onBoard) return go(`${origin}/admin/marketing?error=failed`);
  try {
    if (action === 'report') await saveClient(db, key, { enabled: form.get('report') === 'on' });
    // An add-on not for sale yet (ADD_ON_READY) has its box disabled, so it isn't posted: leave whatever is saved alone.
    else if (action === 'addons') {
      // The competitor watched (SEO tracking): a host name, or "" for none. A form without the field leaves it alone.
      const competitor = form.has('seo_competitor') ? cleanCompetitor(form.get('seo_competitor')) : undefined;
      if (competitor === null) return back(origin, key, 'error=competitor');
      // The rankings domain (SEO tracking only): checked only when it changes, so saving other add-ons never asks the site.
      let rankings: string | undefined;
      if (form.has('seo_domain') && String(form.get('seo_domain') ?? '').trim().toLowerCase() !== onBoard.client.seoDomain) {
        const d = (await readDomains(db)).get(key);
        const base = scope.base(key, onBoard.url);
        if (!base) return back(origin, key, 'error=seo_domain_scoped');
        const r = await rankingsDomainFor(form.get('seo_domain'), { url: base, own: d ? { hostname: d.hostname, inUseAt: d.inUseAt } : null });
        if ('refused' in r) return back(origin, key, `error=${r.refused}`);
        rankings = r.host;
      }
      await saveClient(db, key, {
        ...(ADD_ON_READY.hashtag ? { hashtag: form.get('hashtag') === 'on' } : {}),
        ...(ADD_ON_READY.newsletters ? { newsletters: form.get('newsletters') === 'on' } : {}),
        ...(ADD_ON_READY.mail ? { ownMail: form.get('own_mail') === 'on' } : {}),
        ...(ADD_ON_READY.seo ? { seo: form.get('seo') === 'on' } : {}),
        ...(competitor !== undefined ? { seoCompetitor: competitor } : {}),
        ...(rankings !== undefined ? { seoDomain: rankings } : {}),
      });
      // Saved either way; the subscription follows the ticks. A Stripe failure is said on the card, with "Bill now". An
      // overdue site's billing waits until it pays: the card says so.
      const r = scope.active ? 'off' : await syncAfterChange(db, key);
      if (r === 'failed') return back(origin, key, 'error=billing');
      if (r === 'waiting') return back(origin, key, 'did=addons_later');
    } else if (action === 'bill') {
      await clearHolds(db, key);
      const r = await syncAfterChange(db, key);
      if (r === 'waiting') return back(origin, key, 'did=bill_later');
      if (r !== 'ok') return back(origin, key, r === 'off' ? 'error=billing_off' : 'error=billing');
    }
    else if (action === 'mailcap') {
      const cap = Number(form.get('cap'));
      if (!ADD_ON_READY.newsletters || !(await clientOf(db, key)).newsletters || !isMailCapStep(cap)) return back(origin, key, 'error=mailcap');
      await saveMailCap(db, key, cap);
    } else if (action === 'client') {
      const raw = String(form.get('email') ?? '').trim();
      const email = raw ? cleanEmail(raw) : '';
      if (email === null) return back(origin, key, 'error=email');
      await saveClient(db, key, { reportEmail: email, notes: String(form.get('notes') ?? '').trim() });
    } else if (action === 'minutes') {
      const day = String(form.get('day') ?? '');
      const part = form.get('part');
      const minutes = cleanMinutes(form.get('minutes'));
      if (!DAY.test(day) || !isPartId(part) || minutes === null) return back(origin, key, 'error=minutes');
      await addMinutes(db, { key, day, part, minutes, note: String(form.get('note') ?? '').trim().slice(0, MINUTES_NOTE_MAX) });
    } else {
      const id = Number(form.get('id'));
      if (!Number.isInteger(id) || id <= 0) return back(origin, key, 'error=failed');
      await removeMinutes(db, key, id);
    }
  } catch (err) {
    console.error('[marketing] save failed', err instanceof Error ? err.name : 'error');
    return back(origin, key, 'error=failed');
  }
  return back(origin, key, `did=${action}`);
}
