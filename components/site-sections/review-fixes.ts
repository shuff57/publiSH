import { REVIEW_ANSWER_MAX, REVIEW_COPY_MAX, REVIEW_DETAILS_MAX, REVIEW_FACTS_MAX, REVIEW_QUESTION_MAX, hasReviewPlaceholder, type ReviewAnswer } from '@/lib/ai/review-types';
import { getPath, sectionName, setPath } from '@/lib/builder/ops';
import type { FieldValue, PageDoc, Section } from '@/lib/builder/types';
import type { SiteProfile } from '@/lib/site-profile';
import { missingPhotoFields, starterCopyFields } from './checks';
import { SECTION_DEFS } from './defs';

type FieldTarget = {
  sectionId: string;
  type: string;
  path: string;
  before: FieldValue | undefined;
  label: string;
  row?: string;
};
type PhotoTarget = FieldTarget & { kind: 'photo'; image: string; imagePath: string; checkId: string; optional: boolean };
type CopyTarget = FieldTarget & { kind: 'copy'; sample: string; max: number; subject: string };
export type ReviewTarget = (PhotoTarget | CopyTarget | {
  kind: 'search'; label: string; finding: string; words: string; terms: string[]; current: string;
  save: (text: string) => Promise<void>; relatedFindingId?: string;
} | {
  kind: 'guide'; label: string; finding: string; open?: () => void; actionLabel?: string; href?: string;
}) & { findingId?: string };
export type DraftSuggestion = { target: ReviewTarget; text: string; skip?: boolean };
export type ReviewQuestion = { target: CopyTarget; text: string };

export type ReviewAnswers = Record<string, ReviewAnswer>;
export const reviewQuestionKey = (target: CopyTarget) => JSON.stringify([target.sectionId, target.path, target.subject, target.sample]);

export function reviewAnswerDetails(target: CopyTarget, answers: ReviewAnswers) {
  const entry = answers[reviewQuestionKey(target)];
  if (!entry?.answer.trim()) return undefined;
  const details = [
    entry.question.trim().slice(0, REVIEW_QUESTION_MAX),
    entry.answer.trim().slice(0, REVIEW_ANSWER_MAX),
  ].join('\n');
  const earlier = entry.earlierDetails?.trim();
  return earlier && details.length + earlier.length < REVIEW_DETAILS_MAX
    ? [details, earlier].join('\n')
    : details;
}

const sectionTitle = (s: Section) => sectionName(s, SECTION_DEFS);

export function reviewFacts(profile?: SiteProfile) {
  if (!profile) return '';
  return [
    profile.name, profile.tagline, profile.about, profile.area,
    ...profile.services.map((s) => [s.name, s.text, s.price].filter(Boolean).join(' · ')),
    ...profile.faqs.filter((f) => f.q && f.a).map((f) => `${f.q} ${f.a}`),
  ].filter(Boolean).join('\n').slice(0, REVIEW_FACTS_MAX);
}

export function photoReviewTargets(section: Section): PhotoTarget[] {
  if (section.hidden || section.shared) return [];
  return missingPhotoFields(section).map(({ path, imagePath, image, checkKey, optional }) => ({
    kind: 'photo',
    sectionId: section.id,
    type: section.type,
    path,
    before: getPath(section.content, path),
    label: path.startsWith('photos.') ? `${sectionTitle(section)} · Photo ${Number(path.split('.')[1]) + 1}` : `${sectionTitle(section)} · Photo description`,
    checkId: `${section.id}:${checkKey}`,
    image,
    imagePath,
    optional,
  }));
}

export function copyReviewTargets(section: Section, original?: Section): CopyTarget[] {
  if (section.hidden || section.shared || original?.type !== section.type || ['quote', 'reviews'].includes(section.type)) return [];
  return starterCopyFields(section.content, original.content).flatMap(({ path, value }) => {
    const [key, idx, sub] = path.split('.');
    const def = SECTION_DEFS[section.type]?.fields.find((field) => field.key === key);
    const field = def?.kind === 'list' ? def.fields.find((child) => child.key === sub) : def;
    if (!field || !('max' in field) || typeof field.max !== 'number' || value.length > REVIEW_COPY_MAX) return [];
    const list = section.content[key];
    const item = Array.isArray(list) ? list[Number(idx)] : undefined;
    const subject = item?.q || item?.title || item?.name;
    const label = [sectionTitle(section), field.label, typeof subject === 'string' ? subject : ''].filter(Boolean).join(' · ').slice(0, 240);
    return [{
      kind: 'copy',
      sectionId: section.id,
      type: section.type,
      path,
      before: value,
      sample: value,
      label,
      subject: typeof subject === 'string' ? subject : field.label,
      max: Math.min(field.max, REVIEW_COPY_MAX),
      row: item ? JSON.stringify(item) : undefined,
    }];
  });
}

export const canApplyReviewSuggestion = ({ target, text, skip }: DraftSuggestion) =>
  (target.kind === 'copy' || target.kind === 'photo') && !skip && !!text.trim() && !hasReviewPlaceholder(text);

export function applyReviewSuggestions(doc: PageDoc, suggestions: DraftSuggestion[], locked?: string) {
  let count = 0;
  const sections = doc.sections.map((section) => {
    if (section.hidden || section.shared || section.id === locked) return section;
    let content = section.content;
    for (const suggestion of suggestions) {
      const { target, text } = suggestion;
      if ((target.kind !== 'copy' && target.kind !== 'photo') || !canApplyReviewSuggestion(suggestion) || target.sectionId !== section.id || target.type !== section.type ||
        getPath(section.content, target.path) !== target.before) continue;
      if (target.kind === 'photo') {
        const source = getPath(section.content, target.imagePath);
        if (typeof source !== 'string' || source.trim() !== target.image) continue;
      }
      if (target.kind === 'copy' && target.row) {
        const [key, idx] = target.path.split('.');
        const list = section.content[key];
        if (!Array.isArray(list) || JSON.stringify(list[Number(idx)]) !== target.row) continue;
      }
      content = setPath(content, target.path, text.trim());
      count++;
    }
    return content === section.content ? section : { ...section, content };
  });
  return { doc: count ? { ...doc, sections } : doc, count };
}
