// publiSH's hosting terms (publish.lefthanddev.com/terms): what a client agrees to when they pay the setup
// fee or start a subscription. Plain language, drafted 2026-12-09 for the OWNER to rewrite in their own
// voice: this is not legal advice, and refunds, liability and how long content is kept want a
// professional's read before the page goes public.
//
// Every number that has been decided comes from where it is decided (prices: lib/hosting-plans.ts; the two
// 14-day periods: lib/billing.ts), so the page cannot drift from what the board and the daily check do.
// Every choice that is still the owner's is a [bracketed phrase]. The page CANNOT go public while any is
// left (termsPublic below), and it stays a 404 to everyone but the signed-in owner until then.
import { LAPSE_GRACE_DAYS, LAPSE_HOLD_DAYS } from '@/lib/billing';
import { HOSTING_MONTHLY, hostingPrice } from '@/lib/hosting-plans';

export type Block = { p: string } | { ul: string[] };
export interface Section {
  heading: string;
  blocks: Block[];
}
export interface HostingTerms {
  /** "[date]" until the owner sets it: a bracket, so it too holds the page back. */
  updated: string;
  sections: Section[];
}

export const TERMS_URL = 'https://publish.lefthanddev.com/terms';

export const HOSTING_TERMS: HostingTerms = {
  updated: '[date]',
  sections: [
    {
      heading: '',
      blocks: [
        {
          p: 'These are the terms for having a website hosted by us, using publiSH. By paying the setup fee or starting a subscription you agree to them. If anything here is unclear, ask before you pay.',
        },
      ],
    },
    {
      heading: 'The free trial',
      blocks: [
        {
          ul: [
            'A new site is live and free for two calendar months from the day it is started. We will tell you the end date.',
            'During the trial the site is limited: there is no online checkout, no custom domain, no email list and no mailbox, and the design options are limited. Search engines can find it, and we count how many people visit (a total for each day and page, with no personal details).',
            'Before the trial ends we will send you a reminder. If you do not want to continue you do not need to do anything: the site is paused, and later taken down.',
            'Pausing and taking down never delete your pages, photos or products. If you come back, we can switch the site on again [owner to decide: restart the two months, or on terms agreed then].',
          ],
        },
      ],
    },
    {
      heading: 'Moving forward',
      blocks: [
        {
          ul: [
            `To keep the site live and unlock the paid features you pay a one-time setup fee of [amount, agreed with you for your site] and a monthly subscription: Site $${HOSTING_MONTHLY.site} a month or Shop $${HOSTING_MONTHLY.shop} a month, or $${hostingPrice('site', 'year')} or $${hostingPrice('shop', 'year')} a year (the yearly price saves two months).`,
            'The setup fee covers moving the site to your own domain, setting up your email and, on a Shop plan, connecting your shop and payments, plus the changes you have asked for. It is [non-refundable once setup has started, or refundable until setup starts: owner to decide].',
            'Payments are taken by Stripe. We never see or keep your card details.',
          ],
        },
      ],
    },
    {
      heading: 'If a payment fails',
      blocks: [
        {
          ul: [
            'If a payment fails, Stripe emails you with a link to update your card, and tries the payment again over the next days.',
            `You have ${LAPSE_GRACE_DAYS} days from the first failed payment to put it right.`,
            'If it is not fixed in that time the site is paused: visitors see a notice that it is unavailable. You can still sign in to your admin and reach your orders and data.',
            `If it stays unpaid for a further ${LAPSE_HOLD_DAYS} days the site is taken down. Nothing is deleted: we keep your content [for how long, or for as long as we are able: owner to decide], and you can bring the site back by paying what is owed [or a reduced reactivation amount: owner to decide].`,
          ],
        },
      ],
    },
    {
      heading: 'Cancelling',
      blocks: [
        {
          ul: [
            'You can cancel your subscription at any time from the link in your payment emails, or by emailing [email address]. [Whether the site stays live to the end of the period you have paid for, and whether anything is refunded: owner to decide.]',
            'On request we will give you a copy of your content [as a zip of your pages, photos and product list], available for [how long: owner to decide].',
          ],
        },
      ],
    },
    {
      heading: 'Your content and your domain',
      blocks: [
        {
          ul: [
            'You own your content: your words, photos, products and business name. You give us permission to host and show it so the site works.',
            'You are responsible for what you publish, and for having the right to use your photos and words. We may pause a site that breaks the law or harms others [owner to confirm the wording].',
            'A domain we register for you is registered in your name [owner to confirm]. If you move away, we will help you move it.',
          ],
        },
      ],
    },
    {
      heading: 'What we promise, and what we do not',
      blocks: [
        {
          ul: [
            'We will host the site, keep it secure, and fix problems we cause [owner may add a time limit here].',
            'We cannot promise that it will never go down, or that search engines or customers will find you. [Owner: whether to state an uptime target; best left out unless it can be kept.]',
            '[Limit of liability: the owner decides the wording, ideally with a professional.]',
          ],
        },
      ],
    },
    {
      heading: 'Privacy',
      blocks: [
        {
          p: 'How we handle your information, and your visitors’, is in our privacy policy at publish.lefthanddev.com/privacy. The trial’s visit count keeps no addresses, cookies or personal details.',
        },
      ],
    },
    {
      heading: 'Changes to these terms',
      blocks: [{ p: 'If we change these terms we will tell you by email at least [number of] days before they apply to you.' }],
    },
    {
      heading: 'Contact',
      blocks: [{ p: '[Business name], [postal address], [email address].' }],
    },
  ],
};

const BRACKET = /\[[^\]]+\]/g;

/** Every text the terms hold, in order. */
const texts = (t: HostingTerms): string[] => [t.updated, ...t.sections.flatMap((s) => [s.heading, ...s.blocks.flatMap((b) => ('p' in b ? [b.p] : b.ul))])];

/** The choices still to make: every [bracketed phrase]. */
export function termsPlaceholders(t: HostingTerms = HOSTING_TERMS): string[] {
  return texts(t).flatMap((s) => s.match(BRACKET) ?? []);
}

/** Whether the owner has made every choice (none left in brackets). */
export const termsReady = (t: HostingTerms = HOSTING_TERMS) => termsPlaceholders(t).length === 0;

/**
 * Whether the page is public: only when the owner has switched it on (PUBLISH_TERMS = "live" on publiSH's
 * Worker) AND no choice is left in brackets. Either one missing keeps it a 404 for everyone but the owner.
 */
export function termsPublic(env: Record<string, unknown>, t: HostingTerms = HOSTING_TERMS): boolean {
  return env.PUBLISH_TERMS === 'live' && termsReady(t);
}
