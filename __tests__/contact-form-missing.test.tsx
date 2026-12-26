// @vitest-environment happy-dom
// The message form comes from another service (components/ContactEmbed.tsx). When it can't be fetched, a visitor gets words
// and an address instead of an empty box.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

let fail: (() => void) | undefined;
const site = vi.hoisted(() => ({ contactForm: 'test', contactFields: [], contactButton: undefined, supportEmail: 'hello@example.test' }));
vi.mock('next/script', () => ({ default: ({ onError }: { onError: () => void }) => { fail ??= onError; return null; } }));
vi.mock('@/components/SiteProvider', () => ({ useSite: () => site }));
const { default: ContactEmbed } = await import('@/components/ContactEmbed');

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { document.body.innerHTML = ''; });

it('says the form did not open, and where to write', async () => {
  // Left before the script failed: only this first form's tag hears it.
  const first = createRoot(document.createElement('div'));
  await act(async () => first.render(<ContactEmbed />));
  await act(async () => first.unmount());
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  await act(async () => root.render(<ContactEmbed />));
  expect(box.querySelector('[role=alert]')).toBeNull();
  await act(async () => fail!());
  expect(box.querySelector('[role=alert]')?.textContent).toBe('The message form did not open. Load this page again, or write to us at hello@example.test.');
  expect(box.querySelector('[role=alert] a')?.getAttribute('href')).toBe('mailto:hello@example.test');
  // Nothing blank is left over them.
  expect(box.querySelector<HTMLElement>('[data-lhd-contact]')?.style.display).toBe('none');
  await act(async () => root.unmount());
  // Another page with a form: the script tag does not say it again.
  const next = createRoot(box);
  await act(async () => next.render(<ContactEmbed />));
  expect(box.querySelector('[role=alert]')).toBeTruthy();
  await act(async () => next.unmount());
});
