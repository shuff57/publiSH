#!/usr/bin/env tsx
/**
 * Screenshots the designed templates for the Templates gallery cards (public/templates/previews,
 * 640x400 webp: the top of each page at 1280x800, with its sample business name, site header
 * hidden). Needs `npx next dev --webpack -p 8797` running on the local database. A throwaway admin
 * with a random password is made for the run and removed afterwards.
 *
 *   npx tsx scripts/template-previews.ts            every designed template
 *   npx tsx scripts/template-previews.ts kiln bakery   only these
 *   FULL=1 npx tsx scripts/template-previews.ts      also whole-page shots in /tmp for checking
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { hashPassword } from '../lib/auth/password';
import { TEMPLATES } from '../components/site-sections/templates';
import { D1_PROD_NAME } from './site-target';

const base = 'http://localhost:8797';
const ADMIN = 'template-previews@local.test';
const OUT = 'public/templates/previews';
const sql = (s: string) => execFileSync('npx', ['wrangler', 'd1', 'execute', D1_PROD_NAME, '--local', '--command', s], { stdio: 'ignore' });

async function main() {
  const only = process.argv.slice(2);
  const list = TEMPLATES.filter((t) => t.ownLook && (!only.length || only.includes(t.key)));
  mkdirSync(OUT, { recursive: true });
  if (process.env.FULL) mkdirSync('/tmp/template-previews', { recursive: true });
  const password = randomBytes(18).toString('base64url');
  const { hash, salt } = await hashPassword(password);
  sql(`DELETE FROM admin_users WHERE email = '${ADMIN}'; INSERT INTO admin_users (email, password_hash, salt) VALUES ('${ADMIN}', '${hash}', '${salt}');`);
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(() =>
      document.addEventListener('DOMContentLoaded', () => {
        const st = document.createElement('style');
        // The card shows the template, not the site: no header, no dev badge.
        st.textContent = 'nextjs-portal{display:none!important} body > header, header[class*="Header"]{display:none!important}';
        document.head.appendChild(st);
      })
    );
    const page = await ctx.newPage();
    await page.goto(`${base}/login?callbackUrl=/admin`);
    await page.locator('#email').fill(ADMIN);
    await page.locator('#password').fill(password);
    await page.locator('form').filter({ has: page.locator('#password') }).locator('button[type="submit"]').click();
    await page.waitForURL((u) => u.pathname.startsWith('/admin'), { timeout: 90_000 });
    for (const t of list) {
      await page.goto(`${base}/builder/home?template=${t.key}&sample=1`, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(600);
      const png = await page.screenshot();
      await sharp(png).resize(640, 400).webp({ quality: 80 }).toFile(`${OUT}/${t.key}.webp`);
      if (process.env.FULL) {
        for (let y = 0; y < 8000; y += 500) {
          await page.evaluate((v) => window.scrollTo(0, v), y);
          await page.waitForTimeout(80);
        }
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(500);
        await page.screenshot({ path: `/tmp/template-previews/${t.key}-full.png`, fullPage: true });
      }
      console.log('saved', t.key);
    }
  } finally {
    await browser.close();
    sql(`DELETE FROM admin_users WHERE email = '${ADMIN}';`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
