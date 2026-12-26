// @vitest-environment happy-dom
// Filter chips in the browser (components/site-sections/FilterChips.tsx): one group at a time across every numbered
// list on the page, the count of the whole page, and everything back with "All".
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import FilterChips from '@/components/site-sections/FilterChips';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
});

/** Two numbered lists on one page: cards (each item marked) and rows (each group marked). */
function page() {
  document.body.innerHTML = `
    <ol><li data-part="num-item" data-filter-group="class">c1</li><li data-part="num-item" data-filter-group="make">m1</li><li data-part="num-item">loose</li></ol>
    <div data-part="num-group" data-filter-group="class"><ol><li data-part="num-item" data-filter-group="class">c2</li></ol></div>
    <div data-part="num-group" data-filter-group="lab"><ol><li data-part="num-item" data-filter-group="lab">l1</li></ol></div>
    <div id="chips"></div>`;
}
const visible = () => [...document.querySelectorAll<HTMLElement>('[data-part="num-item"]')].filter((el) => !el.hidden && !el.closest('[hidden]')).map((el) => el.textContent);
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.startsWith(name))!;

describe('filter chips', () => {
  it('count the whole page, show one group across every list, and bring everything back', async () => {
    page();
    const root = createRoot(document.getElementById('chips')!);
    await act(async () => root.render(<FilterChips all="All" own={1} groups={[{ key: 'class', label: 'The classroom' }, { key: 'make', label: 'Math & making' }, { key: 'lab', label: 'Home lab' }]} />));
    expect(button('All').textContent).toBe('All 5');
    expect(visible()).toEqual(['c1', 'm1', 'loose', 'c2', 'l1']);

    await act(async () => button('The classroom').click());
    expect(visible()).toEqual(['c1', 'c2']);
    expect(button('The classroom').getAttribute('aria-pressed')).toBe('true');
    expect(button('All').getAttribute('aria-pressed')).toBe('false');
    // A group of rows with nothing of that group is hidden whole.
    expect((document.querySelector('[data-part="num-group"][data-filter-group="lab"]') as HTMLElement).hidden).toBe(true);

    await act(async () => button('Home lab').click());
    expect(visible()).toEqual(['l1']);

    await act(async () => button('All').click());
    expect(visible()).toEqual(['c1', 'm1', 'loose', 'c2', 'l1']);
    expect(button('All').getAttribute('aria-pressed')).toBe('true');
    await act(async () => root.unmount());
  });
});
