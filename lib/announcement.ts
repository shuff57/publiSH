// The scrolling notice above a drop shop's header (SiteConfig.storefront 'drop'): one row, the `banner` table
// (migration 0005), edited in Admin → Settings. No row, the untouched starter row, or "off", shows nothing.
import { dbBannerToBanner } from './db';
import { DEFAULT_BANNER_FONT, DEFAULT_BANNER_WEIGHT } from './fonts';
import type { Banner } from './types';

export const MAX_ANNOUNCEMENT = 200;
const HEX = /^#[0-9a-fA-F]{6}$/;

export type Announcement = Pick<Banner, 'text' | 'visible' | 'bgColor' | 'textColor' | 'fontFamily' | 'fontWeight'>;

/**
 * SHA-256 of the stock words migration 0005 puts in every new database, exactly as it writes them. They end in spaces,
 * which saving trims, so nothing an owner saves here can match.
 */
const STARTER_TEXT_SHA256 = 'eebfb4606a46e81f07b278d54744844e98d5b47ef6469d96ab1427ab29fb4620';

async function isStarterText(text: string): Promise<boolean> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('') === STARTER_TEXT_SHA256;
}

/** The owner's announcement; null while they have written none. */
export async function getAnnouncement(db: D1Database): Promise<Banner | null> {
  try {
    const row = await db.prepare('SELECT * FROM banner WHERE id = 1').first<Record<string, unknown>>();
    return row && !(await isStarterText(String(row.text))) ? dbBannerToBanner(row) : null;
  } catch {
    return null;
  }
}

const ENDS_IN_SEPARATOR = /[|•·●★✦*/~–—-]$/;
/** Shorter words than this leave a gap in the bar, so they are repeated to about FILL characters (a wide screen). */
const SHORT = 40;
const FILL = 100;
const GAP = '\u00A0'.repeat(4);

/** One of the ticker's four equal groups: the words, a gap unless they end in a separator, repeated when short. */
export function tickerGroup(text: string): string {
  const words = ENDS_IN_SEPARATOR.test(text.trimEnd()) ? text : text + GAP;
  const length = [...text.trim()].length;
  return length === 0 || length >= SHORT ? words : words.repeat(Math.ceil(FILL / length));
}

export function validateAnnouncement(body: unknown): { ok: true; value: Pick<Announcement, 'text' | 'visible' | 'bgColor' | 'textColor'> } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const text = typeof b.text === 'string' ? b.text.trim().replace(/\s+/g, ' ') : '';
  const visible = b.visible === true;
  if (visible && !text) return { ok: false, error: 'Write the words to show, or turn the bar off.' };
  if (text.length > MAX_ANNOUNCEMENT) return { ok: false, error: `The notice can be at most ${MAX_ANNOUNCEMENT} characters.` };
  const bgColor = String(b.bgColor ?? '');
  const textColor = String(b.textColor ?? '');
  if (!HEX.test(bgColor) || !HEX.test(textColor)) return { ok: false, error: 'Pick both colours.' };
  return { ok: true, value: { text, visible, bgColor, textColor } };
}

export async function saveAnnouncement(db: D1Database, a: Pick<Announcement, 'text' | 'visible' | 'bgColor' | 'textColor'>): Promise<void> {
  await db
    .prepare(`INSERT INTO banner (id, text, visible, font_family, font_weight, bg_color, text_color, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET text = excluded.text, visible = excluded.visible, bg_color = excluded.bg_color, text_color = excluded.text_color, updated_at = CURRENT_TIMESTAMP`)
    .bind(a.text, a.visible ? 1 : 0, DEFAULT_BANNER_FONT, DEFAULT_BANNER_WEIGHT, a.bgColor, a.textColor)
    .run();
}
