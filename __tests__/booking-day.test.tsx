// @vitest-environment happy-dom
// Booking a class with more than one open day: the visitor picks the day (app/classes/[slug]/BookForm.tsx). A day
// chosen for them is easy to book by not looking. Made-up classes only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import BookForm from '@/app/classes/[slug]/BookForm';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));

const day = (id: number, left: number) => ({ id, when: '', day: `Day ${id}`, time: '10 AM to noon', left, online: false });
let root: Root;
let box: HTMLDivElement;
const draw = (dates: ReturnType<typeof day>[], over = {}) => act(async () => root.render(<BookForm classId={1} kind="class" dates={dates} courseLeft={0} open cancelHours={24} pay="there" paid priceCents={4500} {...over} />));
const days = () => [...box.querySelectorAll<HTMLInputElement>('input[name="date"]')];

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});

it('picks no day for them, and says so beside the days before anything is sent', async () => {
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  await draw([day(1, 0), day(2, 8), day(3, 8)]);
  expect(days().map((d) => d.checked)).toEqual([false, false, false]);
  await act(async () => box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(send).not.toHaveBeenCalled();
  expect(box.querySelector('#bk-day-e')!.textContent).toBe('Pick a day.');
  // Over the days, so a long list does not push it off a phone's screen.
  expect(box.querySelector('#bk-day-e')!.nextElementSibling!.tagName).toBe('UL');
  // Over the button that was pressed: that nothing was booked, and the way to each thing to fix.
  const sum = box.querySelector('.form-problems')!;
  expect(sum.querySelector('p')!.textContent).toBe('Not booked yet. 3 things to fix:');
  expect([...sum.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Pick a day.', 'Type your name.', 'Type your email address, so we can send your booking.']);
  // To the first day that can be picked, not to the full one.
  expect(document.activeElement).toBe(days()[1]);
  await act(async () => days()[2].click());
  expect(box.querySelector('#bk-day-e')).toBeNull();
  expect(sum.querySelector('p')!.textContent).toBe('Not booked yet. 2 things to fix:');
  await act(async () => sum.querySelector('a')!.click());
  expect((document.activeElement as HTMLInputElement).name).toBe('name');
  expect(days().map((d) => d.checked)).toEqual([false, false, true]);
});

it('people can be counted before a day is picked', async () => {
  await draw([day(1, 3), day(2, 8)]);
  const more = box.querySelector<HTMLButtonElement>('[aria-label="One person more"]')!;
  for (let i = 0; i < 4; i++) await act(async () => more.click());
  expect(box.querySelector('output')!.textContent).toBe('5');
  const says = box.querySelector('[role="status"]')!;
  expect(says.textContent).toBe('Count everyone who will be there. Grown-ups count too.');
  // The day picked has room for three.
  await act(async () => days()[0].click());
  expect(box.querySelector('output')!.textContent).toBe('3');
  expect(says.textContent).toContain('Only 3 places are left on this day.');
  // Their own choice of a number ends the message.
  await act(async () => box.querySelector<HTMLButtonElement>('[aria-label="One person fewer"]')!.click());
  expect(says.textContent).not.toContain('Only');
});

it('the only open day, and the day they came with, are picked already', async () => {
  await draw([day(1, 0), day(2, 8)]);
  expect(days().map((d) => d.checked)).toEqual([false, true]);
  await act(async () => root.unmount());
  root = createRoot(box);
  await draw([day(1, 8), day(2, 8)], { pick: { dateId: 2, seats: 1 } });
  expect(days().map((d) => d.checked)).toEqual([false, true]);
});

it('a day they came with that is full now leaves the choice to them', async () => {
  await draw([day(1, 0), day(2, 8)], { pick: { dateId: 1, seats: 1 } });
  expect(days().map((d) => d.checked)).toEqual([false, false]);
});
