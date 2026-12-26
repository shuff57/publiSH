// @vitest-environment happy-dom
// What a form still asks for, said in its bar (components/admin-ui/StillNeeded.tsx): each word goes to its box.
import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import StillNeeded from '@/components/admin-ui/StillNeeded';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const show = (el: ReactElement) => {
  const box = document.body.appendChild(document.createElement('div'));
  act(() => createRoot(box).render(el));
  return box;
};

it('lists what is missing the way people say it', () => {
  const says = (words: string[]) => show(<StillNeeded items={words.map((w) => ({ says: w, box: w }))} otherwise="Not on your site yet." />).textContent;
  expect([[], ['price'], ['day', 'price'], ['photo', 'name', 'price']].map(says)).toEqual([
    'Not on your site yet. What you typed is safe.', 'Still needed: price. What you typed is safe.',
    'Still needed: day and price. What you typed is safe.', 'Still needed: photo, name and price. What you typed is safe.',
  ]);
  // From three on it would take a second line on a phone: there it is only read out.
  const quiet = (n: number) => show(<StillNeeded items={['a', 'b', 'c'].slice(0, n).map((w) => ({ says: w, box: w }))} otherwise="" />).querySelector('[class*="safeToo"]');
  expect([1, 2, 3].map((n) => !!quiet(n))).toEqual([false, false, true]);
});

it('a word opens the fold its box is in, and goes there', () => {
  const box = show(<><details><summary>More</summary><input id="cost" /></details><StillNeeded items={[{ says: 'price', box: 'cost' }]} otherwise="" /></>);
  act(() => box.querySelector('button')!.click());
  expect(box.querySelector('details')!.open).toBe(true);
  expect(document.activeElement).toBe(box.querySelector('#cost'));
});
