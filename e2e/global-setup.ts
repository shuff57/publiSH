// 1. A throwaway admin on staging. Its password is random, lives only in this process, and is
//    never written anywhere; only its hash goes to the database. The signed-in browser state is
//    saved to e2e/.auth/admin.json (gitignored, deleted by the teardown).
// 2. A fixture piece on the current menu (limited run, cheap), so the checkout specs never use up
//    the owner's real pieces.
import { chromium, type FullConfig } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { hashPassword } from '../lib/auth/password';
import { ADMIN_STATE, AUTH_DIR, E2E_ADMIN, saveFixture, stagingSql } from './staging';

export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0].use.baseURL!;
  mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });

  const password = randomBytes(24).toString('base64url');
  const { hash, salt } = await hashPassword(password);
  stagingSql(`DELETE FROM admin_users WHERE email = '${E2E_ADMIN}'`);
  stagingSql(`INSERT INTO admin_users (email, password_hash, salt) VALUES ('${E2E_ADMIN}', '${hash}', '${salt}')`);

  const browser = await chromium.launch();
  const page = await browser.newPage({ baseURL });
  await page.goto('/login?callbackUrl=/admin/pieces');
  await page.locator('#email').fill(E2E_ADMIN);
  await page.locator('#password').fill(password);
  await page.locator('button[type=submit]').click();
  // Match the path: the login URL itself carries callbackUrl=/admin/pieces.
  await page.waitForURL((u) => u.pathname === '/admin/pieces', { timeout: 30_000 });
  await page.context().storageState({ path: ADMIN_STATE });

  const [menu] = stagingSql<{ id: number; courses: string }>(`SELECT id, courses FROM menus WHERE status = 'current'`);
  if (!menu) throw new Error('Staging has no current menu; the checkout specs need one.');
  const course = (JSON.parse(menu.courses) as string[])[0] ?? 'E2E';
  const name = `E2E test piece ${Date.now()}`;
  const total = 50;
  const res = await page.request.post('/api/admin/pieces', {
    headers: { Origin: new URL(baseURL).origin },
    data: {
      name, menuId: menu.id, course, short: 'Made by the e2e tests. Not for sale.', story: '', material: 'PLA', care: '',
      price: 1, images: ['/placeholders/orange-vase.jpg'], finishes: [], sizes: [], personalization: null,
      stock: { kind: 'limited', total, remaining: total }, visible: true,
    },
  });
  const json = (await res.json()) as { success: boolean; data?: { id: number }; error?: string };
  if (!json.success || !json.data) throw new Error(`Could not create the fixture piece: ${json.error}`);
  const [row] = stagingSql<{ slug: string }>(`SELECT slug FROM products WHERE id = ${json.data.id}`);
  saveFixture({ pieceId: json.data.id, slug: row.slug, name, price: 1, total });
  await browser.close();
}
