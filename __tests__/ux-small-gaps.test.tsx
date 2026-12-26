// Small UX gaps from the blind-judge round of 2026-12-20 (docs/ux-council.md): one filled button on the Templates page,
// plain section names and labelled icons in the page editor, shorter owner-board cards on phones.
// Source-level and renderToStaticMarkup checks: jsdom cannot start in this repo.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const read = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe('1. Templates: no filled button on any card', () => {
  const templates = ['kiln', 'florist', 'bakery', 'gignight'].map((key) => ({ key, label: key, sample: key, description: 'd', category: 'x' }));

  it('outlines View live and Start with this one on every card, keeping their words and targets', async () => {
    const { default: TemplatesGrid } = await import('@/components/showcase/TemplatesGrid');
    const html = renderToStaticMarkup(<TemplatesGrid art={false} categories={[{ key: 'x', label: 'X' }]} templates={templates} />);
    // A filled .btn has no btn-outline: none on the grid, so the header's Start your site is the page's one filled button.
    expect(count(html, /class="btn"/g)).toBe(0);
    expect(count(html, /<a href="\/demo\/[a-z]+\/view" class="btn btn-outline">View live<\/a>/g)).toBe(templates.length);
    expect(count(html, /<a href="\/start\?template=[a-z]+" class="btn btn-outline">Start with this one<\/a>/g)).toBe(templates.length);
  });

  it('does the same for the art studies tab', async () => {
    const { default: TemplatesGrid } = await import('@/components/showcase/TemplatesGrid');
    const html = renderToStaticMarkup(<TemplatesGrid art categories={[{ key: 'x', label: 'X' }]} templates={templates} />);
    expect(count(html, /class="btn"/g)).toBe(0);
    expect(count(html, /<a href="\/demo\/[a-z]+\/view\?art=1" class="btn btn-outline">Open study<\/a>/g)).toBe(templates.length);
    expect(count(html, /<a href="\/demo\/[a-z]+\/edit\?art=1" class="btn btn-outline">Try in editor<\/a>/g)).toBe(templates.length);
  });

  it('keeps the card buttons a 44px touch target', () => {
    expect(read('components/showcase/PublishParts.module.css')).toMatch(/\.links :global\(\.btn\) \{ min-height: 44px;/);
  });
});

describe('3. Owner board on a phone: one open message, the lead card\'s', async () => {
  const { OwnerSites } = await import('@/components/owner/OwnerAdmin');
  const { MESSAGE_FOLD, PHONE_SHUT, fitMessages } = await import('@/components/owner/BoardKeys');
  const { stageOf } = await import('@/lib/trials');
  type TrialCard = import('@/components/owner/OwnerAdmin').TrialCard;
  type HostedSite = import('@/lib/trials').HostedSite;
  const NOW = new Date('2026-12-18T12:00:00Z');
  const ledger = (key: string, o: Partial<HostedSite> = {}): HostedSite => ({
    key, client: `Client ${key}`, editorEmail: '', status: 'preview', trialStartedAt: null, trialEndsAt: null, plan: '', setupPaid: false, notes: '',
    stripeCustomerId: '', stripeSubscriptionId: '', billing: '', pastDueSince: null, pausedAt: null, billingEventAt: null, messageSentAt: null, messageSentKind: '',
    ...o,
  } as HostedSite);
  const card = (key: string, site: Partial<HostedSite> = {}): TrialCard => {
    const s = ledger(key, site);
    const stage = stageOf(s, NOW);
    return { key, name: key, url: `https://${key}.lefthanddev.com`, editorUrl: '', site: s, tracked: true, stage, message: stage.message ? 'Hi! Your site is ready.' : null, messageTitle: 'Message to send', endsOn: '', email: `${key}@x.test`, stageFromBoard: true, domainReady: true };
  };
  const board = (cards: TrialCard[], extra: Record<string, unknown> = {}) =>
    renderToStaticMarkup(<OwnerSites owner={{ email: 'owner@example.com', name: 'Owner' } as never} rows={cards.map((c) => ({ key: c.key, name: c.key, url: c.url, open: 'handoff' as const, staging: false }))} reach={cards.map(() => 'up' as const)} error={null} cards={cards} now={NOW} {...extra} />);
  /** The opening tag and summary of a card's message fold. */
  const messageOf = (html: string, key: string) => new RegExp(`<details id="message-${key}"[^>]*>\\s*<summary>[\\s\\S]*?</summary>`).exec(html)?.[0] ?? '';
  const filledCopy = (html: string, key: string) => {
    const from = html.indexOf(`id="message-${key}"`);
    return /<button[^>]*>Copy message/.exec(html.slice(from, html.indexOf('</details>', from)))?.[0] ?? '';
  };

  it('the server still opens every unsent message (desktop and no script unchanged); only the lead card is kept open on a phone', () => {
    const html = board([card('aa'), card('bb'), card('cc')]);
    const tags = ['aa', 'bb', 'cc'].map((k) => messageOf(html, k));
    for (const t of tags) {
      expect(t).toMatch(/\sopen=""/);
      expect(t).toContain('data-fold="message"');
      // Closed on a phone, its status still says so on the summary.
      expect(t).toContain('>Not sent</span>');
    }
    const kept = tags.filter((t) => t.includes('data-keep'));
    expect(kept).toHaveLength(1);
    // The kept one is the board's lead card, the first on the needs-a-look line. Since council 4 (2026-12-20) every card fills
    // its own step's button, so each complete message here has a filled Copy message; the phone still keeps only the lead's open.
    const lead = ['aa', 'bb', 'cc'].find((k) => messageOf(html, k).includes('data-keep'))!;
    expect(lead).toBe('aa');
    for (const k of ['aa', 'bb', 'cc']) expect(filledCopy(html, k)).not.toMatch(/secondary/);
  });

  it('a just-finished stage change keeps the message its next step names open on a phone too (Phase D lock)', () => {
    const html = board([card('aa'), card('bb', { status: 'trial', trialStartedAt: NOW.toISOString(), trialEndsAt: '2027-02-18T12:00:00Z' })], { saved: 'bb', did: 'start' });
    expect(messageOf(html, 'bb')).toContain('data-keep');
  });

  it('a sent message is closed everywhere, as before', () => {
    const c = card('aa', { messageSentAt: NOW.toISOString() });
    c.site.messageSentKind = c.stage.sentKey ?? '';
    const tag = messageOf(board([c]), 'aa');
    expect(tag).toContain('data-fold="message"');
    expect(tag).not.toMatch(/\sopen=""/);
    expect(tag).not.toContain('data-keep');
  });

  it('fitMessages closes the unkept open ones on a phone and opens exactly those again when wider', () => {
    const fold = (open: boolean, keep: boolean) => {
      const attrs = new Set<string>(keep ? ['data-keep'] : []);
      return { open, keep, setAttribute: (a: string) => attrs.add(a), removeAttribute: (a: string) => attrs.delete(a), has: (a: string) => attrs.has(a) };
    };
    const lead = fold(true, true);
    const other = fold(true, false);
    const sent = fold(false, false);
    const all = [lead, other, sent];
    // A stand-in document answering the two selectors fitMessages asks for.
    const doc = {
      querySelectorAll: (sel: string) =>
        sel === PHONE_SHUT ? all.filter((d) => d.open && !d.keep) : sel === `${MESSAGE_FOLD}[data-phone-shut]` ? all.filter((d) => d.has('data-phone-shut')) : [],
    } as unknown as Document;
    fitMessages(true, doc);
    expect([lead.open, other.open, sent.open]).toEqual([true, false, false]);
    fitMessages(false, doc);
    expect([lead.open, other.open, sent.open]).toEqual([true, true, false]);
    expect(other.has('data-phone-shut')).toBe(false);
    expect(PHONE_SHUT).toBe('details[data-fold="message"][open]:not([data-keep])');
  });

  it('runs at load and on every width change, at the board\'s phone width', () => {
    const keys = read('components/owner/BoardKeys.tsx');
    expect(keys).toContain("export const PHONE_QUERY = '(max-width: 640px)';");
    expect(keys).toMatch(/fitMessages\(phone\.matches\);/);
    expect(keys).toMatch(/const onWidth = \(e: MediaQueryListEvent\) => \{[^}]*fitMessages\(e\.matches\);/);
  });
});

describe('2. Page editor: plain section names and named toolbar buttons', () => {
  const editor = read('components/builder/Editor.tsx');
  const css = read('components/builder/Editor.module.css');

  it('calls the hero section "Top banner", with "Hero" as its smaller second name, and keeps the stored type id', async () => {
    const { SECTION_DEFS } = await import('@/components/site-sections/defs');
    const { sectionName } = await import('@/lib/builder/ops');
    expect(SECTION_DEFS.hero.type).toBe('hero');
    expect(SECTION_DEFS.hero.label).toBe('Top banner');
    expect(SECTION_DEFS.hero.alias).toBe('Hero');
    // Saved pages keep type 'hero': a heading-less one is named by the new label, a titled one by its heading as before.
    const base = { id: 's1', type: 'hero', layout: {} } as const;
    expect(sectionName({ ...base, content: { ...SECTION_DEFS.hero.defaults(), title: '' } } as never, SECTION_DEFS)).toBe('Top banner');
    expect(sectionName({ ...base, content: { ...SECTION_DEFS.hero.defaults(), title: 'Fresh bread daily' } } as never, SECTION_DEFS)).toBe('Fresh bread daily');
    // No other section uses the designer's word as its main name.
    for (const d of Object.values(SECTION_DEFS)) expect(d.label, d.type).not.toMatch(/\bhero\b/i);
  });

  it('shows the second name small after the label in the Add list and the panel title', () => {
    expect(editor).toContain('{ key: d.type, label: d.label, alias: d.alias, description: d.description, full }');
    expect(editor).toContain("<strong>{t.label}{'alias' in t && typeof t.alias === 'string' && <span className={styles.alias}> ({t.alias})</span>}</strong>");
    expect(editor).toContain('<h2 className={styles.panelTitle}>{selDef.label}{selDef.alias && <span className={styles.alias}> ({selDef.alias})</span>}</h2>');
    expect(css).toMatch(/\.alias \{[^}]*color: var\(--text-muted\)/);
  });

  it('gives every toolbar button a visible name that starts its accessible name, plus a tooltip', () => {
    const tools = editor.slice(editor.indexOf('<div className={styles.secTools}>'), editor.lastIndexOf('{sharedParts}'));
    const buttons = tools.split('<button').slice(1);
    expect(buttons).toHaveLength(5);
    const named: [string, RegExp][] = [
      ['Up', /aria-label="Up: move this section up"/],
      ['Down', /aria-label="Down: move this section down"/],
      ['Duplicate', /aria-label="Duplicate this section"/],
      ['Reuse', /aria-label="Reuse this section on other pages"/],
      ["{sel.hidden ? 'Show' : 'Hide'}", /aria-label=\{sel\.hidden \? 'Show this section to visitors' : 'Hide this section from visitors'\}/],
    ];
    named.forEach(([name, label], i) => {
      expect(buttons[i]).toContain(`<span className={styles.toolName} aria-hidden="true">${name}</span>`);
      expect(buttons[i]).toMatch(label);
      expect(buttons[i]).toContain('data-tip=');
      expect(buttons[i]).toContain('styles.toolNamed');
    });
    expect(css).toMatch(/\.toolNamed \{[^}]*min-height: 44px;/);
    expect(css).toContain('content: attr(data-tip)');
  });

  it('draws "use on other pages" as a stack of pages, not a share/network glyph, wherever shared sections appear', () => {
    for (const f of ['components/builder/Editor.tsx', 'components/builder/SharedNote.tsx']) {
      const src = read(f);
      expect(src, f).not.toContain('ShareNetwork');
      expect(src, f).toContain('<Browsers size=');
    }
  });
});
