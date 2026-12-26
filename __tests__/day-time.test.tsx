// @vitest-environment happy-dom
// The admin's own calendar and time list (components/admin-ui/DayTime.tsx), and the bar that leads an owner back from
// their website (components/OwnerLook.tsx).
import { readFileSync } from 'node:fs';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, addMonths, dayWords, endChoices, monthWeeks, monthWords, timeChoices, timeWords } from '@/lib/day-time-words';
import { DayPicker, EndTime } from '@/components/admin-ui/DayTime';
import SeeOnSite from '@/components/admin-ui/SeeOnSite';
import { readLook, noteAsked, startLook } from '@/lib/owner-look';

let path = '/';
vi.mock('next/navigation', () => ({ usePathname: () => path }));
let session: { user: { role: string } } | null = { user: { role: 'admin' } };
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: session }) }));
const { default: OwnerLook } = await import('@/components/OwnerLook');

let root: Root, box: HTMLDivElement;
beforeEach(() => {
  sessionStorage.clear();
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); });

describe('days and times in words', () => {
  it('says a day in full, with its year when it is another one', () => {
    expect(dayWords('2027-01-09', '2027-01-02')).toBe('Saturday, January 9');
    expect(dayWords('2027-01-09', '2026-12-22')).toBe('Saturday, January 9, 2027');
    expect(dayWords('')).toBe('');
  });
  it('moves by days and months, over the ends of both', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2027-01-15', -1)).toBe('2026-12-15');
    expect(monthWords('2028-02-29')).toBe('February 2028');
  });
  it('lays a month out Sunday first', () => {
    const weeks = monthWeeks('2027-01-09');
    expect(weeks[0]).toEqual([null, null, null, null, null, '2027-01-01', '2027-01-02']);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(monthWeeks('2028-02-10').flat().filter(Boolean)).toHaveLength(29);
  });
  it('names times as people do, and an end by how long it makes the class', () => {
    expect(['00:00', '09:05', '12:00', '12:30', '18:30'].map(timeWords)).toEqual(['midnight', '9:05 AM', 'noon', '12:30 PM', '6:30 PM']);
    expect(timeChoices().map((g) => g.part)).toEqual(['Morning', 'Afternoon', 'Evening', 'Night']);
    expect(timeChoices().flatMap((g) => g.times)).toHaveLength(96);
    expect(timeChoices('10:10').flatMap((g) => g.times).map((t) => t.value)).toContain('10:10');
    expect(endChoices('10:00').slice(0, 2).map((t) => t.label)).toEqual(['10:15 AM (15 minutes)', '10:30 AM (30 minutes)']);
    expect(endChoices('10:00').find((t) => t.value === '11:30')?.label).toBe('11:30 AM (1 hour 30 minutes)');
    // An end kept from before that is too early stays there to be seen and changed.
    expect(endChoices('10:00', '09:00')[0]).toEqual({ value: '09:00', label: '9 AM' });
  });
});

describe('the calendar', () => {
  function Field({ start = '' }: { start?: string }) {
    const [day, setDay] = useState(start);
    return <><span id="d-label">Day</span><DayPicker id="d" labelId="d-label" min="2026-12-22" today="2026-12-22" value={day} onChange={setDay} /><button type="button" id="next">Next</button></>;
  }
  const trigger = () => box.querySelector<HTMLButtonElement>('#d')!;
  const open = () => box.querySelector('[role=dialog]');
  const key = (k: string) => act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
  const draw = (start?: string) => act(() => root.render(<Field start={start} />));

  it('opens on today, never offers a day that has gone, and says the choice back', () => {
    draw();
    act(() => trigger().click());
    expect(document.activeElement?.getAttribute('data-day')).toBe('2026-12-22');
    expect(box.querySelector<HTMLButtonElement>('[data-day="2026-12-21"]')!.disabled).toBe(true);
    expect(box.querySelector<HTMLButtonElement>('[aria-label="Month before"]')!.disabled).toBe(true);
    act(() => box.querySelector<HTMLButtonElement>('[data-day="2026-12-26"]')!.click());
    expect(open()).toBeNull();
    expect(trigger().textContent).toBe('Sat, December 26');
    expect(document.activeElement).toBe(trigger());
  });
  it('comes up just far enough when it opens behind the save bar', () => {
    const jump = vi.fn(), was = Element.prototype.scrollIntoView, rect = Element.prototype.getBoundingClientRect;
    Element.prototype.scrollIntoView = jump;
    Element.prototype.getBoundingClientRect = function () { return { bottom: this.hasAttribute('data-month') ? 5000 : 0 } as DOMRect; };
    draw('2027-02-03');
    act(() => trigger().click());
    expect(jump).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
    Element.prototype.scrollIntoView = was; Element.prototype.getBoundingClientRect = rect;
  });
  it('leaves the page where it is, and is as tall in every month', () => {
    const jump = vi.fn();
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = jump;
    draw('2027-02-03');
    act(() => trigger().click());
    const rows = () => box.querySelectorAll('tbody tr').length;
    expect(rows()).toBe(6);
    act(() => box.querySelector<HTMLButtonElement>('[aria-label="Next month"]')!.click());
    expect(rows()).toBe(6);
    expect(jump).not.toHaveBeenCalled();
    Element.prototype.scrollIntoView = was;
  });
  it('works with the arrow keys, and Escape closes it', () => {
    draw();
    act(() => trigger().click());
    key('ArrowLeft');
    expect(document.activeElement?.getAttribute('data-day')).toBe('2026-12-22');
    key('ArrowDown');
    key('ArrowDown');
    key('ArrowRight');
    expect(document.activeElement?.getAttribute('data-day')).toBe('2027-01-06');
    key('Escape');
    expect(open()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });
  it('a month back never leaves the keyboard on a day that has gone', () => {
    draw('2027-01-09');
    act(() => trigger().click());
    act(() => box.querySelector<HTMLButtonElement>('[aria-label="Month before"]')!.click());
    const reach = [...box.querySelectorAll<HTMLButtonElement>('[data-day][tabindex="0"]')];
    expect(reach.map((b) => [b.dataset.day, b.disabled])).toEqual([['2026-12-22', false]]);
  });
  it('a kept day from before the first one opens on the first one', () => {
    draw('2026-12-10');
    act(() => trigger().click());
    expect(document.activeElement?.getAttribute('data-day')).toBe('2026-12-22');
  });
  it('speaks of the last day only where there is a box for it', () => {
    const list = (lastDay: boolean) => { act(() => root.render(<EndTime id="e" starts="20:00" lastDay={lastDay} value="" onChange={() => {}} />)); return box.textContent; };
    expect(list(true)).toContain('also choose the last day');
    expect(list(false)).not.toContain('last day');
  });
  it('closes when the person goes on to something else', () => {
    draw('2027-02-03');
    act(() => trigger().click());
    expect(open()?.textContent).toContain('February 2027');
    act(() => box.querySelector<HTMLButtonElement>('#next')!.focus());
    expect(open()).toBeNull();
  });
});

describe('looking at the website from the admin', () => {
  const draw = async (at: string) => { path = at; await act(async () => root.render(<OwnerLook key={at} />)); };
  it('opens in the same tab and remembers the way back', () => {
    act(() => root.render(<SeeOnSite href="/classes/wreath" back="/admin/classes" to="my classes">See it</SeeOnSite>));
    const a = box.querySelector('a')!;
    expect(a.hasAttribute('target')).toBe(false);
    a.addEventListener('click', (e) => e.preventDefault());
    act(() => a.click());
    expect(readLook()).toEqual({ href: '/admin/classes', to: 'my classes' });
  });
  it('shows the bar only to the owner who came from the admin, until they are back', async () => {
    await draw('/classes/wreath');
    expect(box.innerHTML).toBe('');
    startLook({ href: '/admin/classes', to: 'my classes' });
    await draw('/menus');
    expect(box.querySelector('a')?.textContent).toBe(' Back to my classes');
    expect(box.querySelector('a')?.getAttribute('href')).toBe('/admin/classes');
    // Signed out in the same tab, or the page drawn inside the editor: not for them.
    session = null;
    await draw('/menus');
    expect(box.innerHTML).toBe('');
    session = { user: { role: 'admin' } };
    await draw('/builder/home');
    expect(box.innerHTML).toBe('');
    await draw('/admin/classes');
    expect(box.innerHTML).toBe('');
    await draw('/classes');
    expect(box.innerHTML).toBe('');
  });
  it('says that nobody else can see the site only while that is so', async () => {
    startLook({ href: '/admin', to: 'where you were' });
    path = '/';
    await act(async () => root.render(<OwnerLook key="closed" closed />));
    expect(box.textContent).toContain('Your site is still closed to visitors.');
    // Asked for in this tab: the bar follows.
    noteAsked();
    await act(async () => root.render(<OwnerLook key="asked" closed />));
    expect(box.textContent).toContain('Not open to visitors yet. You asked us to open it.');
    await act(async () => root.render(<OwnerLook key="open" />));
    expect(box.textContent).toContain('Only you see this bar.');
    // A free trial is a preview too, but everyone can visit it.
    expect(readFileSync('app/layout.tsx', 'utf8')).toContain('<OwnerLook closed={isOpenPreview() && !isTrial()} />');
  });
  it('never leads anywhere but the admin', () => {
    for (const href of ['https://example.com', '//example.com', '/administrator', 'javascript:alert(1)']) {
      sessionStorage.setItem('owner-look', JSON.stringify({ href, to: 'x' }));
      expect(readLook(), href).toBeNull();
    }
  });
});
