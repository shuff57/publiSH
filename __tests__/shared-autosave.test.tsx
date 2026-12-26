// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useShared, type SharedSetup } from '@/components/builder/useShared';
import type { PageDoc } from '@/lib/builder/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const id = 'sh-abcdef12';
const page = (body: string): PageDoc => ({ version: 1, sections: [{ id: 'a', type: 'text', shared: id, content: { body }, layout: {} }] });
const setup: SharedSetup = { ready: true, api: '/api/admin/shared', items: [{ id, name: 'Shared', type: 'text', body: { content: { body: 'Original' }, layout: {} }, hasDraft: false, usage: { live: [], draft: [] } }] };
function Harness({ doc }: { doc: PageDoc }) {
  return <span>{useShared(setup, doc).saving}</span>;
}
const saving = () => document.body.textContent;
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

it('saves an undo made while a shared section save is in flight', async () => {
  vi.useFakeTimers();
  let complete!: (value: Response) => void;
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn((_url: string, options: RequestInit) => {
    requests.push(JSON.parse(options.body as string).body.content.body);
    if (requests.length === 1) return new Promise<Response>((resolve) => { complete = resolve; });
    return Promise.resolve(new Response(JSON.stringify({ success: true, data: { hasDraft: false } }), { status: 200 }));
  }));
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<Harness doc={page('Original')} />));
  await act(async () => root.render(<Harness doc={page('Changed')} />));
  await act(async () => { await vi.advanceTimersByTimeAsync(900); });
  expect(requests).toEqual(['Changed']);
  await act(async () => root.render(<Harness doc={page('Original')} />));
  await act(async () => complete(new Response(JSON.stringify({ success: true, data: { hasDraft: true } }), { status: 200 })));
  await act(async () => { await vi.advanceTimersByTimeAsync(900); });
  expect(requests).toEqual(['Changed', 'Original']);
  expect(saving()).toBe('idle');
  await act(async () => root.unmount());
});

it('clears the pending indicator when an edit is undone before saving starts', async () => {
  vi.useFakeTimers();
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<Harness doc={page('Original')} />));
  await act(async () => root.render(<Harness doc={page('Changed')} />));
  expect(saving()).toBe('pending');
  await act(async () => root.render(<Harness doc={page('Original')} />));
  expect(saving()).toBe('idle');
  await act(async () => root.unmount());
});
