// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import ShopDomain from '@/components/admin-ui/ShopDomain';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/admin/domain');
});

async function render(fetch: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetch);
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<ShopDomain platformAddress="https://shop.lefthanddev.com" />));
  const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === text);
  return { container, button, unmount: () => act(() => root.unmount()) };
}
const actions = (fetch: ReturnType<typeof vi.fn>) => fetch.mock.calls.map(([, init]) => JSON.parse(init.body).action as string);

it('makes forwarding optional and warns the domain manager about the existing website and mail', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ view: { enabled: true, domain: {
    hostname: 'www.example.com', bare: 'example.com', phase: 'connected', records: [],
  } } })));
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<ShopDomain platformAddress="https://shop.lefthanddev.com" />));
  try {
    expect(container.querySelector('summary')?.textContent).toMatch(/Optional forwarding/);
    expect(container.textContent).toMatch(/replace a website .*interrupt email/);
    const share = container.querySelector<HTMLAnchorElement>('a[href^="mailto:"]')!.href;
    expect(new URL(share).searchParams.get('body')).toMatch(/is optional.*replace a website .*interrupt email/);
  } finally {
    act(() => root.unmount());
  }
});

it('keeps the Cloudflare return until a busy domain check releases the lock, then shows the conflict and manual steps', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const fragment = 'a'.repeat(64);
  window.history.replaceState(null, '', `/admin/domain#cloudflare=${fragment}`);
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ retryCloudflare: true, view: { enabled: true } })).mockResolvedValueOnce(Response.json({
    view: { enabled: true, domain: { hostname: 'www.example.com', phase: 'proof', cloudflare: true, records: [], proof: 'proof' } },
    error: 'Review your existing Cloudflare records.',
    cloudflareConflicts: [{ name: 'www.example.com', type: 'A', value: '192.0.2.2' }],
  }));
  vi.stubGlobal('fetch', fetch);
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<ShopDomain platformAddress="https://shop.lefthanddev.com" />));
  try {
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(window.location.hash).toBe(`#cloudflare=${fragment}`);
    expect(container.textContent).toContain('Finishing your Cloudflare connection');
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(window.location.hash).toBe('');
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
      { action: 'cloudflare_finish', state: fragment }, { action: 'cloudflare_finish', state: fragment },
    ]);
    expect(container.textContent).toContain('Connect with Cloudflare');
    expect(container.textContent).toContain('A www.example.com → 192.0.2.2');
    expect(container.textContent).toContain('Confirm you own this domain');
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

it('starts Cloudflare with a form post that carries the ticket, not a link', async () => {
  const domain = { hostname: 'www.example.com', phase: 'proof', cloudflare: true, records: [], proof: 'proof' };
  const launch = { action: 'https://publish.lefthanddev.com/api/publish/shop-domain/cloudflare/start', ticket: 'b'.repeat(64) };
  const sent: unknown[] = [];
  // What a move inside the app from the reset-password or invite page leaves in force.
  const off = document.createElement('meta');
  off.name = 'referrer';
  off.content = 'no-referrer';
  document.head.appendChild(off);
  off.remove();
  let policy: string | undefined;
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
    // The newest referrer tag is the one a browser goes by.
    policy = [...document.head.querySelectorAll<HTMLMetaElement>('meta[name=referrer]')].at(-1)?.content;
    sent.push([this.method.toLowerCase(), this.action, [...new FormData(this)]]);
  });
  const page = await render(vi.fn(async (_url: string, init: { body: string }) => Response.json(
    JSON.parse(init.body).action === 'cloudflare_start' ? { view: { enabled: true, domain }, cloudflareAuthorization: launch } : { view: { enabled: true, domain } })));
  try {
    await act(async () => page.button('Connect with Cloudflare')!.click());
    expect(sent).toEqual([['post', launch.action, [['ticket', launch.ticket]]]]);
    expect(policy).toBe('strict-origin-when-cross-origin');
  } finally {
    page.unmount();
  }
});

it.each(['proof', 'securing'])('warns about catch-all records in the %s steps and in what gets sent on', async (phase) => {
  const page = await render(vi.fn().mockResolvedValue(Response.json({ view: { enabled: true,
    domain: { hostname: 'www.example.com', phase, records: [], proof: 'proof' } } })));
  try {
    const warning = /catch-all record \(a name that starts with \*\).*stop email or a website/;
    expect(page.container.textContent).toMatch(warning);
    const share = page.container.querySelector<HTMLAnchorElement>('a[href^="mailto:"]')!.href;
    expect(new URL(share).searchParams.get('body')).toMatch(warning);
  } finally {
    page.unmount();
  }
});

it.each(['never reached the server', 'got a 503'])('keeps the return when the completion %s, and Try again finishes it', async (kind) => {
  vi.useFakeTimers();
  const fragment = 'a'.repeat(64);
  window.history.replaceState(null, '', `/admin/domain#cloudflare=${fragment}`);
  const view = { enabled: true, domain: { hostname: 'www.example.com', phase: 'securing', cloudflare: true, records: [] } };
  let down = true;
  const fetch = vi.fn(async (_url: string, init: { body: string }) => {
    if (JSON.parse(init.body).action !== 'cloudflare_finish' || !down) return Response.json({ view });
    if (kind === 'got a 503') return Response.json({ error: 'The domain service did not answer.' }, { status: 503 });
    throw new TypeError('Failed to fetch');
  });
  const page = await render(fetch);
  try {
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(window.location.hash).toBe(`#cloudflare=${fragment}`);
    expect(page.container.textContent).toContain('Your Cloudflare connection isn’t finished yet.');
    // A second sign-in would replace the approval that is still waiting.
    expect(page.button('Connect with Cloudflare')).toBeUndefined();
    down = false;
    await act(async () => page.button('Try again')!.click());
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(actions(fetch).filter((action) => action === 'cloudflare_finish')).toHaveLength(2);
    expect(window.location.hash).toBe('');
    expect(page.button('Try again')).toBeUndefined();
    expect(page.button('Connect with Cloudflare')).toBeDefined();
  } finally {
    page.unmount();
  }
});

it('clears the return on a definitive refusal even if the page cannot be reloaded', async () => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', `/admin/domain#cloudflare=${'a'.repeat(64)}`);
  const page = await render(vi.fn(async (_url: string, init: { body: string }) => {
    if (JSON.parse(init.body).action !== 'cloudflare_finish') throw new TypeError('Failed to fetch');
    return Response.json({ error: 'This Cloudflare sign-in expired. Try again.' }, { status: 400 });
  }));
  try {
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(window.location.hash).toBe('');
    expect(page.container.textContent).toContain('This Cloudflare sign-in expired.');
    expect(page.container.textContent).not.toContain('isn’t finished yet');
  } finally {
    page.unmount();
  }
});

it.each(['proof', 'securing'])('shows only the wait once the records are added, in the %s phase', async (phase) => {
  const page = await render(vi.fn().mockResolvedValue(Response.json({ view: { enabled: true, domain: {
    hostname: 'www.example.com', phase, cloudflareAdded: true, proof: 'proof', records: [{ type: 'CNAME', name: 'www.example.com', value: 'sites.lefthanddev.com' }],
  } } })));
  try {
    expect(page.container.textContent).toContain('Records added');
    expect(page.container.textContent).toContain('up to 30 minutes');
    expect(page.container.textContent).not.toMatch(/Waiting for|Confirm you own|Connect your website|Add a record|catch-all/);
    expect(page.button('Connect with Cloudflare')).toBeUndefined();
    expect(page.button('Check status')).toBeDefined();
  } finally {
    page.unmount();
  }
});

const apex = { hostname: 'example.com', apex: true, records: [{ type: 'CNAME', name: 'example.com', value: 'sites.lefthanddev.com' }],
  dns: { provider: 'cloudflare', zone: 'example.com', records: [], conflicts: [] } };

it('shows the steps for a bare domain at Cloudflare and says www is separate', async () => {
  const page = await render(vi.fn().mockResolvedValue(Response.json({ view: { enabled: true,
    domain: { ...apex, phase: 'securing', cloudflare: true } } })));
  try {
    expect(page.button('Connect with Cloudflare')).toBeDefined();
    expect(page.container.textContent).toContain('www.example.com won’t open your shop unless you forward it there yourself');
    expect(page.container.textContent).toContain('Connect your website');
    expect(page.container.textContent).not.toMatch(/main address in its own DNS|catch-all/);
  } finally {
    page.unmount();
  }
});

it('offers forwarding www to a connected bare domain', async () => {
  const page = await render(vi.fn().mockResolvedValue(Response.json({ view: { enabled: true, domain: { ...apex, phase: 'connected' } } })));
  try {
    expect(page.container.querySelector('summary')?.textContent).toBe('Optional forwarding for www.example.com');
    expect(page.container.textContent).toMatch(/name www and content 100::.*Proxied/);
    expect(page.container.querySelector('a[href$="redirect-www-to-root/"]')).not.toBeNull();
    expect(page.container.textContent).toContain('https://example.com');
  } finally {
    page.unmount();
  }
});

it.each(['proof', 'securing'])('warns that email depends on the bare address in the %s steps and in what gets sent on', async (phase) => {
  const page = await render(vi.fn().mockResolvedValue(Response.json({ view: { enabled: true, domain: {
    ...apex, phase, proof: 'proof', dns: { ...apex.dns, mail: ['MX example.com → example.com'] } } } })));
  try {
    const warning = /Email or file transfer uses example\.com itself.*don’t add one.*www\.example\.com instead/;
    expect(page.container.textContent).toMatch(warning);
    expect(page.container.textContent).toContain('MX example.com → example.com');
    const share = page.container.querySelector<HTMLAnchorElement>('a[href^="mailto:"]')!.href;
    expect(new URL(share).searchParams.get('body')).toMatch(warning);
  } finally {
    page.unmount();
  }
});

it('does not send the owner to their email provider over another name alone', async () => {
  const page = await render(vi.fn().mockResolvedValue(Response.json({ view: { enabled: true, domain: {
    ...apex, phase: 'securing', dns: { ...apex.dns, mail: ['CNAME ftp.example.com → example.com'] } } } })));
  try {
    const share = new URL(page.container.querySelector<HTMLAnchorElement>('a[href^="mailto:"]')!.href).searchParams.get('body')!;
    for (const text of [page.container.textContent!, share]) {
      expect(text).toMatch(/Other names for this domain point at example\.com.*delete them first.*www\.example\.com instead/);
      expect(text).not.toMatch(/email provider has moved|Email or file transfer uses/);
    }
  } finally {
    page.unmount();
  }
});

it('offers a provider connection only after approval is discovered and keeps the manual steps available', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const waiting = { hostname: 'www.example.com', bare: 'example.com', phase: 'proof', records: [],
    proof: 'publish-domain=sample', domainConnectAvailable: true };
  const fetcher = vi.fn(async (_path: unknown, init: RequestInit) => {
    const action = JSON.parse(String(init.body)).action;
    return Response.json({ view: { enabled: true, domain: waiting }, ...(action === 'connect-options' ? { connect: { provider: 'Cloudflare' } } : {}) });
  });
  vi.stubGlobal('fetch', fetcher);
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<ShopDomain platformAddress="https://shop.lefthanddev.com" />));
  try {
    expect(fetcher.mock.calls.map(([, request]) => JSON.parse(String(request.body)).action)).toEqual(['status', 'connect-options']);
    expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Connect with Cloudflare')).toBe(true);
    expect(container.querySelector('summary')?.textContent).toBe('Add the records yourself');
  } finally {
    act(() => root.unmount());
  }
});

it('rechecks on return and quietly keeps manual steps when the template is unavailable', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const originalUrl = window.location.href;
  window.history.replaceState({}, '', '/admin/domain?domain-connect=return');
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ view: { enabled: true, domain: {
    hostname: 'www.example.com', phase: 'proof', proof: 'publish-domain=sample', records: [], domainConnectAvailable: true,
  } } }));
  vi.stubGlobal('fetch', fetcher);
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => root.render(<ShopDomain platformAddress="https://shop.lefthanddev.com" />));
    expect(fetcher.mock.calls.map(([, request]) => JSON.parse(String(request?.body)).action)).toEqual(['check', 'connect-options']);
    expect(window.location.search).toBe('');
    expect(container.textContent).toContain('Confirm you own this domain');
    expect(container.textContent).not.toContain('Add the records yourself');
  } finally {
    act(() => root.unmount());
    window.history.replaceState({}, '', originalUrl);
  }
});
