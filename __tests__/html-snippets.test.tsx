// HTML snippets (lib/html-snippets.ts): markup only the publiSH owner writes, refused on save if anything is outside the
// allowlist and cleaned again every time a page is drawn; the HTML block section that shows one; the owner-only API.
// Made-up markup and sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = null;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('next/link', () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const { checkSnippetHtml, checkSnippet, sanitizeSnippet, sanitizeSnippetCached, snippetCache, snippetsForPage, saveSnippet, SNIPPET_TAGS, DROP_WHOLE, MAX_SNIPPETS } = await import('@/lib/html-snippets');
const { safeHref } = await import('@/lib/builder/rich-text');
const { snippetIdOk, snippetNamesOf, snippetsIn, snippetSlots } = await import('@/lib/snippet-id');
const { resolveShared } = await import('@/lib/builder/shared');
const { MAX_SNIPPET_USES } = await import('@/lib/builder/validate');
const { isPlatformOwnerSession } = await import('@/lib/auth/guards');
const { PLATFORM_OWNER_ID } = await import('@/lib/auth/handoff');
const api = await import('@/app/api/admin/html-snippets/route');
const { default: PageView } = await import('@/components/site-sections/render');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
const { validateDoc } = await import('@/lib/builder/validate');
const { sampleShopData } = await import('@/components/site-sections/sample-shop');
const { loadShopData } = await import('@/lib/site-pages');
const { setSiteKey } = await import('@/lib/site');

const OWNER = { user: { id: '0', email: 'owner@example.com', role: 'admin' } };
const SITE_ADMIN = { user: { id: '1', email: 'admin@example.com', role: 'admin' } };

function migrate() {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
}

beforeEach(() => {
  migrate();
  session = null;
  setSiteKey('4u3d');
});

// ── The cleaned markup, read back the way a browser would ────────────────────────────────────────────

const ATTRS = new Set(['class', 'title', 'aria-label', 'aria-hidden', 'tabindex', 'href', 'rel', 'src', 'alt', 'width', 'height', 'loading']);

/** Parses cleaned markup with a browser-like parser and lists everything outside the allowlist. */
function outsideAllowlist(html: string): string[] {
  const win = new Window();
  const doc = win.document;
  const box = doc.createElement('div');
  box.innerHTML = html;
  const bad: string[] = [];
  for (const el of Array.from(box.querySelectorAll('*'))) {
    const tag = el.tagName.toLowerCase();
    if (!SNIPPET_TAGS.includes(tag)) bad.push(`tag ${tag}`);
    for (const attr of Array.from(el.attributes)) {
      const a = { name: attr.name, value: attr.value ?? '' };
      if (!ATTRS.has(a.name)) bad.push(`attr ${tag} ${a.name}`);
      if (a.name === 'href' && (tag !== 'a' || safeHref(a.value) !== a.value || /^tel:/i.test(a.value))) bad.push(`href ${a.value}`);
      if (a.name === 'src' && (tag !== 'img' || !['/api/images/', '/templates/', '/brand/'].some((p) => new URL(a.value, 'https://x.invalid/').pathname.startsWith(p)) || !a.value.startsWith('/') || a.value.startsWith('//'))) bad.push(`src ${a.value}`);
      if (a.name === 'class' && !/^[A-Za-z0-9_ -]*$/.test(a.value)) bad.push(`class ${a.value}`);
    }
  }
  win.close();
  return bad;
}

/** OWASP's filter-evasion list (cheat sheet), mutation-XSS cases and this allowlist's own edges: each refused on save. */
const MUST_REFUSE = [
  '<script>alert(1)</script>',
  `<IMG SRC="javascript:alert('XSS');">`,
  `<IMG SRC=javascript:alert('XSS')>`,
  `<IMG SRC=JaVaScRiPt:alert('XSS')>`,
  '<IMG SRC=`javascript:alert("RSnake says, \'XSS\'")`>',
  '<a onmouseover="alert(document.cookie)">xxs link</a>',
  '<IMG """><SCRIPT>alert("XSS")</SCRIPT>"\\>',
  `<IMG SRC=# onmouseover="alert('xxs')">`,
  '<IMG SRC=/ onerror="alert(String.fromCharCode(88,83,83))"></img>',
  '<img src=x onerror="&#0000106&#0000097&#0000118&#0000097&#0000115&#0000099&#0000114&#0000105&#0000112&#0000116&#0000058&#0000097&#0000108&#0000101&#0000114&#0000116&#0000040&#0000039&#0000088&#0000083&#0000083&#0000039&#0000041">',
  '<IMG SRC=&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;&#97;&#108;&#101;&#114;&#116;&#40;&#39;&#88;&#83;&#83;&#39;&#41;>',
  '<IMG SRC=&#x6A&#x61&#x76&#x61&#x73&#x63&#x72&#x69&#x70&#x74&#x3A&#x61&#x6C&#x65&#x72&#x74&#x28&#x27&#x58&#x53&#x53&#x27&#x29>',
  `<IMG SRC="jav\tascript:alert('XSS');">`,
  `<IMG SRC="jav&#x09;ascript:alert('XSS');">`,
  `<IMG SRC="jav&#x0A;ascript:alert('XSS');">`,
  `<IMG SRC=" &#14;  javascript:alert('XSS');">`,
  '<SCRIPT/XSS SRC="http://xss.example/xss.js"></SCRIPT>',
  '<BODY onload!#$%&()*~+-_.,:;?@[/|\\]^`=alert("XSS")>',
  '<<SCRIPT>alert("XSS");//\\<</SCRIPT>',
  '<SCRIPT SRC=http://xss.example/xss.js?< B >',
  '</TITLE><SCRIPT>alert("XSS");</SCRIPT>',
  `<INPUT TYPE="IMAGE" SRC="javascript:alert('XSS');">`,
  `<BODY BACKGROUND="javascript:alert('XSS')">`,
  `<IMG DYNSRC="javascript:alert('XSS')">`,
  `<STYLE>li {list-style-image: url("javascript:alert('XSS')");}</STYLE><UL><LI>XSS</br>`,
  `<svg/onload=alert('XSS')>`,
  `<LINK REL="stylesheet" HREF="javascript:alert('XSS');">`,
  `<META HTTP-EQUIV="refresh" CONTENT="0;url=javascript:alert('XSS');">`,
  `<IFRAME SRC="javascript:alert('XSS');"></IFRAME>`,
  `<TABLE BACKGROUND="javascript:alert('XSS')">`,
  `<DIV STYLE="background-image: url(javascript:alert('XSS'))">`,
  `<DIV STYLE="width: expression(alert('XSS'));">`,
  `<BASE HREF="javascript:alert('XSS');//">`,
  '<OBJECT TYPE="text/x-scriptlet" DATA="http://xss.example/scriptlet.html"></OBJECT>',
  '<EMBED SRC="data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+" type="image/svg+xml" AllowScriptAccess="always"></EMBED>',
  '<a href="//evil.example/">x</a>',
  '<a href="/\\evil.example/">x</a>',
  '<a href="http://plain.example/">x</a>',
  '<a href="data:text/html,<script>alert(1)</script>">x</a>',
  '<a href="vbscript:msgbox(1)">x</a>',
  '<a href="&#x6A;avascript:alert(1)">x</a>',
  '<a href="javascript&colon;alert(1)">x</a>',
  '<a href=" javascript:alert(1)">x</a>',
  '<a href="java\u0000script:alert(1)">x</a>',
  '<a href="https://ok.example/" target="_blank">x</a>',
  '<a href="tel:+15555550100">call</a>',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
  '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>',
  '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>">',
  '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">',
  '<template><img src=x onerror=alert(1)></template>',
  '<textarea><img src=x onerror=alert(1)></textarea>',
  '<xmp><img src=x onerror=alert(1)></xmp>',
  '<select><style><img src=x onerror=alert(1)></style></select>',
  '<div id="x" name="y">clobber</div>',
  '<img srcset="https://evil.example/x.png 1x" src="/api/images/a.webp">',
  '<a href="/ok" data-x="1">x</a>',
  '<!--<img src=x onerror=alert(1)>-->',
  '<![CDATA[<img src=x onerror=alert(1)>]]>',
  '<?xml version="1.0"?><p>x</p>',
  '<img src="/api/images/a.webp?x=1">',
  '<img src="/api/images/%2e%2e/admin">',
  '<img src="/templates/../api/admin">',
  '<img src="/api/images/a.webp#x">',
  '<img src="/api/fonts/a.woff2">',
  '<img src="/api/images/../fonts/a.woff2">',
  '<img src="https://evil.example/a.png">',
  '<img src="//evil.example/a.png">',
  '<img src="data:image/png;base64,iVBORw0KGgo=">',
  '<a href="https://ok.example" style="position:fixed;inset:0">x</a>',
  '<div class="ok bad!">x</div>',
  `<div class="${Array.from({ length: 13 }, (_, i) => `c${i}`).join(' ')}">x</div>`,
  '<div tabindex="5">x</div>',
  '<div aria-hidden="maybe">x</div>',
  '<img src="/api/images/a.webp" width="100%">',
  '<p onclick="x()">x</p>',
  '<foo>unknown</foo>',
  '<h1>a second page title</h1>',
  '<details open ontoggle=alert(1)><summary>x</summary></details>',
  '<video><source onerror="alert(1)"></video>',
  '<button formaction="javascript:alert(1)">x</button>',
  '<isindex type=image src=1 onerror=alert(1)>',
  '<marquee onstart=alert(1)>x</marquee>',
  '<a href="https://ok.example/" rel="opener">x</a>',
  `<span title="${'x'.repeat(201)}">long</span>`,
];

/** Markup the allowlist is for, kept exactly (bar a rel on links). */
const MOCKUP = [
  '<figure class="print p1"><a class="card-link" href="https://app.example/" tabindex="-1" aria-hidden="true" title="Open the app"></a>',
  '<img src="/api/images/app-shot.webp" width="1280" height="800" alt="The app drawing a chart." loading="lazy" /><figcaption>The app</figcaption></figure>',
  '<div class="phone"><span class="bar"></span><p class="screen">Score <b>9</b>/<i>10</i></p><ul><li>One</li><li>Two</li></ul></div>',
  '<p>Write to <a href="mailto:hello@example.com">hello@example.com</a> or see <a href="/about">about</a> and <a href="#apps">the apps</a>.</p>',
  '<img src="/templates/sample.webp" alt="" /><img src="/brand/mark.png" alt="mark" />',
].join('');

describe('on save (layer 1)', () => {
  it.each(MUST_REFUSE.map((h) => [h]))('refuses %s', (h) => {
    const v = checkSnippetHtml(h);
    expect(v.ok).toBe(false);
  });

  it('names the first thing it refuses, and counts the rest', () => {
    expect(checkSnippetHtml('<div style="x" id="y">a</div>')).toEqual({ ok: false, error: '<div> can’t have style=. (And 1 more.)' });
    expect(checkSnippetHtml('<svg><a href="/x">a</a></svg>')).toMatchObject({ ok: false, error: expect.stringMatching(/^<svg> isn’t allowed\./) });
  });

  it('keeps markup made only of what is allowed, links given rel', () => {
    const v = checkSnippetHtml(MOCKUP);
    expect(v.ok).toBe(true);
    const value = (v as { value: string }).value;
    expect(value).toBe(sanitizeSnippet(MOCKUP));
    expect(value.replaceAll(' rel="noopener noreferrer"', '').replaceAll(' />', '>')).toBe(MOCKUP.replaceAll(' />', '>'));
    expect(value.match(/rel="noopener noreferrer"/g)).toHaveLength(4);
  });

  it('saves again unchanged what it saved (the editor shows the stored markup, links with their rel)', () => {
    const once = checkSnippetHtml(MOCKUP);
    const twice = checkSnippetHtml((once as { value: string }).value);
    expect(twice).toEqual(once);
    expect(checkSnippetHtml('<a href="/x" rel="nofollow">x</a>')).toEqual({ ok: true, value: '<a href="/x" rel="noopener noreferrer">x</a>' });
    expect(checkSnippetHtml('<a rel="noopener">x</a>')).toEqual({ ok: true, value: '<a>x</a>' });
  });

  it('refuses what is not text, and too much of it', () => {
    expect(checkSnippetHtml(null).ok).toBe(false);
    expect(checkSnippetHtml({ toString: () => '<p>x</p>' }).ok).toBe(false);
    expect(checkSnippetHtml('<p>' + 'x'.repeat(20_000) + '</p>').ok).toBe(false);
  });
});

describe('on every page (layer 2, alone)', () => {
  // Every corpus entry, as if it had reached the table some other way (a restore, an old row): cleaned at render.
  it.each(MUST_REFUSE.map((h) => [h]))('leaves only the allowlist of %s', (h) => {
    const out = sanitizeSnippet(h);
    expect(outsideAllowlist(out)).toEqual([]);
    expect(sanitizeSnippet(out)).toBe(out);
    expect(out).not.toMatch(/javascript|vbscript|onerror|onload|onclick|onmouseover|<script|<style|<svg|<math/i);
  });

  it('drops each parser-changing container with everything inside it, never unwrapping a link out of it', () => {
    // Void tags have no inside (in a browser too: what follows one is outside it), so they are only dropped.
    const VOID = new Set(['frame', 'embed', 'input', 'base', 'meta', 'link', 'col', 'source', 'track', 'area']);
    for (const tag of DROP_WHOLE) {
      const out = sanitizeSnippet(`<p>before</p><${tag} title="t"><a href="/inside">inside</a><b>inside</b></${tag}><p>after</p>`);
      expect(out, tag).not.toContain(`<${tag}`);
      expect(out, tag).toContain('<p>before</p>');
      if (VOID.has(tag)) expect(out, tag).toBe('<p>before</p><a href="/inside" rel="noopener noreferrer">inside</a><b>inside</b><p>after</p>');
      else expect(out, tag).not.toContain('inside');
    }
    expect([...VOID].filter((t) => !DROP_WHOLE.includes(t))).toEqual([]);
    // A tag outside the allowlist but harmless to parse loses only itself.
    expect(sanitizeSnippet('<foo><a href="/ok">kept</a></foo>')).toBe('<a href="/ok" rel="noopener noreferrer">kept</a>');
  });

  it('keeps text at the top level and around dropped parts', () => {
    expect(sanitizeSnippet('hello <b>x</b> world')).toBe('hello <b>x</b> world');
    expect(sanitizeSnippet('<svg><style><img src=x onerror=1></style></svg>tail')).toBe('tail');
  });

  it('drops what is not text, and too much of it', () => {
    expect(sanitizeSnippet(undefined)).toBe('');
    expect(sanitizeSnippet(42)).toBe('');
    expect(sanitizeSnippet('<p>' + 'x'.repeat(20_000) + '</p>')).toBe('');
  });

  it('escapes text, so nothing in it becomes markup', () => {
    expect(sanitizeSnippet('<p>a &lt;img src=x onerror=alert(1)&gt; b</p>')).toBe('<p>a &lt;img src=x onerror=alert(1)&gt; b</p>');
    expect(sanitizeSnippet('<p title="&quot;><img src=x onerror=1>">x</p>')).toBe('<p title="&quot;&gt;&lt;img src=x onerror=1&gt;">x</p>');
  });
});

describe('short names', () => {
  it('are lower-case letters, digits and hyphens, starting with a letter, never an Object property', () => {
    for (const ok of ['app-mockup', 'a', 'x1', 'a'.repeat(40)]) expect(snippetIdOk(ok), ok).toBe(true);
    for (const bad of ['', '1a', '-a', 'A', 'a_b', 'a b', 'a'.repeat(41), '__proto__', 'constructor', 'prototype', null, 3]) expect(snippetIdOk(bad), String(bad)).toBe(false);
  });

  it('checkSnippet reads only the body’s own keys', () => {
    // Only the id is inherited; name and html are the body's own, so the id alone decides.
    const inherited = Object.assign(Object.create({ id: 'sneaky' }) as object, { name: '', html: '<p>x</p>' });
    expect(checkSnippet(inherited).ok).toBe(false);
    expect(checkSnippet({ id: 'ok', name: 'Ok', html: '<p>x</p>' })).toEqual({ ok: true, value: { id: 'ok', name: 'Ok', html: '<p>x</p>' } });
    expect(checkSnippet({ id: 'ok', name: 'x'.repeat(81), html: '' }).ok).toBe(false);
    expect(checkSnippet(['ok']).ok).toBe(false);
  });
});

// ── Who may write them ────────────────────────────────────────────────────────────────────────────────

const req = (method: string, body?: unknown, origin = 'http://localhost', query = '') =>
  new Request(`http://localhost/api/admin/html-snippets${query}`, { method, headers: { 'Content-Type': 'application/json', origin }, body: body === undefined ? undefined : JSON.stringify(body) });

describe('the owner-only API', () => {
  it('is the platform owner’s session only: id exactly "0" with the admin role', () => {
    expect(String(PLATFORM_OWNER_ID)).toBe('0');
    expect(isPlatformOwnerSession(OWNER as never)).toBe(true);
    for (const s of [null, undefined, SITE_ADMIN, { user: { id: '', role: 'admin' } }, { user: { id: ' ', role: 'admin' } }, { user: { id: '0x0', role: 'admin' } }, { user: { id: '00', role: 'admin' } }, { user: { id: 0, role: 'admin' } }, { user: { id: '0', role: 'customer' } }, { user: { id: '0' } }]) {
      expect(isPlatformOwnerSession(s as never), JSON.stringify(s)).toBe(false);
    }
  });

  it('refuses a site’s own admin (403), anyone else (401) and another site’s page (403)', async () => {
    const put = () => api.PUT(req('PUT', { id: 'a', name: '', html: '<p>x</p>' }));
    session = null;
    expect((await put()).status).toBe(401);
    expect((await api.GET()).status).toBe(401);
    session = { user: { id: '0', role: 'customer' } };
    expect((await put()).status).toBe(401);
    session = SITE_ADMIN;
    expect((await put()).status).toBe(403);
    expect((await api.GET()).status).toBe(403);
    expect((await api.DELETE(req('DELETE', undefined, 'http://localhost', '?id=a'))).status).toBe(403);
    session = { user: { id: '', role: 'admin' } };
    expect((await put()).status).toBe(403);
    session = OWNER;
    expect((await api.PUT(req('PUT', { id: 'a', name: '', html: '<p>x</p>' }, 'https://evil.example'))).status).toBe(403);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM html_snippets').all()[0]).toEqual({ n: 0 });
  });

  it('says the table is missing (503), not a server error, on a database before migration 0090', async () => {
    session = OWNER;
    sqlite.exec('DROP TABLE html_snippets');
    expect((await api.PUT(req('PUT', { id: 'a', name: '', html: '<p>x</p>' }))).status).toBe(503);
    expect((await api.GET()).status).toBe(503);
    expect((await api.DELETE(req('DELETE', undefined, 'http://localhost', '?id=a'))).status).toBe(503);
  });

  it('lets the owner save, list and remove, refusing bad markup with its reason', async () => {
    session = OWNER;
    const bad = await api.PUT(req('PUT', { id: 'mock', name: 'Mockup', html: '<p onclick="x()">x</p>' }));
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe('<p> can’t have onclick=.');
    const good = await api.PUT(req('PUT', { id: 'mock', name: ' Mockup ', html: '<a href="/x">x</a>' }));
    expect(good.status).toBe(200);
    expect(((await good.json()) as { data: unknown }).data).toEqual({ snippet: { id: 'mock', name: 'Mockup', html: '<a href="/x" rel="noopener noreferrer">x</a>' } });
    const list = (await (await api.GET()).json()) as { data: { snippets: { id: string; html: string }[] } };
    expect(list.data.snippets.map((s) => [s.id, s.html])).toEqual([['mock', '<a href="/x" rel="noopener noreferrer">x</a>']]);
    expect((await api.DELETE(req('DELETE', undefined, 'http://localhost', '?id=mock'))).status).toBe(200);
    expect((await api.DELETE(req('DELETE', undefined, 'http://localhost', '?id=__proto__'))).status).toBe(400);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM html_snippets').all()[0]).toEqual({ n: 0 });
  });

  it('keeps at most MAX_SNIPPETS, but an existing one can always be changed', async () => {
    const db = d1(sqlite);
    for (let i = 0; i < MAX_SNIPPETS; i++) expect(await saveSnippet(db, { id: `s${i}`, name: '', html: '' })).toBe(true);
    expect(await saveSnippet(db, { id: 'one-more', name: '', html: '' })).toBe(false);
    expect(await saveSnippet(db, { id: 's0', name: 'changed', html: '<p>x</p>' })).toBe(true);
  });
});

// ── On the page ───────────────────────────────────────────────────────────────────────────────────────

const page = (snippet: string) => {
  const sec = newSection(SECTION_DEFS.htmlBlock);
  sec.content = { ...sec.content, snippet } as typeof sec.content;
  return { version: 1, sections: [sec] };
};
const draw = (snippet: string, snippets: Record<string, string> | undefined, editing = false) =>
  renderToStaticMarkup(<PageView doc={page(snippet) as never} shop={{ ...sampleShopData('shop', 'T'), snippets }} title="T" editing={editing} />);

describe('the HTML block', () => {
  it('shows the named snippet as given (already cleaned on the server), with a hook for custom CSS', () => {
    const out = draw('mock', { mock: '<p class="x">Hi</p>' });
    expect(out).toContain('data-section="htmlBlock"');
    expect(out).toContain('<div data-part="html"><p class="x">Hi</p></div>');
  });

  it('shows nothing to visitors for a missing snippet, and says why in the editor', () => {
    expect(draw('gone', { mock: '<p>Hi</p>' })).not.toContain('data-section');
    expect(draw('gone', undefined)).not.toContain('data-section');
    expect(draw('gone', {}, true)).toContain('No snippet called “gone” is loaded.');
    expect(draw('', {}, true)).toContain('Name a snippet in the panel on the right.');
  });

  it('reads the snippets by own key only', () => {
    for (const id of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) expect(draw(id, {}), id).not.toContain('data-part="html"');
    // A string reached only through the prototype is not the site's snippet.
    const polluted = Object.create({ mock: '<p>from the prototype</p>' }) as Record<string, string>;
    expect(draw('mock', polluted)).not.toContain('from the prototype');
  });

  it('checks the name on save', () => {
    expect(validateDoc(page('app-mockup') as never, SECTION_DEFS, { strict: true }).ok).toBe(true);
    expect(validateDoc(page('Bad Name') as never, SECTION_DEFS, { strict: true })).toMatchObject({ ok: false, error: expect.stringMatching(/short name/) });
    expect(validateDoc(page('constructor') as never, SECTION_DEFS, { strict: true }).ok).toBe(false);
    // Required when publishing, fine in a draft.
    expect(validateDoc(page('') as never, SECTION_DEFS, { strict: true }).ok).toBe(false);
    expect(validateDoc(page('') as never, SECTION_DEFS, { strict: false }).ok).toBe(true);
    // At most 10 on a page (each is read and cleaned for the view).
    const many = (n: number) => ({ version: 1, sections: Array.from({ length: n }, (_, i) => ({ ...page('a').sections[0], id: `b${i}` })) });
    expect(validateDoc(many(10) as never, SECTION_DEFS, { strict: true }).ok).toBe(true);
    expect(validateDoc(many(11) as never, SECTION_DEFS, { strict: true })).toMatchObject({ ok: false, error: 'A page can have only 10 html block sections.' });
  });
});

// ── In Numbered list cards ────────────────────────────────────────────────────────────────────────────

const cardItem = (name: string, extra: Record<string, unknown> = {}) => ({ name, link: { label: '', href: '' }, text: `${name} does one thing.`, small: '', group: '', primary: { label: '', href: '' }, secondary: { label: '', href: '' }, image: '/api/images/products/demo/1-shot.webp', imageAlt: 'A shot', stamp: 'Live', caption: 'a note', snippet: '', ...extra });
const numbered = (items: Record<string, unknown>[], look = 'cards', id = 'n1') => {
  const sec = newSection(SECTION_DEFS.numberedList);
  sec.id = id;
  sec.content = { ...sec.content, look, items } as typeof sec.content;
  return sec;
};
const drawList = (items: Record<string, unknown>[], snippets: Record<string, string> | undefined, look = 'cards') =>
  renderToStaticMarkup(<PageView doc={{ version: 1, sections: [numbered(items, look)] } as never} shop={{ ...sampleShopData('shop', 'T'), snippets }} title="T" />);

describe('snippets in Numbered list cards', () => {
  it('show the cleaned piece in place of the picture, keeping the stamp and the note', () => {
    const out = drawList([cardItem('alpha', { snippet: 'mock' })], { mock: '<div class="spec">Chapter 1</div>' });
    expect(out).toContain('<div data-part="num-snippet"><div class="spec">Chapter 1</div></div>');
    expect(out).not.toContain('1-shot');
    expect(out).toContain('data-part="stamp">Live</span>');
    expect(out).toContain('data-part="num-caption">a note</span>');
  });

  it('fall back to the picture when the page has no such snippet, reading by own key only', () => {
    for (const id of ['gone', 'constructor', 'toString']) {
      const out = drawList([cardItem('alpha', { snippet: id })], { mock: '<p>x</p>' });
      expect(out, id).not.toContain('num-snippet');
      expect(out, id).toContain('1-shot');
    }
    const polluted = Object.create({ mock: '<p>from the prototype</p>' }) as Record<string, string>;
    expect(drawList([cardItem('alpha', { snippet: 'mock' })], polluted)).not.toContain('from the prototype');
  });

  it('are not shown in rows (rows have no pictures)', () => {
    const out = drawList([cardItem('alpha', { snippet: 'mock' })], { mock: '<p>PIECE</p>' }, 'rows');
    expect(out).not.toContain('PIECE');
  });

  it('are named only by valid short names, from cards, and only from the item’s own keys', () => {
    expect(snippetsIn('numberedList', { look: 'cards', items: [{ snippet: 'a' }, { snippet: ' b ' }, { snippet: 'Bad' }, { snippet: 'constructor' }, {}, null, Object.create({ snippet: 'inherited' })] })).toEqual(['a', 'b']);
    expect(snippetsIn('numberedList', { look: 'rows', items: [{ snippet: 'a' }] })).toEqual([]);
    expect(snippetsIn('htmlBlock', { snippet: 'z' })).toEqual(['z']);
    expect(snippetsIn('text', { snippet: 'z' })).toEqual([]);
  });

  it('are read with the page’s HTML blocks, each once, hidden sections left out', () => {
    const doc = {
      version: 1,
      sections: [
        { ...page('a').sections[0], id: 'b1' },
        numbered([cardItem('x', { snippet: 'a' }), cardItem('y', { snippet: 'c' })], 'cards', 'n1'),
        { ...numbered([cardItem('z', { snippet: 'hidden-one' })], 'cards', 'n2'), hidden: true },
      ],
    };
    expect(snippetNamesOf(doc as never)).toEqual(['a', 'c']);
  });

  it('share one budget with HTML blocks, spent where the page is drawn: the first MAX_SNIPPET_USES in page order', () => {
    expect(MAX_SNIPPET_USES).toBe(24);
    const items = (n: number, p = 's') => Array.from({ length: n }, (_, i) => cardItem(`i${i}`, { snippet: `${p}${i}` }));
    const blocks = (n: number) => Array.from({ length: n }, (_, i) => ({ ...page(`b${i}`).sections[0], id: `blk${i}` }));
    const all = (doc: unknown) => {
      const names = new Set(snippetNamesOf(doc as never));
      return Object.fromEntries([...names].map((n) => [n, `<p>PIECE-${n}</p>`]));
    };
    const draw = (doc: { sections: unknown[] }, snippets = all(doc)) => renderToStaticMarkup(<PageView doc={doc as never} shop={{ ...sampleShopData('shop', 'T'), snippets }} title="T" />);
    const pieces = (html: string) => (html.match(/PIECE-/g) ?? []).length;
    // 5 blocks and 20 cards: the 25th place (the last card) shows its picture instead.
    const over = { version: 1, sections: [...blocks(5), numbered(items(20))] };
    const out = draw(over, { ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`b${i}`, `<p>PIECE-b${i}</p>`])), ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`s${i}`, `<p>PIECE-s${i}</p>`])) });
    expect(pieces(out)).toBe(24);
    expect(out).not.toContain('PIECE-s19');
    expect(out).toContain('PIECE-s18');
    // Saving such a page is fine: nothing at save time can be trapped over the budget.
    expect(validateDoc(over as never, SECTION_DEFS, { strict: true, isImageUrl: () => true }).ok).toBe(true);
    // Hidden sections and rows don't spend it.
    const hidden = { version: 1, sections: [{ ...numbered(items(5, 't'), 'cards', 'n9'), hidden: true }, ...blocks(4), numbered(items(20))] };
    expect(snippetSlots(hidden as never).size).toBe(24);
    expect([...snippetSlots(hidden as never).values()].some((n) => n.startsWith('t'))).toBe(false);
    const rows = { version: 1, sections: [numbered(items(10, 'r'), 'rows', 'n3'), ...blocks(4), numbered(items(20))] };
    expect([...snippetSlots(rows as never).values()].some((n) => n.startsWith('r'))).toBe(false);
    // The same snippet many times still counts each time it shows.
    const same = { version: 1, sections: [numbered(Array.from({ length: 30 }, (_, i) => cardItem(`x${i}`, { snippet: 'one' })))] };
    expect(pieces(draw(same, { one: '<p>PIECE-one</p>' }))).toBe(24);
    // And the loader never reads more than the budget.
    const many = { version: 1, sections: [numbered(items(30))] };
    expect(snippetNamesOf(many as never)).toHaveLength(24);
  });

  it('count shared sections too, as the page is drawn (40 shared lists of 24 cards show 24 snippets, not 960)', () => {
    const body = { content: { ...numbered(Array.from({ length: 24 }, (_, i) => cardItem(`c${i}`, { snippet: i % 2 ? 'a1' : 'a0' }))).content }, layout: {} };
    const placed = { version: 1, sections: Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, type: 'numberedList', shared: `sh-abcdef${String(i).padStart(6, '0')}`, content: {}, layout: {} })) };
    expect(validateDoc(placed as never, SECTION_DEFS, { strict: false, isImageUrl: () => true }).ok).toBe(true);
    const doc = resolveShared(placed as never, Object.fromEntries(placed.sections.map((s) => [s.shared, { type: 'numberedList', body: body as never }])));
    const out = renderToStaticMarkup(<PageView doc={doc} shop={{ ...sampleShopData('shop', 'T'), snippets: { a0: '<p>PIECE</p>', a1: '<p>PIECE</p>' } }} title="T" />);
    expect((out.match(/PIECE/g) ?? []).length).toBe(24);
    // Unlinked into the page's own sections, it still saves (there is no save-time trap) and still shows 24.
    // (Three of them: 40 lists of 24 cards are more than a page may hold as its own words.)
    const own = { version: 1, sections: doc.sections.slice(0, 3).map((s) => ({ id: s.id, type: s.type, content: s.content, layout: s.layout })) };
    expect(validateDoc(own as never, SECTION_DEFS, { strict: false, isImageUrl: () => true }).ok).toBe(true);
    expect(snippetSlots(own as never).size).toBe(24);
  });

  it('say in the editor why an HTML block past the budget shows nothing', () => {
    const blocks = Array.from({ length: 10 }, (_, i) => ({ ...page('b').sections[0], id: `blk${i}` }));
    const doc = { version: 1, sections: [numbered(Array.from({ length: 20 }, (_, i) => cardItem(`c${i}`, { snippet: 'b' }))), ...blocks] };
    const shop = { ...sampleShopData('shop', 'T'), snippets: { b: '<p>PIECE</p>' } };
    const editing = renderToStaticMarkup(<PageView doc={doc as never} shop={shop} title="T" editing />);
    expect(editing).toContain('This page already shows 24 HTML snippets, so this one shows nothing.');
    const live = renderToStaticMarkup(<PageView doc={doc as never} shop={shop} title="T" />);
    expect((live.match(/PIECE/g) ?? []).length).toBe(24);
    expect(live).not.toContain('already shows');
  });

  it('checks each item’s short name on save', () => {
    const doc = (snippet: string) => ({ version: 1, sections: [numbered([cardItem('x', { snippet })])] });
    expect(validateDoc(doc('app-mockup') as never, SECTION_DEFS, { strict: true, isImageUrl: () => true }).ok).toBe(true);
    expect(validateDoc(doc('') as never, SECTION_DEFS, { strict: true, isImageUrl: () => true }).ok).toBe(true);
    expect(validateDoc(doc('Bad Name') as never, SECTION_DEFS, { strict: true, isImageUrl: () => true })).toMatchObject({ ok: false, error: expect.stringMatching(/Item 1: a snippet’s short name/) });
    expect(validateDoc(doc('constructor') as never, SECTION_DEFS, { strict: true, isImageUrl: () => true }).ok).toBe(false);
  });

  it('load for a page with Numbered list cards, and not at all for one naming none', async () => {
    sqlite.prepare('INSERT INTO html_snippets (id, name, html) VALUES (?, ?, ?)').run('a', '', '<p onclick="x()">a</p>');
    const withCards = { version: 1, sections: [numbered([cardItem('x', { snippet: 'a' })])] };
    expect((await loadShopData(d1(sqlite), new Set(['numberedList']), withCards as never)).snippets).toEqual({ a: '<p>a</p>' });
    const noneNamed = { version: 1, sections: [numbered([cardItem('x')])] };
    expect((await loadShopData(d1(sqlite), new Set(['numberedList']), noneNamed as never)).snippets).toEqual({});
  });
});

describe('loading snippets for a page', () => {
  it('cleans each stored snippet again, as a plain object (it crosses to the editor as a prop)', async () => {
    // Rows written straight to the table: layer 2 must stand alone.
    sqlite.prepare('INSERT INTO html_snippets (id, name, html) VALUES (?, ?, ?)').run('mock', '', '<p onclick="x()">Hi</p><script>alert(1)</script><svg><a href="/x">in</a></svg>');
    sqlite.prepare('INSERT INTO html_snippets (id, name, html) VALUES (?, ?, ?)').run('constructor', '', '<p>skipped</p>');
    sqlite.prepare('INSERT INTO html_snippets (id, name, html) VALUES (?, ?, ?)').run('Bad Id', '', '<p>skipped</p>');
    const got = await snippetsForPage(d1(sqlite));
    expect(Object.getPrototypeOf(got)).toBe(Object.prototype);
    expect(got).toEqual({ mock: '<p>Hi</p>' });
  });

  it('remembers cleaned markup by the markup itself, at most snippetCache.max, least recently used dropped', async () => {
    snippetCache.clear();
    sqlite.prepare('INSERT INTO html_snippets (id, name, html) VALUES (?, ?, ?)').run('mock', '', '<p onclick="x()">one</p>');
    const before = snippetCache.cleanings();
    expect(await snippetsForPage(d1(sqlite), ['mock'])).toEqual({ mock: '<p>one</p>' });
    expect(snippetCache.size()).toBe(1);
    expect(await snippetsForPage(d1(sqlite), ['mock'])).toEqual({ mock: '<p>one</p>' });
    expect(snippetCache.size()).toBe(1);
    // The second view didn't clean it again.
    expect(snippetCache.cleanings() - before).toBe(1);
    // A change in the same second shows at once: the key is the markup, not the time.
    sqlite.prepare('UPDATE html_snippets SET html = ? WHERE id = ?').run('<p>two</p><script>x</script>', 'mock');
    expect(await snippetsForPage(d1(sqlite), ['mock'])).toEqual({ mock: '<p>two</p>' });
    // Bounded: the least recently used goes first.
    snippetCache.clear();
    sanitizeSnippetCached('<p>first</p>');
    for (let i = 0; i < snippetCache.max - 1; i++) sanitizeSnippetCached(`<p>${i}</p>`);
    sanitizeSnippetCached('<p>first</p>');
    sanitizeSnippetCached('<p>one more</p>');
    expect(snippetCache.size()).toBe(snippetCache.max);
    // "first" was used again before "one more" came, so "0" (the oldest unused) went instead.
    expect(snippetCache.has('<p>first</p>')).toBe(true);
    expect(snippetCache.has('<p>0</p>')).toBe(false);
    expect(snippetCache.has('<p>one more</p>')).toBe(true);
    // Never more than the cap of markup, and nothing too long is kept.
    snippetCache.clear();
    expect(sanitizeSnippetCached('<p>' + 'x'.repeat(20_000) + '</p>')).toBe('');
    expect(sanitizeSnippetCached(7)).toBe('');
    expect(snippetCache.size()).toBe(0);
    // The cache holds what layer 2 returns: a dirty markup is cleaned on its first view, too.
    expect(sanitizeSnippetCached('<svg><a href="/x">in</a></svg><p>ok</p>')).toBe('<p>ok</p>');
  });

  it('is empty, never an error, on a database without the table (before migration 0090)', async () => {
    sqlite.exec('DROP TABLE html_snippets');
    expect(await snippetsForPage(d1(sqlite))).toEqual({});
  });

  it('reads only the snippets a page’s shown blocks name', async () => {
    for (const id of ['a', 'b', 'c']) sqlite.prepare('INSERT INTO html_snippets (id, name, html) VALUES (?, ?, ?)').run(id, '', `<p>${id}</p>`);
    expect(await snippetsForPage(d1(sqlite), ['a', 'c', 'Bad Id', 'missing'])).toEqual({ a: '<p>a</p>', c: '<p>c</p>' });
    expect(await snippetsForPage(d1(sqlite), [])).toEqual({});
    expect(await snippetsForPage(d1(sqlite), ['Bad Id'])).toEqual({});
    expect(Object.keys(await snippetsForPage(d1(sqlite)))).toEqual(['a', 'b', 'c']);
    const doc = { version: 1, sections: [...page('a').sections, { ...page('b').sections[0], id: 'x2', hidden: true }, { ...page('a').sections[0], id: 'x3' }] };
    expect(snippetNamesOf(doc)).toEqual(['a']);
    expect((await loadShopData(d1(sqlite), new Set(['htmlBlock']), doc as never)).snippets).toEqual({ a: '<p>a</p>' });
    // The editor (no page given) reads them all, so a block added to a draft finds its snippet.
    expect(Object.keys((await loadShopData(d1(sqlite))).snippets ?? {})).toEqual(['a', 'b', 'c']);
  });

  it('is loaded only for pages with an HTML block', async () => {
    sqlite.prepare('INSERT INTO html_snippets (id, name, html) VALUES (?, ?, ?)').run('mock', '', '<p>Hi</p>');
    expect((await loadShopData(d1(sqlite), new Set(['htmlBlock']))).snippets).toEqual({ mock: '<p>Hi</p>' });
    expect((await loadShopData(d1(sqlite), new Set(['text']))).snippets).toBeUndefined();
  });
});

describe('the sanitizer stays on the server', () => {
  // Walks the imports (not `import type`) from every file the browser loads and from the section renderer.
  const root = process.cwd();
  const resolve = (from: string, spec: string): string | null => {
    const base = spec.startsWith('@/') ? path.join(root, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null;
    if (!base) return null;
    for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
      try {
        if (readdirSync(path.dirname(base + ext)).includes(path.basename(base + ext)) && /\.tsx?$/.test(base + ext)) return base + ext;
      } catch {
        // not there
      }
    }
    return null;
  };
  const reach = (start: string): { files: Set<string>; packages: Set<string> } => {
    const files = new Set<string>();
    const packages = new Set<string>();
    const todo = [start];
    while (todo.length) {
      const f = todo.pop()!;
      if (files.has(f)) continue;
      files.add(f);
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^'"]*?from\s+['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gm)) {
        const spec = m[1] ?? m[2];
        const next = resolve(f, spec);
        if (next) todo.push(next);
        else if (!spec.startsWith('.') && !spec.startsWith('@/')) packages.add(spec);
      }
    }
    return { files, packages };
  };
  const clientFiles = (dir: string): string[] =>
    readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile() && /\.tsx?$/.test(d.name))
      .map((d) => path.join(d.parentPath, d.name))
      .filter((f) => /^['"]use client['"]/.test(readFileSync(f, 'utf8').trimStart()));

  it('no browser file and not the renderer reach lib/html-snippets.ts or sanitize-html', () => {
    const starts = [...clientFiles('components'), ...clientFiles('app'), path.join(root, 'components/site-sections/render.tsx'), path.join(root, 'components/site-sections/defs.ts')];
    expect(starts.length).toBeGreaterThan(20);
    for (const s of starts) {
      const { files, packages } = reach(s);
      expect([...files].filter((f) => f.endsWith('lib/html-snippets.ts')), s).toEqual([]);
      expect(packages.has('sanitize-html'), s).toBe(false);
    }
  });

  it('the walk does find it from the server side', () => {
    const { files, packages } = reach(path.join(root, 'lib/site-pages.ts'));
    expect([...files].some((f) => f.endsWith('lib/html-snippets.ts'))).toBe(true);
    expect(packages.has('sanitize-html')).toBe(true);
  });
});
