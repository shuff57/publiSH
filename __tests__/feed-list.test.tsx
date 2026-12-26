// The Feed list section (lib/feed.ts, components/site-sections/render.tsx FeedList): a list read from a JSON feed,
// with templates, words for codes and buttons shown only when an item matches. Made-up feed: no real client's apps.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const feed = await import('@/lib/feed');
const { default: PageView } = await import('@/components/site-sections/render');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
const { validateDoc } = await import('@/lib/builder/validate');
const { sampleShopData } = await import('@/components/site-sections/sample-shop');

beforeEach(() => feed.resetFeedCache());

/** Shaped like a real apps feed: a list under "apps", codes for status and sign-in, an id for addresses. */
const APPS = {
  version: 1,
  apps: [
    { id: 'notes', name: 'noteSHelf', tagline: 'Notes for a course.', url: 'https://notes.example/', signInUrl: 'https://notes.example/login', signIn: 'shared', status: 'live', privacy: '/privacy/notes', for: 'Students and teachers.' },
    { id: 'calc', name: 'calcSHio', tagline: 'A calculator.', url: 'https://calc.example/', signInUrl: 'https://calc.example/', signIn: 'own', status: 'live', privacy: '/privacy/calc', for: 'Anyone with homework.' },
    { id: 'shop', name: 'Print Shop', tagline: 'Opening soon.', url: 'https://shop.example/', signInUrl: 'https://shop.example/', signIn: 'both', status: 'soon', privacy: '/privacy/shop', for: 'Customers.' },
  ],
};
const FEED_URL = 'https://feeds.example/apps.json';
const page = (content: Record<string, unknown>) => {
  const sec = newSection(SECTION_DEFS.feedList);
  sec.content = { ...sec.content, url: FEED_URL, list: 'apps', ...content };
  return { version: 1, sections: [sec] };
};
const html = (doc: ReturnType<typeof page>, items: unknown = APPS, editing = false) => {
  const shop = { ...sampleShopData('shop', 'Test'), feeds: { [feed.feedKey(FEED_URL, 'apps')]: feed.feedItems(items, 'apps') } };
  return renderToStaticMarkup(<PageView doc={doc as never} shop={shop} title="Test" editing={editing} />);
};
const fakeFetch = (body: string, init: ResponseInit & { length?: string } = {}) =>
  vi.fn(async () => new Response(body, { status: init.status ?? 200, headers: { 'content-type': 'application/json', ...(init.length ? { 'content-length': init.length } : {}) } }));

describe('the feed address and its list', () => {
  it('is fetched from https only', () => {
    expect(feed.feedUrlOk(FEED_URL)).toBe(true);
    for (const bad of ['http://feeds.example/a.json', 'javascript:alert(1)', 'data:application/json,[]', 'ftp://x.example/a', 'https://user:pass@x.example/a', 'https://x.example/a b', '/apps.json', `https://x.example/${'a'.repeat(300)}`, 42])
      expect(feed.feedUrlOk(bad), String(bad)).toBe(false);
  });

  it('reads the list it is told to, keeping plain values only', () => {
    const r = feed.feedItems({ data: { items: [{ name: 'A', n: 2, ok: true, nested: { x: 1 }, list: [1], 'bad key': 'x', __proto__x: 'y', long: 'x'.repeat(600) }, 'not an object', null] } }, 'data.items');
    expect(r.items).toEqual([{ name: 'A', n: '2', ok: 'true', __proto__x: 'y', long: 'x'.repeat(500) }]);
    expect(feed.feedItems({ apps: [] }, 'nope')).toMatchObject({ items: [], error: expect.stringMatching(/no "nope"/) });
    expect(feed.feedItems({ apps: {} }, 'apps')).toMatchObject({ items: [], error: expect.stringMatching(/isn't a list/) });
    expect(feed.feedItems({ apps: [] })).toMatchObject({ error: expect.stringMatching(/Say which list/) });
    expect(feed.feedItems(Array.from({ length: 150 }, (_, i) => ({ id: String(i) }))).items).toHaveLength(feed.FEED_MAX_ITEMS);
  });

  it('is fetched once in a while, and never past its size or time', async () => {
    const ok = fakeFetch(JSON.stringify(APPS));
    expect((await feed.loadFeed(FEED_URL, 'apps', ok as never)).items).toHaveLength(3);
    expect((await feed.loadFeed(FEED_URL, 'apps', ok as never)).items).toHaveLength(3);
    expect(ok).toHaveBeenCalledTimes(1);
    feed.resetFeedCache();
    expect(await feed.loadFeed(FEED_URL, 'apps', fakeFetch('', { status: 404 }) as never)).toMatchObject({ items: [], error: 'The feed answered 404.' });
    feed.resetFeedCache();
    expect(await feed.loadFeed(FEED_URL, 'apps', fakeFetch('[]', { length: String(feed.FEED_MAX_BYTES + 1) }) as never)).toMatchObject({ error: expect.stringMatching(/too large/) });
    feed.resetFeedCache();
    // A body bigger than it says: read in pieces and stopped at the cap.
    expect(await feed.loadFeed(FEED_URL, 'apps', fakeFetch(`[${'1,'.repeat(feed.FEED_MAX_BYTES)}1]`, { length: '10' }) as never)).toMatchObject({ error: expect.stringMatching(/too large/) });
    feed.resetFeedCache();
    expect(await feed.loadFeed(FEED_URL, 'apps', fakeFetch('<html>') as never)).toMatchObject({ error: 'The feed isn’t JSON.' });
    feed.resetFeedCache();
    const slow = vi.fn(async () => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    expect(await feed.loadFeed(FEED_URL, 'apps', slow as never)).toMatchObject({ error: expect.stringMatching(/in time/) });
    const never = vi.fn();
    expect(await feed.loadFeed('http://feeds.example/a.json', '', never as never)).toMatchObject({ error: expect.stringMatching(/https/) });
    expect(never).not.toHaveBeenCalled();
  });

  it('a page loads the feeds of its shown Feed list sections, each once', async () => {
    const doc = page({});
    const hidden = { ...page({ url: 'https://other.example/x.json' }).sections[0], hidden: true };
    doc.sections.push(doc.sections[0], hidden);
    expect(feed.feedsOf(doc)).toEqual([{ url: FEED_URL, path: 'apps' }]);
    const f = fakeFetch(JSON.stringify(APPS));
    expect(Object.keys(await feed.loadFeedsFor(doc, f as never))).toEqual([feed.feedKey(FEED_URL, 'apps')]);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('templates, words for codes and conditions', () => {
  const item = APPS.apps[0];
  const words = feed.codeWords([{ field: 'status', code: 'live', words: 'Open' }, { field: 'status', code: 'soon', words: 'Opening soon' }, { field: '', code: 'x', words: 'y' }, 'junk']);

  it('fills {field}, {field:host} and {field:words}; anything else stays as typed', () => {
    expect(feed.fill('For: {for}', item)).toBe('For: Students and teachers.');
    expect(feed.fill('{url:host}', item)).toBe('notes.example');
    expect(feed.fill('{status:words}', item, words)).toBe('Open');
    expect(feed.fill('{signIn:words}', item, words)).toBe('shared');
    expect(feed.fill('{missing}|{name:upper}|{ bad }', item)).toBe('|{name:upper}|{ bad }');
    expect(feed.fill('{x:host}', { x: 'javascript:alert(1)' })).toBe('');
    expect(feed.fill('{x:host}', { x: 'ftp://files.example/a' })).toBe('');
    expect(feed.fill('{x:host}', { x: 'http://plain.example/a' })).toBe('plain.example');
    expect(words).toEqual({ status: { live: 'Open', soon: 'Opening soon' } });
  });

  it('an address from a template must still be one a page may link to', () => {
    expect(feed.fillHref('/apps/{id}', item)).toBe('/apps/notes');
    expect(feed.fillHref('{url}', item)).toBe('https://notes.example/');
    for (const evil of ['javascript:alert(1)', '//evil.example/x', 'data:text/html,x', 'http://plain.example/', ' ']) expect(feed.fillHref('{u}', { u: evil }), evil).toBeNull();
    expect(feed.fillHref('', item)).toBeNull();
  });

  it('shows a button only when the item matches; a rule it can’t read hides it', () => {
    const m = (w: string, it: Record<string, string> = item) => feed.matches(w, it);
    expect(m('')).toBe(true);
    expect(m('status = live')).toBe(true);
    expect(m('status != soon')).toBe(true);
    expect(m('signIn in shared, both')).toBe(true);
    expect(m('signIn not in shared, both')).toBe(false);
    expect(m('signInUrl != {url}')).toBe(true);
    expect(m('signInUrl = {url}', APPS.apps[1])).toBe(true);
    expect(m('privacy')).toBe(true);
    expect(m('not privacy')).toBe(false);
    expect(m('status != soon and signIn in shared,both and signInUrl != {url}')).toBe(true);
    expect(m('status != soon and signIn = own')).toBe(false);
    for (const typo of ['status ~= live', 'status ==', '= live', 'status is live']) expect(m(typo), typo).toBe(false);
  });

  it('sets letters apart in names', () => {
    expect(feed.markParts('noteSHelf', 'SH')).toEqual([{ text: 'note', marked: false }, { text: 'SH', marked: true }, { text: 'elf', marked: false }]);
    expect(feed.markParts('Print Shop', 'SH')).toEqual([{ text: 'Print Shop', marked: false }]);
    expect(feed.markParts('x', '')).toEqual([{ text: 'x', marked: false }]);
  });
});

describe('on the page', () => {
  it('a list: each name linking to its own page, letters set apart, its words and small line', () => {
    const out = html(page({ nameLink: '/apps/{id}', mark: 'SH', text: '{tagline}', note: 'For: {for}' }));
    expect(out).toContain('data-look="list"');
    expect(out).toMatch(/<li[^>]*data-part="feed-item"[^>]*data-id="notes"/);
    expect(out).toContain('<a href="/apps/notes">note<span data-part="mark"');
    expect(out).toContain('data-part="feed-note">For: Students and teachers.</p>');
    expect(out.match(/data-part="feed-item"/g)).toHaveLength(3);
  });

  it('cards: a badge and lines from codes, and buttons chosen per item', () => {
    const out = html(
      page({
        look: 'cards',
        nameLink: '{url}',
        badge: '{status:words}',
        lines: [{ template: '{url:host}' }, { template: '{signIn:words}' }],
        words: [
          { field: 'status', code: 'live', words: 'Open' },
          { field: 'status', code: 'soon', words: 'Opening soon' },
          { field: 'signIn', code: 'shared', words: 'One account for all' },
          { field: 'signIn', code: 'own', words: 'Its own sign-in' },
        ],
        buttons: [
          { label: 'Sign in', href: '{signInUrl}', style: 'solid', when: 'status != soon and signIn in shared, both' },
          { label: 'Open', href: '{url}', style: 'solid', when: 'signIn = own' },
          { label: 'Visit', href: '{url}', style: 'solid', when: 'status = soon' },
          { label: 'About', href: '/apps/{id}', style: 'text', when: '' },
        ],
      })
    );
    const card = (id: string) => out.match(new RegExp(`<li[^>]*data-id="${id}"[\\s\\S]*?</li>`))![0];
    const buttons = (id: string) => card(id).match(/data-part="feed-buttons">([\s\S]*?)<\/p>/)![1].match(/>([^<]+)</g);
    expect(card('notes')).toMatch(/data-part="feed-badge" data-field="status" data-value="live">Open</);
    expect(card('notes')).toContain('data-field="signIn" data-value="shared">One account for all</p>');
    expect(card('notes')).toContain('>notes.example</p>');
    expect(buttons('notes')).toEqual(['>Sign in<', '>About<']);
    expect(buttons('calc')).toEqual(['>Open<', '>About<']);
    expect(buttons('shop')).toEqual(['>Visit<', '>About<']);
    expect(card('shop')).toContain('>Opening soon<');
  });

  it('a button can say which item it is for, to screen readers (Words for screen readers)', () => {
    const out = html(
      page({
        look: 'cards',
        buttons: [
          { label: 'Sign in', href: '{signInUrl}', style: 'solid', when: 'status != soon', aria: 'Sign in to {name}' },
          { label: 'About', href: '/apps/{id}', style: 'text', when: '' },
        ],
      })
    );
    const card = (id: string) => out.match(new RegExp(`<li[^>]*data-id="${id}"[\\s\\S]*?</li>`))![0];
    expect(card('notes')).toContain('aria-label="Sign in to noteSHelf"');
    expect(card('calc')).toContain('aria-label="Sign in to calcSHio"');
    // A button without its own words for screen readers has none: the visible words are its name.
    expect(card('notes').match(/<a[^>]*>About</)![0]).not.toContain('aria-label');
    // The words are text: a feed can't put markup in them.
    const evil = { apps: [{ id: 'x', name: '"><img src=x onerror=alert(1)>', url: 'https://ok.example/', signInUrl: 'https://ok.example/', status: 'live' }] };
    const bad = html(page({ look: 'cards', buttons: [{ label: 'Go', href: '{url}', style: 'solid', when: '', aria: 'Open {name}' }] }), evil);
    expect(bad).not.toMatch(/<img src=x/);
    expect(bad).toContain('aria-label="Open &quot;&gt;&lt;img src=x onerror=alert(1)&gt;"');
    // Its template names fields like the others, never one every object has; and it is kept on save.
    expect(validateDoc(page({ look: 'cards', buttons: [{ label: 'Go', href: '{url}', style: 'solid', when: '', aria: 'Open {constructor}' }] }), SECTION_DEFS, { strict: true, isImageUrl: () => true }).ok).toBe(false);
    const kept = validateDoc(page({ look: 'cards', buttons: [{ label: 'Go', href: '{url}', style: 'solid', when: '', aria: 'Open {name}' }] }), SECTION_DEFS, { strict: true, isImageUrl: () => true });
    expect(kept.ok && (kept.value.sections[0].content.buttons as { aria: string }[])[0].aria).toBe('Open {name}');
  });

  it('a feed can’t put markup or a dangerous address on the page', () => {
    const evil = { apps: [{ id: 'x" onmouseover="alert(1)', name: '<img src=x onerror=alert(1)>', tagline: '<script>alert(1)</script>', url: 'javascript:alert(1)', status: 'live' }] };
    const out = html(page({ look: 'cards', nameLink: '{url}', text: '{tagline}', buttons: [{ label: 'Go', href: '{url}', style: 'solid', when: '' }] }), evil);
    expect(out).not.toMatch(/<img src=x|<script>|href="javascript:/i);
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(out).toContain('data-id="x&quot; onmouseover=&quot;alert(1)"');
    // The name has no link and the button no address, so neither is shown as one.
    expect(out).not.toMatch(/>Go</);
  });

  it('visitors see nothing when the feed is empty or broken; the owner sees why', () => {
    expect(html(page({}), { apps: [] })).not.toMatch(/data-section="feedList"|data-part="feed-item"/);
    expect(html(page({}), { nope: [] }, true)).toMatch(/The list can’t be shown: The feed has no &quot;apps&quot; in it\./);
    expect(html(page({ url: '' }), APPS, true)).toMatch(/Add the address of a JSON file/);
  });

  it('a saved page keeps every setting (the editor’s checks accept them)', () => {
    const doc = page({ look: 'cards', lines: [{ template: '{url:host}' }], words: [{ field: 'status', code: 'live', words: 'Open' }], buttons: [{ label: 'Open', href: '{url}', style: 'text', when: 'status = live' }] });
    const v = validateDoc(doc, SECTION_DEFS, { strict: true, isImageUrl: () => true });
    expect(v.ok, v.ok ? '' : JSON.stringify(v)).toBe(true);
  });
});

describe('site facts', () => {
  it('fill the heading, never the templates, and Checks don’t ask about the templates’ braces', async () => {
    const facts = await import('@/lib/builder/facts');
    const doc = page({ title: 'Apps from {name}', text: '{email}', note: 'For: {for}', nameLink: '/x/{id}', buttons: [{ label: 'Mail {name}', href: 'mailto:{email}', style: 'text', when: 'email' }], lines: [{ template: '{phone}' }] });
    const values = facts.factValues({ name: 'Test Club', phone: '555 0100', email: 'hi@club.example', address: '', hours: '' }, []);
    const filled = facts.fillDoc(doc as never, values, SECTION_DEFS);
    const c = filled.sections[0].content as Record<string, unknown>;
    expect(c.title).toBe('Apps from Test Club');
    expect([c.text, c.note, c.nameLink]).toEqual(['{email}', 'For: {for}', '/x/{id}']);
    expect(c.buttons).toEqual([{ label: 'Mail {name}', href: 'mailto:{email}', style: 'text', when: 'email' }]);
    expect(c.lines).toEqual([{ template: '{phone}' }]);
    expect([...facts.factsUsed(doc as never, SECTION_DEFS).keys()]).toEqual(['name']);
  });
});

describe('the security review of #57', () => {
  it('HIGH: no field or code can reach an object’s prototype (the review’s exact inputs)', () => {
    const entries = Object.entries;
    const w = feed.codeWords([{ field: 'constructor', code: 'entries', words: 'x' }, { field: '__proto__', code: 'aiCredits', words: '99999' }, { field: 'status', code: '__proto__', words: 'p' }, { field: 'prototype', code: 'x', words: 'y' }, { field: '__proto__', code: 'polluted', words: 'yes' }]);
    expect(Object.entries).toBe(entries);
    expect(typeof Object.entries({ a: 1 })).toBe('object');
    expect(({} as Record<string, unknown>).aiCredits).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(w)).toEqual([]);
    expect(Object.getPrototypeOf(w)).toBeNull();
    // Inherited names are never values.
    expect(feed.fill('{constructor}|{toString}|{__proto__}', {})).toBe('||');
    expect(feed.fill('{s:words}', { s: '__proto__' }, { s: {} } as never)).toBe('__proto__');
    expect(feed.fill('{s:words}', { s: 'constructor' }, { s: {} } as never)).toBe('constructor');
    expect(feed.matches('constructor', {})).toBe(false);
    expect(feed.matches('toString', {})).toBe(false);
    expect(feed.matches('constructor = x', {})).toBe(false);
    expect(feed.matches('id = {constructor}', { id: '' })).toBe(true);
    // A feed's own keys with those names are dropped; an ordinary "toString" field is kept as a value.
    const items = feed.feedItems(JSON.parse('[{"__proto__":{"a":1},"constructor":"x","prototype":"p","toString":"y"}]')).items;
    expect(Object.keys(items[0])).toEqual(['toString']);
    // Items are plain objects (the page editor gets them in the browser), and get() never reads a forbidden name even
    // if one were there.
    expect(Object.getPrototypeOf(items[0])).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(items[0], '__proto__')).toBe(false);
    const odd = Object.create(null) as Record<string, string>;
    Object.defineProperty(odd, 'constructor', { value: 'x', enumerable: true });
    expect(feed.get(odd, 'constructor')).toBe('');
    expect(feed.fill('{toString}', items[0])).toBe('y');
    expect(feed.feedItems({ __proto__: [] } as never, '__proto__')).toMatchObject({ items: [] });
  });

  it('HIGH: refused on save, and again when shown', () => {
    for (const bad of [
      { words: [{ field: 'constructor', code: 'entries', words: 'x' }] },
      { words: [{ field: 'status', code: '__proto__', words: 'x' }] },
      { name: 'prototype' },
      { text: '{constructor}' },
      { lines: [{ template: 'x {__proto__:words}' }] },
      { buttons: [{ label: 'Go', href: '{url}', style: 'solid', when: 'constructor' }] },
    ]) {
      expect(feed.feedCheck({ ...page({}).sections[0].content, ...bad }), JSON.stringify(bad)).toMatch(/can’t be a field or a code/);
      expect(validateDoc(page(bad), SECTION_DEFS, { strict: false, isImageUrl: () => true }).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(feed.feedCheck(page({ words: [{ field: 'status', code: 'live', words: 'Open' }], text: '{tagline}' }).sections[0].content)).toBeNull();
    // Ordinary words are fine: only {names} and the fields a rule names are checked.
    expect(feed.feedCheck(page({ text: 'A prototype of {name}', note: 'Built by a constructor', buttons: [{ label: 'Hire a constructor', href: '/hire', style: 'text', when: 'status = constructor' }], words: [{ field: 'status', code: 'live', words: 'The prototype' }] }).sections[0].content)).toBeNull();
    for (const when of ['not constructor', 'prototype in a, b', 'status = live and __proto__ != x', 'id = {constructor}'])
      expect(feed.feedCheck(page({ buttons: [{ label: 'Go', href: '/x', style: 'text', when }] }).sections[0].content), when).toMatch(/can’t be a field/);
    // Stored some other way: shown, it pollutes nothing and a forbidden name field shows nothing.
    const entries = Object.entries;
    html(page({ words: [{ field: 'constructor', code: 'entries', words: 'x' }, { field: '__proto__', code: 'aiCredits', words: '99999' }], badge: '{status:words}', look: 'cards' }));
    expect(Object.entries).toBe(entries);
    expect(({} as Record<string, unknown>).aiCredits).toBeUndefined();
    expect(html(page({ name: 'constructor' }))).not.toContain('data-part="feed-item"');
  });

  it('LOW-MEDIUM: a move (redirect) is followed by hand, only to https on the web, at most 3 times', async () => {
    const hop = (to: string) => new Response(null, { status: 302, headers: { location: to } });
    const ok = new Response(JSON.stringify(APPS), { headers: { 'content-type': 'application/json' } });
    const via = (...answers: Response[]) => {
      const calls: string[] = [];
      const f = vi.fn(async (u: string, init: RequestInit) => {
        expect(init.redirect).toBe('manual');
        calls.push(u);
        return answers.shift()!.clone();
      });
      return { f, calls };
    };
    for (const to of ['http://feeds.example/apps.json', 'https://127.0.0.1/apps.json', 'https://localhost/a', 'https://feeds.example:8443/a', 'ftp://feeds.example/a']) {
      feed.resetFeedCache();
      expect(await feed.loadFeed(FEED_URL, 'apps', via(hop(to)).f as never), to).toMatchObject({ items: [], error: expect.stringMatching(/moved somewhere/) });
    }
    feed.resetFeedCache();
    const good = via(hop('/v2/apps.json'), hop('https://cdn.example/apps.json'), ok);
    expect((await feed.loadFeed(FEED_URL, 'apps', good.f as never)).items).toHaveLength(3);
    expect(good.calls).toEqual([FEED_URL, 'https://feeds.example/v2/apps.json', 'https://cdn.example/apps.json']);
    feed.resetFeedCache();
    const many = via(hop('https://a.example/1'), hop('https://a.example/2'), hop('https://a.example/3'), hop('https://a.example/4'), ok);
    expect(await feed.loadFeed(FEED_URL, 'apps', many.f as never)).toMatchObject({ error: expect.stringMatching(/moved somewhere/) });
    expect(many.calls).toHaveLength(4);
  });

  it('LOW: no address made from a feed (or typed) can leave the site through a backslash', async () => {
    const { safeHref } = await import('@/lib/builder/rich-text');
    expect(feed.fillHref('/{slug}', { slug: '\\evil.com' })).toBeNull();
    for (const bad of ['/\\evil.com', '/\\/evil.com', '//evil.com', '/a\\b', '/ x', 'https://a.example/b\u0000x', '/a\u0001b', 'https://a.example/\u007f', '\u0001javascript:alert(1)']) expect(safeHref(bad), JSON.stringify(bad)).toBeNull();
    for (const ok of ['/', '/apps/notes', '/apps/notes?x=1#y', '#top']) expect(safeHref(ok), ok).toBe(ok);
  });

  it('the feed address is a name on the web: no IP address, this machine, an intranet name or another port', () => {
    for (const bad of ['https://127.0.0.1/', 'https://[::1]/', 'https://x.example:22/', 'https://localhost/', 'https://a.localhost/', 'https://169.254.169.254/latest', 'https://intranet/feed', 'https://x.example\\@y.example/', 'https://localhost../', 'https://foo.localhost../a', 'https://db.internal/a', 'https://printer.local/a', 'https://nas.lan/a', 'https://router.home.arpa/a', 'https://internal/a'])
      expect(feed.feedUrlOk(bad), bad).toBe(false);
    for (const ok of ['https://x.example:443/a.json', 'https://xn--e1afmkfd.xn--p1ai/a.json', 'https://a.b.example/apps.json?v=1']) expect(feed.feedUrlOk(ok), ok).toBe(true);
  });

  it('kept per Worker under a key that can’t collide, and at most 50 feeds', async () => {
    // With a plain "<url>#<list>" key these two would be the same.
    expect(feed.feedKey('https://a.example/x#b', 'c')).not.toBe(feed.feedKey('https://a.example/x', 'b#c'));
    const f = fakeFetch(JSON.stringify([{ name: 'A' }]));
    for (let i = 0; i <= feed.FEED_MEMO_MAX; i++) await feed.loadFeed(`https://a.example/${i}.json`, '', f as never);
    expect(f).toHaveBeenCalledTimes(feed.FEED_MEMO_MAX + 1);
    // The newest is still kept; the oldest has gone.
    await feed.loadFeed(`https://a.example/${feed.FEED_MEMO_MAX}.json`, '', f as never);
    expect(f).toHaveBeenCalledTimes(feed.FEED_MEMO_MAX + 1);
    await feed.loadFeed('https://a.example/0.json', '', f as never);
    expect(f).toHaveBeenCalledTimes(feed.FEED_MEMO_MAX + 2);
  });
});

describe('the page editor gets the feed in the browser', () => {
  /** Encodes a model the way the server sends props to a client component (React's flight encoder needs the
   *  react-server condition, so it runs in its own Node process). Prints "OK" or the encoder's errors. */
  async function encode(expr: string): Promise<string> {
    const { execFileSync } = await import('node:child_process');
    const script = `
      import { createRequire } from 'node:module';
      import * as mod from './lib/feed.ts';
      const feed = mod.feedItems ? mod : mod.default;
      const require = createRequire(import.meta.url);
      const { renderToReadableStream } = require('next/dist/compiled/react-server-dom-webpack/cjs/react-server-dom-webpack-server.edge.production.js');
      const errors = [];
      const model = ${expr};
      const text = await new Response(renderToReadableStream(model, {}, { onError: (e) => { errors.push(String(e).slice(0, 120)); } })).text();
      console.log(errors.length ? 'ERR ' + errors.join(' | ') : text.includes('noteSHelf') ? 'OK' : 'MISSING');`;
    return execFileSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', '--input-type=module', '-e', script], { cwd: process.cwd(), encoding: 'utf8' }).trim();
  }

  it('feed items cross from the server to a client component (React takes only plain objects)', async () => {
    const apps = JSON.stringify(APPS);
    expect(await encode(`{ feeds: { k: feed.feedItems(${apps}, 'apps') } }`)).toBe('OK');
    // The probe sees the problem a null-prototype item causes.
    expect(await encode(`{ feeds: { k: { items: [Object.assign(Object.create(null), { name: 'noteSHelf' })] } } }`)).toMatch(/^ERR .*Only plain objects/);
  }, 30000);
});
