// @vitest-environment happy-dom
// The Light / Dark switch's spoken name (components/Header.tsx, lib/theme-mode.ts): "Switch to dark mode" or "Switch to
// light mode", following the mode shown, after a click and when the device's setting changes. The server can't know the
// mode, so its page has no label (the visible word names the switch) and hydration matches it. Made-up sites only.
import { act } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/test-sites';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { default: Header } = await import('@/components/Header');
const { CartProvider } = await import('@/lib/cart');
const { default: SiteProvider } = await import('@/components/SiteProvider');
const { publicSite } = await import('@/lib/site');
const { switchLabel, THEME_MODE_KEY } = await import('@/lib/theme-mode');

// The device's setting, changeable mid-test.
let deviceDark = false;
const listeners = new Set<() => void>();
beforeEach(() => {
  deviceDark = false;
  listeners.clear();
  delete document.documentElement.dataset.theme;
  localStorage.removeItem(THEME_MODE_KEY);
  window.matchMedia = ((q: string) => ({
    get matches() {
      return q.includes('dark') ? deviceDark : false;
    },
    media: q,
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  })) as unknown as typeof window.matchMedia;
});
let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const page = (themeToggle: boolean) => (
  <SiteProvider site={publicSite()}>
    <CartProvider>
      <Header nav={[{ label: 'Home', href: '/' }]} themeToggle={themeToggle} />
    </CartProvider>
  </SiteProvider>
);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const toggle = () => document.querySelector<HTMLButtonElement>('[data-part="theme-toggle"]')!;

describe('the switch’s spoken name', () => {
  it('says what the switch does, in LHD’s words', () => {
    expect(switchLabel('light')).toBe('Switch to dark mode');
    expect(switchLabel('dark')).toBe('Switch to light mode');
  });

  it('the server’s page has none (the visible words name it), and hydrating it gives no mismatch, then the label', async () => {
    const html = renderToString(page(true));
    expect(html).toContain('data-part="theme-toggle"');
    expect(html).not.toMatch(/data-part="theme-toggle"[^>]*aria-label|aria-label="Switch to/);
    expect(html).toMatch(/>Dark<\/span>.*>Light<\/span>/);
    deviceDark = true;
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.appendChild(host);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const recoverable: unknown[] = [];
    await act(async () => {
      root = hydrateRoot(host, page(true), { onRecoverableError: (e) => recoverable.push(e) });
    });
    await settle();
    expect(recoverable).toEqual([]);
    expect(errors.mock.calls.filter((c) => /hydrat/i.test(String(c[0])))).toEqual([]);
    errors.mockRestore();
    expect(toggle().getAttribute('aria-label')).toBe('Switch to light mode');
  });

  it('follows a click, and the device’s setting while the visitor hasn’t chosen', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => {
      root = createRoot(host);
      root.render(page(true));
    });
    await settle();
    expect(toggle().getAttribute('aria-label')).toBe('Switch to dark mode');
    // The device goes dark: no choice kept, so the page follows it, and so does the name.
    deviceDark = true;
    await act(async () => listeners.forEach((f) => f()));
    expect(toggle().getAttribute('aria-label')).toBe('Switch to light mode');
    // A click picks light, and the name turns at once.
    await act(async () => toggle().click());
    await settle();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(toggle().getAttribute('aria-label')).toBe('Switch to dark mode');
    await act(async () => toggle().click());
    await settle();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(toggle().getAttribute('aria-label')).toBe('Switch to light mode');
  });

  it('a header without the switch watches nothing', async () => {
    const observe = vi.spyOn(window.MutationObserver.prototype, 'observe');
    const host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => {
      root = createRoot(host);
      root.render(page(false));
    });
    await settle();
    expect(document.querySelector('[data-part="theme-toggle"]')).toBeNull();
    expect(observe).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
    observe.mockRestore();
  });
});
