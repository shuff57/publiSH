// publiSH's hosting terms (publish.lefthanddev.com/terms): what a client agrees to when they pay the setup
// fee or start a subscription. Plain language, drafted 2026-12-09 for the OWNER to rewrite in their own
// voice: this is not legal advice, and refunds, liability and how long content is kept want a
// professional's read before the page goes public.
//
// Every number that has been decided comes from where it is decided (prices, setup fees and add-ons:
// lib/hosting-plans.ts; the two 14-day periods: lib/billing.ts), so the page cannot drift from what the board and the daily check do.
// Every choice that is still the owner's is a [bracketed phrase]. The page CANNOT go public while any is
// left (termsPublic below), and it stays a 404 to everyone but the signed-in owner until then.
import { LAPSE_GRACE_DAYS, LAPSE_HOLD_DAYS } from '@/lib/billing';
import { ADD_ONS, HOSTING_MONTHLY, SETUP_FEE, YEARLY_MONTHS, hostingPrice } from '@/lib/hosting-plans';
import { SUPPORT } from '@/lib/support';
import { salesBandsText, SHOP_SHARE_HOLDS, SHOP_SHARE_REFUNDS, SHOP_SHARE_SALES, SHOP_SHARE_TIMING } from '@/lib/sales-share';

/** A paragraph, a bullet list, or a sub-heading inside a section. */
export type Block = { p: string } | { ul: string[] } | { h3: string };
export interface Section {
  heading: string;
  blocks: Block[];
}
export interface HostingTerms {
  /** "[date]" until the page goes public (owner 2026-12-11: the date is the go-public day): a bracket, so it holds the page back. */
  updated: string;
  sections: Section[];
}

export const TERMS_URL = 'https://publish.lefthanddev.com/terms';
/** Where clients write to cancel or ask (settled by the owner 2026-12-10). */
export const SUPPORT_EMAIL = SUPPORT;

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
            'Pausing and taking down never delete your pages, photos or products. If you come back, we can switch the site on again. The free two months do not start over: you have used your trial.',
          ],
        },
      ],
    },
    {
      heading: 'Moving forward',
      blocks: [
        {
          ul: [
            `To keep the site live and unlock the paid features you pay a one-time setup fee of $${SETUP_FEE.site} for a Site or $${SETUP_FEE.shop} for a Shop. Hosting costs $${HOSTING_MONTHLY.site} a month or $${hostingPrice('site', 'year')} a year for a Site, and $${HOSTING_MONTHLY.shop} a month or $${hostingPrice('shop', 'year')} a year for a Shop. The Shop plan also includes a share of eligible sales.`,
            'The setup fee covers moving the site to your own domain, setting up your email and, on a Shop plan, connecting your shop and payments, plus the changes you have asked for. It is refundable until setup starts, which is the setup call with you, and non-refundable after that.',
            `Add-ons are optional, and each has its own one-time setup fee: ${ADD_ONS.google.name} $${ADD_ONS.google.setup}; haSHtag $${ADD_ONS.hashtag.setup}, then $${ADD_ONS.hashtag.monthly} a month; email newsletters $${ADD_ONS.newsletters.setup}, then $${ADD_ONS.newsletters.monthly} a month; your own mail server $${ADD_ONS.mail.setup}, then $${ADD_ONS.mail.monthly} a month; SEO tracking $${ADD_ONS.seo.setup}, then $${ADD_ONS.seo.monthly} a month. A monthly add-on is billed with your plan, on the same bill; on a yearly plan it is billed yearly, at ${YEARLY_MONTHS} months’ price. If you start or stop one partway through a billing period, the difference is added to or taken off your next bill. “Setup help and add-ons” below says what each one is.`,
            'Payments are taken by Stripe. We never see or keep your card details.',
          ],
        },
      ],
    },
    {
      heading: 'The Shop plan’s share of sales',
      blocks: [
        { p: `The Site plan takes no share. On the Shop plan, collection starts when your shop joins Stripe Connect. In addition to monthly or yearly hosting, you pay ${salesBandsText()}, unless your hosting agreement exempts your shop from the sales share. Stripe charges its card fees separately.` },
        { ul: [SHOP_SHARE_SALES, SHOP_SHARE_TIMING, SHOP_SHARE_HOLDS, SHOP_SHARE_REFUNDS] },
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
            `If it stays unpaid for a further ${LAPSE_HOLD_DAYS} days the site is taken down. Nothing is deleted: we keep your content for one year, and you can bring the site back by paying only for the new month. The unpaid months before it are forgiven.`,
          ],
        },
      ],
    },
    {
      heading: 'Cancelling',
      blocks: [
        {
          ul: [
            `You can cancel your subscription at any time from the link in your payment emails, or by emailing ${SUPPORT_EMAIL}. You choose: keep the site live to the end of the period you have paid for, or stop it now and get back the unused days.`,
            'On request we will give you a copy of your content as a zip of your pages, photos and product list, available for one year.',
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
            // The AI promise (decided 2026-12-11). Backed by lib/ai/client.ts (zdr). Keeping AI training crawlers away
            // (lib/ai-crawlers.ts) is a per-site switch, on by default (2026-12-13), so it is not promised here.
            'We don’t train AI on your work, and we don’t sell or license it to anyone for that.',
            'If you use Ask AI in your admin, what you send goes to our AI provider only to do that task, with a no-keep, no-training setting.',
            'You are responsible for what you publish, and for having the right to use your photos and words. We may pause a site that breaks the law or harms others, and we’ll tell you why first, unless the law stops us.',
            'A domain we register for you is always registered in your name. If you move away, we will help you move it.',
            // Google Search Console, flow (b) (owner 2026-12-12; lib/search-console.ts).
            'Once your site is open to search, we add your site’s domain, with every subdomain under it, to Google Search Console under our own account (for a site at www.yourname.com, that is yourname.com), and send Google its sitemap, so Google finds your pages. Google’s numbers for it (clicks, how often it was shown, its top searches and pages) come in your monthly report email (for a live site, unless you switch it off) and on your Admin → Report, with the month’s final numbers from the 5th. That needs a record in your domain’s DNS, which stays there while your site is with us. If you leave, remove the record from your DNS; that ends our access. To see your site in your own Search Console, give us your Google address: we make it a Google-verified owner of that same domain, with every subdomain under it (this covers Search Console and Google’s other tools for it), and when you add the domain in Search Console it is verified at once. Ask us and we take it off again, with every other owner added since we first gave you access, where Google lets us (any it keeps, we tell you to remove by hand). When we first give access, we also take off owners a previous site left on that address. People you added as users in Search Console aren’t owners: we can’t see or remove them, so remove them yourself before you leave. For a site on its own domain, removing the record from your DNS also ends it; for a lefthanddev.com address the record is in our DNS, and we take those owners off when we take the site down.',
          ],
        },
      ],
    },
    {
      // The marketing agreement (docs/research/marketing-agreement-draft.md, 2026-12-10): clients run their own
      // marketing; we set up the tools with them and answer questions. Applies to whoever takes setup help or an add-on.
      heading: 'Setup help and add-ons',
      blocks: [
        { h3: 'Setup help' },
        {
          ul: [
            `For a one-time setup fee (site $${SETUP_FEE.site}, or $${SETUP_FEE.shop} for a shop; Google profile help $${ADD_ONS.google.setup}; haSHtag $${ADD_ONS.hashtag.setup}; email newsletters $${ADD_ONS.newsletters.setup}; your own mail server $${ADD_ONS.mail.setup}; SEO tracking $${ADD_ONS.seo.setup}, for the parts you choose), we set up your site’s business details, your Google profile and reviews, and any add-ons you choose, together with you, and show you how to use them.`,
            'After that you run your own marketing, and we answer your questions when you ask. There’s no limit on questions.',
          ],
        },
        { h3: 'Your accounts stay yours' },
        {
          ul: [
            // Every client connects through the one LeftHandDev Meta app (owner 2026-12-13), so it is not listed as theirs.
            'Every account set up with you is in your name: your Google Business Profile, Facebook Page, Instagram, your haSHtag workspace, and your email domain.',
            'If you add us as a manager to help, you stay the owner, and you can remove us at any time without asking. When you leave, we remove any access we still have within 7 days.',
            'We never ask for your passwords by email or text. Keys are typed into a secure form, kept encrypted, and used only for the tool you connected them to.',
          ],
        },
        { h3: 'haSHtag (social posting add-on)' },
        {
          ul: [
            `haSHtag is our own scheduling app for posting to your social accounts. It runs on our servers, and you sign in with your LeftHandDev account. It costs $${ADD_ONS.hashtag.monthly} a month.`,
            'You write and schedule your own posts and are responsible for them, like anything else you publish.',
            // haSHtag's AI is bring-your-own-key only (owner 2026-12-13).
            'In haSHtag, AI is off unless you add your own AI provider key; then what you ask about goes to that provider under your account and its terms.',
            'Your posts and connected accounts are yours. If you stop the add-on, your posts stay on your social accounts, and we delete your workspace and your keys 30 days later.',
            'Instagram, Facebook and the other sites set their own rules and can change them, or limit or suspend accounts. We’ll keep haSHtag working with them as best we can, but we don’t control their decisions.',
          ],
        },
        { h3: 'Email newsletters (add-on)' },
        {
          ul: [
            `For $${ADD_ONS.newsletters.monthly} a month you can email the people who signed up on your site: newsletters you write, and a welcome and thank-yous that go by themselves once you switch them on. They go from your own address through our shared mail server, from an address it uses only for newsletters, so everyday mail is never held up by them.`,
            'Your email list: you may only email people who signed up or bought from you. Never import lists you bought or copied from elsewhere. Every email has an unsubscribe link and your postal address, as the law requires.',
            'Every client’s newsletters share that sending address, so how many you can send an hour is capped, and we may pause your sending if complaints or bounces put it at risk. We’ll tell you why.',
            'Your list is yours: you can download it at any time. If you stop the add-on, sending stops and your list stays on your site.',
          ],
        },
        { h3: 'Your own mail server (add-on)' },
        {
          ul: [
            'Your plan includes a mailbox on your own domain, on our shared mail server.',
            `For $${ADD_ONS.mail.monthly} a month we rent a small server just for you on our hosting account with OVHcloud. Your mailboxes live on it, kept apart from everyone else’s. Newsletters are a separate add-on, and go through our shared mail server either way.`,
            'Your mail is yours. We look inside your mailboxes only when you ask us to fix something.',
            'We keep it updated and backed up nightly, and keep backups for 14 days.',
            'If you stop the add-on, we give you a copy of your mailboxes, and delete the server 30 days later.',
          ],
        },
        { h3: 'SEO tracking (add-on)' },
        {
          ul: [
            `For $${ADD_ONS.seo.monthly} a month we check, once a month, where your site ranks on Google for up to 10 search phrases you choose, and where one competitor’s site you name ranks for the same phrases. At setup we look up related phrases and how often people search for them, and each month we check your site for broken links and missing tags. You see the results in your monthly report.`,
            'To do this, your site’s address, your phrases and your competitor’s address go to DataForSEO, the service we get the search data from. Nothing about your visitors or customers is sent.',
            'If you stop the add-on, the monthly checks stop.',
          ],
        },
        { h3: 'What we can’t promise' },
        {
          ul: [
            'Tools don’t guarantee results. We can’t promise a ranking on Google, a number of followers, or sales. Your monthly report shows the real numbers.',
            'We don’t run paid ads, and we don’t put advertising trackers on your site.',
            'The limit of what we owe you, under “What we promise, and what we do not”, covers setup help and add-ons too.',
          ],
        },
        { h3: 'Stopping an add-on' },
        {
          ul: ['You can stop haSHtag, email newsletters, the mail server or SEO tracking at any time. You choose: keep it to the end of the month you’ve paid for, or stop it now and get back the unused days. Your site and hosting carry on.'],
        },
      ],
    },
    {
      heading: 'What we promise, and what we do not',
      blocks: [
        {
          ul: [
            'We will host the site, keep it secure, and fix problems we cause as soon as we can.',
            'We aim to keep it running, but we cannot promise that it will never go down, or that search engines or customers will find you.',
            // Liability wording chosen by the owner 2026-12-11 (drafted by Claude, matches 4U3D's shop terms): a professional
            // checks it before the page goes public. Not legal advice.
            'To the extent the law allows, the most we owe you for anything that goes wrong is what you paid us in the 12 months before it happened, and we are not liable for lost sales, lost profits or other indirect losses. Nothing here limits liability that cannot be limited by law.',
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
      blocks: [{ p: 'If we change these terms we will tell you by email at least 30 days before they apply to you.' }],
    },
    {
      heading: 'Contact',
      // The legal name and postal address are typed by the owner, never filled in here.
      blocks: [{ p: `[Your legal name], doing business as LeftHandDev, [postal address], ${SUPPORT_EMAIL}.` }],
    },
  ],
};

const BRACKET = /\[[^\]]+\]/g;

/** Every text the terms hold, in order. */
const blockTexts = (b: Block): string[] => ('p' in b ? [b.p] : 'h3' in b ? [b.h3] : b.ul);
const texts = (t: HostingTerms): string[] => [t.updated, ...t.sections.flatMap((s) => [s.heading, ...s.blocks.flatMap(blockTexts)])];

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
