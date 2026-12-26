import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { aiGate, askWithCredits } from '@/lib/ai/run';
import { bodyTooBig } from '@/lib/body-size';
import { PAGE_COST } from '@/lib/ai/page-edit';
import { pageWords, writeSearchDescription } from '@/lib/ai/search-description';
import { getPageState } from '@/lib/builder/store';
import { getPageInfo, liveDoc, originalDoc } from '@/lib/site-pages';
import { getProfile } from '@/lib/site-profile';
import { shownPhrases } from '@/lib/seo-phrase-boxes';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { site } from '@/lib/site';

// Suggest a search description (Page settings; lib/ai/search-description.ts):
//   POST { key, title?, current? } → { description, credits }
// `title`: a custom page's name as typed. Drafted from the page as visitors see it now (its published words, or a
// built-in page's original layout), the site's name, and the Get started town and search phrases. It only answers:
// nothing is saved here; the owner edits the words and presses Save. One credit, only when an answer comes back
// (lib/ai/run.ts).
const BODY_MAX = 16 * 1024;

export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const big = bodyTooBig(req, BODY_MAX);
  if (big) return big;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { key?: unknown; title?: unknown; current?: unknown };
  const db = getD1();
  const cost = PAGE_COST.section;
  const gate = await aiGate(db, cost);
  if (!gate.ok) return gate.res;

  const info = typeof b.key === 'string' ? await getPageInfo(db, b.key) : null;
  if (!info?.shareable) return fail('No such page', 404);
  const state = await getPageState(db, info.key);
  const doc = state.published ? await liveDoc(db, state.published) : info.custom ? null : await originalDoc(db, info);
  if (!doc) return fail('Publish the page first: the suggestion is written from what visitors read.', 409);
  const { profile } = await getProfile(db, (u) => IMAGE_URL.test(u) && !u.startsWith('https://'));
  const phrases = await shownPhrases(profile.phrases);
  const typed = typeof b.title === 'string' ? b.title : '';

  const run = await askWithCredits(db, cost, gate.credits, () =>
    writeSearchDescription({
      siteName: site().name,
      pageTitle: info.key === 'home' ? '' : info.custom && typed.trim() ? typed : info.name,
      words: pageWords(doc, SECTION_DEFS),
      area: profile.area,
      // Only the phrases the owner can see in Get started (lib/seo-phrase-boxes.ts), not any kept beyond them.
      phrases,
      current: typeof b.current === 'string' ? b.current : '',
    })
  );
  if (!run.ok) return run.res;
  return ok({ description: run.value, credits: run.credits });
}
