import { describe, expect, it } from 'vitest';
import { emailKindLabel, orderDate, orderDateTime, orderStatusLabel } from '@/lib/order-labels';

describe('order labels', () => {
  it('names every order status in plain words', () => {
    expect(orderStatusLabel('pending')).toBe('New');
    expect(orderStatusLabel('processing')).toBe('Being made');
    expect(orderStatusLabel('ready_for_pickup')).toBe('Ready for pickup');
    expect(orderStatusLabel('out_for_delivery')).toBe('Out for delivery');
    expect(orderStatusLabel('delivered')).toBe('Delivered');
    expect(orderStatusLabel('some_new_state')).toBe('Some new state');
  });

  it('names the emails the shop logs', () => {
    expect(emailKindLabel('order_confirmation')).toBe('Order confirmation to the buyer');
    expect(emailKindLabel('status_update')).toBe('Status update to the buyer');
    expect(emailKindLabel('admin_alert')).toBe('New-order alert to you');
    expect(emailKindLabel('privacy_confirm')).toBe('Privacy confirm');
  });

  it('writes stored UTC times as dates a person reads', () => {
    expect(orderDate('2026-12-18 02:38:17')).toBe('Dec 18, 2026');
    expect(orderDateTime('2026-12-18 02:38:17')).toBe('Dec 18, 2026, 2:38 am UTC');
    expect(orderDateTime('2026-12-18 14:05:00')).toBe('Dec 18, 2026, 2:05 pm UTC');
  });

  it('keeps text it cannot read, and tolerates a missing value', () => {
    expect(orderDate('unknown')).toBe('unknown');
    expect(orderDate(null)).toBe('');
    expect(orderDateTime(undefined)).toBe('');
  });
});
