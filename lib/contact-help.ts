// Says what to fix beside the box it is about, on the shared contact form (components/ContactEmbed.tsx). That form
// (repo lhd-contact) checks everything too, but in one line under its button, which on a phone is far from the box. This
// runs first, in the page: it catches only what a person can see and fix, and the form's own checks still follow.
import { ENDS_IN_COM, FIX_ONE, emailProblem, emailSuggestion, keepButtonInSight, notYet, onlyAddsCom, withEnding } from './form-help';

type Box = HTMLInputElement | HTMLTextAreaElement;

const problemOf = (box: Box): string | null => {
  if (box.name === 'name') return box.value.trim() ? null : 'Type your name.';
  if (box.name === 'email') return box.value.trim() ? emailProblem(box.value) : 'Type your email address, so we can write back.';
  if (box.name === 'message') return !box.value.trim() ? 'Type your message.' : box.value.trim().length < 10 ? 'Write a little more, so we know how to help.' : null;
  return null;
};

/** The form's thank-you, in plainer words. Anything it does not know stays as it is. */
export const sentWords = (said: string, order = false) => said
  .replace(/Your message is on its way\.$/, order ? 'We got your request. You have not paid anything.' : 'We got your message.')
  .replace(/^Replies will go to (.+)\.$/, order ? 'We will write back to $1 with how to pay and how you get it.' : 'We will write back to $1.');

const ownCss = () => document.documentElement.hasAttribute('data-own-css');
/** Before the address we think they meant, which is a button. */
const meant = (fix: string) => ownCss() ? 'Did you mean' : onlyAddsCom(fix) ? ENDS_IN_COM : 'Did you mean this?';

/** Watches the form inside `root` (it arrives later, and is replaced after sending); returns what stops watching.
 *  `next`: one way on, offered as the button after sending. */
export function helpContactForm(root: HTMLElement, next: { href: string; label: string } | null = null): () => void {
  const noteId = (box: Box) => `${box.id}-problem`;
  /** What is read with a box: what is wrong with it, then why it is asked for. */
  const describe = (box: Box, note = '') => {
    const why = box.name === 'email' && !ownCss() ? `${box.id}-why` : '';
    const ids = [note, why].filter(Boolean).join(' ');
    if (ids) box.setAttribute('aria-describedby', ids);
    else box.removeAttribute('aria-describedby');
  };
  const clear = (box: Box) => {
    const note = root.querySelector(`[id="${noteId(box)}"]`);
    if (!note) return;
    note.remove();
    box.removeAttribute('aria-invalid');
    describe(box);
    sumUp();
  };
  /** Over the button that was pressed: that nothing was sent, and the way to each box. Only while something is wrong. */
  const sumUp = (form: HTMLFormElement | null = root.querySelector('form'), start = false) => {
    const old = form?.querySelector('.form-problems');
    if (!form || (!old && !start) || ownCss()) return;
    old?.remove();
    const wrong = boxes(form).filter((b) => b.getAttribute('aria-invalid') === 'true' && root.querySelector(`[id="${noteId(b)}"]`));
    const button = form.querySelector('button[type="submit"]');
    if (!wrong.length || !button) return;
    const sum = document.createElement('div');
    sum.className = 'form-problems';
    const head = document.createElement('p');
    // A question over the form without an answer (components/WantedWay.tsx) is one of the things to fix.
    const ask = root.closest('#form')?.querySelector<HTMLElement>('[data-ways]:not(:has(input:checked)) input');
    const n = wrong.length + (ask ? 1 : 0);
    head.textContent = notYet('sent', n);
    if (n === 1) sum.dataset.one = '';
    const list = document.createElement('ul');
    const add = (box: HTMLElement, href: string, text: string | null) => {
      const link = document.createElement('a');
      link.href = href;
      link.textContent = text;
      // The box itself, not the address: a "#" would land under the site's bar and add a step to Back.
      link.addEventListener('click', (e) => { e.preventDefault(); box.focus(); });
      list.appendChild(document.createElement('li')).appendChild(link);
    };
    if (ask) add(ask, '#form', 'Choose how you want to get it.');
    for (const b of wrong) add(b, `#${b.id}`, n === 1 ? FIX_ONE[b.name as 'name' | 'email' | 'message'] : root.querySelector<HTMLElement>(`[id="${noteId(b)}"]`)!.dataset.says!);
    sum.appendChild(head);
    sum.appendChild(list);
    button.parentNode!.insertBefore(sum, button);
  };
  /** `wrong`: it can't be sent like this. Without it `fix` is only an offer. */
  const show = (box: Box, text: string, fix?: string | null, wrong = !fix) => {
    clear(box);
    const note = document.createElement('p');
    note.id = noteId(box);
    note.className = 'contact-problem';
    note.setAttribute('role', 'alert');
    // Named the same way over the button as beside the box.
    note.dataset.says = fix && wrong && onlyAddsCom(fix) ? 'The end of your email is missing.' : text;
    // One thing to read for one slip: the question says what is missing, with its answer beside it.
    note.textContent = fix && wrong ? meant(fix) : text;
    if (fix) {
      const use = document.createElement('button');
      use.type = 'button';
      use.textContent = ownCss() ? fix : `Use ${fix}`;
      use.addEventListener('click', () => {
        box.value = fix;
        clear(box);
        box.focus();
      });
      note.appendChild(document.createTextNode(' '));
      note.appendChild(use);
    }
    if (wrong) box.setAttribute('aria-invalid', 'true');
    describe(box, note.id);
    box.closest('label')?.insertAdjacentElement('afterend', note);
  };
  const boxes = (form: HTMLFormElement) => [...form.querySelectorAll<Box>('input[name="name"], input[name="email"], textarea[name="message"]')];

  const onSubmit = (e: Event) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    const wrong = boxes(form).flatMap((box) => {
      const text = problemOf(box);
      if (text) show(box, text, box.name === 'email' && !ownCss() ? withEnding(box.value) : null, true);
      else clear(box);
      return text ? [box] : [];
    });
    sumUp(form, true);
    // Something over the form is not answered yet (components/WantedWay.tsx): it has the keyboard, and nothing is sent.
    const asked = e.defaultPrevented;
    if (!wrong.length && !asked) {
      wrote = form.querySelector<HTMLTextAreaElement>('textarea[name="message"]')?.value.trim() ?? '';
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (!asked) wrong[0].focus();
    if (!asked) keepButtonInSight(form, wrong[0]);
  };
  /** What they sent, to say back under the thank-you. */
  let wrote = '';
  const isBox = (t: EventTarget | null): t is Box => (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) && !!t.id;
  const onInput = (e: Event) => {
    if (!isBox(e.target)) return;
    clear(e.target);
    // An answer over the form is written into the message: it is off the list too.
    sumUp();
  };
  // Leaving the email box with a likely slip in it ("gmial.com") offers the fix; nothing is refused.
  const onLeave = (e: Event) => {
    const box = e.target;
    if (!isBox(box) || box.name !== 'email') return;
    const slip = ownCss() ? emailSuggestion : withEnding;
    const fix = slip(box.value);
    // Already offered beside the mistake: it stays until it is pressed or something is typed.
    if (!fix || root.querySelector(`[id="${noteId(box)}"] button`)) return;
    // On the way to a button the line waits: showing it at once would move the button from under the press.
    if ((e as FocusEvent).relatedTarget instanceof HTMLButtonElement) setTimeout(() => {
      const now = slip(box.value);
      // Send was pressed in between: the mistake is said already, with the same offer.
      if (now && box.isConnected && box.getAttribute('aria-invalid') !== 'true') show(box, meant(now), now);
    }, 300);
    else show(box, meant(fix), fix);
  };
  // Sent: said as a fact ("on its way" left people wondering), with the whole answer in view, clear of the site's header.
  const sent = new MutationObserver(() => {
    // Why the email is asked for, under its box.
    const mail = root.querySelector('form input[name="email"]')?.closest('label');
    if (mail && !ownCss() && !root.querySelector('.contact-why')) {
      const why = document.createElement('p');
      why.className = 'contact-why';
      why.id = `${(root.querySelector('form input[name="email"]') as Box).id}-why`;
      why.textContent = 'We send our answer to this email.';
      describe(root.querySelector('form input[name="email"]') as Box);
      mail.insertAdjacentElement('afterend', why);
    }
    // "Send another message": the invitation is back with the form.
    if (!root.querySelector('.lhd-cf-done')) root.closest('main')?.removeAttribute('data-sent');
    const done = root.querySelector<HTMLElement>('.lhd-cf-done:not([data-said])');
    // A site with its own CSS keeps the form's own thank-you.
    if (!done || ownCss()) return;
    done.dataset.said = '';
    // The invitation to write is over (app/custom/custom.module.css).
    root.closest('main')?.setAttribute('data-sent', '');
    for (const p of done.querySelectorAll('p')) {
      const now = sentWords(p.textContent ?? '', !!root.closest('#form')?.querySelector('[data-wanted]'));
      if (now !== p.textContent) p.textContent = now;
    }
    // Closed right now: said here too, so nobody waits by the phone for an answer tonight. It promises no time to answer.
    // Worked out when the page was made: not said once that time is over.
    const status = document.querySelector<HTMLElement>('main [data-visit-status]:not([data-open])');
    const shut = status?.textContent?.match(/^Closed now\. Opens (.+)$/);
    if (shut && Date.now() < Number(status?.dataset.until)) {
      const when = document.createElement('p');
      when.className = 'contact-when';
      when.textContent = `We are closed now. We open again ${shut[1]}.`;
      done.insertBefore(when, done.querySelector('.lhd-cf-again'));
    }
    // An order by message has what was asked for over the thank-you already.
    if (wrote && !root.closest('#form')?.querySelector('[data-wanted]')) {
      const back = document.createElement('p');
      back.className = 'contact-wrote';
      back.textContent = `You wrote: “${wrote.length > 160 ? `${wrote.slice(0, 160).trimEnd()}…` : wrote}”`;
      done.insertBefore(back, done.querySelector('.lhd-cf-again'));
    }
    if (next) {
      const go = document.createElement('a');
      go.className = 'btn';
      go.href = next.href;
      go.textContent = next.label;
      done.insertBefore(go, done.querySelector('.lhd-cf-again'));
    }
    // From the top of the form's part, so the tick and the thank-you are clear of the site's bar, with what was asked for over
    // them. The questions over the form go in the same moment, so nothing below may be measured yet.
    requestAnimationFrame(() => {
      (root.closest('#form') ?? done).scrollIntoView({ block: 'start' });
      // On a low window what was asked for can push the end of the thank-you off the screen: the thank-you wins.
      done.scrollIntoView({ block: 'nearest' });
    });
  });
  sent.observe(root, { childList: true, subtree: true });
  root.addEventListener('submit', onSubmit, true);
  root.addEventListener('input', onInput);
  root.addEventListener('focusout', onLeave);
  return () => {
    // <main> outlives this page.
    root.closest('main')?.removeAttribute('data-sent');
    sent.disconnect();
    root.removeEventListener('submit', onSubmit, true);
    root.removeEventListener('input', onInput);
    root.removeEventListener('focusout', onLeave);
  };
}
