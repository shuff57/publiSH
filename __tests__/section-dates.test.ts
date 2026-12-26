// Show from / until on a section (lib/builder/when.ts): days on the site's clock, a time only when it
// matters, every year across New Year; visitors' pages leave a section out outside its days.
import { describe, expect, it } from 'vitest';
import { cleanShow, isShowing, localNow, showingNow, showLabel, showPhase, type ShowWhen } from '@/lib/builder/when';
import { validateDoc } from '@/lib/builder/validate';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { pageChecks } from '@/components/site-sections/checks';
import { onSiteNow } from '@/lib/site-pages';
import type { PageDoc, Section } from '@/lib/builder/types';

const LA = 'America/Los_Angeles';
const at = (local: string) => local; // a minute on the site's clock, "YYYY-MM-DDTHH:MM"
const sec = (id: string, show?: ShowWhen, extra: Partial<Section> = {}): Section => ({ id, type: 'text', content: { body: id }, layout: {}, ...(show ? { show } : {}), ...extra });

describe('reading the days', () => {
  it('keeps days, and times when given; empty is "always"', () => {
    expect(cleanShow({ from: '2026-12-20', until: '2027-01-02' })).toEqual({ ok: true, value: { from: '2026-12-20', until: '2027-01-02' } });
    expect(cleanShow({ until: '2026-12-24T18:00' })).toEqual({ ok: true, value: { until: '2026-12-24T18:00' } });
    expect(cleanShow({ from: '', until: '  ' })).toEqual({ ok: true, value: null });
    expect(cleanShow(undefined)).toEqual({ ok: true, value: null });
  });

  it('refuses days that are not real, a last day before the first, and every year without both days', () => {
    expect(cleanShow({ from: '2026-02-30' })).toMatchObject({ ok: false });
    expect(cleanShow({ from: '2026-12-20T25:00' })).toMatchObject({ ok: false });
    expect(cleanShow({ from: '2026-12-20', until: '2026-12-19' })).toMatchObject({ ok: false, error: expect.stringMatching(/before the first/) });
    expect(cleanShow({ from: '2026-12-20', yearly: true })).toMatchObject({ ok: false, error: expect.stringMatching(/both/) });
    // One day only is fine: from the start to the end of that day.
    expect(cleanShow({ from: '2026-12-24', until: '2026-12-24' })).toMatchObject({ ok: true });
  });
});

describe('the site’s clock', () => {
  it('is the site’s own time zone, not the server’s', () => {
    // 2026-12-20 07:30 UTC is 23:30 the day before in Los Angeles.
    expect(localNow(Date.UTC(2026, 11, 20, 7, 30), LA)).toBe('2026-12-19T23:30');
    expect(localNow(Date.UTC(2026, 11, 20, 7, 30), 'Europe/Berlin')).toBe('2026-12-20T08:30');
  });
});

describe('when a section shows', () => {
  const holiday = { from: '2026-12-20', until: '2027-01-02' };

  it('a day alone counts whole: from midnight to the end of the last day', () => {
    expect(showPhase(holiday, at('2026-12-19T23:59'))).toBe('soon');
    expect(showPhase(holiday, at('2026-12-20T00:00'))).toBe('now');
    expect(showPhase(holiday, at('2027-01-02T23:59'))).toBe('now');
    expect(showPhase(holiday, at('2027-01-03T00:00'))).toBe('ended');
  });

  it('a time ends it at that minute', () => {
    const sale = { until: '2026-12-24T18:00' };
    expect(showPhase(sale, at('2026-12-24T17:59'))).toBe('now');
    expect(showPhase(sale, at('2026-12-24T18:00'))).toBe('ended');
    expect(showPhase({ from: '2026-12-24T09:30' }, at('2026-12-24T09:29'))).toBe('soon');
  });

  it('every year, also across New Year, and never "ended"', () => {
    const yearly = { from: '2020-12-20', until: '2021-01-02', yearly: true };
    expect(showPhase(yearly, at('2031-12-21T10:00'))).toBe('now');
    expect(showPhase(yearly, at('2032-01-02T22:00'))).toBe('now');
    expect(showPhase(yearly, at('2032-01-03T00:00'))).toBe('soon');
    expect(showPhase(yearly, at('2032-07-01T00:00'))).toBe('soon');
    const summer = { from: '2020-06-01', until: '2020-08-31', yearly: true };
    expect(showPhase(summer, at('2033-07-15T12:00'))).toBe('now');
    expect(showPhase(summer, at('2033-09-01T00:00'))).toBe('soon');
  });

  it('a hidden section never shows, dates or not', () => {
    expect(isShowing(sec('a', holiday, { hidden: true }), at('2026-12-25T12:00'))).toBe(false);
    expect(isShowing(sec('a'), at('2026-12-25T12:00'))).toBe(true);
  });

  it('tags for the editor', () => {
    const now = at('2026-12-01T12:00');
    expect(showLabel(holiday, now)).toBe('Shows 20 Dec – 2 Jan 2027');
    expect(showLabel({ from: '2026-12-20', until: '2027-01-02', yearly: true }, now)).toBe('Every year, 20 Dec – 2 Jan');
    expect(showLabel({ until: '2026-12-24T18:00' }, now)).toBe('Shows until 24 Dec, 6 PM');
    expect(showLabel({ from: '2026-12-24T09:30' }, now)).toBe('Shows from 24 Dec, 9:30 AM');
    expect(showLabel({ until: '2026-11-02' }, now)).toBe('Ended 2 Nov');
    expect(showLabel(undefined, now)).toBeNull();
  });
});

describe('visitors’ pages', () => {
  const doc: PageDoc = { version: 1, sections: [sec('always'), sec('holiday', { from: '2026-12-20', until: '2027-01-02' }), sec('sale', { until: '2026-11-30' })] };

  it('leave out sections outside their days, on the site’s clock', () => {
    // 2026-12-20 07:30 UTC: still 19 Dec in Los Angeles, so the holiday section is not on yet.
    const before = showingNow(doc, Date.UTC(2026, 11, 20, 7, 30), LA);
    expect(before.sections.filter((s) => !s.hidden).map((s) => s.id)).toEqual(['always']);
    const during = onSiteNow(doc, Date.UTC(2026, 11, 20, 9, 0));
    expect(during.sections.filter((s) => !s.hidden).map((s) => s.id)).toEqual(['always', 'holiday']);
    // The dates stay on the section, so nothing is lost.
    expect(during.sections[1].show).toEqual(doc.sections[1].show);
  });

  it('a page with no dated sections is the same page', () => {
    const plain: PageDoc = { version: 1, sections: [sec('a')] };
    expect(showingNow(plain, Date.now(), LA)).toBe(plain);
  });
});

describe('saving a page', () => {
  const opts = { strict: true, kind: 'page' } as Parameters<typeof validateDoc>[2];

  it('keeps the days on a section and refuses bad ones', () => {
    const ok = validateDoc({ sections: [{ id: 'a1', type: 'text', content: { body: 'Closed for the holidays' }, layout: {}, show: { from: '2026-12-20', until: '2027-01-02', yearly: true } }] }, SECTION_DEFS, opts);
    expect(ok).toMatchObject({ ok: true });
    if (ok.ok) expect(ok.value.sections[0].show).toEqual({ from: '2026-12-20', until: '2027-01-02', yearly: true });
    const empty = validateDoc({ sections: [{ id: 'a1', type: 'text', content: { body: 'x' }, layout: {}, show: { from: '', until: '' } }] }, SECTION_DEFS, opts);
    expect(empty.ok && 'show' in empty.value.sections[0]).toBe(false);
    const bad = validateDoc({ sections: [{ id: 'a1', type: 'text', content: { body: 'x' }, layout: {}, show: { from: '2026-12-20', until: '2026-12-01' } }] }, SECTION_DEFS, opts);
    expect(bad).toMatchObject({ ok: false, error: expect.stringMatching(/Section 1 .*before the first/) });
  });

  it('a draft keeps days still being typed, so other changes save; Publish refuses them', () => {
    const half = { from: '2027-12-20', until: '2027-01-02', extra: 'x' };
    const draft = validateDoc({ sections: [{ id: 'a1', type: 'text', content: { body: 'x' }, layout: {}, show: half }] }, SECTION_DEFS, { ...opts, strict: false });
    expect(draft.ok && draft.value.sections[0].show).toEqual({ from: '2027-12-20', until: '2027-01-02' });
    const junk = validateDoc({ sections: [{ id: 'a1', type: 'text', content: { body: 'x' }, layout: {}, show: { from: 'soon', until: 5 } }] }, SECTION_DEFS, { ...opts, strict: false });
    expect(junk.ok && junk.value.sections[0].show).toBeUndefined();
    expect(validateDoc({ sections: [{ id: 'a1', type: 'text', content: { body: 'x' }, layout: {}, show: half }] }, SECTION_DEFS, opts)).toMatchObject({ ok: false });
    // The editor can still show it.
    expect(() => [showPhase(half, at('2027-06-01T12:00')), showLabel(half, at('2027-06-01T12:00'))]).not.toThrow();
  });
});

describe('Checks', () => {
  it('a page whose only heading is outside its days has no heading for visitors now', () => {
    const doc: PageDoc = { version: 1, sections: [{ id: 'h', type: 'hero', content: { title: 'Holiday sale' }, layout: {}, show: { from: '2026-12-20', until: '2026-12-26' } }] };
    expect(pageChecks(doc, undefined, undefined, undefined, at('2026-12-01T12:00')).some((c) => c.id === 'heading')).toBe(true);
    expect(pageChecks(doc, undefined, undefined, undefined, at('2026-12-21T12:00')).some((c) => c.id === 'heading')).toBe(false);
  });

  it('a tip, not a fix, for a section whose days are over', () => {
    const doc: PageDoc = { version: 1, sections: [sec('s1', { until: '2026-11-02' }), sec('s2', { from: '2020-12-20', until: '2021-01-02', yearly: true })] };
    const out = pageChecks(doc, undefined, undefined, undefined, at('2026-12-01T12:00')).filter((c) => c.id.endsWith(':ended'));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ level: 'tip', section: 's1', text: expect.stringMatching(/has ended \(Ended 2 Nov\)/) });
  });
});
