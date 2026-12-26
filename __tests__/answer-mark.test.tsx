// @vitest-environment happy-dom
// A message nobody has answered says so in the list (app/(admin)/admin/contacts/AnswerMark.tsx).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import AnswerMark from '@/app/(admin)/admin/contacts/AnswerMark';
import ReplyBox from '@/app/(admin)/admin/contacts/[key]/ReplyBox';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

it('says "To answer", and "You started an answer" once one was begun in this tab', async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  await act(async () => root.render(<AnswerMark email="dana@example.test" waiting />));
  expect(box.textContent).toBe('To answer');
  await act(async () => root.render(<AnswerMark email="dana@example.test" waiting days={4} />));
  expect(box.textContent).toBe('Waiting 4 days');
  // In the list under the heading "To answer" the row says it only to a screen reader; a long wait is still in sight.
  await act(async () => root.render(<AnswerMark email="dana@example.test" waiting listed />));
  expect(box.querySelector('.sr-only')!.textContent).toBe('To answer');
  expect(box.textContent).toBe('To answer');
  await act(async () => root.render(<AnswerMark email="dana@example.test" waiting listed days={4} />));
  expect(box.textContent).toBe('Waiting 4 days');
  expect(box.querySelector('.sr-only')).toBeNull();
  await act(async () => root.render(<ReplyBox email="dana@example.test" name="Dana Reyes" first={false} />));
  const words = box.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(words, 'Yes, we do.');
    words.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => root.render(<AnswerMark email="dana@example.test" waiting />));
  expect(box.textContent).toBe('You started an answer');
  // A begun answer is said whoever had the last word; without one, nobody waiting means no mark.
  await act(async () => root.render(<AnswerMark email="dana@example.test" waiting={false} />));
  expect(box.textContent).toBe('You started an answer');
  await act(async () => root.render(<AnswerMark email="kai@example.test" waiting={false} />));
  expect(box.textContent).toBe('');
  await act(async () => root.unmount());
});

it('"No answer needed" takes someone off the waiting list, and is only offered while they wait', async () => {
  sessionStorage.clear();
  const calls: RequestInit[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_: string, init: RequestInit) => (calls.push(init), Response.json({ success: true }))));
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  const button = () => [...box.querySelectorAll('button')].find((b) => b.textContent === 'No answer needed');
  await act(async () => root.render(<ReplyBox email="dana@example.test" name="Dana Reyes" first={false} />));
  expect(button()).toBeUndefined();
  await act(async () => root.render(<ReplyBox email="dana@example.test" name="Dana Reyes" first={false} answeredAs="customer" next={null} />));
  await act(async () => button()!.click());
  expect(calls.map((c) => [c.method, JSON.parse(String(c.body))])).toEqual([['PUT', { email: 'dana@example.test', status: 'customer' }]]);
  expect(box.querySelector('[role=status]')!.textContent).toBe('Done. Dana is off your list to answer. Nobody else is waiting.');
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('after "No answer needed": the way to whoever waits next, and no claim when the list could not be read', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true })));
  for (const [next, link] of [[{ key: 'k2', name: 'Kai Moreno' }, '/admin/contacts/k2'], [undefined, null]] as const) {
    const box = document.body.appendChild(document.createElement('div'));
    const root = createRoot(box);
    await act(async () => root.render(<ReplyBox email="dana@example.test" name="Dana Reyes" first={false} answeredAs="customer" next={next} />));
    await act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === 'No answer needed')!.click());
    expect(box.querySelector('[role=status]')!.textContent).toBe('Done. Dana is off your list to answer.');
    expect(box.querySelector('a')?.getAttribute('href') ?? null).toBe(link);
    await act(async () => root.unmount());
    box.remove();
  }
  vi.unstubAllGlobals();
});
