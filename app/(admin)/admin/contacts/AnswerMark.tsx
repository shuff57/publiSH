'use client';

// Beside every message nobody has answered from here, so opening one does not make it look dealt with. An answer from the
// owner's own mail is not known here, so the mark goes once they press "No answer needed" (ReplyBox.tsx) or pick a status. An answer half written in this tab says so instead, whoever had the last word.
import { useEffect, useState } from 'react';
import styles from './contacts.module.css';

/** Where a half-written answer is kept until it has gone. */
export const answerKey = (email: string) => `answer:${email}`;

export default function AnswerMark({ email, waiting, days = 0, fresh, listed }: { email: string; waiting: boolean; /** How long ago they wrote. */ days?: number; /** In the list under the heading "To answer": that is not said again on the row. */ listed?: boolean; /** Not opened yet: bold on screen, so said aloud. */ fresh?: boolean }) {
  const [started, setStarted] = useState(false);
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- this tab's storage is only there in the browser
      setStarted(!!sessionStorage.getItem(answerKey(email))?.trim());
    } catch { /* storage is off */ }
  }, [email]);
  if (!started && !waiting) return null;
  if (listed && !started && days <= 2) return <span className="sr-only">{fresh && 'New. '}To answer</span>;
  return <span className={styles.newMark} data-late={(!started && days > 2) || undefined}>{fresh && <span className="sr-only">New. </span>}{started ? 'You started an answer' : days > 2 ? `Waiting ${days} days` : 'To answer'}</span>;
}
