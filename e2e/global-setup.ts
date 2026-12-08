// 1. A throwaway admin on staging. It is signed in WITHOUT a password: the sign-in is LeftHandDev now, so the
//    session cookie is minted here with the staging Worker's AUTH_SECRET (E2E_AUTH_SECRET, set in your shell
//    from the same private place `wrangler secret put AUTH_SECRET` came from; never written to a file or
//    committed) and saved as the signed-in browser state e2e/.auth/admin.json (gitignored, deleted by the
//    teardown). Its admin_users row gets a random password nobody knows.
// 2. A fixture piece on the current menu (limited run, cheap), so the checkout specs never use up
//    the owner's real pieces.
import { chromium, type FullConfig } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomPasswordCredentials } from '../scripts/admin-seed';
import { sessionStorageState } from './session-token';
import { ADMIN_STATE, AUTH_DIR, E2E_ADMIN, saveFixture, stagingSql } from './staging';

export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0].use.baseURL!;
  const secret = process.env.E2E_AUTH_SECRET;
  if (!secret) throw new Error('Set E2E_AUTH_SECRET to the staging Worker’s AUTH_SECRET: the e2e tests mint their own session instead of signing in.');
  mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });

  const { hash, salt } = await randomPasswordCredentials();
  stagingSql(`DELETE FROM admin_users WHERE email = '${E2E_ADMIN}'`);
  stagingSql(`INSERT INTO admin_users (email, password_hash, salt) VALUES ('${E2E_ADMIN}', '${hash}', '${salt}')`);
  const [admin] = stagingSql<{ id: number }>(`SELECT id FROM admin_users WHERE email = '${E2E_ADMIN}'`);

  const state = await sessionStorageState({ secret, baseURL, user: { id: String(admin.id), email: E2E_ADMIN, role: 'admin' } });
  writeFileSync(ADMIN_STATE, JSON.stringify(state), { mode: 0o600 });

  const browser = await chromium.launch();
  const page = await (await browser.newContext({ baseURL, storageState: ADMIN_STATE })).newPage();
  // The minted session must be one staging accepts (right AUTH_SECRET): the admin API answers 401 otherwise.
  const probe = await page.request.get('/api/auth/session');
  const session = (await probe.json()) as { user?: { role?: string } } | null;
  if (session?.user?.role !== 'admin') throw new Error('Staging did not accept the minted session: is E2E_AUTH_SECRET the staging Worker’s AUTH_SECRET?');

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
