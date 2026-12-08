// What a visitor sees: LeftHandDev is the sign-in; the password form, Google, "Forgot password?" and the
// reset pages are the grace period's (PASSWORD_LOGIN, lib/auth/grace.ts) and go with it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next-auth/react', () => ({ signIn: vi.fn(), getSession: vi.fn(), getProviders: vi.fn(async () => ({})) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => searchParams,
}));
let searchParams = new URLSearchParams();

import LoginClient from '@/app/login/LoginClient';
import SignupCard from '@/app/signup/SignupCard';
import ForgotPasswordPage from '@/app/forgot-password/page';
import ResetPasswordPage from '@/app/reset-password/[token]/page';
import AdminPasswordGate from '@/components/admin-ui/AdminPasswordGate';

const login = (props: Record<string, unknown>, qs = '') => {
  searchParams = new URLSearchParams(qs);
  return renderToStaticMarkup(createElement(LoginClient as never, props));
};
const html = (el: unknown) => renderToStaticMarkup(el as never);

afterEach(() => {
  vi.unstubAllEnvs();
  searchParams = new URLSearchParams();
});

describe('the shop sign-in page', () => {
  it('while the grace switch is on: LeftHandDev first, then the password form, with forgot-password', () => {
    const out = login({ passwordLogin: true, lhdReady: true });
    expect(out).toMatch(/Sign in with LeftHandDev/);
    expect(out).toContain('type="password"');
    expect(out).toContain('href="/forgot-password"');
    expect(out.indexOf('Sign in with LeftHandDev')).toBeLessThan(out.indexOf('type="password"'));
  });

  it('with the switch off: only the LeftHandDev button, no email box, no password, no forgot-password', () => {
    const out = login({ passwordLogin: false, lhdReady: true });
    expect(out).toMatch(/Sign in with LeftHandDev/);
    expect(out).not.toContain('type="password"');
    expect(out).not.toContain('type="email"');
    expect(out).not.toContain('forgot-password');
    expect(out).not.toMatch(/Google/);
  });

  it('creating an account goes to LeftHandDev signup', () => {
    for (const passwordLogin of [true, false]) {
      expect(login({ passwordLogin, lhdReady: true })).toContain('href="https://lefthanddev.com/signup/"');
    }
  });

  it('with no LeftHandDev secrets it says sign-in is not set up and shows no dead button', () => {
    const off = login({ passwordLogin: false, lhdReady: false });
    expect(off).toMatch(/isn.t set up/);
    expect(off).not.toMatch(/Sign in with LeftHandDev/);
    const on = login({ passwordLogin: true, lhdReady: false });
    expect(on).not.toMatch(/Sign in with LeftHandDev/);
    expect(on).toContain('type="password"'); // the old way still works while the switch is on
  });

  it('explains an unverified LeftHandDev email', () => {
    expect(login({ passwordLogin: false, lhdReady: true }, 'error=lhd_unverified')).toMatch(/verified/);
    expect(login({ passwordLogin: false, lhdReady: true })).not.toMatch(/role="alert"/);
  });
});

describe('the signup page', () => {
  it('sends people to LeftHandDev signup, with no password form and no call to /api/auth/register', () => {
    const out = html(createElement(SignupCard));
    expect(out).toContain('href="https://lefthanddev.com/signup/"');
    expect(out).not.toContain('type="password"');
    expect(out).not.toContain('<form');
    expect(out).toContain('href="/login"');
  });
});

describe('forgot and reset password pages', () => {
  it('work while the switch is on', async () => {
    expect(html(await ForgotPasswordPage())).toContain('type="email"');
    expect(html(await ResetPasswordPage({ params: Promise.resolve({ token: 't' }) }))).toContain('type="password"');
  });

  it('say passwords have ended when it is off, with no form', async () => {
    vi.stubEnv('PASSWORD_LOGIN', 'off');
    for (const out of [html(await ForgotPasswordPage()), html(await ResetPasswordPage({ params: Promise.resolve({ token: 't' }) }))]) {
      expect(out).not.toContain('<form');
      expect(out).toContain('href="/login"');
      expect(out).toMatch(/LeftHandDev/);
    }
  });
});

describe('admin settings', () => {
  it('the password form shows while on and is replaced by a pointer to LeftHandDev when off', () => {
    expect(html(createElement(AdminPasswordGate))).toMatch(/Your password/);
    vi.stubEnv('PASSWORD_LOGIN', 'off');
    const out = html(createElement(AdminPasswordGate));
    expect(out).not.toContain('type="password"');
    expect(out).toMatch(/LeftHandDev/);
  });
});
