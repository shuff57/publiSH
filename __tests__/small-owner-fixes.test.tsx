// @vitest-environment happy-dom
// What the owner is told when an answer may or may not have gone, "yesterday" on days the clocks change, and the first
// line of an email to somebody who did not write first.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRecent } from '@/lib/zoned-time';
import { contactReplyEmail } from '@/lib/email/templates/contact-reply';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
const { default: ReplyBox } = await import('@/app/(admin)/admin/contacts/[key]/ReplyBox');

const LA = 'America/Los_Angeles';
describe('yesterday on the site’s calendar', () => {
  it.each([
    ['the morning after the clocks went forward', '2027-03-14 20:00:00', '2027-03-15T07:30:00Z', 'Yesterday, 1 PM'],
    ['the night the clocks went back', '2027-11-06 20:00:00', '2027-11-08T07:30:00Z', 'Yesterday, 1 PM'],
    ['an ordinary day', '2027-06-01 20:00:00', '2027-06-02T20:00:00Z', 'Yesterday, 1 PM'],
    ['two days before', '2027-06-01 20:00:00', '2027-06-03T20:00:00Z', 'Jun 1, 1 PM'],
    ['the last day of the year', '2026-12-31 20:00:00', '2027-01-01T20:00:00Z', 'Yesterday, noon'],
  ])('%s', (_name, sql, now, said) => expect(formatRecent(sql, LA, new Date(now))).toBe(said));
});

it('an email to somebody who did not write does not say it answers their message', () => {
  expect(contactReplyEmail({ body: 'Hello', theirs: null }).subject).toMatch(/^A message from /);
  expect(contactReplyEmail({ body: 'Hello', theirs: { text: 'Hi', on: 'June 1' } }).subject).toMatch(/^Your message to /);
});

describe('an answer whose fate is not known', () => {
  let root: Root, box: HTMLDivElement;
  beforeEach(() => {
    sessionStorage.clear();
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    box = document.body.appendChild(document.createElement('div'));
  });
  afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });
  const draw = async () => { root = createRoot(box); await act(async () => root.render(<ReplyBox email="dana@example.test" name="Dana Reyes" first={false} />)); };
  const area = () => box.querySelector('textarea')!;
  const type = async (words: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area(), words);
    area().dispatchEvent(new Event('input', { bubbles: true }));
  });
  const send = async () => act(async () => { box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });

  it('is never called unsent, and the words are still there after a reload', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 502 })));
    await draw();
    await type('No scent is no problem.');
    await send();
    expect(box.querySelector('[role=alert]')?.textContent).toContain('Reload this page to see if it is here before you send it again');
    act(() => root.unmount());
    await draw();
    expect(area().value).toBe('No scent is no problem.');
  });
  it('says plainly that it did not go when there was no connection', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await draw();
    await type('Yes');
    await send();
    online.mockRestore();
    expect(box.querySelector('[role=alert]')?.textContent).toContain('was not sent. Check your internet');
  });
  it('never says so when the connection dropped on the way: the email may have gone', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await draw();
    await type('Yes');
    await send();
    expect(box.querySelector('[role=alert]')?.textContent).toContain('We could not check that your answer was sent');
    expect(area().value).toBe('Yes');
  });
  it('forgets the words once they have gone', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true }))));
    await draw();
    await type('Yes');
    await send();
    expect(box.querySelector('[role=status]')?.textContent).toContain('Sent to Dana');
    expect(sessionStorage.length).toBe(0);
  });
});
