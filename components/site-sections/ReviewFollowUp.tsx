'use client';

import { useId, useRef, useState } from 'react';
import type { ReviewAnswer } from '@/lib/ai/review-types';
import { REVIEW_ANSWER_MAX } from '@/lib/ai/review-types';
import editorStyles from '@/components/builder/Editor.module.css';
import styles from './PageEditor.module.css';
import { reviewAnswerDetails, reviewQuestionKey, type ReviewAnswers, type ReviewQuestion } from './review-fixes';

export default function ReviewFollowUp({ groups, answers, busy, status, onChange, save, onSubmit }: {
  groups: { id: string; name: string; questions: ReviewQuestion[] }[];
  answers: ReviewAnswers;
  busy: boolean;
  status: 'idle' | 'saving' | 'saved' | 'error';
  onChange: (key: string, answer: ReviewAnswer) => void;
  save: () => Promise<boolean>;
  onSubmit: (answered: ReadonlySet<string>) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [finishing, setFinishing] = useState(false);
  const questions = groups.flatMap((group) => group.questions);
  const valueFor = (key: string, question: string) => answers[key]?.question === question ? answers[key].answer : '';
  const answered = new Set(questions.flatMap(({ target, text }) => {
    const key = reviewQuestionKey(target);
    return valueFor(key, text).trim() ? [key] : [];
  }));

  async function finish(draft: boolean) {
    if (finishing || (draft && !answered.size)) return;
    setFinishing(true);
    const saved = await save();
    setFinishing(false);
    if (!saved) return;
    dialog.current?.close();
    if (draft) onSubmit(answered);
  }

  if (!questions.length) return null;

  const saveNote = {
    idle: 'Answers save automatically.',
    saving: 'Saving answers…',
    saved: 'Answers saved.',
    error: 'Could not save your answers. Try again to keep your changes.',
  }[status];

  return (
    <>
      <button type="button" className={editorStyles.secondary} aria-haspopup="dialog" disabled={busy} onClick={() => dialog.current?.showModal()}>
        Answer missing questions
      </button>
      <dialog ref={dialog} aria-labelledby={titleId} className={`${styles.dialog} ${styles.followUpDialog}`} onCancel={(e) => {
        e.preventDefault();
        void finish(false);
      }}>
        <form className={styles.form} onSubmit={(e) => {
          e.preventDefault();
          void finish(true);
        }}>
          <h2 id={titleId} className={styles.title}>A few follow-up questions</h2>
          <p className={styles.help}>Answer what you can. You can come back for the remaining questions.</p>
          {groups.map((group) => (
            <fieldset key={group.id} className={styles.reviewQuestionGroup} disabled={finishing}>
              <legend>{group.name}</legend>
              {group.questions.map(({ target, text }) => {
                const key = reviewQuestionKey(target);
                return (
                  <label key={key} className={styles.reviewSuggestion}>
                    <span>{text}</span>
                    <textarea className={styles.input} rows={2} maxLength={REVIEW_ANSWER_MAX} value={valueFor(key, text)} onChange={(e) => {
                      const prior = answers[key];
                      const earlierDetails = prior?.question === text ? prior.earlierDetails : reviewAnswerDetails(target, answers);
                      onChange(key, { question: text, answer: e.target.value, earlierDetails });
                    }} />
                  </label>
                );
              })}
            </fieldset>
          ))}
          <p className={styles.help}>{answered.size} of {questions.length} answered</p>
          <p className={status === 'error' ? styles.error : styles.help} role="status">{saveNote}</p>
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={finishing || !answered.size}>Draft fixes from my answers</button>
            <button type="button" className={styles.secondary} disabled={finishing} onClick={() => void finish(false)}>Save and close</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
