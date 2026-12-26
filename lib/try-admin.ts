// The admin side of try-it tests (lib/try-tests.ts): what the editor's Try it panel reads, and the checks before a
// test starts. Kept apart from the routes so the tests can call it with a made-up database.
import type { PageDoc, Section, SectionDefs } from './builder/types';
import { sectionName } from './builder/ops';
import { validateDoc, type ValidateOptions } from './builder/validate';
import { getPageState, publishKeepingDraft } from './builder/store';
import { asVersionB, canTryPage, endTest, getRunningTest, getTest, listTests, sameSection, sectionProblem, startTest, THINGS_TO_TRY, type TryStatus } from './try-tests';
import { frozenThrough, percent, verdictOver, verdictWords, type Counts } from './try-stats';

export interface PageForTry {
  key: string;
  kind: string;
  custom: boolean;
  offline: boolean;
  path: string;
}

export interface TrySectionOption {
  id: string;
  name: string;
  /** Why it can't be tried, or null. */
  problem: string | null;
  /** The section as published: where version B starts from. */
  section: Section;
}

export interface TryTestView {
  id: number;
  sectionId: string;
  sectionName: string;
  status: TryStatus;
  startedAt: string;
  endedAt: string | null;
  a: Section;
  b: Section;
  counts: { a: Counts; b: Counts };
  rates: { a: string; b: string };
  headline: string;
  detail: string;
  /** Only when the totals now favour the version that didn't win: says the result is from earlier. */
  lately?: string;
}

export interface TryOverview {
  /** Why no test can start on this page right now, or null. */
  blocked: string | null;
  sections: TrySectionOption[];
  running: TryTestView | null;
  ended: TryTestView[];
  ideas: typeof THINGS_TO_TRY;
}

/** Why this page can't start a test, from what kind of page it is and how it stands. */
function pageBlocked(info: PageForTry, published: PageDoc | null, scheduled: boolean): string | null {
  if (!canTryPage(info)) return 'Tests can run on Home, the about page and pages you made.';
  if (!published) return 'Publish this page first: a test can only run on a published page.';
  if (scheduled) return 'This page has a change scheduled. Cancel the schedule first.';
  return null;
}

export async function tryOverview(db: D1Database, info: PageForTry, defs: SectionDefs, now = new Date()): Promise<TryOverview> {
  const [state, tests] = await Promise.all([getPageState(db, info.key), listTests(db, info.key)]);
  const views: TryTestView[] = tests.map((t) => {
    // Every day's look, not just today's totals: a winner once named stays named (lib/try-stats.ts).
    const running = t.status === 'running';
    const words = verdictWords(verdictOver(t.days, frozenThrough(running, now)), !running);
    return {
      id: t.id,
      sectionId: t.sectionId,
      sectionName: t.sectionName,
      status: t.status,
      startedAt: t.startedAt,
      endedAt: t.endedAt,
      a: t.a,
      b: t.b,
      counts: t.counts,
      rates: { a: percent(t.counts.a), b: percent(t.counts.b) },
      ...words,
    };
  });
  const running = views.find((v) => v.status === 'running') ?? null;
  return {
    blocked: running ? null : pageBlocked(info, state.published, !!state.scheduledAt),
    sections: (state.published?.sections ?? []).map((s) => ({ id: s.id, name: sectionName(s, defs), problem: sectionProblem(s, defs[s.type]), section: s })),
    running,
    ended: views.filter((v) => v.status !== 'running'),
    ideas: THINGS_TO_TRY,
  };
}

type Outcome = { ok: true; id: number } | { ok: false; error: string; status: number };

/** Starts a test of `sectionId` with version B (`raw`: its content and layout), after every check. */
export async function startTry(db: D1Database, info: PageForTry, sectionId: unknown, raw: unknown, defs: SectionDefs, opts: Omit<ValidateOptions, 'strict' | 'kind'>): Promise<Outcome> {
  const state = await getPageState(db, info.key);
  const blocked = pageBlocked(info, state.published, !!state.scheduledAt);
  if (blocked) return { ok: false, error: blocked, status: 409 };
  if (await getRunningTest(db, info.key)) return { ok: false, error: 'This page already has a test running. A page can run one test at a time.', status: 409 };
  const a = state.published?.sections.find((s) => s.id === sectionId);
  if (!a) return { ok: false, error: 'That section isn’t on the published page. Publish the page first.', status: 400 };
  const problem = sectionProblem(a, defs[a.type]);
  if (problem) return { ok: false, error: problem, status: 400 };
  const b = (raw && typeof raw === 'object' ? raw : {}) as { content?: unknown; layout?: unknown };
  // B is checked as strictly as Publish, as one section of its own.
  const v = validateDoc({ sections: [{ id: a.id, type: a.type, content: b.content, layout: b.layout }] }, defs, { ...opts, strict: true, kind: info.kind });
  if (!v.ok) return { ok: false, error: `Version B: ${v.error.replace(/^Section 1 /, '')}`, status: 400 };
  const versionB = asVersionB(a, v.value.sections[0]);
  if (sameSection(asVersionB(a, a), versionB)) return { ok: false, error: 'Version B is the same as A. Change a headline, a photo or a button first.', status: 400 };
  const id = await startTest(db, { pageKey: info.key, path: info.path, sectionName: sectionName(a, defs), a, b: versionB });
  return id ? { ok: true, id } : { ok: false, error: 'This page already has a test running. A page can run one test at a time.', status: 409 };
}

/** Swaps B's words, photos and layout into the section, wherever it is on the page. */
const putB = (doc: PageDoc, sectionId: string, b: Section): PageDoc => ({
  ...doc,
  sections: doc.sections.map((s) => (s.id === sectionId ? { ...s, content: b.content, layout: b.layout } : s)),
});

export type TryAction = 'keep-a' | 'keep-b' | 'stop';
export const isTryAction = (v: unknown): v is TryAction => v === 'keep-a' || v === 'keep-b' || v === 'stop';

/**
 * Ends a test. Keep A and Stop leave the page as it is. Keep B publishes B in A's place (recording a version, so
 * History can bring A back), and makes the same change in an unpublished draft, which is otherwise kept.
 */
export async function endTry(db: D1Database, pageKey: string, id: number, action: TryAction): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const t = await getTest(db, id);
  if (!t || t.pageKey !== pageKey) return { ok: false, error: 'No such test', status: 404 };
  if (t.status !== 'running') return { ok: false, error: 'This test has already ended.', status: 409 };
  if (action === 'keep-b') {
    const state = await getPageState(db, pageKey);
    if (!state.published?.sections.some((s) => s.id === t.sectionId)) return { ok: false, error: 'The tested section isn’t on the published page any more.', status: 409 };
    const draft = state.draft ? putB(state.draft, t.sectionId, t.b) : null;
    await publishKeepingDraft(db, pageKey, putB(state.published, t.sectionId, t.b), draft);
  }
  const ended = await endTest(db, id, action === 'keep-a' ? 'kept_a' : action === 'keep-b' ? 'kept_b' : 'stopped');
  return ended ? { ok: true } : { ok: false, error: 'This test has already ended.', status: 409 };
}
