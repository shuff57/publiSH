// @vitest-environment happy-dom
// The contact form says what to fix beside the box it is about (lib/contact-help.ts), and only then lets the shared
// form (repo lhd-contact) do its own checks and send.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { helpContactForm, sentWords } from '@/lib/contact-help';

let root: HTMLElement;
let stop: () => void;
let sent: ReturnType<typeof vi.fn<() => void>>;
const box = (n: string) => root.querySelector<HTMLInputElement>(`[name="${n}"]`)!;
const note = (n: string) => root.querySelector(`#f-${n}-problem`);
const fill = (v: Record<string, string>) => Object.entries(v).forEach(([k, x]) => { box(k).value = x; });
const submit = () => root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = document.getElementById('root')!;
  stop = helpContactForm(root);
  // The form arrives after the page, as the real one does.
  root.innerHTML = `<form novalidate><label>Your name<input id="f-name" name="name"></label><label>Your email<input id="f-email" name="email"></label>
    <label>Message<textarea id="f-message" name="message"></textarea></label><button type="submit">Send message</button></form>`;
  sent = vi.fn<() => void>();
  root.querySelector('form')!.addEventListener('submit', (e) => { e.preventDefault(); sent(); });
});
afterEach(() => stop());

describe('the contact form’s own words', () => {
  it('names each problem beside its box, goes to the first one, and sends nothing', () => {
    fill({ name: 'Robin', email: 'robin@example', message: '' });
    submit();
    expect(sent).not.toHaveBeenCalled();
    expect(note('name')).toBeNull();
    expect(note('email')?.textContent).toBe('The end of your email is missing. Is it .com? Use robin@example.com');
    expect(box('email').getAttribute('aria-invalid')).toBe('true');
    expect(box('email').closest('label')!.nextElementSibling).toBe(note('email'));
    expect(box('email').getAttribute('aria-describedby')).toBe('f-email-problem f-email-why');
    expect(note('message')?.textContent).toBe('Type your message.');
    expect(document.activeElement).toBe(box('email'));
  });

  it('over the button: that nothing was sent, and a way to each box; gone once all is right', () => {
    fill({ name: 'Robin', email: 'robin@example', message: '' });
    submit();
    const sum = () => root.querySelector('.form-problems');
    expect(sum()!.nextElementSibling).toBe(root.querySelector('button[type="submit"]'));
    expect(sum()!.querySelector('p')!.textContent).toBe('Not sent yet. 2 things to fix:');
    expect(sum()!.querySelectorAll('a')).toHaveLength(2);
    expect(sum()!.querySelector('a')!.textContent).toBe('The end of your email is missing.');
    box('email').value = 'robin@example.com';
    box('email').dispatchEvent(new Event('input', { bubbles: true }));
    expect(sum()!.querySelector('p')!.textContent).toBe('Not sent yet.');
    // One thing left: what to do is on the same line, so the button stays on the screen.
    expect(sum()!.hasAttribute('data-one')).toBe(true);
    expect(sum()!.querySelector('a')!.textContent).toBe('Check your message');
    sum()!.querySelector('a')!.click();
    expect(document.activeElement).toBe(box('message'));
    box('message').value = 'Hello';
    box('message').dispatchEvent(new Event('input', { bubbles: true }));
    expect(sum()).toBeNull();
  });

  it('the offer beside a mistake stays when the box is left, until it is pressed', () => {
    fill({ name: 'Robin', email: 'robin@gmail', message: 'Do you make wedding candles?' });
    submit();
    const use = note('email')!.querySelector('button')!;
    box('email').dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: use }));
    expect(note('email')!.querySelector('button')).toBe(use);
    expect(box('email').getAttribute('aria-invalid')).toBe('true');
    use.click();
    expect(box('email')).toHaveProperty('value', 'robin@gmail.com');
    expect(note('email')).toBeNull();
    expect(root.querySelector('.form-problems')).toBeNull();
  });

  it('Send pressed straight from the email box: the late offer does not take the place of the mistake', () => {
    vi.useFakeTimers();
    try {
      fill({ name: 'Robin', email: 'robin@gmail', message: 'Do you make wedding candles?' });
      box('email').dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: root.querySelector('button') }));
      submit();
      vi.advanceTimersByTime(400);
      expect(box('email').getAttribute('aria-invalid')).toBe('true');
      expect(note('email')?.textContent).toBe('Did you mean this? Use robin@gmail.com');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a site with its own CSS keeps the words beside the boxes only', () => {
    document.documentElement.setAttribute('data-own-css', '');
    fill({ name: '', email: 'robin@example', message: '' });
    submit();
    expect(note('email')!.querySelector('button')).toBeNull();
    expect(note('name')).not.toBeNull();
    expect(root.querySelector('.form-problems')).toBeNull();
    document.documentElement.removeAttribute('data-own-css');
  });

  it('the words go away as soon as the box is changed, and a good form is sent', () => {
    fill({ name: 'Robin', email: 'robin@', message: 'Do you make wedding candles?' });
    submit();
    box('email').value = 'robin@example.com';
    box('email').dispatchEvent(new Event('input', { bubbles: true }));
    expect(note('email')).toBeNull();
    expect(box('email').hasAttribute('aria-invalid')).toBe(false);
    submit();
    expect(sent).toHaveBeenCalledOnce();
  });

  it('offers the fix for a likely slip, and never stands in the way of it', () => {
    fill({ name: 'Robin', email: 'robin@gmial.com', message: 'Do you make wedding candles?' });
    box('email').dispatchEvent(new Event('focusout', { bubbles: true }));
    expect(note('email')?.textContent).toBe('Did you mean this? Use robin@gmail.com');
    submit();
    expect(sent).toHaveBeenCalledOnce();
    box('email').dispatchEvent(new Event('focusout', { bubbles: true }));
    note('email')!.querySelector('button')!.click();
    expect(box('email').value).toBe('robin@gmail.com');
    expect(note('email')).toBeNull();
  });
});

describe('after sending', () => {
  it('one button on, before "Send another message"', async () => {
    const root = document.body.appendChild(document.createElement('div'));
    const stop = helpContactForm(root, { href: '/#products', label: 'See our candles' });
    root.innerHTML = '<div class="lhd-cf-done" tabindex="-1"><p>Thanks, Sam. Your message is on its way.</p><button class="lhd-cf-again">Send another message</button></div>';
    await new Promise((r) => setTimeout(r, 0));
    const go = root.querySelectorAll('a.btn');
    expect(go).toHaveLength(1);
    expect(go[0].textContent).toBe('See our candles');
    expect(go[0].nextElementSibling!.className).toBe('lhd-cf-again');
    stop();
    root.remove();
  });

  it('says when they open again, only while they are closed', async () => {
    for (const [status, says] of [
      [`<p data-visit-status="" data-until="${Date.now() + 60_000}">Closed now. Opens tomorrow at 10 AM</p>`, ['We are closed now. We open again tomorrow at 10 AM.']],
      // The page was opened before ten, and it is past ten now.
      [`<p data-visit-status="" data-until="${Date.now() - 1000}">Closed now. Opens today at 10 AM</p>`, []],
      ['<p data-visit-status="" data-open="true">Open now, until 6 PM</p>', []],
    ] as const) {
      document.body.innerHTML = `<main>${status}<div id="here"></div></main>`;
      const here = document.getElementById('here')!;
      const end = helpContactForm(here);
      here.innerHTML = '<div class="lhd-cf-done" tabindex="-1"><p>Thanks, Sam. Your message is on its way.</p><button class="lhd-cf-again">Send another message</button></div>';
      await new Promise((r) => setTimeout(r, 0));
      expect([...here.querySelectorAll('.contact-when')].map((p) => p.textContent)).toEqual(says);
      end();
    }
  });

  it('says it arrived, once, and leaves words it does not know alone', async () => {
    const root = document.body.appendChild(document.createElement('div'));
    const stop = helpContactForm(root);
    root.innerHTML = '<div class="lhd-cf-done" tabindex="-1"><p>Thanks, Sam. Your message is on its way.</p><p>Replies will go to sam@example.test.</p><p>Something new.</p></div>';
    await new Promise((r) => setTimeout(r, 0));
    expect([...root.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['Thanks, Sam. We got your message.', 'We will write back to sam@example.test.', 'Something new.']);
    expect(sentWords('Thanks, Sam. Your message is on its way.', true)).toBe('Thanks, Sam. We got your request. You have not paid anything.');
    expect(sentWords('Replies will go to sam@example.test.', true)).toBe('We will write back to sam@example.test with how to pay and how you get it.');
    stop();
    root.remove();
  });
});

describe('the page around the form', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const DONE = '<div class="lhd-cf-done" tabindex="-1"><p>Thanks, Sam. Your message is on its way.</p></div>';
  const FORM = '<form><label>Your email<input id="g-email" name="email"></label></form>';

  it('knows a message was sent, until the form is back or the page is left', async () => {
    document.body.innerHTML = '<main><div id="here"></div></main>';
    const main = document.querySelector('main')!;
    const here = document.getElementById('here')!;
    const end = helpContactForm(here);
    here.innerHTML = DONE;
    await tick();
    expect(main.hasAttribute('data-sent')).toBe(true);
    here.innerHTML = FORM;
    await tick();
    expect(main.hasAttribute('data-sent')).toBe(false);
    here.innerHTML = DONE;
    await tick();
    end();
    expect(main.hasAttribute('data-sent')).toBe(false);
  });

  it('says why the email is asked for, in words read with the box', async () => {
    document.body.innerHTML = '<main><div id="here"></div></main>';
    const here = document.getElementById('here')!;
    const end = helpContactForm(here);
    here.innerHTML = FORM;
    await tick();
    const why = document.getElementById(document.getElementById('g-email')!.getAttribute('aria-describedby')!);
    expect(why?.textContent).toBe('We send our answer to this email.');
    end();
  });
});
