'use client';

import { useSyncExternalStore } from 'react';

function subscribe(refresh: () => void) {
  window.addEventListener('storage', refresh);
  return () => window.removeEventListener('storage', refresh);
}

export function useSetupDestination(siteName: string, hasAnswers: boolean) {
  const step = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem('publish:setup-step:' + siteName); }
    catch { return null; }
  }, () => null);
  const labels: Record<string, string> = {
    questions: 'business details',
    look: 'photos',
    content: 'services and hours',
    launch: 'contact details',
  };
  const section = step && Object.hasOwn(labels, step) ? labels[step] : null;
  const review = !section && (step === 'review' || hasAnswers);
  return { section, review };
}

export default function SetupHint({ siteName, preparing, taskCount, tasksDone, groupsAnswered }: { siteName: string; preparing: boolean; taskCount: number; tasksDone: number; groupsAnswered: number }) {
  const hasAnswers = groupsAnswered > 0;
  const { section, review } = useSetupDestination(siteName, hasAnswers);
  return (
    <span>
      {preparing && taskCount > 0 && <small>Task 1 · Business setup{hasAnswers && ' · In progress'}</small>}
      <strong>{review ? hasAnswers ? 'Review saved answers' : 'Review setup'
        : section ? 'Resume ' + section : preparing && taskCount > 0 ? 'Start with your business name' : 'Start business setup'}</strong>
      {(section || review) && <small>{hasAnswers && groupsAnswered + ' of 4 sections answered · '}Team not notified yet</small>}
      {hasAnswers && review && <small>{groupsAnswered < 4 && (4 - groupsAnswered) + ' optional ' + (groupsAnswered === 3 ? 'section' : 'sections') + ' left blank · '}Review and notify</small>}
      {!section && !review && <small>Answer what you can, then notify the team</small>}
      {preparing && taskCount > 0 && <small>Launch checklist · {tasksDone} of {taskCount} done</small>}
    </span>
  );
}
