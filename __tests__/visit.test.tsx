// "Where, when, call" (lib/visit.ts, components/VisitUs.tsx): the footer on every page and the contact page.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import VisitUs, { VisitHours } from '@/components/VisitUs';
import { directionsHref, openStatus, telHref } from '@/lib/visit';

const LA = 'America/Los_Angeles';
const week = [{ days: 'Tuesday – Friday', time: '10 am – 5:30 pm' }, { days: 'Saturday', time: '10 am – 2 pm' }, { days: 'Sunday & Monday', time: 'Closed' }];
// 2026-12-22 is a Tuesday. Los Angeles is 8 hours behind UTC in winter.
const at = (utc: string) => new Date(utc);

describe('open now', () => {
  it('says until when, on the business’s own clock', () => {
    expect(openStatus(week, at('2026-12-22T20:00:00Z'), LA)).toEqual({ open: true, text: 'Open now, until 5:30 PM' });
    expect(openStatus(week, at('2026-12-26T18:00:00Z'), LA)).toEqual({ open: true, text: 'Open now, until 2 PM' });
  });

  it('closed: says when it opens next, today, tomorrow or on a day', () => {
    expect(openStatus(week, at('2026-12-22T17:00:00Z'), LA)?.text).toBe('Closed now. Opens today at 10 AM');
    expect(openStatus(week, at('2026-12-23T03:00:00Z'), LA)?.text).toBe('Closed now. Opens tomorrow at 10 AM');
    expect(openStatus(week, at('2026-12-26T23:00:00Z'), LA)?.text).toBe('Closed now. Opens Tuesday at 10 AM');
  });

  it('closed: until when that is true, the opening or the end of the day', () => {
    expect(openStatus(week, at('2026-12-22T17:00:20Z'), LA)?.until).toBe(Date.parse('2026-12-22T18:00:00Z'));
    expect(openStatus(week, at('2026-12-23T03:00:00Z'), LA)?.until).toBe(Date.parse('2026-12-23T08:00:00Z'));
    expect(openStatus(week, at('2026-12-26T23:00:00Z'), LA)?.until).toBe(Date.parse('2026-12-27T08:00:00Z'));
  });

  it('a midday break counts as closed, and closing time is closed', () => {
    const split = [{ days: 'Every day', time: '11am-2pm, 5-9pm' }];
    expect(openStatus(split, at('2026-12-22T23:00:00Z'), LA)?.text).toBe('Closed now. Opens today at 5 PM');
    expect(openStatus(split, at('2026-12-22T22:00:00Z'), LA)?.open).toBe(false);
  });

  it('only one day a week: found a full week ahead', () => {
    expect(openStatus([{ days: 'Tuesday', time: '9 am – 10 am' }], at('2026-12-22T20:00:00Z'), LA)?.text).toBe('Closed now. Opens Tuesday at 9 AM');
  });

  it('says nothing when a line can’t be read for certain, or it never opens', () => {
    expect(openStatus([{ days: 'Monday', time: '9-5' }], at('2026-12-22T20:00:00Z'), LA)).toBeNull();
    expect(openStatus([{ days: 'Monday', time: 'By appointment' }], at('2026-12-22T20:00:00Z'), LA)).toBeNull();
    expect(openStatus([{ days: 'Every day', time: 'Closed' }], at('2026-12-22T20:00:00Z'), LA)).toBeNull();
    expect(openStatus([], at('2026-12-22T20:00:00Z'), LA)).toBeNull();
  });

  it('a day named as closed is closed, whatever another line says', () => {
    const lines = [{ days: 'Every day', time: '10 am – 5 pm' }, { days: 'Sunday', time: 'Closed' }];
    expect(openStatus(lines, at('2026-12-27T20:00:00Z'), LA)?.text).toBe('Closed now. Opens tomorrow at 10 AM');
    expect(openStatus([...lines].reverse(), at('2026-12-27T20:00:00Z'), LA)?.open).toBe(false);
  });

  it('open round the clock, also in the last minute of the day', () => {
    expect(openStatus([{ days: 'Every day', time: '24 hours' }], at('2026-12-23T07:59:30Z'), LA)?.text).toBe('Open all day');
    expect(openStatus([{ days: 'Every day', time: '5 pm – midnight' }], at('2026-12-23T07:59:30Z'), LA)?.text).toBe('Open now, until midnight');
    expect(openStatus([{ days: 'Every day', time: '24 hours' }], at('2026-12-22T20:00:00Z'), LA)?.text).toBe('Open all day');
  });
});

describe('links', () => {
  it('directions to the address as one line; only a real number calls', () => {
    expect(directionsHref('214 Orchard Street\nAlder Creek, CA')).toBe('https://www.google.com/maps/dir/?api=1&destination=214%20Orchard%20Street%2C%20Alder%20Creek%2C%20CA');
    expect(telHref('(530) 555-0142')).toBe('tel:5305550142');
    expect(telHref('ask in store')).toBeNull();
  });
});

describe('the block', () => {
  const info = { address: '214 Orchard Street\nAlder Creek, CA', phone: '(530) 555-0142', hours: week, status: { open: true, text: 'Open now, until 5 PM' } };

  it('the contact page: status, address, Get directions and Call; the hours apart', () => {
    const html = renderToStaticMarkup(<VisitUs info={info} />);
    for (const t of ['Open now, until 5 PM', '214 Orchard Street', 'Get directions', 'Call (530) 555-0142', 'tel:5305550142']) expect(html).toContain(t);
    expect(html).not.toContain('Tuesday');
    // The address opens the map, as in the footer.
    expect(html).toMatch(/<a [^>]*target="_blank"[^>]*>214 Orchard Street/);
    expect(renderToStaticMarkup(<VisitHours hours={week} />)).toContain('10 AM to 5:30 PM');
  });

  it('the footer: the hours too, and nothing for what isn’t filled in', () => {
    expect(renderToStaticMarkup(<VisitUs info={info} compact />)).toContain('Tuesday – Friday: 10 AM to 5:30 PM');
    const html = renderToStaticMarkup(<VisitUs info={{ address: '', phone: 'ask in store', hours: [], status: null }} compact />);
    expect(html).toContain('ask in store');
    expect(html).not.toContain('href');
    expect(renderToStaticMarkup(<VisitHours hours={[]} />)).toBe('');
  });
});
