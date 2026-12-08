// Ask AI in the page editor: the visitor's or owner's request, the page as it is, and what each kind
// of section can hold go to the model; it answers with the whole page changed. The answer is checked
// like any draft (lib/builder/validate.ts) before it reaches the editor, where Undo takes it back.
import { layoutControls } from '@/lib/builder/layout';
import { allowedOn, validateDoc } from '@/lib/builder/validate';
import type { FieldDef, PageDoc, SectionDefs } from '@/lib/builder/types';
import { checkLook } from '@/lib/site-theme';
import { askJson, AiError, type AiEnv } from './client';

/** Credits a request uses (decided 2026-12-05: by size). */
export const PAGE_COST = { section: 1, page: 3 } as const;

export interface PageEditRequest {
  doc: PageDoc;
  instruction: string;
  /** Change only this section. */
  sectionId?: string;
  kind?: string;
}

const MAX_INSTRUCTION = 600;

function describeField(f: FieldDef): Record<string, unknown> {
  const base: Record<string, unknown> = { key: f.key, kind: f.kind, label: f.label };
  if ('max' in f) base.maxChars = f.max;
  if (f.kind === 'select') base.options = f.options.map((o) => o.value);
  if (f.kind === 'list') {
    base.items = { min: f.min, max: f.max, fields: f.fields.map(describeField) };
  }
  if (f.kind === 'link') base.shape = '{ "label": string, "href": "/page" or "https://..." or "" }';
  if (f.kind === 'rich') base.format = 'paragraphs separated by a blank line; **bold**, *italic*, [words](/link)';
  if (f.kind === 'image') base.shape = 'a photo address already used on the page, or ""';
  return base;
}

/** What the model may build with: the section kinds this page allows, their fields and layouts. */
export function sectionCatalog(defs: SectionDefs, kind = 'page') {
  return Object.values(defs)
    .filter((d) => allowedOn(d, kind) && d.group !== 'shop' && !d.required)
    .map((d) => ({
      type: d.type,
      label: d.label,
      description: d.description,
      fields: d.fields.map(describeField),
      layout: Object.fromEntries(layoutControls(d).map((c) => [c.key, c.options.map((o) => o.value)])),
    }));
}

export function pageEditMessages(req: PageEditRequest, defs: SectionDefs) {
  const scope = req.sectionId
    ? `Change ONLY the section with id "${req.sectionId}". Every other section must come back exactly as it is, in the same place.`
    : 'You may change any section: words, layout, order. You may add sections (new unique ids such as "ai-1") or remove them.';
  const system = [
    'You edit pages of a small business website made from sections. Answer with one JSON object only:',
    '{ "sections": [ ...the whole page, every section, in order... ], "summary": "one short sentence saying what you changed" }',
    'Each section is { "id": string, "type": string, "content": {...}, "layout": {...} } using only the types, field keys and layout values in the catalog.',
    'Keep the id of every section you keep. Keep any field you were not asked to change exactly as it is, including photo addresses.',
    'Use only photo addresses that already appear on the page, or "" for none. Never invent addresses or prices.',
    'Write plainly and warmly for the business\'s customers, in the page\'s own voice and language. Respect each field\'s maxChars.',
    scope,
  ].join('\n');
  const user = JSON.stringify({
    request: req.instruction.slice(0, MAX_INSTRUCTION),
    page: { sections: req.doc.sections },
    catalog: sectionCatalog(defs, req.kind),
  });
  return [
    { role: 'system' as const, content: system },
    { role: 'user' as const, content: user },
  ];
}

/** Every photo address on the page: the only ones the answer may use. */
export function pagePhotos(doc: PageDoc): Set<string> {
  return new Set(JSON.stringify(doc).match(/\/(?:api\/images|placeholders|templates)\/[\w./-]+|https:\/\/[\w.-]+\/[\w./%-]+\.(?:webp|jpe?g|png|svg)/g) ?? []);
}

/** Turns the model's answer into a checked draft, or says why not. */
export function checkAnswer(answer: Record<string, unknown>, req: PageEditRequest, defs: SectionDefs): { doc: PageDoc; summary: string } {
  const photos = pagePhotos(req.doc);
  const sections = Array.isArray(answer.sections) ? answer.sections : null;
  if (!sections || !sections.length) throw new AiError('The AI did not send a page back. Try saying it differently.');
  // Sections the page cannot have (or that only the site runs) stay as they were, in their place.
  const fixed = new Map(req.doc.sections.filter((s) => !defs[s.type] || defs[s.type].required || defs[s.type].group === 'shop').map((s) => [s.id, s]));
  let next = sections.map((s) => {
    const id = (s as { id?: unknown })?.id;
    return typeof id === 'string' && fixed.has(id) ? fixed.get(id)! : s;
  });
  for (const [id, s] of fixed) if (!next.some((x) => (x as { id?: unknown }).id === id)) next = [...next, s];
  if (req.sectionId) {
    // Only the chosen section may change.
    const mine = next.find((s) => (s as { id?: unknown }).id === req.sectionId);
    if (!mine) throw new AiError('The AI lost the section you chose. Try again.');
    next = req.doc.sections.map((s) => (s.id === req.sectionId ? mine : s));
  }
  // The look and the template's kind of business (PageDoc.policy) are the page's own: the AI's answer
  // never sets them, they are carried over.
  const v = validateDoc({ version: req.doc.version, sections: next, ...(req.doc.look ? { look: req.doc.look } : {}), ...(req.doc.policy ? { policy: req.doc.policy } : {}) }, defs, {
    strict: false,
    isImageUrl: (u) => photos.has(u),
    kind: req.kind,
    look: checkLook,
    policy: (p) => p === req.doc.policy,
  });
  if (!v.ok) throw new AiError(`The AI's change did not fit the page (${v.error}). Try again, or say it differently.`);
  const summary = typeof answer.summary === 'string' ? answer.summary.slice(0, 200) : 'Changed the page.';
  return { doc: v.value, summary };
}

export async function editPage(req: PageEditRequest, defs: SectionDefs, opts: { env?: AiEnv; fetchImpl?: typeof fetch } = {}) {
  const instruction = req.instruction.trim();
  if (instruction.length < 3) throw new AiError('Say what you would like changed.');
  if (req.sectionId && !req.doc.sections.some((s) => s.id === req.sectionId)) throw new AiError('That section is not on the page.');
  if (JSON.stringify(req.doc).length > 60_000) throw new AiError('This page is too big for Ask AI. Pick one section and ask about that.');
  const answer = await askJson(pageEditMessages({ ...req, instruction }, defs), opts);
  return checkAnswer(answer, req, defs);
}
