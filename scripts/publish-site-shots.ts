#!/usr/bin/env tsx
/**
 * Card pictures for publiSH's Templates page: the top of each template's demo page (app/demo/[key]) at
 * 1280x800, saved as 800x500 webp in public/templates/cards/<key>.webp.
 * Needs the demo site running locally:  SITE=showcase npx next dev --webpack -p 8798
 *
 *   npx tsx scripts/publish-site-shots.ts             every template
 *   npx tsx scripts/publish-site-shots.ts kiln barber  only these
 *   npx tsx scripts/publish-site-shots.ts --keys      print every template key (scripts/deploy-demo.sh)
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { TEMPLATES } from '../components/site-sections/templates';

const base = process.env.DEMO_URL ?? 'http://localhost:8798';
const OUT = 'public/templates/cards';

async function main() {
  const only = process.argv.slice(2);
  const list = TEMPLATES.filter((t) => !only.length || only.includes(t.key));
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(() =>
      document.addEventListener('DOMContentLoaded', () => {
        const st = document.createElement('style');
        st.textContent = 'nextjs-portal{display:none!important}';
        document.head.appendChild(st);
      })
    );
    const page = await ctx.newPage();
    for (const t of list) {
      const res = await page.goto(`${base}/demo/${t.key}?in=viewer&shot=1`, { waitUntil: 'networkidle' });
      if (!res?.ok()) throw new Error(`${t.key}: ${res?.status()}`);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(700);
      const png = await page.screenshot();
      await sharp(png).resize(800, 500).webp({ quality: 80 }).toFile(`${OUT}/${t.key}.webp`);
      console.log('saved', t.key);
    }
  } finally {
    await browser.close();
  }
}

if (process.argv.includes('--keys')) console.log(TEMPLATES.map((t) => t.key).join(' '));
else main().catch((e) => {
  console.error(e);
  process.exit(1);
});
