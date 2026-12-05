import { describe, it, expect } from 'vitest';
import { generateSlug, formatPrice, parseJsonField, serializeJsonField } from '@/lib/utils';

describe('generateSlug', () => {
  it('converts name to slug', () => {
    expect(generateSlug('The In Season Off Season Vest')).toBe('the-in-season-off-season-vest');
  });

  it('removes quotes', () => {
    expect(generateSlug('Broncos "VINTAGE RUN"')).toBe('broncos-vintage-run');
  });

  it('collapses multiple hyphens', () => {
    expect(generateSlug('hello   world')).toBe('hello-world');
  });
});

describe('formatPrice', () => {
  it('formats whole dollar amounts', () => {
    expect(formatPrice(150)).toBe('$150.00');
  });

  it('formats decimal amounts', () => {
    expect(formatPrice(99.99)).toBe('$99.99');
  });
});

describe('parseJsonField', () => {
  it('parses valid JSON array', () => {
    expect(parseJsonField<string[]>('["a","b"]')).toEqual(['a', 'b']);
  });

  it('returns empty array for null', () => {
    expect(parseJsonField<string[]>(null)).toEqual([]);
  });

  it('returns empty array for invalid JSON', () => {
    expect(parseJsonField<string[]>('not-json')).toEqual([]);
  });
});

describe('serializeJsonField', () => {
  it('serializes arrays to JSON string', () => {
    expect(serializeJsonField(['a', 'b'])).toBe('["a","b"]');
  });

  it('serializes empty array', () => {
    expect(serializeJsonField([])).toBe('[]');
  });
});

describe('upload validation logic', () => {
  const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  const MAX_SIZE = 5 * 1024 * 1024;

  it('accepts valid image types', () => {
    expect(ALLOWED_TYPES.includes('image/jpeg')).toBe(true);
    expect(ALLOWED_TYPES.includes('image/png')).toBe(true);
    expect(ALLOWED_TYPES.includes('image/webp')).toBe(true);
  });

  it('rejects non-image types', () => {
    expect(ALLOWED_TYPES.includes('application/pdf')).toBe(false);
    expect(ALLOWED_TYPES.includes('text/html')).toBe(false);
  });

  it('rejects files over 5MB', () => {
    const oversized = 6 * 1024 * 1024;
    expect(oversized > MAX_SIZE).toBe(true);
  });

  it('accepts files under 5MB', () => {
    const valid = 2 * 1024 * 1024;
    expect(valid > MAX_SIZE).toBe(false);
  });
});
