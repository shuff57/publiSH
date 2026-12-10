// Preview passwords the owner board can show again (lib/preview-login.ts): sealed by the script with the
// board's public key, opened only with its private key, kept only for previews and trials.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { clearPreviewLogin, makePreviewLoginKeys, openPassword, readSealedLogins, sealPassword, showsPreviewLogin, storePreviewLoginSql } from '@/lib/preview-login';
import { applyAction } from '@/lib/trials';
import { CONTENT_TABLES as SITE_EXPORT_TABLES } from '@/lib/site-export';
import { boardPublicKey } from '../scripts/preview-owner';
import { d1, openMemoryDb } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';

function db(upTo = Infinity) {
  const sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql') && Number(n.slice(0, 4)) <= upTo).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  if (upTo >= 63) sqlite.exec(TEST_LEDGER_SQL);
  return sqlite;
}

describe('sealing', () => {
  it('opens with its own private key only', async () => {
    const a = await makePreviewLoginKeys();
    const b = await makePreviewLoginKeys();
    const sealed = await sealPassword(a.publicKey, 'calm-river-4821');
    expect(sealed).not.toContain('calm-river');
    expect(await openPassword(a.privateKey, sealed)).toBe('calm-river-4821');
    expect(await openPassword(b.privateKey, sealed)).toBeNull();
    expect(await openPassword(undefined, sealed)).toBeNull();
    expect(await openPassword(a.privateKey, 'not-base64!')).toBeNull();
  });

  it('only previews and trials show it', () => {
    expect(['preview', 'trial', 'paused'].every((s) => showsPreviewLogin(s as never))).toBe(true);
    expect(showsPreviewLogin('customer')).toBe(false);
    expect(showsPreviewLogin('taken_down')).toBe(false);
  });

  it('the stored SQL takes only a site key and base64', () => {
    expect(storePreviewLoginSql('testcandles', 'QUJD+/=')).toContain("preview_login = 'QUJD+/='");
    expect(() => storePreviewLoginSql("x'; DROP TABLE hosted_sites; --", 'QUJD')).toThrow();
    expect(() => storePreviewLoginSql('testcandles', "QUJD'")).toThrow();
  });
});

describe('the board database', () => {
  it('keeps it, then forgets it when the site becomes a customer or is taken down', async () => {
    const sqlite = db();
    sqlite.exec(storePreviewLoginSql('testcandles', 'QUJD'));
    sqlite.exec(storePreviewLoginSql('testdiner', 'REVG'));
    expect(await readSealedLogins(d1(sqlite))).toEqual(new Map([['testcandles', 'QUJD'], ['testdiner', 'REVG']]));
    await applyAction(d1(sqlite), 'testcandles', 'pause', null);
    expect((await readSealedLogins(d1(sqlite))).has('testcandles')).toBe(true);
    await applyAction(d1(sqlite), 'testcandles', 'customer', null);
    await applyAction(d1(sqlite), 'testdiner', 'takedown', null);
    expect((await readSealedLogins(d1(sqlite))).size).toBe(0);
  });

  it('before migration 0067 nothing is kept and nothing breaks', async () => {
    const sqlite = db(66);
    expect((await readSealedLogins(d1(sqlite))).size).toBe(0);
    await clearPreviewLogin(d1(sqlite), 'testcandles');
    await applyAction(d1(sqlite), 'testcandles', 'customer', null);
  });

  it('is never in a site export', () => {
    expect(SITE_EXPORT_TABLES).not.toContain('hosted_sites');
  });
});

describe('the board keys in wrangler.toml', () => {
  it('reads a board’s public key from its own vars only', () => {
    const toml = '[env.showcase.vars]\nSITE = "showcase"\n\n[env.showcase-stage.vars]\nSITE = "showcase"\nPREVIEW_LOGIN_PUBLIC_KEY = "QUJD+/="\n\n[[env.showcase-stage.d1_databases]]\nbinding = "DB"\n';
    expect(boardPublicKey(toml, 'showcase')).toBeNull();
    expect(boardPublicKey(toml, 'showcase-stage')).toBe('QUJD+/=');
    expect(boardPublicKey(toml, 'nope')).toBeNull();
  });
});
