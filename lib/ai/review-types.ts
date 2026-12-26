import { DESCRIPTION_CUT } from '@/lib/search-preview';

export const REVIEW_BATCH = 4;
export const REVIEW_IMAGE_MAX = 240_000;
export const REVIEW_FACTS_MAX = 2600;
export const REVIEW_COPY_MAX = 1600;
export const REVIEW_DETAILS_MAX = 600;
export const REVIEW_SEARCH_WORDS_MAX = 1200;
export const REVIEW_SEARCH_TERMS_MAX = 6;
export const REVIEW_SEARCH_TERM_MAX = 100;
export const REVIEW_SEARCH_DESCRIPTION_MAX = DESCRIPTION_CUT;

export type ReviewItem =
  | { id: string; kind: 'photo'; image: string }
  | { id: string; kind: 'copy'; label: string; sample: string; max: number; details?: string }
  | { id: string; kind: 'search'; finding: string; words: string; terms: string[]; current: string }
  | { id: string; kind: 'guide'; finding: string };

export type ReviewSuggestion = { id: string; text: string };

export type ReviewResult = {
  suggestions: ReviewSuggestion[];
  needsInput: (ReviewSuggestion & { draft?: string })[];
};

/** Only completed fixes can be saved, including when an edit leaves half a placeholder behind. */
export const hasReviewPlaceholder = (text: string) => text.includes('[[') || text.includes(']]');

export const REVIEW_QUESTION_MAX = 220;
export const REVIEW_ANSWER_MAX = REVIEW_DETAILS_MAX - REVIEW_QUESTION_MAX - 1;
export const FOLLOW_UP_BATCH = 8;
export type ReviewAnswer = { question: string; answer: string; earlierDetails?: string };
export type FollowUpFields = { question?: string; answer?: ReviewAnswer | null };
export type FollowUpProgress = Record<string, FollowUpFields>;
export type FollowUpChange = FollowUpFields & { key: string };
