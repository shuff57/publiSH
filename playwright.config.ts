// End-to-end tests against the STAGING site (real Stripe sandbox, real webhook, real email).
//   npm run e2e                     # all specs
//   E2E_BASE_URL=... npm run e2e    # another deployment of the same code (never production)
// Global setup makes a throwaway admin (a session minted with E2E_AUTH_SECRET, no password) and a fixture piece on the
// current menu; teardown archives the piece and deletes the admin. See e2e/README.md.
import { defineConfig, devices } from '@playwright/test';

export const BASE_URL = process.env.E2E_BASE_URL ?? 'https://4u3d-staging.your-account.workers.dev';
if (/(3d4u|4u3d)\.lefthanddev\.com/.test(BASE_URL)) throw new Error('e2e must never run against production');

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  // Checkout specs share the fixture piece's stock count, so files run one at a time.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'e2e/.report' }]],
  outputDir: 'e2e/.results',
  use: {
    baseURL: BASE_URL,
    // ScrollReveal skips its slide-in under reduced motion, so links do not move while being tapped.
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] }, testIgnore: /checkout|go-live|custom|tax|guest-book|page-builder|site-style/ },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
});
