// @vitest-environment happy-dom
// The owner's Classes screens as they are drawn and used: Admin → Classes, a class's own page, and "Add a class"
// (components/admin-ui/ClassForm.tsx, ClassDates.tsx). What is behind them: owner-classes.test.ts.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminClass, ComingDay } from '@/lib/classes';

const { push, refresh, data } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), data: { coming: [] as unknown[], list: [] as unknown[], one: null as unknown } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh }),
  notFound: () => {
    throw new Error('notFound');
  },
}));
vi.mock('@/lib/db', () => ({ getD1: () => ({}) }));
vi.mock('@/lib/site', () => ({ site: () => ({ classes: true, name: 'Test site' }), siteTimeZone: () => 'America/Los_Angeles' }));
vi.mock('@/lib/stripe', () => ({ hasStripeKeys: () => false }));
vi.mock('@/lib/class-booking-open', () => ({ bookingsOpen: async () => true }));
vi.mock('@/lib/classes', () => ({ adminComingUp: async () => data.coming, adminListClasses: async () => data.list, adminGetClass: async () => data.one }));
vi.mock('@/components/admin-ui/PostThisSlot', () => ({ default: () => null }));
vi.mock('@/components/admin-ui/CartReminderCard', () => ({ default: () => null, cartReminderCard: async () => null }));
vi.mock('@/components/admin-ui/PhotoPicker', () => ({ default: () => null }));

const { default: ClassesPage } = await import('@/app/(admin)/admin/classes/page');
const { default: ClassPage } = await import('@/app/(admin)/admin/classes/[id]/page');
const { default: ClassForm } = await import('@/components/admin-ui/ClassForm');
const { AddDay, ClassDays } = await import('@/components/admin-ui/ClassDates');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let box: HTMLElement;
let sent: { url: string; method: string; body: Record<string, unknown> }[];
let answer: { status: number; json: object };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T18:00:00Z') });
  sent = [];
  answer = { status: 200, json: { success: true, data: { id: 5, slug: 'wreath-candles', days: ['Saturday, January 9, 10 AM to noon'] } } };
  vi.stubGlobal('fetch', async (url: string, init: { method: string; body?: string }) => {
    sent.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : {} });
    return { ok: answer.status < 400, status: answer.status, json: async () => answer.json };
  });
});
afterEach(() => {
  act(() => root?.unmount());
  box?.remove();
  root = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  push.mockClear();
  refresh.mockClear();
});

function mount(element: ReactElement) {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() => root!.render(element));
}
const field = (id: string) => {
  const el = box.querySelector<HTMLInputElement>(`#${id}`);
  if (!el) throw new Error(`Missing ${id}`);
  return el;
};
function fill(id: string, value: string) {
  const el = field(id) as HTMLElement;
  // A day is chosen in the month that opens, going on to the month it is in.
  if (el instanceof HTMLButtonElement) {
    act(() => el.click());
    const day = () => box.querySelector<HTMLButtonElement>(`[role=dialog] [data-day="${value}"]`);
    for (let i = 0; i < 24 && !day(); i++) act(() => box.querySelector<HTMLButtonElement>('[role=dialog] [aria-label="Next month"]')!.click());
    act(() => day()!.click());
    return;
  }
  act(() => {
    Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const button = (label: string) => [...box.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;
const submit = async () => {
  await act(async () => {
    box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
};
const problem = (id: string) => box.querySelector(`#${id}-problem`)?.textContent;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|’/g, '’').replace(/\s+/g, ' ');

const person = (id: number, name: string, seats: number) => ({ id, name, email: `${name.split(' ')[0].toLowerCase()}@example.com`, phone: id % 2 ? '530-555-0101' : null, seats });
const comingDay = (over: Partial<ComingDay>): ComingDay => ({ id: 1, classId: 1, name: 'Candle making', visible: true, startsAt: '2026-12-27 18:00:00', endsAt: '2026-12-27 20:00:00', coming: 0, left: 10, seats: 10, people: [], course: null, ...over });

describe('Admin → Classes', () => {
  it('opens with who is coming on each day: the day in full, that day’s count, names and links', async () => {
    data.list = [{ id: 1, name: 'Candle making', visible: true, priceCents: 4500, next: { startsAt: '2026-12-27 18:00:00', endsAt: '2026-12-27 20:00:00' } }];
    data.coming = [
      comingDay({ coming: 6, left: 4, people: [person(1, 'Ines Calder', 3), person(2, 'Mara Ellison', 2), person(3, 'Theo Park', 1)] }),
      comingDay({ id: 2, startsAt: '2027-01-03 18:00:00', endsAt: '2027-01-03 20:00:00' }),
    ];
    const html = renderToStaticMarkup(await ClassesPage({ searchParams: Promise.resolve({}) }));
    const t = text(html);
    expect(t).toMatch(/Sunday, December 27 10 AM to noon .*Candle making .*6 of 10 places booked .*Ines Calder 3 people .*Theo Park 1 person .*Sunday, January 3 .*Nobody has booked yet, 10 places/);
    expect(html).toContain('href="tel:5305550101"');
    expect(html).toContain('href="mailto:mara@example.com"');
    expect(t.indexOf('Coming up')).toBeLessThan(t.indexOf('Change a class'));
    expect(t).toContain('$45.00 for one person · Next: Sunday, December 27, 10 AM to noon');
    // One filled button, and no old words.
    expect(html.match(/class="[^"]*primary[^"]*"/g)).toHaveLength(1);
    expect(html).toContain('href="/admin/classes/new"');
    expect(html).toContain('href="/admin/classes/passes"');
    expect(t).not.toMatch(/seat|sitewide|\/classes|Los.Angeles|CSV|Stripe|\bNext \d/i);
  });

  it('a very long list opens with one press, and every name is on the page', async () => {
    const people = Array.from({ length: 34 }, (_, i) => person(i + 1, `Guest${i + 1} Test`, 1));
    data.coming = [comingDay({ coming: 34, left: 0, people })];
    const html = renderToStaticMarkup(await ClassesPage({ searchParams: Promise.resolve({}) }));
    expect(text(html)).toContain('Full: 34 people for 10 places');
    expect(text(html)).toContain('Show everyone (4 more names)');
    expect(html.match(/<strong>Guest/g)).toHaveLength(34);
  });

  it('marks the class that was just added', async () => {
    data.coming = [];
    data.list = [1, 5].map((id) => ({ id, name: `Class ${id}`, visible: true, priceCents: 0, next: null }));
    const html = renderToStaticMarkup(await ClassesPage({ searchParams: Promise.resolve({ added: '5' }) }));
    expect(text(html)).toMatch(/Class 1 Free .*Class 5 Just added/);
    expect(text(html).match(/Just added/g)).toHaveLength(1);
  });

  it('names a course’s people once, on its next day', async () => {
    const people = [person(1, 'Ines Calder', 2)];
    data.coming = [comingDay({ coming: 2, people, course: { day: 1, of: 2 } }), comingDay({ id: 2, startsAt: '2027-01-03 18:00:00', endsAt: '2027-01-03 20:00:00', coming: 2, people, course: { day: 2, of: 2 } })];
    const t = text(renderToStaticMarkup(await ClassesPage({ searchParams: Promise.resolve({}) })));
    expect(t.match(/Ines Calder/g)).toHaveLength(1);
    expect(t).toContain('The same people as on Sunday, December 27.');
  });
});

describe('a class’s own page', () => {
  const booking = (id: number, name: string, over: object = {}) => ({ ...person(id, name, 2), dateId: 1, status: 'booked', pay: 'there', amountCents: 9000, source: 'web', note: null, createdAt: '', refundFailed: false, passId: null, ...over });
  const cls = (over: object = {}) =>
    ({
      id: 1, slug: 'candle-making', name: 'Candle making', kind: 'class', summary: '', description: '', image: '', priceCents: 4500, pay: 'there', seats: 10, place: '', cancelHours: 24, visible: true, archivedAt: null,
      dates: [
        { id: 9, classId: 1, startsAt: '2026-12-01 18:00:00', endsAt: '2026-12-01 20:00:00', onlineUrl: null, cancelledAt: null, taken: 0 },
        { id: 1, classId: 1, startsAt: '2026-12-27 18:00:00', endsAt: '2026-12-27 20:00:00', onlineUrl: null, cancelledAt: null, taken: 2 },
        { id: 2, classId: 1, startsAt: '2027-01-03 18:00:00', endsAt: '2027-01-03 20:00:00', onlineUrl: null, cancelledAt: null, taken: 2 },
      ],
      bookings: [booking(1, 'Joss Reed', { dateId: 2, note: 'Allergic to nuts' }), booking(2, 'Ines Calder'), booking(3, 'Gone Away', { status: 'cancelled', pay: 'online', refundFailed: true })],
      ...over,
    }) as unknown as AdminClass;
  const draw = async () => renderToStaticMarkup(await ClassPage({ params: Promise.resolve({ id: '1' }) }));

  it('puts each day’s people under that day, then the details, then another day', async () => {
    data.one = cls();
    const html = await draw();
    const t = text(html);
    // The days to come and how many are booked, at the top, each a way down to its day.
    expect([...html.matchAll(/href="(#day-[^"]+)"/g)].map((m) => html.includes(`id="${m[1].slice(1)}"`))).toEqual([true, true]);
    expect(t).toContain('Who is coming Sunday, December 27 Sun, Dec 27 2 of 10 Sunday, January 3 Sun, Jan 3 2 of 10');
    const order = ['Who is coming', 'Sunday, December 27', 'Ines Calder', 'Joss Reed', 'Joss wrote: Allergic to nuts', 'Days that are over (1)', 'Save the list', 'About this class', 'Name of the class', 'Add another day Day'];
    const at = order.map((w) => t.indexOf(w));
    expect(at.every((n) => n >= 0), JSON.stringify(at)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(t.match(/2 of 10 places booked/g)).toHaveLength(2);
    // Money that did not go back stays in sight, and nothing else is lost.
    expect(t).toMatch(/Gone Away’s money did not go back/);
    for (const w of ['1 booking was cancelled', 'Add someone who called or came in', 'Video call link', 'Cancel this day', 'Pays at the class', 'Cancel booking', 'Delete this class', 'Money back if they cancel']) expect(t, w).toContain(w);
    expect(html).toContain('href="/api/admin/classes/1/bookings"');
    expect(html.match(/class="[^"]*primary[^"]*"/g)).toHaveLength(1);
    expect(t).not.toMatch(/seat|cut-off|CSV|Stripe|Los.Angeles/i);
  });

  it('a course shows its people once, with all its days, and its days can’t change once booked', async () => {
    data.one = cls({ kind: 'course', dates: cls().dates.slice(1), bookings: [booking(2, 'Ines Calder', { dateId: null })] });
    const t = text(await draw());
    expect(t.match(/Ines Calder/g)!.length).toBe(1);
    expect(t).toMatch(/Sunday, December 27 10 AM to noon Sunday, January 3 10 AM to noon 2 of 10 places booked/);
    expect(t).toContain('Cancel all the days');
    expect(t).toContain('the days can’t change now');
  });
});

describe('Add a class', () => {
  const fillAll = () => {
    fill('cl-name', 'Wreath candles');
    fill('cl-0-day', '2027-01-09');
    fill('cl-0-starts', '10:00');
    fill('cl-price', '30');
    fill('cl-seats', '6');
  };

  it('asks for name, day, starts, ends, price, people and where, then a photo, with an empty price and people to check', () => {
    mount(<ClassForm today="2026-12-22" />);
    const t = text(box.innerHTML);
    const at = ['Name of the class', 'When', 'Day', 'Starts', 'Ends', 'Price for one person', 'It’s free', 'How many people can come?', 'Where is it?', 'Photo and words', 'More choices'].map((w) => t.indexOf(w));
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect([...box.querySelectorAll('h1, h2')].map((h) => h.textContent)).toEqual(['Add a class', 'When', 'Price and places', 'Photo and words']);
    expect([field('cl-price').value, field('cl-seats').value]).toEqual(['', '8']);
    // As many as the last class, and one press for one more.
    mount(<ClassForm today="2026-12-22" people={12} />);
    act(() => box.querySelector<HTMLButtonElement>('[aria-label="One more"]')!.click());
    expect(field('cl-seats').value).toBe('13');
    // No box asks for a date or a time to be typed.
    expect(box.querySelectorAll('input[type=date], input[type=time]')).toHaveLength(0);
    expect(field('cl-0-day').textContent).toBe('Choose a day');
    expect(field('cl-0-starts').textContent).toMatch(/^Choose a time/);
    expect(t).toContain('People pay you at the class.');
    expect(field('cl-cancel').closest('details')!.open).toBe(false);
  });

  it('sends nothing until price, places and a day are given, and says what to type beside each box', async () => {
    mount(<ClassForm today="2026-12-22" />);
    fill('cl-name', 'Wreath candles');
    fill('cl-seats', '');
    await submit();
    expect(sent).toEqual([]);
    expect(problem('cl-0-day')).toBe('Choose the day.');
    expect(problem('cl-price')).toMatch(/Type the price for one person, like 30/);
    expect(problem('cl-seats')).toMatch(/Type how many people can come, like 8/);
    expect(document.activeElement?.id).toBe('cl-0-day');
    expect(field('cl-price').getAttribute('aria-describedby')).toBe('cl-price-problem');
    expect(field('cl-name').value).toBe('Wreath candles');
    fill('cl-price', '30');
    expect(problem('cl-price')).toBeUndefined();
  });

  it('saves the class and its first day in one go, then says people can book it', async () => {
    mount(<ClassForm today="2026-12-22" />);
    fillAll();
    // The day is said back in full, so a wrong one shows before it is saved.
    expect(field('cl-0-day').textContent).toBe('Sat, January 9, 2027');
    expect(field('cl-0-ends').querySelector('[value="12:00"]')?.textContent).toBe('noon (2 hours)');
    expect(field('cl-0-ends').querySelector('[value="09:00"]')).toBeNull();
    // The end follows the start until it is set.
    expect(field('cl-0-ends').value).toBe('12:00');
    await submit();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ url: '/api/admin/classes', method: 'POST', body: { name: 'Wreath candles', kind: 'class', price: '30', seats: 6, visible: true, dates: [{ start: '2027-01-09T10:00', end: '2027-01-09T12:00' }] } });
    expect(document.activeElement?.textContent).toBe('Wreath candles is on your site. People can book it now.');
    expect(box.textContent).toContain('Saturday, January 9, 10 AM to noon');
    const links = [...box.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual([
      ['See it on my site', '/classes/wreath-candles'],
      ['Add another day', '/admin/classes/5#add-day'],
      ['Back to my classes', '/admin/classes?added=5'],
    ]);
    expect(box.querySelector('h1')?.textContent).toBe('Wreath candles');
  });

  it('a free class needs the tick', async () => {
    mount(<ClassForm today="2026-12-22" />);
    fillAll();
    fill('cl-price', '0');
    await submit();
    expect(sent).toEqual([]);
    expect(problem('cl-price')).toMatch(/tick “It’s free”/);
    act(() => box.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await submit();
    expect(sent[0].body).toMatchObject({ price: '0' });
    expect(sent[0].body).not.toHaveProperty('free');
  });

  it('does not say people can book while the website is closed', async () => {
    mount(<ClassForm today="2026-12-22" open={false} />);
    fillAll();
    await submit();
    expect(box.querySelector('h2')?.textContent).toBe('Wreath candles is saved. People can book it as soon as your site opens.');
  });

  it('puts the server’s refusal beside its box, opens the part it is in, and keeps what was typed', async () => {
    mount(<ClassForm today="2026-12-22" />);
    fillAll();
    fill('cl-url', 'zoom.us/j/1');
    answer = { status: 400, json: { success: false, error: 'Copy the whole link. It starts with https://', field: 'onlineUrl', index: 0 } };
    await submit();
    expect(problem('cl-url')).toBe('Copy the whole link. It starts with https://');
    expect(field('cl-url').closest('details')!.open).toBe(true);
    expect(document.activeElement?.id).toBe('cl-url');
    expect(field('cl-price').value).toBe('30');
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    await submit();
    // It dropped on the way, so the class may be there: adding it again could make two.
    expect(box.querySelector('[role=alert]')?.textContent).toMatch(/Look in Classes first/);
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await submit();
    online.mockRestore();
    expect(box.querySelector('[role=alert]')?.textContent).toMatch(/could not connect\. What you typed is still here/);
    expect(button('Add this class').disabled).toBe(false);
  });

  it('several days booked together are all sent at once', async () => {
    mount(<ClassForm today="2026-12-22" />);
    fillAll();
    act(() => box.querySelectorAll<HTMLInputElement>('input[name=kind]')[1].click());
    expect(field('cl-1-starts').value).toBe('10:00');
    await submit();
    expect(sent).toEqual([]);
    expect(document.activeElement?.id).toBe('cl-1-day');
    fill('cl-1-day', '2027-01-16');
    act(() => button('Add one more day').click());
    fill('cl-2-day', '2027-01-23');
    await submit();
    expect(sent[0].body.kind).toBe('course');
    expect((sent[0].body.dates as { start: string }[]).map((d) => d.start)).toEqual(['2027-01-09T10:00', '2027-01-16T10:00', '2027-01-23T10:00']);
  });
});

describe('another day', () => {
  it('says the day back and that people can book it', async () => {
    mount(<AddDay classId={5} slug="wreath-candles" state={{ visible: true, open: true }} today="2026-12-22" fixed={false} />);
    await submit();
    expect(sent).toEqual([]);
    expect(problem('nd-day')).toBe('Choose the day.');
    fill('nd-day', '2027-01-10');
    fill('nd-starts', '18:30');
    answer = { status: 200, json: { success: true, data: { id: 2, when: 'Sunday, January 10, 6:30 PM to 8:30 PM' } } };
    await submit();
    expect(sent[0]).toMatchObject({ url: '/api/admin/classes/5/dates', body: { start: '2027-01-10T18:30', end: '2027-01-10T20:30' } });
    const said = box.querySelector('[role=status]')!;
    expect(said.textContent).toContain('Sunday, January 10, 6:30 PM to 8:30 PM is on your site. People can book it now.');
    expect(document.activeElement).toBe(said);
    expect(field('nd-day').textContent).toBe('Choose a day');
    expect(refresh).toHaveBeenCalled();
  });

  it('lists the dates a weekly repeat makes before saving, and starts from the last day’s hours', async () => {
    mount(<AddDay classId={5} slug="wreath-candles" state={{ visible: true, open: true }} today="2026-12-22" fixed={false} times={{ starts: '10:00', ends: '12:30' }} taken={['2027-01-17T10:00']} />);
    expect(field('nd-starts').value).toBe('10:00');
    expect(field('nd-ends').value).toBe('12:30');
    fill('nd-day', '2027-01-10');
    fill('nd-weeks', '3');
    expect([...box.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Sun, January 10, 2027', 'Sun, January 17, 2027 (already there)', 'Sun, January 24, 2027']);
    expect(button('Add 2 days')).toBeDefined();
    expect(sent).toEqual([]);
    answer = { status: 200, json: { success: true, data: { added: 2, skipped: 1 } } };
    await submit();
    expect(sent[0].body).toMatchObject({ start: '2027-01-10T10:00', end: '2027-01-10T12:30', weeks: 3 });
    expect(box.querySelector('[role=status]')!.textContent).toContain('2 days are on your site. People can book them now. 1 day was already there.');
    // Ready for the next one: same hours, no day, no repeat.
    expect(field('nd-starts').value).toBe('10:00');
    expect(field('nd-weeks').value).toBe('1');
    expect(box.querySelectorAll('li')).toHaveLength(0);
  });

  it('offers nothing to add when every date of the repeat is there already', () => {
    mount(<AddDay classId={5} slug="wreath-candles" state={{ visible: true, open: true }} today="2026-12-22" fixed={false} times={{ starts: '10:00', ends: '12:00' }} taken={['2027-01-10T10:00', '2027-01-17T10:00']} />);
    fill('nd-day', '2027-01-10');
    fill('nd-weeks', '2');
    expect(box.textContent).toContain('All of these are there already:');
    expect(button('Add this day').disabled).toBe(true);
  });
});

describe('changing things', () => {
  const day = { id: 3, day: 'Sunday, December 27', hours: '10 AM to noon', begun: false, onlineUrl: '' };
  const ines = { ...person(7, 'Ines Calder', 3), how: 'Paid online', paidOnline: true, note: null, addedByYou: false };
  const group = { key: '3', dateId: 3 as number | null, days: [day], coming: 3, left: 1, seats: 4, people: [ines], cancelled: [] };
  const press = async (label: string) => {
    await act(async () => button(label).click());
  };

  it('a day among others has its heading in one line, under the button that says the same', () => {
    const second = { ...group, key: '4', dateId: 4, days: [{ ...day, id: 4, day: 'Sunday, January 3' }], people: [], coming: 0 };
    mount(<ClassDays classId={5} groups={[group, second]} earlier={[{ ...second, key: '1' }]} called={[]} />);
    expect(box.querySelectorAll('[id^=day-][data-listed]')).toHaveLength(2);
    expect(box.querySelector('#day-3 h3')!.textContent).toBe('Sunday, December 27 10 AM to noon');
    act(() => root!.render(<ClassDays classId={5} groups={[group]} earlier={[]} called={[]} />));
    expect(box.querySelector('#day-3')!.hasAttribute('data-listed')).toBe(false);
  });

  it('cancels one booking, one day, or a whole course, asking first in plain words', async () => {
    const ask = vi.fn(() => true);
    vi.stubGlobal('confirm', ask);
    window.confirm = ask;
    answer = { status: 200, json: { success: true, data: { cancelled: 1, refundsFailed: 0, refundFailed: false } } };
    mount(<ClassDays classId={5} groups={[group]} earlier={[]} called={[]} />);
    // The question opens under the person, with both answers as buttons. Keeping it changes nothing.
    await press('Cancel booking');
    const question = () => box.querySelector('[role=group][aria-label="Cancel Ines Calder’s booking?"]')!;
    expect(question().textContent).toContain('Cancel Ines’s booking? 3 people. We will email them and give their money back.');
    expect(document.activeElement).toBe(question());
    await press('No, keep it');
    expect(question().hasAttribute('hidden')).toBe(true);
    expect(document.activeElement).toBe(button('Cancel booking'));
    expect(sent).toHaveLength(0);
    await press('Cancel booking');
    await press('Yes, cancel it');
    expect(ask).not.toHaveBeenCalled();
    expect(sent[0]).toEqual({ url: '/api/admin/classes/5/bookings', method: 'DELETE', body: { bookingId: 7 } });
    expect(box.querySelector('[role=status]')?.textContent).toBe('Ines Calder’s booking is cancelled. We emailed them.');
    await press('Cancel this day');
    expect(sent[1]).toEqual({ url: '/api/admin/classes/5/dates', method: 'DELETE', body: { dateId: 3 } });
    ask.mockReturnValue(false);
    await press('Cancel this day');
    expect(sent).toHaveLength(2);
    ask.mockReturnValue(true);
    act(() => root!.render(<ClassDays classId={5} groups={[{ ...group, dateId: null }]} earlier={[]} called={[]} />));
    await press('Cancel all the days');
    expect(sent[2].body).toEqual({ course: true });
  });

  it('says so when money did not go back, and never that nothing changed when it can’t know', async () => {
    window.confirm = () => true;
    answer = { status: 200, json: { success: true, data: { cancelled: 1, refundsFailed: 1 } } };
    mount(<ClassDays classId={5} groups={[group]} earlier={[]} called={[]} />);
    await press('Cancel this day');
    expect(box.querySelector('[role=alert]')?.textContent).toMatch(/Some money did not go back/);
    answer = { status: 500, json: {} };
    await press('Cancel this day');
    expect(box.querySelector('[role=alert]')?.textContent).toMatch(/Load this page again to see what was saved/);
  });

  it('does not say to add somebody again when they may already be added', async () => {
    mount(<ClassDays classId={5} groups={[group]} earlier={[]} called={[]} />);
    fill('add-3-name', 'Rosa Bell');
    fill('add-3-email', 'rosa@example.com');
    fill('add-3-seats', '1');
    vi.stubGlobal('fetch', async () => { throw new Error('dropped'); });
    await press('Add them');
    expect(box.querySelector('[role=alert]')?.textContent).toMatch(/could not check that they were added\. Load this page again and look for their name first/);
  });

  it('asks before a link on the page throws away what was typed', async () => {
    mount(<><ClassForm today="2026-12-22" /><a {...{ href: "/admin/classes" }} id="away">My classes</a><a href="#top" id="here">Up</a></>);
    const press = (id: string) => {
      const e = new MouseEvent('click', { bubbles: true, cancelable: true });
      document.getElementById(id)!.addEventListener('click', (x) => x.preventDefault(), { once: true });
      let reached = false;
      document.getElementById(id)!.addEventListener('click', () => { reached = true; }, { once: true });
      act(() => { document.getElementById(id)!.dispatchEvent(e); });
      return reached;
    };
    const asked = vi.fn(() => false);
    window.confirm = asked;
    expect(press('away')).toBe(true);
    expect(asked).not.toHaveBeenCalled();
    fill('cl-name', 'Wreath candles');
    expect(press('here')).toBe(true);
    expect(asked).not.toHaveBeenCalled();
    expect(press('away')).toBe(false);
    expect(asked).toHaveBeenCalledTimes(1);
    asked.mockReturnValue(true);
    expect(press('away')).toBe(true);
  });

  it('a new class is at the business’s own address until the owner says otherwise, and nowhere once it is a video call', () => {
    mount(<ClassForm today="2026-12-22" address="214 Orchard Street, Alder Creek" />);
    expect(field('cl-place').value).toBe('214 Orchard Street, Alder Creek');
    fill('cl-url', 'https://zoom.us/j/1');
    expect(field('cl-place').value).toBe('');
    const initial = { name: 'Wreath candles', kind: 'class' as const, summary: '', description: '', image: '', price: '30.00', free: false, pay: 'there' as const, seats: '6', place: '', cancelHours: '24', visible: true };
    mount(<ClassForm key="kept" id={5} slug="wreath-candles" initial={initial} address="214 Orchard Street, Alder Creek" />);
    expect(field('cl-place').value).toBe('');
  });

  it('adds somebody past the last place only after the tick', async () => {
    mount(<ClassDays classId={5} groups={[group]} earlier={[]} called={[]} />);
    fill('add-3-name', 'Theo Park');
    fill('add-3-email', 'theo@example.com');
    fill('add-3-seats', '2');
    await press('Add them');
    expect(sent).toEqual([]);
    expect(box.querySelector('[role=alert]')?.textContent).toMatch(/only 1 place left/);
    act(() => box.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await press('Add them');
    expect(sent[0]).toMatchObject({ url: '/api/admin/classes/5/bookings', method: 'POST', body: { dateId: 3, name: 'Theo Park', seats: 2, force: true } });
    expect(box.querySelector('[role=status]')?.textContent).toBe('Theo Park is booked (2 people). We emailed them.');
  });

  it('saves changes to a class, and says whether people can book', async () => {
    const initial = { name: 'Wreath candles', kind: 'class' as const, summary: '', description: '', image: '', price: '30.00', free: false, pay: 'online' as const, seats: '6', place: '', cancelHours: '24', visible: true };
    mount(<ClassForm id={5} slug="wreath-candles" initial={initial} bookable="yes" />);
    fill('cl-price', '35');
    await submit();
    expect(sent[0]).toMatchObject({ url: '/api/admin/classes/5', method: 'PUT', body: { price: '35', pay: 'online', seats: 6 } });
    expect(sent[0].body).not.toHaveProperty('dates');
    expect(box.querySelector('[role=status]')?.textContent).toBe('Saved. People can book it now.See it on my site');
    // Free: nothing to pay by card, so it never trips over card payments that are not set up.
    act(() => box.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await submit();
    expect(sent[1].body).toMatchObject({ price: '0', pay: 'there' });
  });
});
