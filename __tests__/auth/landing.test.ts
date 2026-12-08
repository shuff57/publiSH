import { describe, it, expect } from 'vitest';
import { accountRedirect } from '@/lib/auth/landing';

// LeftHandDev signs in admins and shoppers through the same button, so /account is where both land
// and the admin is sent on to the catalog from there.
describe('where /account sends a visitor', () => {
  it('admins go to the catalog', () => {
    expect(accountRedirect('admin')).toBe('/admin/pieces');
  });
  it('customers stay on /account', () => {
    expect(accountRedirect('customer')).toBeNull();
  });
  it('anyone else goes to sign in and comes back', () => {
    expect(accountRedirect(undefined)).toBe('/login?callbackUrl=/account');
    expect(accountRedirect('wat')).toBe('/login?callbackUrl=/account');
  });
});
