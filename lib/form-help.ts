// Kind words for a form that isn't right yet: what to type, in the box's own terms, and a guess at a mistyped email
// address. Pure functions, used in the browser before anything is sent (the server checks again).

/** What is wrong with a name, or null. */
export const nameProblem = (v: string): string | null => (v.trim() ? null : 'Type your name.');

/** What was typed, to say back in a message; a very long one would bury the message. */
const said = (e: string) => (e.length <= 40 ? `“${e}”` : 'Your email address');

/** What is wrong with an email address, or null, with what was typed in it. Only what a person can see and fix; the server
 *  has the last word. Always shown as text, never as HTML. */
export function emailProblem(v: string): string | null {
  const e = v.trim();
  if (!e) return 'Type your email address, so we can send your booking.';
  if (/\s/.test(e)) return 'Take the space out of your email address.';
  if (!e.includes('@')) return `${said(e)} needs an @ sign, like name@example.com.`;
  const [name, domain, more] = e.split('@');
  if (more !== undefined) return 'An email address has only one @ sign.';
  if (!name) return `${said(e)} needs a name before the @ sign, like name@example.com.`;
  if (!domain) return `${said(e)} needs something after the @ sign, like name@example.com.`;
  if (/^[^.]+\.?$/.test(domain)) return `${said(e)} needs an ending, like .com.`;
  if (!/^[^.]+(\.[^.]+)+$/.test(domain)) return 'Check the end of your email address. It should look like name@example.com.';
  return null;
}

type EmailBox = { currentTarget: HTMLInputElement };
/** For a form the browser checks itself: spread on its email box, so the browser's own bubble says it in these words. */
export const emailWords = {
  onInput: ({ currentTarget: box }: EmailBox) => box.setCustomValidity((box.value.trim() && emailProblem(box.value)) || ''),
  onInvalid: ({ currentTarget: box }: EmailBox) => { if (!box.value.trim()) box.setCustomValidity('Type your email address.'); },
};

/** Over the button that was pressed: "Not booked yet. 2 things to fix:". Only one: "Not booked yet.", and what to do as a link
 *  on the same line (FIX_ONE), so the button stays on the screen; the box itself says the rest. */
export const notYet = (what: 'booked' | 'sent', n: number) => `Not ${what} yet.${n === 1 ? '' : ` ${n} things to fix:`}`;
export const FIX_ONE = { day: 'Pick a day', name: 'Type your name', email: 'Fix your email', message: 'Check your message' };

/** The whole address, when only its ending is missing: "alex@example" → "alex@example.com". Offered, never filled in. */
export function withEnding(v: string): string | null {
  const near = emailSuggestion(v);
  if (near) return near;
  const m = /^([^@\s]+)@([^@\s.,]+)\.?$/.exec(v.trim());
  const whole = m && `${m[1]}@${m[2]}.com`;
  // "examplecom" lacks its dot, not its ending: "examplecom.com" is nobody's.
  return whole && (emailSuggestion(whole) ?? (/(com|net|org|edu)$/i.test(m[2]) ? null : whole));
}
/** Whether that address only got ".com" put after it. Then it is asked as the question it is, never "Did you mean this?":
 *  two testers pressed that though theirs ended in something else, and the answer to them would have gone nowhere. */
export const onlyAddsCom = (whole: string) => !COMMON.includes(whole.slice(whole.indexOf('@') + 1).toLowerCase());
export const ENDS_IN_COM = 'The end of your email is missing. Is it .com?';

/** After a press that was stopped: the box to fix and the button to press again are both on the screen, as far as the box's
 *  label stays clear of the site's bar. A site with its own CSS stays as it was. */
export function keepButtonInSight(form: HTMLElement, box: HTMLElement | null) {
  if (!box || document.documentElement.hasAttribute('data-own-css')) return;
  requestAnimationFrame(() => {
    const button = form.querySelector('button[type="submit"]');
    if (!button || !box.isConnected) return;
    const under = button.getBoundingClientRect().bottom + 16 - window.innerHeight;
    const room = box.getBoundingClientRect().top - 130;
    if (under > 0 && room > 0) window.scrollBy({ top: Math.min(under, room), behavior: 'instant' });
  });
}

const COMMON = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'aol.com', 'live.com', 'comcast.net', 'me.com', 'msn.com'];
/** Real addresses one letter away from a common one. */
const ALSO_REAL = ['mail.com', 'email.com', 'ymail.com', 'gmx.com'];

/** One letter missing, added, changed or swapped with its neighbour. */
function oneSlip(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y || x === y.slice(1) || x.slice(1) === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

/** "robin@gmial.com" → "robin@gmail.com"; null when it already looks fine or nothing common is close. */
export function emailSuggestion(v: string): string | null {
  const m = /^([^@\s]+)@([^@\s]+)$/.exec(v.trim());
  if (!m) return null;
  const domain = m[2].toLowerCase();
  if (COMMON.includes(domain) || ALSO_REAL.includes(domain)) return null;
  // Short ones (me.com, msn.com) are too close to other real addresses to guess at.
  const close = COMMON.find((c) => c.length > 7 && oneSlip(domain, c)) ?? (/^(gmail|yahoo|hotmail|outlook|icloud|aol)$/.test(domain) ? `${domain}.com` : undefined);
  return close ? `${m[1]}@${close}` : null;
}
