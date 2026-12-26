import { describe, expect, it } from 'vitest';
import { cleanPrice, piecePrice, suggestedPrice } from '@/lib/admin-price';
import { previewChanges } from '@/lib/builder/preview-changes';
import type { PageDoc, Section } from '@/lib/builder/types';
import { orderLabel } from '@/lib/admin-order-label';

describe('shop form entry', () => {
  it('offers corrections only for comma decimals within the allowed range', () => {
    expect(suggestedPrice('42,50')).toBe('42.50');
    expect(suggestedPrice(' $ 42,5 ')).toBe('42.50');
    for (const raw of ['0,00', '1,234', '42,', '1,25.00', '1.000,01', '100000,01', '42.50']) {
      expect(suggestedPrice(raw)).toBeNull();
    }
  });
  it.each([['$42.00', '42.00'], ['  $ 1,247.8 ', '1247.80'], ['42','42.00'], ['.99','0.99'], ['0','0.00'], ['42 USD', '42.00'], ['USD 42', '42.00'], ['$42.00 each', '42.00']])('handles a pasted %s', (raw, expected) => {
    expect(cleanPrice(raw)).toBe(expected);
    expect(piecePrice(raw)).toBe(Number(expected));
  });
  it.each(['oops', '42,50', '1,25.00', '1.234', '$', '$-9', '', '1e2', '£55', '42 EUR', '$42 for 2', '12 34', '0x10'])('keeps %s editable without silently changing the price', raw => {
    expect(cleanPrice(raw)).toBe(raw);
    expect(piecePrice(raw)).toBeNaN();
  });
  it('names statuses consistently for pickup and shipping', () => {
    expect(orderLabel('processing')).toBe('Getting ready');
    expect(orderLabel('delivered', true)).toBe('Picked up');
    expect(orderLabel('delivered')).toBe('Delivered');
  });
});

describe('publication summary', () => {
  const lead: Section = { type: 'Intro', id: '1', content: { title: 'Title', caption: 'Caption' }, layout: {} };
  const photo: Section = { type: 'Photo', id: '2', content: {}, layout: {} };
  const page = (...sections: Section[]): PageDoc => ({ version: 1, sections });
  const live = page(lead, photo);
  it('ignores key order and lists only actual changes', () => {
    const reordered = { ...lead, content: { caption: 'Caption', title: 'Title' } };
    expect(previewChanges(page(reordered, { ...photo, hidden: true }), live, {})).toEqual(['Photo']);
  });
  it('distinguishes removing a section from reordering', () => {
    expect(previewChanges(page(photo), live, {})).toEqual(['Removed “Intro”']);
    expect(previewChanges(page(photo, lead), live, {})).toEqual(['Section order']);
    expect(previewChanges(page(lead), null, {})).toEqual(['Intro']);
  });
  it('does not promise to publish a shared section’s separate draft', () => {
    const shared = { ...lead, shared: 'shared-intro' };
    expect(previewChanges(page({ ...shared, content: { title: 'New' } }), page(shared), {})).toEqual([]);
  });
});
