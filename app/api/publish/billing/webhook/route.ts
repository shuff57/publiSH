import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { billingChange } from '@/lib/billing';
import { toBillingEvent, watermarkFor, type StripeEvent } from '@/lib/billing-events';
import { applyBillingPatch, eventSeen, recordEvent } from '@/lib/billing-store';
import { ownerSiteRows } from '@/lib/publish-owner-sites';
import { site } from '@/lib/site';
import { verifyWebhookSignature } from '@/lib/stripe';
import { blankSite, readLedgerStrict } from '@/lib/trials';

// POST /api/publish/billing/webhook (publiSH's Worker only): Stripe tells the owner's ledger about
// hosting payments (docs/self-serve-signup-design.md 6a). Not the shops' webhook (app/api/stripe/webhook):
// it has its own secret, PUBLISH_STRIPE_WEBHOOK_SECRET, and only ever changes the ledger. A request is
// believed only if Stripe's signature on it checks out; there is no session and no same-origin check,
// because Stripe is not a browser. A mistake here is safe to retry: each Stripe event is applied once.
//
// Answers: 404 off publiSH's Worker, 503 until the secret is set, 400 for a bad signature or body,
// 200 for an event dealt with or deliberately ignored (the reason is in the body, which Stripe's dashboard
// shows), and 500 only when the ledger could not be written (Stripe then sends it again).
export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  const secret = (process.env as Record<string, string | undefined>).PUBLISH_STRIPE_WEBHOOK_SECRET;
  if (!secret) return new NextResponse('Billing is not set up', { status: 503 });

  const raw = await req.text();
  const check = await verifyWebhookSignature(raw, req.headers.get('stripe-signature') ?? '', secret);
  if (!check.valid) return new NextResponse(`Invalid signature: ${check.error}`, { status: 400 });

  let event: StripeEvent;
  try {
    event = JSON.parse(raw) as StripeEvent;
  } catch {
    return new NextResponse('Not JSON', { status: 400 });
  }
  if (typeof event?.id !== 'string' || typeof event.type !== 'string' || typeof event.created !== 'number') {
    return new NextResponse('Not a Stripe event', { status: 400 });
  }

  try {
    const db = getD1();
    if (await eventSeen(db, event.id)) return NextResponse.json({ received: true, duplicate: true });

    // Every site we host counts, even one with no ledger row yet; anything else is not ours.
    // The strict read: if the ledger can't be read the answer is 500 and Stripe tries again, never "no change".
    const ledger = await readLedgerStrict(db);
    for (const r of ownerSiteRows()) if (!ledger.has(r.key)) ledger.set(r.key, blankSite(r.key));

    const mapped = toBillingEvent(event, ledger);
    if (mapped.kind === 'ignore') {
      await recordEvent(db, event.id);
      return NextResponse.json({ received: true, ignored: mapped.reason });
    }
    const current = ledger.get(mapped.key)!;
    // Move the site's watermark even when the change itself is nothing (a "paid" for a site already paid
    // up), so a failure that happened earlier but arrives later can't undo it.
    const patch = { ...billingChange(current, mapped.event), ...watermarkFor(current, mapped) };
    await applyBillingPatch(db, mapped.key, patch);
    await recordEvent(db, event.id);
    return NextResponse.json({ received: true, site: mapped.key, changed: Object.keys(patch) });
  } catch {
    return new NextResponse('Could not write the ledger', { status: 500 });
  }
}
