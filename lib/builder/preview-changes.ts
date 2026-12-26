import type { PageDoc, Section, SectionDefs } from './types';
import { stripShared } from './shared';
import { sectionName } from './ops';

// The order of JSON keys can change when a draft goes through validation.
export function previewChanges(doc: PageDoc, live: PageDoc | null, defs: SectionDefs) {
  return draftSummary(doc, live, defs).changes;
}

export function draftSummary(doc: PageDoc, live: PageDoc | null, defs: SectionDefs) {
  const changedIds = new Set<string>();
  const before = live ? stripShared(live).sections : [];
  const after = stripShared(doc).sections;
  const encode = (section: Section) =>
    JSON.stringify(section, (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, value[key]])
          )
        : value
    );
  const byId = new Map(before.map((s) => [s.id, s]));
  const remaining = new Set(after.map((s) => s.id));
  const changes: string[] = [];
  const previousNames: (string | undefined)[] = [];
  after.forEach((s, i) => {
    const old = byId.get(s.id);
    if (!old || encode(old) !== encode(s)) {
      changedIds.add(s.id);
      const name = sectionName(doc.sections[i], defs);
      const previous = old && !old.shared && !s.shared && old.type === s.type ? sectionName(old, defs) : undefined;
      previousNames.push(previous !== name ? previous : undefined);
      changes.push(name);
    }
  });
  for (const s of before) if (!remaining.has(s.id)) changes.push('Removed “' + sectionName(s, defs) + '”');
  const kept = after.filter((a) => byId.has(a.id));
  if (before.filter((s) => remaining.has(s.id)).some((s, i) => kept[i]?.id !== s.id)) changes.push('Section order');
  return { changes, changedIds, previousNames };
}
