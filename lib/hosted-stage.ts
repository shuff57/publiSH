// The few rules about a hosted site's ledger row (lib/trials.ts) that publiSH's daily job needs too: its stage
// (preview, trial or live) and whether it is open, paused or down, plus each site's staging address. Kept here,
// with relative imports only, so the cron (custom-worker.js → lib/monthly-report-send.ts) and the board read a
// site's stage the same way. lib/trials.ts and lib/publish-owner-sites.ts re-export them.
import { resolveSiteKey } from './sites';

/** What a trial site shows: its pages, or a "this preview has ended" page (503 either way: it can come back). */
export type SiteState = 'open' | 'paused' | 'down';

/** The parts of a ledger row the stage is read from. */
export interface StageFields {
  status: string;
  trialEndsAt: string | null;
  billing: string;
  stripeSubscriptionId: string;
}

const DAY = 86_400_000;

/** Whole days until `endsAt` (rounded up: the last day counts as 0 left only once it has passed). */
export function daysLeft(endsAt: string, now: Date): number {
  return Math.ceil((new Date(endsAt).getTime() - now.getTime()) / DAY);
}

/**
 * The state a site should be in right now. A trial whose last day has passed is paused with no click
 * (the owner is still reminded and decides what next); paused and taken down stay until the owner
 * restarts the two months or marks them a customer. A site with no row, a preview not yet sent, and a
 * customer are open. Nothing is deleted in any state.
 */
export function siteState(s: StageFields | null | undefined, now: Date = new Date()): SiteState {
  if (!s) return 'open';
  if (s.status === 'taken_down') return 'down';
  if (s.status === 'paused') return 'paused';
  if (s.status === 'trial' && s.trialEndsAt && daysLeft(s.trialEndsAt, now) < 0) return 'paused';
  return 'open';
}

/**
 * The stage a site whose stage comes from the board shows (lib/site-stage.ts): preview, trial, or live for a
 * customer. A paused or taken-down site keeps the stage it was paused in (a customer's is live, so only its
 * public pages wait); the pause itself is siteState's. null: no row, so the site keeps what it has.
 */
export function stageFor(s: StageFields | null | undefined): 'preview' | 'trial' | 'live' | null {
  if (!s) return null;
  if (s.status === 'preview') return 'preview';
  if (s.status === 'trial') return 'trial';
  if (s.status === 'customer') return 'live';
  return s.billing || s.stripeSubscriptionId ? 'live' : 'trial';
}

/** The wrangler env and workers.dev address of a site's staging copy (scripts/deploy-staging.sh). */
// 4U3D's staging copy is the top-level [env.staging] (Worker 4u3d-staging); an old key (3d4u) means the same site.
export const stagingEnv = (key: string) => (resolveSiteKey(key) === '4u3d' ? 'staging' : `${key}-staging`);
export const stagingUrl = (key: string) => `https://${resolveSiteKey(key) === '4u3d' ? '4u3d-staging' : `${key}-staging`}.your-account.workers.dev`;
