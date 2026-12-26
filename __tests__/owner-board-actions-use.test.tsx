// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import CopyButton from '@/components/owner/CopyButton';
import MessagePreview from '@/components/owner/MessagePreview';
import ReachStatus, { ReachCard, ReachDetail, ReachHelp } from '@/components/owner/ReachStatus';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function mount(content: ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(content));
  return container;
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('expands just an overflowing message, follows its width and keeps the same copy target', async () => {
  const callbacks = new Map<Element, () => void>();
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: () => void) {}
    observe(field: Element) { callbacks.set(field, this.callback); }
    disconnect() {}
  });
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  const text = 'Please review your preview.\nYour login details are below.';
  const card = mount(<>
    <MessagePreview id="long" title="Message to send" text={text} />
    <CopyButton targetId="long" text={text}>Copy message</CopyButton>
    <MessagePreview id="short" title="Reminder" text="Hello" />
  </>);
  const field = card.querySelector<HTMLTextAreaElement>('#long')!;
  const short = card.querySelector<HTMLTextAreaElement>('#short')!;
  let width = 310;
  Object.defineProperties(field, {
    clientWidth: { get: () => width }, scrollHeight: { get: () => width < 400 ? 460 : 250 },
    clientHeight: { value: 160 }, offsetHeight: { value: 162 },
  });
  Object.defineProperties(short, { clientWidth: { value: 310 }, scrollHeight: { value: 160 }, clientHeight: { value: 160 } });
  act(() => { callbacks.get(field)!(); callbacks.get(short)!(); });
  expect(card.querySelector('[aria-controls=short]')).toBeNull();
  const toggle = card.querySelector<HTMLButtonElement>('[aria-controls=long]')!;
  expect(toggle.textContent).toBe('Show full message');
  act(() => toggle.click());
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(field.style.height).toBe('462px');
  width = 700;
  act(() => callbacks.get(field)!());
  expect(field.style.height).toBe('252px');
  expect(write).not.toHaveBeenCalled();
  await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true })));
  expect(write).toHaveBeenCalledExactlyOnceWith(text);
  act(() => toggle.click());
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(card.querySelector('#long')).toBe(field);
  expect(field.style.height).toBe('');
  expect(field.readOnly).toBe(true);
  expect(field.value).toBe(text);
});

it('requires the confirmation button after repeated clicks and keyboard shortcuts', async () => {
  vi.useFakeTimers();
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  const message = 'Your password is [password].';
  const card = mount(
    <>
      <textarea id="message" defaultValue={message} />
      <CopyButton targetId="message" text={message} blanks={['[password]']}>Copy message</CopyButton>
    </>,
  );
  const copy = card.querySelector('button')!;
  act(() => copy.click());
  act(() => copy.click());
  act(() => card.querySelector('textarea')!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }),
  ));
  expect(writeText).not.toHaveBeenCalled();
  const confirm = [...card.querySelectorAll('button')].find((button) => button.textContent === 'Copy anyway')!;
  await act(async () => confirm.click());
  expect(writeText).toHaveBeenCalledExactlyOnceWith(message);
});

it('updates both reachability labels on the retried card and leaves other cards alone', async () => {
  const checkedAt = new Date().toISOString();
  const fetchRetry = vi.fn(async () => Response.json({ reach: 'up', checkedAt }));
  vi.stubGlobal('fetch', fetchRetry);
  const lines = { up: 'Site answered just now', down: 'Site didn’t answer just now', unknown: 'Couldn’t reach the site just now', skipped: 'Site not checked' };
  const board = mount(['first', 'second'].map((site) => (
    <section key={site} id={site}>
      <ReachCard initial={{ reach: 'unknown', checkedAt }}>
        <ReachStatus site={site} />
        <dl><dt>Checked</dt><ReachDetail lines={lines} /></dl>
      </ReachCard>
    </section>
  )));

  expect(board.querySelector('#first [data-part="checked"]')?.textContent).toBe(lines.unknown);
  await act(async () => {
    board.querySelector('#first form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(fetchRetry).toHaveBeenCalledOnce();
  expect(board.querySelector('#first [data-reach]')?.textContent).toBe('Answering');
  expect(board.querySelector('#first [data-part="checked"]')?.textContent).toBe(lines.up);
  expect(board.querySelector('#second [data-part="checked"]')?.textContent).toBe(lines.unknown);
});

it('explains an inconclusive retry separately from an actual server error and clears on recovery', async () => {
  const checkedAt = new Date().toISOString();
  const ask = vi.fn()
    .mockResolvedValueOnce(Response.json({ reach: 'unknown', checkedAt }))
    .mockResolvedValueOnce(Response.json({ reach: 'down', checkedAt }))
    .mockResolvedValueOnce(Response.json({ reach: 'up', checkedAt }));
  vi.stubGlobal('fetch', ask);
  const board = mount(['a', 'b'].map(site => (
    <div key={site} id={site}>
      <ReachCard initial={{ reach: 'unknown', checkedAt }}>
        <ReachStatus site={site} /><ReachHelp />
      </ReachCard>
    </div>
  )));
  const retry = () => act(async () => {
    board.querySelector('#a form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  const help = (site: string) => board.querySelector('#' + site + ' [role=status]')?.textContent;
  expect(help('a')).toBe('');
  await retry();
  expect(help('a')).toContain('Open the site address');
  expect(help('a')).not.toMatch(/is down|server error/);
  expect(help('b')).toBe('');
  await retry();
  expect(help('a')).toMatch(/server error.*logs/);
  expect(board.querySelector('#a button')?.textContent).toBe('Check site again');
  await retry();
  expect(help('a')).toBe('');
  expect(board.querySelector('#a form')).toBeNull();
  expect(ask).toHaveBeenCalledTimes(3);
});

it('distinguishes a board request problem from a site failure and discards old guidance on refresh', async () => {
  const ask = vi.fn()
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce(Response.json({ error: 'signed_out' }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ reach: 'bad-response' }));
  vi.stubGlobal('fetch', ask);
  const card = (checkedAt: string) => (
    <ReachCard initial={{ reach: 'down', checkedAt }}>
      <ReachStatus site="a" /><ReachHelp />
    </ReachCard>
  );
  const board = mount(card('2026-12-20T07:00:00Z'));
  const retry = () => act(async () => {
    board.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await retry();
  expect(board.textContent).toContain('connection');
  await retry();
  expect(board.textContent).toMatch(/sign in/i);
  await retry();
  expect(board.textContent).toContain('Couldn’t check');
  expect(board.textContent).not.toMatch(/undefined|bad-response|server error/);
  act(() => root!.render(card('2026-12-20T08:00:00Z')));
  expect(board.querySelector('[role=status]')?.textContent).toBe('');
  expect(board.querySelector('[data-reach]')?.getAttribute('data-reach')).toBe('down');
});
