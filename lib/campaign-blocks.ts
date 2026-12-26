// Email campaigns, step 2: what a campaign is made of, and the email made from it (migration 0088, lib/campaigns.ts).
//
// A campaign is structured blocks, NEVER HTML: heading, text, photo, button, product card, class card. Each field is
// checked when the draft is saved (checkDraft) and checked again whenever an email or a preview is made (renderCampaign
// re-runs the same checks and drops a block that no longer passes). Every text value is escaped; text never becomes
// markup (line breaks become <br> after escaping).
// - Links: https, or a path on this site (made absolute for the email). No backslashes, spaces or control characters,
//   and never "//host" (a browser reads "/\host" and "//host" as another site).
// - Photos: the site's own uploads only (/api/images/<key>), no "..", "%", query or fragment.
// - Subject and preview text: one line, no control characters (they become mail headers in step 5).
// Deferred: utm tags on the site's own links (spec: "Every email carries"), with the real sender in a later step.
import { escapeHtml, EMAIL, wrapHtml, textFooter } from './email/templates/_layout';

export const MAX_BLOCKS = 40;
export const MAX_SUBJECT = 150;
export const MAX_PREHEADER = 150;
export const MAX_HEADING = 120;
export const MAX_TEXT = 3000;
export const MAX_ALT = 200;
export const MAX_LABEL = 40;
export const MAX_HREF = 500;
/** The request body a draft or preview may send, checked before it is parsed. */
export const MAX_BODY_BYTES = 64 * 1024;

export type Block =
  | { type: 'heading'; text: string }
  | { type: 'text'; text: string }
  | { type: 'photo'; src: string; alt: string }
  | { type: 'button'; label: string; href: string }
  | { type: 'product'; slug: string }
  | { type: 'class'; slug: string };

export const BLOCK_TYPES = ['heading', 'text', 'photo', 'button', 'product', 'class'] as const;

export interface Draft {
  subject: string;
  preheader: string;
  blocks: Block[];
}

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

// Never allowed anywhere: C0 controls other than the newline (text blocks only) and tab, DEL and the C1 controls, the
// Unicode line and paragraph separators, and invisible characters that can hide or reorder what a reader sees
// (zero-width spaces and joiners, direction marks, embeddings and isolates, the byte-order mark).
export const INVISIBLE = '\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2069\\ufeff';
const CONTROL = new RegExp(`[${INVISIBLE}]`);
/** One line: none of the above, and no tab, CR or LF either. */
export const NOT_ONE_LINE = new RegExp(`[\\t\\r\\n${INVISIBLE}]`);
const LINE_BREAK = NOT_ONE_LINE;
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const IMAGE = /^\/api\/images\/[A-Za-z0-9][A-Za-z0-9._\-/]{0,200}$/;

/** One line of text: trimmed, at most `max` characters, no line breaks or control characters. */
function line(v: unknown, max: number, what: string, required = false): Checked<string> {
  const s = typeof v === 'string' ? v.trim() : '';
  if (LINE_BREAK.test(s)) return { ok: false, error: `${what} must be one line.` };
  if (s.length > max) return { ok: false, error: `${what} can be at most ${max} characters.` };
  if (required && !s) return { ok: false, error: `${what} is empty.` };
  return { ok: true, value: s };
}

/** A link in an email: https anywhere, or a path on this site. Returns it as stored (a path stays a path). */
export function checkHref(v: unknown, origin: string): Checked<string> {
  const s = typeof v === 'string' ? v.trim() : '';
  const bad: Checked<string> = { ok: false, error: 'A button links to a page on this site (starting with /) or to an https:// address.' };
  if (!s || s.length > MAX_HREF || /[\\\s]/.test(s) || CONTROL.test(s)) return bad;
  if (s.startsWith('/')) {
    if (s.startsWith('//')) return bad;
    try {
      const u = new URL(s, origin);
      return u.origin === new URL(origin).origin ? { ok: true, value: s } : bad;
    } catch {
      return bad;
    }
  }
  try {
    const u = new URL(s);
    // A named site only: no IP address (https://127.0.0.1/, https://[::1]/, or 2130706433, which a URL parser reads as
    // 127.0.0.1) and no single-label host such as localhost.
    const host = u.hostname;
    const named = host.includes('.') && !/^\d+(\.\d+){3}$/.test(host) && !host.startsWith('[');
    return u.protocol === 'https:' && named && !u.username && !u.password ? { ok: true, value: u.href } : bad;
  } catch {
    return bad;
  }
}

/** A photo: one of this site's own uploads. */
export function checkImage(v: unknown): Checked<string> {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!IMAGE.test(s) || s.includes('..') || s.includes('//')) return { ok: false, error: 'A photo has to be one of this site’s own uploads.' };
  return { ok: true, value: s };
}

/** One block, rebuilt from only its known fields. */
export function checkBlock(raw: unknown, origin: string): Checked<Block> {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  switch (b.type) {
    case 'heading': {
      const t = line(b.text, MAX_HEADING, 'A heading', true);
      return t.ok ? { ok: true, value: { type: 'heading', text: t.value } } : t;
    }
    case 'text': {
      const s = typeof b.text === 'string' ? b.text.replace(/\r\n?/g, '\n').trim() : '';
      if (!s) return { ok: false, error: 'A text block is empty.' };
      if (s.length > MAX_TEXT) return { ok: false, error: `A text block can be at most ${MAX_TEXT} characters.` };
      if (CONTROL.test(s.replace(/\t/g, ' '))) return { ok: false, error: 'A text block has a character that can’t be sent.' };
      return { ok: true, value: { type: 'text', text: s } };
    }
    case 'photo': {
      const src = checkImage(b.src);
      if (!src.ok) return src;
      const alt = line(b.alt, MAX_ALT, 'A photo’s description');
      return alt.ok ? { ok: true, value: { type: 'photo', src: src.value, alt: alt.value } } : alt;
    }
    case 'button': {
      const label = line(b.label, MAX_LABEL, 'A button’s words', true);
      if (!label.ok) return label;
      const href = checkHref(b.href, origin);
      return href.ok ? { ok: true, value: { type: 'button', label: label.value, href: href.value } } : href;
    }
    case 'product':
    case 'class': {
      const slug = typeof b.slug === 'string' ? b.slug.trim() : '';
      if (!SLUG.test(slug)) return { ok: false, error: `Choose a ${b.type === 'product' ? 'piece' : 'class'} for the card.` };
      return { ok: true, value: { type: b.type, slug } };
    }
    default:
      return { ok: false, error: 'An unknown kind of block.' };
  }
}

/** A draft as the editor sends it: every block must pass (the error names the first that doesn't). */
export function checkDraft(raw: unknown, origin: string): Checked<Draft> {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const subject = line(d.subject, MAX_SUBJECT, 'The subject');
  if (!subject.ok) return subject;
  const preheader = line(d.preheader, MAX_PREHEADER, 'The preview text');
  if (!preheader.ok) return preheader;
  if (!Array.isArray(d.blocks)) return { ok: false, error: 'The email has no blocks.' };
  if (d.blocks.length > MAX_BLOCKS) return { ok: false, error: `An email can have at most ${MAX_BLOCKS} blocks.` };
  const blocks: Block[] = [];
  for (const [i, raw] of d.blocks.entries()) {
    const b = checkBlock(raw, origin);
    if (!b.ok) return { ok: false, error: `Block ${i + 1}: ${b.error}` };
    blocks.push(b.value);
  }
  return { ok: true, value: { subject: subject.value, preheader: preheader.value, blocks } };
}

/** Stored blocks, re-checked: a block that no longer passes is left out, never sent. */
export function storedBlocks(json: string, origin: string): Block[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_BLOCKS).flatMap((b) => {
    const c = checkBlock(b, origin);
    return c.ok ? [c.value] : [];
  });
}

/** A piece or class as its card shows it, read from the database by the caller. Every field is escaped here. */
export interface Card {
  name: string;
  /** "$24.00", or "" for none. */
  price: string;
  /** A stored image path; shown only if it passes checkImage. */
  image: string;
  /** A path on this site. */
  path: string;
}

export interface RenderContext {
  /** The site's public origin (https://…), for absolute links and pictures. */
  origin: string;
  siteName: string;
  products: Map<string, Card>;
  classes: Map<string, Card>;
  /** The leave link printed in the footer. */
  leaveUrl: string;
  /** Printed instead of a working leave link (a test send has none). */
  leaveNote?: string;
}

const abs = (origin: string, href: string) => (href.startsWith('/') ? `${origin}${href}` : href);
const photoUrl = (origin: string, src: string) => `${origin}${src}?w=1200`;

/** The email made from a draft: subject, HTML (inline styles, every value escaped) and plain text. */
export function renderCampaign(draft: { subject: string; preheader: string; blocks: unknown[] }, ctx: RenderContext): { subject: string; html: string; text: string } {
  const blocks = draft.blocks.flatMap((b) => {
    const c = checkBlock(b, ctx.origin);
    return c.ok ? [c.value] : [];
  });
  const subjectLine = line(draft.subject, MAX_SUBJECT, 'The subject');
  const subject = subjectLine.ok && subjectLine.value ? subjectLine.value : ctx.siteName;
  const preheaderLine = line(draft.preheader, MAX_PREHEADER, 'The preview text');
  const preheader = preheaderLine.ok ? preheaderLine.value : '';
  const html: string[] = [];
  const text: string[] = [];
  const card = (c: Card | undefined) => {
    if (!c) return;
    const link = abs(ctx.origin, c.path);
    const img = checkImage(c.image);
    html.push(
      `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px 0;border:1px solid ${EMAIL.line};"><tr><td style="padding:16px;">` +
        (img.ok ? `<a href="${escapeHtml(link)}"><img src="${escapeHtml(photoUrl(ctx.origin, img.value))}" alt="" width="516" style="display:block;width:100%;max-width:516px;height:auto;border:0;margin:0 0 12px 0;"></a>` : '') +
        `<p style="margin:0 0 4px 0;font-family:${EMAIL.serif};font-size:18px;"><a href="${escapeHtml(link)}" style="color:${EMAIL.ink};text-decoration:none;">${escapeHtml(c.name)}</a></p>` +
        (c.price ? `<p style="margin:0;font-size:14px;color:${EMAIL.muted};">${escapeHtml(c.price)}</p>` : '') +
        `</td></tr></table>`
    );
    text.push(`${c.name}${c.price ? ` (${c.price})` : ''}\n${link}`);
  };
  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
        html.push(`<h2 style="margin:0 0 14px 0;font-family:${EMAIL.serif};font-size:22px;font-weight:normal;color:${EMAIL.ink};">${escapeHtml(b.text)}</h2>`);
        text.push(b.text.toUpperCase());
        break;
      case 'text':
        for (const para of b.text.split(/\n{2,}/)) {
          html.push(`<p style="margin:0 0 16px 0;">${escapeHtml(para).replace(/\n/g, '<br>')}</p>`);
          text.push(para);
        }
        break;
      case 'photo':
        html.push(`<p style="margin:0 0 20px 0;"><img src="${escapeHtml(photoUrl(ctx.origin, b.src))}" alt="${escapeHtml(b.alt)}" width="516" style="display:block;width:100%;max-width:516px;height:auto;border:0;"></p>`);
        if (b.alt) text.push(`[${b.alt}]`);
        break;
      case 'button': {
        const href = abs(ctx.origin, b.href);
        html.push(
          `<p style="margin:8px 0 24px 0;"><a href="${escapeHtml(href)}" style="display:inline-block;padding:13px 26px;background:${EMAIL.bronze};color:#0D0C0B;text-decoration:none;font-family:${EMAIL.sans};font-size:12px;letter-spacing:0.12em;text-transform:uppercase;font-weight:700;">${escapeHtml(b.label)}</a></p>`
        );
        text.push(`${b.label}: ${href}`);
        break;
      }
      case 'product':
        card(ctx.products.get(b.slug));
        break;
      case 'class':
        card(ctx.classes.get(b.slug));
        break;
    }
  }
  const why = `You get this because you joined ${ctx.siteName}’s email list.`;
  const leaveHtml = ctx.leaveNote
    ? `<span>${escapeHtml(ctx.leaveNote)}</span>`
    : `<a href="${escapeHtml(ctx.leaveUrl)}" style="color:${EMAIL.muted};">Leave the list</a>`;
  html.push(`<p style="margin:28px 0 0 0;padding-top:16px;border-top:1px solid ${EMAIL.line};font-size:12px;color:${EMAIL.muted};">${escapeHtml(why)} ${leaveHtml}</p>`);
  text.push(`${why}\n${ctx.leaveNote ?? `Leave the list: ${ctx.leaveUrl}`}`);
  return { subject, html: wrapHtml(html.join('\n'), preheader), text: text.join('\n\n') + textFooter() };
}
