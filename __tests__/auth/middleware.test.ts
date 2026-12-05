import { describe, it, expect } from 'vitest';

// Middleware route-matching logic — tested in isolation (not the NextAuth wrapper)
// The actual middleware redirects /admin/* if unauthenticated.

function shouldProtect(pathname: string): boolean {
  return pathname.startsWith('/admin/');
}

function shouldAllowPublic(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname.startsWith('/products') ||
    pathname.startsWith('/product/') ||
    pathname === '/admin' // login page itself is public
  );
}

describe('middleware route logic', () => {
  it('allows public storefront routes', () => {
    expect(shouldAllowPublic('/')).toBe(true);
    expect(shouldAllowPublic('/products')).toBe(true);
    expect(shouldAllowPublic('/product/broncos-vintage-run')).toBe(true);
  });

  it('allows /admin login page', () => {
    expect(shouldAllowPublic('/admin')).toBe(true);
    expect(shouldProtect('/admin')).toBe(false);
  });

  it('protects /admin/* subpaths', () => {
    expect(shouldProtect('/admin/products')).toBe(true);
    expect(shouldProtect('/admin/products/new')).toBe(true);
    expect(shouldProtect('/admin/products/1/edit')).toBe(true);
  });

  it('does not protect public routes', () => {
    expect(shouldProtect('/')).toBe(false);
    expect(shouldProtect('/products')).toBe(false);
    expect(shouldProtect('/product/vest')).toBe(false);
  });
});
