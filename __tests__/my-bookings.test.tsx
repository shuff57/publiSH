// @vitest-environment happy-dom
// The way back to a booking: kept on the device it was made on, shown on the class pages, gone once cancelled or begun
// (lib/my-bookings.ts, components/MyBookings.tsx).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BookForm from '@/app/classes/[slug]/BookForm';
import CancelBox from '@/app/booking/[token]/CancelBox';
import MyBookings, { BookedHint, KeepBooking } from '@/components/MyBookings';
import { forgetBooking, myBookings, rememberBooking } from '@/lib/my-bookings';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));

// Plainly made up: a value that looks random trips the public export's secret scan.
const soon = { token: 'a'.repeat(20), name: 'Candle making', when: 'Saturday, January 2, 10 AM to noon', begins: Date.now() + 864e5 };
let root: Root;
let box: HTMLElement;
const show = async (el: React.ReactNode) => { await act(async () => root.render(el)); };

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); });

describe('Your booking', () => {
  it('is kept when it was just made, and leads back to its page', async () => {
    await show(<KeepBooking booking={soon} fresh cancelled={false} />);
    await show(<MyBookings />);
    expect(box.querySelector('h2')!.textContent).toBe('Your booking');
    expect(box.textContent).toContain('Saturday, January 2');
    const go = box.querySelector('a')!;
    expect(go.getAttribute('href')).toBe(`/booking/${soon.token}?change=1`);
    expect(go.textContent).toBe('See or cancel');
    expect(go.getAttribute('aria-label')).toBe('See or cancel Candle making');
  });
  it('says that its day can be changed too, and follows it to the new day from any later visit', async () => {
    await show(<KeepBooking booking={{ ...soon, change: true }} fresh cancelled={false} />);
    await show(<KeepBooking key="moved" booking={{ ...soon, when: 'Saturday, January 9, 10 AM to noon', change: true }} fresh={false} cancelled={false} />);
    await show(<MyBookings />);
    expect(box.querySelectorAll('li')).toHaveLength(1);
    expect(box.textContent).toContain('Saturday, January 9');
    expect(box.querySelector('a')!.textContent).toBe('See, change or cancel');
    expect(box.querySelector('a')!.getAttribute('aria-label')).toBe('See, change or cancel Candle making');
  });
  it('is not kept when the emailed link is opened, and goes when it is cancelled', async () => {
    await show(<KeepBooking booking={soon} fresh={false} cancelled={false} />);
    expect(myBookings()).toEqual([]);
    rememberBooking(soon);
    await show(<KeepBooking key="x" booking={soon} fresh={false} cancelled />);
    expect(localStorage.getItem('my-bookings')).toBeNull();
  });
  it('is not shown once the class has begun; without one, a line says where the link is', async () => {
    rememberBooking({ ...soon, begins: Date.now() - 1000 });
    await show(<BookedHint contact="/custom" />);
    expect(box.textContent).toBe('Booked already? To see, change or cancel it, open the link in our email. Can’t find it? Contact us');
    expect(box.querySelector('a')!.getAttribute('href')).toBe('/custom');
    await show(<MyBookings key="quiet" />);
    expect(box.textContent).toBe('');
    // Somebody whose booking is shown here already does not need that line.
    rememberBooking(soon);
    await show(<BookedHint key="kept" contact="/custom" />);
    expect(box.textContent).toBe('');
  });
  it('a class that has begun leaves the device, not only the page', () => {
    localStorage.setItem('my-bookings', JSON.stringify([{ ...soon, begins: Date.now() - 1000 }]));
    myBookings();
    expect(localStorage.getItem('my-bookings')).toBeNull();
  });
  it('goes when the shop called it off, though it has no dates left', async () => {
    rememberBooking(soon);
    await show(<KeepBooking booking={{ ...soon, when: '', begins: 0 }} fresh={false} cancelled />);
    expect(localStorage.getItem('my-bookings')).toBeNull();
  });
  it('the next person at this device can hide it, and is told that this cancels nothing', async () => {
    rememberBooking(soon);
    await show(<MyBookings />);
    const off = [...box.querySelectorAll('button')].find((b) => b.querySelector('.plain-only')?.textContent === 'Hide this box. Your booking does not change.')!;
    // A site with its own CSS keeps the words it had.
    expect(off.querySelector('.own-css-only')!.textContent).toBe('Take it off this screen');
    await act(async () => off.click());
    expect(localStorage.getItem('my-bookings')).toBeNull();
    expect(document.activeElement!.textContent).toBe('Taken off this screen. Nothing was cancelled. The link in our email still opens the booking.');
  });
  it('keeps the soonest ones when there are many', () => {
    for (let i = 12; i > 0; i--) rememberBooking({ ...soon, token: `token-number-${i}`, begins: Date.now() + i * 1e6 });
    expect(myBookings()).toHaveLength(10);
    expect(myBookings()[0].token).toBe('token-number-1');
  });
  it('ignores what it did not write', () => {
    for (const junk of ['nonsense', '{}', '[null,{"token":"../admin","name":"a","when":"b","begins":9e15}]']) {
      localStorage.setItem('my-bookings', junk);
      expect(myBookings()).toEqual([]);
    }
    rememberBooking(soon);
    rememberBooking({ ...soon, name: 'Renamed' });
    expect(myBookings().map((b) => b.name)).toEqual(['Renamed']);
    forgetBooking(soon.token);
    expect(myBookings()).toEqual([]);
  });
});

describe('asking before a booking is cancelled', () => {
  it('“No, keep my booking” closes the question and sends nothing', async () => {
    let sent = 0;
    box.addEventListener('submit', (e) => { e.preventDefault(); sent++; });
    await show(<CancelBox className="x" open><summary tabIndex={0}>Cancel</summary><form><button type="button" data-keep="">No, keep my booking</button></form></CancelBox>);
    expect(box.querySelector('details')!.open).toBe(true);
    await act(async () => box.querySelector<HTMLElement>('[data-keep]')!.click());
    expect(box.querySelector('details')!.open).toBe(false);
    expect(document.activeElement).toBe(box.querySelector('summary'));
    expect(sent).toBe(0);
  });
});

describe('an email address without its ending', () => {
  const dates = [{ id: 1, when: '', day: 'Sunday, December 27', time: '10 AM to noon', left: 5, online: false }];
  it('is offered too when the form is sent from the email box and another box comes first', async () => {
    await show(<BookForm classId={1} kind="class" dates={dates} courseLeft={0} open cancelHours={24} pay="there" paid priceCents={4500} />);
    const email = box.querySelector<HTMLInputElement>('#bk-email')!;
    email.value = 'alex@example';
    await act(async () => email.focus());
    await act(async () => { box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(box.querySelector('#bk-name'));
    expect([...box.querySelectorAll('button')].map((b) => b.textContent)).toContain('Use alex@example.com');
  });

  it('the whole address is offered, stays while the person goes to it, and a press puts it in', async () => {
    await show(<BookForm classId={1} kind="class" dates={dates} courseLeft={0} open cancelHours={24} pay="there" paid priceCents={4500} />);
    const email = box.querySelector<HTMLInputElement>('#bk-email')!;
    const offer = () => [...box.querySelectorAll('button')].find((b) => b.textContent === 'Use alex@example.com');
    box.querySelector<HTMLInputElement>('#bk-name')!.value = 'Alex';
    email.value = 'alex@example';
    await act(async () => { box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(box.querySelector('.form-problems')!.textContent).toBe('Not booked yet.Fix your email');
    await act(async () => { email.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: offer()! })); });
    expect(offer()).toBeDefined();
    await act(async () => offer()!.click());
    expect(email.value).toBe('alex@example.com');
    expect(box.querySelector('.form-problems')).toBeNull();
  });
});
