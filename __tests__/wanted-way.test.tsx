// @vitest-environment happy-dom
// "How do you want to get it?" over the contact form (components/WantedWay.tsx): the answer goes into the message itself.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import WantedWay, { withWay } from '@/components/WantedWay';
import ContactEmbed, { SampleForms } from '@/components/ContactEmbed';
import CancelBox from '@/app/booking/[token]/CancelBox';
import { helpContactForm } from '@/lib/contact-help';

it('adds the way to the message, changes it, and leaves their own words alone', () => {
  const picked = withWay('I would like the Garden jar candle. ', 'I will pick it up.');
  expect(picked).toBe('I would like the Garden jar candle. I will pick it up. ');
  expect(withWay(`${picked}It is for my mum.  Two spaces.`, 'Please send it to me.')).toBe('I would like the Garden jar candle. It is for my mum.  Two spaces. Please send it to me. ');
  expect(withWay('', 'I will pick it up.')).toBe('I will pick it up. ');
});

it('waits for the form, which is drawn later, and starts again after sending', async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '<div id="form"><div id="ways"></div><div id="embed"></div></div>';
  const root = createRoot(document.getElementById('ways')!);
  await act(async () => root.render(<WantedWay />));
  expect(document.querySelector('input')).toBeNull();
  const embed = document.getElementById('embed')!;
  const drawn = '<form><textarea name="message">I would like the Fireside tin. </textarea></form>';
  await act(async () => { embed.innerHTML = drawn; await new Promise((r) => setTimeout(r)); });
  await act(async () => document.querySelectorAll('input')[1].click());
  expect(document.querySelector('textarea')!.value).toContain('Please send it to me.');
  await act(async () => { embed.innerHTML = '<p>Thank you</p>'; await new Promise((r) => setTimeout(r)); });
  expect(document.querySelector('input')).toBeNull();
  await act(async () => { embed.innerHTML = drawn; await new Promise((r) => setTimeout(r)); });
  expect([...document.querySelectorAll('input')].map((i) => i.checked)).toEqual([false, false]);
  await act(async () => root.unmount());
});

it('writes into the form beside it, wherever that form came from', async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '<div id="form"><div id="ways"></div><form><textarea name="message">I would like the Fireside tin. </textarea></form></div>';
  const root = createRoot(document.getElementById('ways')!);
  await act(async () => root.render(<WantedWay />));
  const message = document.querySelector('textarea')!;
  let heard = 0;
  message.addEventListener('input', () => { heard++; });
  await act(async () => document.querySelectorAll('input')[1].click());
  expect(message.value).toBe('I would like the Fireside tin. Please send it to me. ');
  // What comes next, where they chose: nobody has to look for an address box.
  expect(document.querySelector('[role=status]')!.textContent).toBe('We write back to ask where to send it. We also say what sending costs, before you pay.');
  await act(async () => document.querySelectorAll('input')[0].click());
  expect(message.value).toBe('I would like the Fireside tin. I will pick it up. ');
  expect(document.querySelector('[role=status]')!.textContent).toBe('We write back to say when you can pick it up.');
  expect(heard).toBe(2);
  await act(async () => root.unmount());
});

it('nothing is sent before it is answered, and the form still says what else is missing', async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '<div id="form"><div id="ways"></div><div id="help"><form><label>Name<input id="n" name="name"></label><textarea id="m" name="message">I would like the Fireside tin. </textarea><button type="submit">Send</button></form></div></div>';
  const stop = helpContactForm(document.getElementById('help')!);
  const root = createRoot(document.getElementById('ways')!);
  await act(async () => root.render(<WantedWay />));
  const form = document.querySelector('form')!;
  let sent = 0;
  form.addEventListener('submit', (e) => { e.preventDefault(); sent++; });
  const send = () => act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await send();
  expect(sent).toBe(0);
  expect(document.getElementById('wanted-way-e')!.textContent).toBe('Not sent yet. Choose one.');
  expect(document.activeElement).toBe(document.querySelector('[name=wanted-way]'));
  expect(document.querySelector('.form-problems')!.textContent).toBe('Not sent yet. 2 things to fix:Choose how you want to get it.Type your name.');
  await act(async () => document.querySelectorAll<HTMLInputElement>('[name=wanted-way]')[0].click());
  expect(document.getElementById('wanted-way-e')).toBeNull();
  expect(document.querySelector('.form-problems')!.textContent).toBe('Not sent yet.Type your name');
  document.querySelector<HTMLInputElement>('#n')!.value = 'Robin';
  await send();
  expect(sent).toBe(1);
  await act(async () => root.unmount());
  stop();
});

it('the sample form does not say it was sent while the question is open', async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '<div id="form"></div>';
  const root = createRoot(document.getElementById('form')!);
  await act(async () => root.render(<SampleForms active><WantedWay /><ContactEmbed /></SampleForms>));
  await act(async () => { await new Promise((r) => setTimeout(r)); });
  const send = () => act(async () => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await send();
  expect(document.getElementById('wanted-way-e')).not.toBeNull();
  expect(document.body.textContent).not.toContain('nothing was sent');
  await act(async () => document.querySelectorAll<HTMLInputElement>('[name=wanted-way]')[0].click());
  await send();
  expect(document.body.textContent).toContain('nothing was sent');
  await act(async () => root.unmount());
});

it('the cancel box comes into sight when a person opens it, never by itself', async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '<div id="page"></div>';
  const root = createRoot(document.getElementById('page')!);
  await act(async () => root.render(<CancelBox className="c" open><summary>Cancel my booking</summary></CancelBox>));
  const box = document.querySelector('details')!;
  let moved = 0;
  box.scrollIntoView = () => { moved++; };
  const toggled = () => act(async () => { box.dispatchEvent(new Event('toggle')); });
  await toggled();
  expect(moved).toBe(0);
  await act(async () => { box.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  // The browser says "toggle" by itself here.
  await act(async () => { box.open = true; await new Promise((r) => setTimeout(r)); });
  expect(moved).toBe(1);
  await act(async () => root.unmount());
});

// "Yes, cancel my booking" can't be taken back, so the press that opened the box must not have it under the mouse.
describe('the cancel box after the press that opens it', () => {
  const open = async (o: { y: number; yes: number; roomBelow?: number; detail?: number }) => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '<div id="page"></div>';
    const root = createRoot(document.getElementById('page')!);
    await act(async () => root.render(<CancelBox className="c"><summary>Cancel my booking</summary><form><button type="submit">Yes, cancel</button></form></CancelBox>));
    const box = document.querySelector('details')!, yes = box.querySelector('button')!;
    let top = o.yes, room = o.roomBelow ?? 1000, sent = 0, shown = 0;
    yes.getBoundingClientRect = () => ({ top, bottom: top + 48, left: 100, right: 340 }) as DOMRect;
    box.scrollIntoView = () => { shown++; };
    const by = vi.spyOn(window, 'scrollBy').mockImplementation(((s: { top: number }) => { const d = Math.min(s.top, room); top -= d; room -= d; }) as never);
    box.addEventListener('submit', (e) => { if (!e.defaultPrevented) sent++; e.preventDefault(); });
    await act(async () => { box.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: o.detail ?? 1, clientX: 200, clientY: o.y })); });
    // A browser says "toggle" after the click; here it came during it, before the click was heard.
    await act(async () => { box.dispatchEvent(new Event('toggle')); });
    expect(shown).toBe(1);
    const send = () => act(async () => { box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    return { top: () => top, sent: () => sent, send, moves: () => by.mock.calls.length, done: async () => { await act(async () => root.unmount()); by.mockRestore(); } };
  };

  it('leaves the page alone when the button is elsewhere, or no mouse was used', async () => {
    for (const o of [{ y: 300, yes: 500 }, { y: 520, yes: 500, detail: 0 }]) {
      const b = await open(o);
      expect(b.moves()).toBe(0);
      await b.done();
    }
  });
  it('moves the button above the mouse, or below it where the page ends', async () => {
    const above = await open({ y: 520, yes: 500 });
    expect(above.top() + 48).toBeLessThan(520 - 12);
    await above.done();
    const below = await open({ y: 520, yes: 500, roomBelow: 10 });
    expect(below.top()).toBeGreaterThan(520 + 12);
    await below.done();
  });
  it('a second press right after the first cancels nothing; a moment later it does', async () => {
    const b = await open({ y: 300, yes: 500 });
    await b.send();
    expect(b.sent()).toBe(0);
    const later = Date.now() + 1000, now = vi.spyOn(Date, 'now').mockReturnValue(later);
    await b.send();
    expect(b.sent()).toBe(1);
    now.mockRestore();
    await b.done();
  });
});
