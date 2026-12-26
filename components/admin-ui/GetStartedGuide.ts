// What Get started shows first (GetStarted.tsx): which group is open, and where the "Next step" button goes.
import type { ChecklistStep } from '@/lib/site-profile-checklist';

/** The groups of the form, in the order a new owner works through them (the ids of their fieldsets). */
export type GroupId = 'questions' | 'look' | 'content' | 'launch';

/**
 * The first group with something still to do, so the page opens on it. From the checklist: the business details
 * (questions, then sending them), the logo and photos, then the contact details and web address. Nothing left in the
 * form: null, and the checklist opens instead (see nextStep).
 */
export function firstOpenGroup(submittedAt: string | null, checklist: ChecklistStep[]): GroupId | null {
  const undone = (id: ChecklistStep['id']) => checklist.find((s) => s.id === id)?.done === false;
  if (!submittedAt || undone('about')) return 'questions';
  if (undone('photos')) return 'look';
  const launch = checklist.find((s) => s.id === 'launch');
  // Its first two items are the contact details and the web address (the third is a tick on another page).
  if (launch && launch.items.slice(0, 2).some((i) => !i.done)) return 'launch';
  return null;
}

export interface NextStep {
  title: string;
  caption: string;
  href: string;
  label: string;
  /** The Launch checklist is what the button opens (it is closed otherwise). */
  checklist?: boolean;
}

/**
 * The one "Next step" card. Reviewing the home page goes to the editor already on its Answers panel
 * (?panel=answers, read by app/(admin)/admin/pages/[key]/page.tsx), not to a menu the owner must find.
 */
export function nextStep(submittedAt: string | null, photosReady: boolean | undefined, pagesReady: boolean | undefined): NextStep {
  if (!submittedAt) return { title: 'Review your business details', caption: 'Check the details we’ll use to set up your site, then send them to us.', href: '#questions', label: 'Review details' };
  if (!photosReady) return { title: 'Add your logo and photos', caption: 'These will be available when you edit your pages.', href: '#look', label: 'Add photos' };
  if (!pagesReady) return { title: 'Review your home page', caption: 'The editor opens on Answers, where your setup details are ready to put on the page.', href: '/admin/pages/home?panel=answers', label: 'Open home editor' };
  return { title: 'Review your launch checklist', caption: 'See which tasks are ready and what we’ll connect with you.', href: '#gs-steps', label: 'Open checklist', checklist: true };
}

/** Count every task in the bar, including ticks just changed in this tab while the form saves. */
export function progressLine(checklist: ChecklistStep[], ticks?: { phoneChecked: boolean; policyChecked: boolean }) {
  const groups = checklist.map(step => {
    const items = step.items.map(item => item.tick && ticks ? { ...item, done: ticks[item.tick] } : item);
    const count = items.filter(item => item.done).length;
    return { ...step, items, count, done: items.length > 0 && count === items.length };
  });
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const done = groups.reduce((sum, group) => sum + group.count, 0);
  const complete = groups.filter(group => group.done).length;
  return {
    groups, total, done, percent: total ? Math.round((done / total) * 100) : 0,
    text: `${done} of ${total} ${total === 1 ? 'task' : 'tasks'} done`,
    groupsText: `${complete} of ${groups.length} ${groups.length === 1 ? 'group' : 'groups'} complete`,
  };
}
