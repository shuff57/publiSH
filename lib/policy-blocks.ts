// An edited copy of a policy page (docs/policy-picker-design.md, slice 2): headings, paragraphs and bullet
// lists, with the site's details as {{tokens}}. Text uses the page builder's three marks (lib/builder/rich-text.ts:
// **bold**, *italic*, [a link](/page)) and is never treated as HTML. Plain data and pure functions, so the editor
// (a client component) and the server share them.
import { parseInline, safeHref, type Inline } from './builder/rich-text';

export type PolicyPage = 'privacy' | 'terms' | 'returns' | 'shipping';
export const POLICY_PAGES: readonly PolicyPage[] = ['privacy', 'terms', 'returns', 'shipping'];
export const isPolicyPage = (p: unknown): p is PolicyPage => typeof p === 'string' && (POLICY_PAGES as readonly string[]).includes(p);
export const PAGE_TITLE: Record<PolicyPage, string> = { privacy: 'Privacy', terms: 'Terms', returns: 'Returns', shipping: 'Shipping and pickup' };
export const PAGE_PATH: Record<PolicyPage, string> = { privacy: '/privacy', terms: '/terms', returns: '/returns', shipping: '/shipping' };

export type Block = { t: 'h2'; text: string; id?: string } | { t: 'p'; text: string } | { t: 'ul'; items: string[] };

/** The site's details a policy can use. Filled in when the page is shown (fillTokens), so a later change flows in. */
export const TOKEN_LABELS = {
  businessName: 'Business name',
  supportEmail: 'Support email',
  siteHost: 'Site address',
  mailingAddress: 'Mailing address',
  damageReportDays: 'Days to report damage',
  pickupHoldDays: 'Days a pickup is held',
  inStockShipDays: 'Days to ship in-stock items',
  shippingRate: 'Shipping rate sentence',
  pickupNote: 'Pickup note',
} as const;
export type TokenName = keyof typeof TOKEN_LABELS;
export const TOKEN_NAMES = Object.keys(TOKEN_LABELS) as TokenName[];
const isToken = (n: string): n is TokenName => n in TOKEN_LABELS;

const TOKEN_RE = /\{\{([A-Za-z]+)\}\}/g;

export function tokensIn(text: string): string[] {
  return [...text.matchAll(TOKEN_RE)].map((m) => m[1]);
}

/** The details as the page shows them. `mailingAddress` '' (not set yet) drops its ", {{mailingAddress}}" too. */
export type TokenValues = Record<TokenName, string>;

export function fillTokens(text: string, values: TokenValues): string {
  const src = values.mailingAddress === '' ? text.replace(/,\s*\{\{mailingAddress\}\}/g, '') : text;
  return src.replace(TOKEN_RE, (all, name: string) => (isToken(name) ? values[name] : all));
}

/** The shipping rate sentence of a shop that quotes shipping after the order and charges no flat rate. */
export const QUOTED_RATE = 'Shipping is not part of the total charged at checkout; if it applies, we email you the amount for your approval before your order ships.';
/** What follows a rate that checkout does charge. Never true after QUOTED_RATE. */
export const CHARGE_SHOWN = 'The shipping charge is shown in your cart and at checkout, and it is part of the total you pay.';

export function fillBlocks(blocks: Block[], values: TokenValues): Block[] {
  // A copy made while the shop charged a flat rate keeps CHARGE_SHOWN as words; drop it once shipping is quoted.
  const fill = (text: string) => {
    const out = fillTokens(text, values);
    return out.includes(QUOTED_RATE) ? out.replace(` ${CHARGE_SHOWN}`, '') : out;
  };
  return blocks.map((b) =>
    b.t === 'ul' ? { t: 'ul', items: b.items.map(fill) } : b.t === 'h2' ? { ...b, text: fill(b.text) } : { t: 'p', text: fill(b.text) }
  );
}

export const LIMITS = { blocks: 400, h2: 200, p: 4000, items: 100, item: 2000 } as const;

const ID_RE = /^[a-z][a-z0-9-]{0,40}$/;
const LINK_RE = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;

function walk(list: Inline[], visit: (n: Inline) => void) {
  for (const n of list) {
    visit(n);
    if (n.t === 'b' || n.t === 'i' || n.t === 'a' || n.t === 'm') walk(n.c, visit);
  }
}

/** Every link address in some text, as the page builder's parser reads it (so only safe ones). */
export function linksIn(text: string): string[] {
  const out: string[] = [];
  walk(parseInline(text), (n) => n.t === 'a' && out.push(n.href));
  return out;
}

function textsOf(blocks: Block[]): string[] {
  return blocks.flatMap((b) => (b.t === 'ul' ? b.items : [b.text]));
}

export type Checked = { ok: true; blocks: Block[] } | { ok: false; error: string };

/**
 * What an edited copy may hold. `values` are the site's real details, to check links after they are filled in.
 * Privacy must keep the support email and the data-request link (the privacy page promises both).
 */
export function checkBlocks(input: unknown, page: PolicyPage, values: TokenValues): Checked {
  if (!Array.isArray(input)) return { ok: false, error: 'The policy must be a list of headings, paragraphs and bullet lists.' };
  if (input.length === 0) return { ok: false, error: 'A policy cannot be empty.' };
  if (input.length > LIMITS.blocks) return { ok: false, error: `That is more than ${LIMITS.blocks} blocks. Shorten it.` };
  const blocks: Block[] = [];
  for (const raw of input as unknown[]) {
    const b = raw as { t?: unknown; text?: unknown; items?: unknown; id?: unknown } | null;
    if (b?.t === 'h2' || b?.t === 'p') {
      const max = b.t === 'h2' ? LIMITS.h2 : LIMITS.p;
      if (typeof b.text !== 'string' || b.text.trim() === '') return { ok: false, error: b.t === 'h2' ? 'A heading cannot be empty.' : 'A paragraph cannot be empty. Delete it or write something.' };
      if (b.text.length > max) return { ok: false, error: `${b.t === 'h2' ? 'A heading' : 'A paragraph'} can be at most ${max} characters.` };
      const clean = b.text.replace(/\r\n?/g, '\n').trim();
      if (b.t === 'h2') {
        if (/\n/.test(clean)) return { ok: false, error: 'A heading is one line.' };
        if (b.id !== undefined && (typeof b.id !== 'string' || !ID_RE.test(b.id))) return { ok: false, error: 'A heading’s link name can only use lowercase letters, numbers and dashes.' };
        blocks.push({ t: 'h2', text: clean, ...(typeof b.id === 'string' ? { id: b.id } : {}) });
      } else {
        blocks.push({ t: 'p', text: clean });
      }
    } else if (b?.t === 'ul') {
      if (!Array.isArray(b.items) || b.items.length === 0 || b.items.length > LIMITS.items) return { ok: false, error: `A bullet list needs 1 to ${LIMITS.items} items.` };
      const items: string[] = [];
      for (const it of b.items as unknown[]) {
        if (typeof it !== 'string' || it.trim() === '') return { ok: false, error: 'A bullet cannot be empty. Delete it or write something.' };
        if (it.length > LIMITS.item) return { ok: false, error: `A bullet can be at most ${LIMITS.item} characters.` };
        items.push(it.replace(/\r\n?/g, '\n').trim());
      }
      blocks.push({ t: 'ul', items });
    } else {
      return { ok: false, error: 'Each block is a heading, a paragraph or a bullet list.' };
    }
  }
  const texts = textsOf(blocks);
  for (const t of texts) {
    for (const name of tokensIn(t)) if (!isToken(name)) return { ok: false, error: `“{{${name}}}” is not one of the details a policy can use. Use the Insert detail menu.` };
    // Links are checked as they will read once the details are filled in (a link the page builder would not accept is refused, not dropped).
    for (const m of fillTokens(t, values).matchAll(LINK_RE)) {
      if (!safeHref(m[2])) return { ok: false, error: `The link “${m[2]}” is not allowed. A link goes to a page on this site (starting with /), a secure https:// address, an email or a phone number.` };
    }
  }
  if (page === 'privacy') {
    if (!texts.some((t) => t.includes('{{supportEmail}}'))) return { ok: false, error: 'The privacy page must keep your support email (the “Support email” detail), so people can reach you about their data.' };
    if (!texts.some((t) => linksIn(fillTokens(t, values)).includes('/privacy/request'))) return { ok: false, error: 'The privacy page must keep a link to the data request form: [data request form](/privacy/request).' };
  }
  return { ok: true, blocks };
}
