// Booking a class as a customer sees it: kind error words, a guess at a mistyped email (lib/form-help.ts), and the
// booking page asking before it cancels (app/booking/[token]/page.tsx is drawn in gift-extras.test.ts too).
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { vi } from 'vitest';
import { emailProblem, emailSuggestion, nameProblem, notYet, onlyAddsCom, withEnding } from '@/lib/form-help';
import { formatDay, formatSpan } from '@/lib/zoned-time';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));

describe('what to fix, in plain words', () => {
  it('says which part of an email address is missing', () => {
    expect(emailProblem('')).toMatch(/Type your email address/);
    expect(emailProblem('robin')).toBe('“robin” needs an @ sign, like name@example.com.');
    expect(emailProblem('robin@')).toMatch(/after the @ sign/);
    expect(emailProblem('@example.com')).toMatch(/before the @ sign/);
    expect(emailProblem('robin@example')).toBe('“robin@example” needs an ending, like .com.');
    expect(emailProblem('robin@example.')).toMatch(/needs an ending/);
    expect(emailProblem('robin@example..com')).toMatch(/Check the end/);
    // A very long one is not said back.
    expect(emailProblem('r'.repeat(60))).toMatch(/^Your email address needs an @ sign/);
    expect(emailProblem('ro bin@example.com')).toMatch(/space/);
    expect(emailProblem('a@b@c.com')).toMatch(/only one @/);
    expect(emailProblem('  robin@example.co.uk ')).toBeNull();
    expect(nameProblem('  ')).toBe('Type your name.');
    expect(nameProblem('Robin')).toBeNull();
  });

  it('guesses a slip in a common address, and leaves every other one alone', () => {
    expect(emailSuggestion('robin@gmial.com')).toBe('robin@gmail.com');
    expect(emailSuggestion('robin@gmai.com')).toBe('robin@gmail.com');
    expect(emailSuggestion('robin@yaho.com')).toBe('robin@yahoo.com');
    expect(emailSuggestion('robin@gmail')).toBe('robin@gmail.com');
    for (const fine of ['robin@gmail.com', 'robin@example.com', 'robin@mail.com', 'robin@', '']) expect(emailSuggestion(fine), fine).toBeNull();
  });
});

describe('one thing to fix', () => {
  it('counts only when there are more, and offers the ending that is missing', () => {
    expect(notYet('booked', 1)).toBe('Not booked yet.');
    expect(notYet('booked', 2)).toBe('Not booked yet. 2 things to fix:');
    expect(withEnding('alex@example')).toBe('alex@example.com');
    expect(withEnding(' alex@example. ')).toBe('alex@example.com');
    expect(withEnding('alex@gmai')).toBe('alex@gmail.com');
    expect(withEnding('alex@gmail,com')).toBe('alex@gmail.com');
    expect(withEnding('alex@gmailcom')).toBe('alex@gmail.com');
    // A mail service everybody knows is a slip; any other address may end in something else, so the ending is asked for.
    expect(onlyAddsCom('alex@gmail.com')).toBe(false);
    expect(onlyAddsCom('alex@example.com')).toBe(true);
    for (const other of ['alex@example,com', 'alex@examplecom', 'alex@schoolorg', 'alex', 'alex@', 'alex@example.com', 'a b@example', 'a@b@c']) expect(withEnding(other), other).toBeNull();
  });
});

describe('dates', () => {
  it('a day and its hours on the site’s clock; the end day only when it differs', () => {
    expect(formatDay('2026-12-27 18:00:00', 'America/Los_Angeles')).toBe('Sunday, December 27');
    expect(formatSpan('2026-12-27 18:00:00', '2026-12-27 20:00:00', 'America/Los_Angeles').replace(/\s/g, ' ')).toBe('10 AM to noon');
    expect(formatSpan('2026-12-27 18:00:00', '2026-12-28 20:00:00', 'America/Los_Angeles').replace(/\s/g, ' ')).toBe('10 AM to Monday, December 28, noon');
  });
});

describe('the booking form', async () => {
  const { default: BookForm } = await import('@/app/classes/[slug]/BookForm');
  const dates = [
    { id: 1, when: '', day: 'Sunday, December 27', time: '10 AM to noon', left: 1, online: false },
    { id: 2, when: '', day: 'Sunday, January 3', time: '10 AM to noon', left: 0, online: false },
  ];
  const draw = (over = {}) => renderToStaticMarkup(<BookForm classId={1} kind="class" dates={dates} courseLeft={0} open cancelHours={24} pay="there" paid priceCents={4500} {...over} />);

  it('says the day, the people and the price above the button', () => {
    const html = draw();
    expect(html).toContain('1 place left');
    expect(html).toContain('Full');
    expect(html).toContain('1 person, $45.00 to pay at the class');
    expect(html).toContain('Book my place');
    // One place left: no way to ask for two.
    expect(html).toMatch(/disabled=""[^>]*aria-label="One person more"|aria-label="One person more"[^>]*disabled=""/);
  });

  it('a link that asks for more people than there is room for asks for what is left', () => {
    expect(draw({ pick: { dateId: 1, seats: 4 } })).toContain('name="seats" value="1"');
    expect(draw({ dates: [{ ...dates[0], left: 8 }], pick: { dateId: 1, seats: 3 } })).toContain('Book 3 places');
    expect(draw({ dates: [{ ...dates[0], left: 8 }], pick: { dateId: 1, seats: 3 } })).toContain('$135.00');
  });

  it('paid online says so, free says free', () => {
    expect(draw({ pay: 'online' })).toContain('$45.00 to pay next');
    expect(draw({ paid: false, priceCents: 0 })).toContain('1 person, free');
  });
});
