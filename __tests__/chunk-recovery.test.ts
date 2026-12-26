// The reload-once script for script files missing just after a deploy (lib/chunk-recovery.ts), run in
// a fake browser: it reloads for chunk failures only, at most once per 30 seconds, and never loops.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { CHUNK_RECOVERY_JS } from '@/lib/chunk-recovery';

type Handler = (ev: Record<string, unknown>) => void;

function browser(opts: { storage?: 'ok' | 'throws'; now?: () => number } = {}) {
  const handlers: Record<string, Handler[]> = {};
  const store = new Map<string, string>();
  const reload = vi.fn();
  const assign = vi.fn();
  const sessionStorage = {
    getItem: (k: string) => {
      if (opts.storage === 'throws') throw new Error('blocked');
      return store.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (opts.storage === 'throws') throw new Error('blocked');
      store.set(k, v);
    },
  };
  const clock = { t: 1_000_000 };
  const ctx = vm.createContext({
    addEventListener: (type: string, fn: Handler) => (handlers[type] ??= []).push(fn),
    sessionStorage,
    location: { reload, assign, origin: 'https://shop', href: 'https://shop/admin/menus' },
    Date: { now: opts.now ?? (() => clock.t) },
    String,
    Number,
  });
  vm.runInContext(CHUNK_RECOVERY_JS, ctx);
  const fire = (type: string, ev: Record<string, unknown>) => handlers[type]?.forEach((h) => h(ev));
  return { fire, reload, assign, clock, store };
}

const chunkError = () => Object.assign(new Error('Loading chunk 4821 failed.\n(error: https://x/_next/static/chunks/4821.js)'), { name: 'ChunkLoadError' });

describe('chunk recovery', () => {
  it('counts a reload remembered under the key used before the rename (3d4u.chunkReload)', () => {
    // A timestamp written by an already-open page also throttles the new page.
    const c = browser();
    c.store.set('3d4u.chunkReload', String(c.clock.t - 5_000));
    c.fire('error', { error: chunkError() });
    expect(c.reload).not.toHaveBeenCalled();
    c.clock.t += 31_000;
    c.fire('error', { error: chunkError() });
    expect(c.reload).toHaveBeenCalledTimes(1);
    expect(c.store.get('3d4u.chunkReload')).toBe(String(c.clock.t));
    expect(c.store.has('4u3d.chunkReload')).toBe(false);
  });

  it('reloads once when a page script file fails to load, and not again within 30 seconds', () => {
    const b = browser();
    b.fire('error', { target: { tagName: 'SCRIPT', src: 'https://shop/_next/static/chunks/app/page-abc.js' } });
    expect(b.reload).toHaveBeenCalledTimes(1);
    b.clock.t += 5_000;
    b.fire('error', { error: chunkError() });
    expect(b.reload).toHaveBeenCalledTimes(1);
    b.clock.t += 31_000;
    b.fire('unhandledrejection', { reason: new TypeError('Failed to fetch dynamically imported module: https://shop/_next/static/chunks/x.js') });
    expect(b.reload).toHaveBeenCalledTimes(2);
  });

  it('after a link click, goes to that link instead of reloading the page being left', () => {
    const b = browser();
    const link = { origin: 'https://shop', href: 'https://shop/admin/pieces' };
    b.fire('click', { target: { closest: () => link } });
    b.clock.t += 400;
    b.fire('error', { target: { tagName: 'SCRIPT', src: 'https://shop/_next/static/chunks/app/pieces-1.js' } });
    expect(b.assign).toHaveBeenCalledWith('https://shop/admin/pieces');
    expect(b.reload).not.toHaveBeenCalled();
    // A link to another site, or a click long ago, is not followed: the page reloads instead.
    const c = browser();
    c.fire('click', { target: { closest: () => ({ origin: 'https://elsewhere', href: 'https://elsewhere/x' }) } });
    c.fire('error', { error: chunkError() });
    expect(c.assign).not.toHaveBeenCalled();
    expect(c.reload).toHaveBeenCalledTimes(1);
    const d = browser();
    d.fire('click', { target: { closest: () => link } });
    d.clock.t += 60_000;
    d.fire('error', { error: chunkError() });
    expect(d.reload).toHaveBeenCalledTimes(1);
  });

  it('also reloads when a stylesheet of the page is missing (served as an HTML page)', () => {
    const b = browser();
    b.fire('error', { target: { tagName: 'LINK', href: 'https://shop/_next/static/css/0976326c1da3b6f5.css' } });
    expect(b.reload).toHaveBeenCalledTimes(1);
    const c = browser();
    c.fire('error', { target: { tagName: 'LINK', href: 'https://fonts.example/a.css' } });
    expect(c.reload).not.toHaveBeenCalled();
  });

  it('knows the messages for webpack and Turbopack chunk failures', () => {
    for (const reason of [chunkError(), new Error('Failed to load chunk /_next/static/chunks/abc.js from module 123')]) {
      const b = browser();
      b.fire('unhandledrejection', { reason });
      expect(b.reload, String(reason)).toHaveBeenCalledTimes(1);
    }
  });

  it('leaves every other error alone', () => {
    const b = browser();
    b.fire('error', { error: new TypeError("Cannot read properties of undefined (reading 'x')") });
    b.fire('error', { target: { tagName: 'IMG', src: 'https://shop/_next/static/media/a.png' } });
    b.fire('error', { target: { tagName: 'SCRIPT', src: 'https://contact.lefthanddev.com/embed.js' } });
    b.fire('unhandledrejection', { reason: new Error('Network request failed') });
    b.fire('unhandledrejection', { reason: undefined });
    expect(b.reload).not.toHaveBeenCalled();
  });

  it('never reloads when the browser will not remember that it tried (so it cannot loop)', () => {
    const b = browser({ storage: 'throws' });
    b.fire('error', { error: chunkError() });
    expect(b.reload).not.toHaveBeenCalled();
  });

  it('is on every page, before the page’s own scripts', () => {
    const layout = readFileSync('app/layout.tsx', 'utf8');
    const head = layout.slice(layout.indexOf('<head>'), layout.indexOf('</head>'));
    expect(head).toContain('CHUNK_RECOVERY_JS');
  });
});
