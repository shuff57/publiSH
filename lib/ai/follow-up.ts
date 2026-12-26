import { FOLLOW_UP_BATCH, REVIEW_ANSWER_MAX, REVIEW_DETAILS_MAX, REVIEW_QUESTION_MAX, type FollowUpChange, type FollowUpProgress, type ReviewAnswer } from './review-types';

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const textWithin = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

function readAnswer(value: unknown): ReviewAnswer | undefined {
  if (!isRecord(value)) return undefined;
  const { question, answer, earlierDetails } = value;
  if (!textWithin(question, REVIEW_QUESTION_MAX) || !question.trim() || !textWithin(answer, REVIEW_ANSWER_MAX)) return undefined;
  if (earlierDetails !== undefined && !textWithin(earlierDetails, REVIEW_DETAILS_MAX)) return undefined;
  return { question, answer, ...(earlierDetails ? { earlierDetails } : {}) };
}

export function followUpChanges(value: unknown): FollowUpChange[] | null {
  if (!Array.isArray(value) || !value.length || value.length > FOLLOW_UP_BATCH) return null;
  const changes: FollowUpChange[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry) || !textWithin(entry.key, 2400) || !entry.key.startsWith('[') || seen.has(entry.key)) return null;
    const change: FollowUpChange = { key: entry.key };
    seen.add(change.key);
    if (entry.question !== undefined) {
      if (!textWithin(entry.question, REVIEW_QUESTION_MAX) || !entry.question.trim()) return null;
      change.question = entry.question;
    }
    if (entry.answer !== undefined) {
      const answer = entry.answer === null ? null : readAnswer(entry.answer);
      if (answer === undefined) return null;
      change.answer = answer;
    }
    if (change.question === undefined && change.answer === undefined) return null;
    changes.push(change);
  }
  return changes;
}

export async function readFollowUp(db: D1Database, pageKey: string): Promise<FollowUpProgress> {
  const { results } = await db.prepare('SELECT field_key, question, answer_json FROM page_follow_up WHERE page_key = ?')
    .bind(pageKey).all<{ field_key: string; question: string | null; answer_json: string | null }>();
  return Object.fromEntries(results.map((row) => {
    let answer: ReviewAnswer | undefined;
    if (row.answer_json) {
      try { answer = readAnswer(JSON.parse(row.answer_json)); } catch {}
    }
    return [row.field_key, { question: row.question ?? undefined, answer }];
  }));
}

export async function saveFollowUp(db: D1Database, pageKey: string, changes: FollowUpChange[]) {
  await db.batch(changes.map(({ key, question, answer }) => db.prepare(
    `INSERT INTO page_follow_up (page_key, field_key, question, answer_json) VALUES (?, ?, ?, ?)
     ON CONFLICT (page_key, field_key) DO UPDATE SET
       question = COALESCE(excluded.question, page_follow_up.question),
       answer_json = CASE WHEN ? THEN excluded.answer_json ELSE page_follow_up.answer_json END`,
  ).bind(pageKey, key, question ?? null, answer ? JSON.stringify(answer) : null, answer !== undefined ? 1 : 0)));
}
