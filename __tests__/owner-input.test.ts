import { describe, expect, it } from 'vitest';
import { cleanEmail, dollars, possessive, readDollars } from '@/lib/owner-input';

describe('cleanEmail: reads a pasted address the way it was meant', () => {
  it('takes the address out of what email apps and people paste', () => {
    expect(cleanEmail('Jane Doe <jane@example.com>')).toBe('jane@example.com');
    expect(cleanEmail('"Jane Doe" <Jane@Example.com>')).toBe('jane@example.com');
    expect(cleanEmail('mailto:jane@example.com')).toBe('jane@example.com');
    expect(cleanEmail('  jane@example.com.  ')).toBe('jane@example.com');
    expect(cleanEmail('“jane@example.com”,')).toBe('jane@example.com');
  });
  it('leaves alone what is not one address', () => {
    expect(cleanEmail('')).toBeNull();
    expect(cleanEmail('jane at example dot com')).toBeNull();
    expect(cleanEmail('jane@example')).toBeNull();
    expect(cleanEmail('a@b.com, c@d.com')).toBeNull();
    expect(cleanEmail('https://example.com/jane')).toBeNull();
  });
});

describe('readDollars: reads a typed amount the way it was meant', () => {
  it('accepts the usual ways of writing dollars', () => {
    expect(readDollars('250')).toBe(25000);
    expect(readDollars('$250')).toBe(25000);
    expect(readDollars('$ 1,500.50')).toBe(150050);
    expect(readDollars('1 500')).toBe(150000);
    expect(readDollars('250 dollars')).toBe(25000);
    expect(readDollars('250 bucks')).toBe(25000);
    expect(readDollars('USD 250')).toBe(25000);
    expect(readDollars('250.00 USD')).toBe(25000);
    expect(readDollars('99.5')).toBe(9950);
  });
  it('refuses what is not a dollar amount, zero, or a likely typo', () => {
    expect(readDollars('')).toBeNull();
    expect(readDollars('two fifty')).toBeNull();
    expect(readDollars('€250')).toBeNull();
    expect(readDollars('250 euros')).toBeNull();
    expect(readDollars('0')).toBeNull();
    expect(readDollars('1,50')).toBeNull();
    expect(readDollars('15 00')).toBeNull();
    expect(readDollars('250.555')).toBeNull();
    expect(readDollars('20000')).toBeNull();
  });
  it('writes cents back as dollars', () => {
    expect(dollars(150050)).toBe('$1,500.50');
    expect(dollars(25000)).toBe('$250');
  });
});

describe('possessive: a name ending in s takes only the apostrophe', () => {
  it('reads like the owner would write it', () => {
    expect(possessive('Copper Kettle')).toBe('Copper Kettle’s');
    expect(possessive('Ironleaf Barbers')).toBe('Ironleaf Barbers’');
    expect(possessive('Sample Boosters ')).toBe('Sample Boosters’');
    expect(possessive('BOSS')).toBe('BOSS’');
  });
});
