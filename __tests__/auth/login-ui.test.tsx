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
import SignInNotice from '@/app/login/SignInNotice';
import { readFileSync } from 'node:fs';
import path from 'node:path';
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

  it('from the admin it is the owner’s way in: said so, and no account to create', () => {
    for (const from of ['/admin', '/admin/pieces', '/admin?x=1']) {
      const out = login({ passwordLogin: true, lhdReady: true }, `callbackUrl=${encodeURIComponent(from)}`);
      expect(out).toContain('>Sign in to change your site</h1>');
      expect(out).not.toContain('Create account');
      expect(out).toContain('Forgot password?');
    }
    for (const from of ['/account', '/administrator', 'https://evil.example/admin']) {
      const out = login({ passwordLogin: true, lhdReady: true }, `callbackUrl=${encodeURIComponent(from)}`);
      expect(out).toContain('>Sign In</h1>');
      expect(out).toContain('Create account');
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

describe('sign-in: one filled button and a reason for the name', () => {
  it('with LeftHandDev and the password form together, only LeftHandDev is filled', () => {
    const out = login({ passwordLogin: true, lhdReady: true });
    expect(out).toMatch(/class="btn btn-full"[^>]*data-track="login_lefthanddev"/);
    expect(out).toMatch(/class="btn-outline btn-full"[^>]*data-track="login_submit"/);
    expect(out).toContain('LeftHandDev is the account that signs you in across our sites.');
  });
  it('with only the password form, its button is the filled one and LeftHandDev is not explained', () => {
    const out = login({ passwordLogin: true, lhdReady: false });
    expect(out).toMatch(/class="btn btn-full"[^>]*data-track="login_submit"/);
    expect(out).not.toContain('signs you in across our sites');
  });
});

describe('a refused sign-in says what to do next', () => {
  const notice = (p: Record<string, unknown>) => html(createElement(SignInNotice as never, p));
  const src = readFileSync(path.join(process.cwd(), 'app/login/LoginClient.tsx'), 'utf8');

  it('keeps the same wording, in a full-width notice with Reset your password and Sign in with LeftHandDev', () => {
    const out = notice({ message: 'Invalid email or password', reset: true, lefthanddev: { onClick: () => {} } });
    expect(out).toMatch(/<div class="auth-notice" role="alert"><p class="auth-notice-text">Invalid email or password<\/p>/);
    expect(out).toContain('<a href="/forgot-password">Reset your password</a>');
    expect(out).toMatch(/<button type="button" class="auth-notice-link">Sign in with LeftHandDev<\/button>/);
  });

  it('LeftHandDev through publiSH is a link; with no LeftHandDev there is no such link', () => {
    expect(notice({ message: 'm', reset: true, lefthanddev: { href: 'https://publish.example/login' } }))
      .toContain('<a href="https://publish.example/login">Sign in with LeftHandDev</a>');
    const none = notice({ message: 'm', reset: true });
    expect(none).not.toContain('LeftHandDev');
    expect(none).toContain('Reset your password');
  });

  it('a failed connection gets no links, only the message', () => {
    expect(notice({ message: 'Something went wrong. Please try again.', reset: false })).not.toContain('auth-notice-next');
  });

  it('the sign-in form keeps both refusal wordings and passes the LeftHandDev way the page actually has', () => {
    expect(src).toContain("'Invalid email or password'");
    expect(src).toContain("'Too many failed sign-in attempts. Please wait up to 15 minutes and try again.'");
    expect(src).toMatch(/lhdReady \? \{ onClick: \(\) => signIn\('lefthanddev', \{ callbackUrl \}\) \}\s*: publishLoginUrl \? \{ href: publishLoginUrl \} : undefined/);
    expect(src).not.toContain('form-error auth-error" role="alert">{error}');
  });

  it('says "Still signing in…" under the button after three seconds, in a status line that is always there', () => {
    expect(src).toMatch(/setTimeout\(\(\) => setSlow\(true\), 3000\)/);
    expect(src).toContain("{loading && slow ? 'Still signing in…' : ''}");
    const out = login({ passwordLogin: true, lhdReady: true });
    expect(out).toMatch(/data-track="login_submit"[^>]*>Sign In<\/button><p class="auth-still" role="status"><\/p>/);
    expect(login({ passwordLogin: false, lhdReady: true })).not.toContain('auth-still');
  });
});
