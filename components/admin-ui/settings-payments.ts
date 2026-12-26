import type { ConnectStatus } from '@/lib/stripe-connect';
import type { StripeMode } from '@/lib/stripe-mode';

export const PAYMENT_STEPS: Record<ConnectStatus, string> = {
  start: 'Stripe will guide you through setting up your account and bring you back here.',
  pending: 'Stripe setup is in progress. Continue on Stripe to see what’s left.',
  requirements_due: 'Stripe needs more information. Continue on Stripe to review what’s due.',
  ready: 'Card payments are ready.',
  unavailable: 'Payment setup is temporarily unavailable. Ask publiSH to check the Stripe connection.',
  restart: 'Your Stripe account was set up in test mode, so it can’t take real payments. Set up with Stripe again to connect a live account.',
  live_account: 'Your live Stripe account is protected. Ask publiSH for help testing payments on this preview.',
};

/** The mode line on the Set up payments card, for the Worker's Stripe mode (lib/stripe-mode.ts). */
export const PAYMENTS_MODE_LINE = 'Test mode: no real payments.';
export const PAYMENTS_LIVE_LINE = 'Live mode: customers pay real money.';

/** The seller's button: a sandbox account on a live Worker starts again (lib/stripe-connect.ts 'restart'). */
export function paymentsButtonLabel(status: ConnectStatus): string {
  if (status === 'start') return 'Set up with Stripe';
  if (status === 'restart') return 'Set up with Stripe again';
  return 'Continue on Stripe';
}

/**
 * The status line on the Set up payments card. An admin who is not the designated seller gets no button, so the
 * "Stripe will guide you" / "Continue on Stripe" wording would point at nothing: name who can do it instead.
 * Without a configured seller address, or when the connection itself is down or setup is done, the usual line stays.
 */
export function paymentsStatusLine(status: ConnectStatus, canSetUp: boolean, sellerEmail: string | undefined | null, mode?: StripeMode): string {
  if (status === 'ready' && mode === 'test') {
    return 'Card payments are ready. Stay signed in and place a test order using a Stripe test card.';
  }
  const seller = (sellerEmail ?? '').trim();
  if (!canSetUp && seller && (status === 'start' || status === 'pending' || status === 'requirements_due' || status === 'restart')) {
    return `Only ${seller} can set up payments here. Ask them to sign in and choose Set up with Stripe.`;
  }
  return PAYMENT_STEPS[status];
}
