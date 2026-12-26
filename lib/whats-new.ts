// What's new in the admin: one entry per feature the maker should hear about, NEWEST FIRST. Each has
// a short narrated screen recording of the real admin (scripts/whats-new/record.mjs makes the video,
// its captions and its poster from the narration below, so the words and the video never drift).
//
// To announce a feature:
//   1. Add a recipe to scripts/whats-new/record.mjs (the narration, with [[marks]] where each click
//      lands) and record it: see that file's header.
//   2. Add the entry here, at the TOP, with the same id and the date it shipped.
//   3. npm test checks every entry has its video, captions and poster.
//
// Ids are never reused or renamed: "seen" is remembered per id.

export interface WhatsNewEntry {
  id: string;
  /** YYYY-MM-DD it shipped. */
  date: string;
  title: string;
  /** One or two plain sentences: what it is and why it helps. */
  summary: string;
  /** At most 3 short "how to" lines. */
  steps: string[];
  /** Under public/whats-new/. */
  media: { video: string; poster: string; captions: string; alt: string };
  action?: { label: string; href: string };
}

export const WHATS_NEW: WhatsNewEntry[] = [];

/** The newest entry's id: the menu shows a dot until this browser has seen it. */
export const LATEST_ID = WHATS_NEW[0]?.id ?? '';
// Shared by old and new admin tabs throughout the site-key rollout.
export const SEEN_KEY = '3d4u.admin.whatsNew.seen';
