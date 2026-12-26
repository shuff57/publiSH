// Four client-led steps after the owner has built the first version. A client marks each step done or skipped;
// inspecting drafts cannot reliably prove that a task is complete. Progress stays with the setup answers.
export const TOUR_STEPS = ['look', 'words', 'photos', 'add'] as const;
export type TourStep = (typeof TOUR_STEPS)[number];
export type TourMark = 'done' | 'skipped';
export interface Tour {
  startedAt: string | null;
  marks: Partial<Record<TourStep, TourMark>>;
}
export const EMPTY_TOUR: Tour = { startedAt: null, marks: {} };

export interface StepInfo {
  id: TourStep;
  title: string;
  hint: string;
  href: string;
}
export const STEP_INFO: Record<TourStep, StepInfo> = {
  look: { id: 'look', title: 'Choose your colors', hint: 'Tap a look to try it on your page.', href: '/admin/pages/home?panel=looks' },
  // The words come first: they are at the top of the page, and the first thing a visitor reads.
  words: { id: 'words', title: 'Change the words', hint: 'Tap any words and type your own.', href: '/admin/pages/home' },
  photos: { id: 'photos', title: 'Change a photo', hint: 'Tap a photo to change it.', href: '/admin/pages/home' },
  add: { id: 'add', title: 'Add a part', hint: 'Tap a part to add it, or tap Next.', href: '/admin/pages/home' },
};
export const LOGO_HREF = '/admin/pages/home?panel=logo';
/** Home's editor, opened on the private preview with Publish. */
export const PUBLISH_HREF = '/admin/pages/home?panel=publish';
/** Not an address: asks the open editor to leave the logo panel or an open section, back to Guided's list. */
export const GUIDE_SECTIONS = 'guide:sections';
/** The same, for the step's own panel: the ready-made looks, or the parts you can add. */
export const GUIDE_LOOKS = 'guide:looks';
export const GUIDE_ADD = 'guide:add';
/** Only the page, with its first photo in sight. */
export const GUIDE_PHOTO = 'guide:photo';
/** Close the panel beside the page, and leave the page as it is. */
export const GUIDE_CLOSE = 'guide:close';
export const GUIDE_PUBLISH = 'guide:publish';
/** The editor says so on `window` when a page has been published. */
export const PUBLISHED_EVENT = 'publish:page-published';
/** And what has been done to the page so far (lib/builder/did.ts): `detail` is a list of steps. */
export const DID_EVENT = 'publish:page-did';

/**
 * Has Home not been published since the guide started? Until it is, the look picked in the guide goes out with it.
 * After that first publish, whatever they chose, a new look is a try-out and Home alone is the default.
 */
export function noPublishSince(publishedAt: string | null, startedAt: string): boolean {
  // publishedAt is SQLite's CURRENT_TIMESTAMP: UTC, to the second.
  return !publishedAt || Date.parse(`${publishedAt.replace(' ', 'T')}Z`) < Math.floor(Date.parse(startedAt) / 1000) * 1000;
}

/** Is this step's page and editor panel open? */
export function onStepPage(href: string, path: string, panel: string | null): boolean {
  const u = new URL(href, 'http://local');
  return u.pathname === path && (u.searchParams.get('panel') ?? null) === (panel || null);
}

/** Accept older stored tours as well; drop their unused snapshot and unknown fields. */
export function cleanTour(raw: unknown): Tour {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const startedAt = typeof o.startedAt === 'string' && !Number.isNaN(Date.parse(o.startedAt)) ? o.startedAt.slice(0, 40) : null;
  const marks: Tour['marks'] = {};
  const input = o.marks && typeof o.marks === 'object' && !Array.isArray(o.marks) ? o.marks as Record<string, unknown> : {};
  if (startedAt) for (const id of TOUR_STEPS) if (input[id] === 'done' || input[id] === 'skipped') marks[id] = input[id];
  return { startedAt, marks };
}

export type StepStatus = 'done' | 'skipped' | 'todo';
export interface TourView {
  started: boolean;
  steps: (StepInfo & { status: StepStatus; number: number })[];
  current: (StepInfo & { status: StepStatus; number: number }) | null;
  finished: boolean;
  doneCount: number;
}
export function tourView(tour: Tour): TourView {
  const steps = TOUR_STEPS.map((id, i) => ({ ...STEP_INFO[id], status: tour.marks[id] ?? 'todo' as StepStatus, number: i + 1 }));
  const current = steps.find(s => s.status === 'todo') ?? null;
  return { started: !!tour.startedAt, steps, current, finished: !!tour.startedAt && !current, doneCount: steps.filter(s => s.status === 'done').length };
}

export type TourAction = { action: 'start' } | /** The page went on the site: the steps are over. `did`: what was really done. */ { action: 'finish'; did: TourStep[] } | { action: 'done' | 'skip' | 'again'; step: TourStep };
export function isTourAction(v: unknown): v is TourAction {
  const o = v && typeof v === 'object' ? v as Record<string, unknown> : {};
  return o.action === 'start' || (o.action === 'finish' && Array.isArray(o.did) && o.did.every((s) => TOUR_STEPS.includes(s as TourStep))) || ((o.action === 'done' || o.action === 'skip' || o.action === 'again') && TOUR_STEPS.includes(o.step as TourStep));
}
export function applyTour(tour: Tour, action: TourAction, at: string): Tour {
  const marks = { ...tour.marks };
  if (action.action === 'finish') for (const id of TOUR_STEPS) marks[id] = action.did.includes(id) || marks[id] === 'done' ? 'done' : 'skipped';
  else if (action.action === 'done') marks[action.step] = 'done';
  else if (action.action === 'skip' && marks[action.step] !== 'done') marks[action.step] = 'skipped';
  else if (action.action === 'again') delete marks[action.step];
  return { startedAt: tour.startedAt ?? at, marks };
}
