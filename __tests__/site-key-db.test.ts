import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { siteStatement } from '@/lib/site-key-db';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

describe('site-key statements', () => {
  let sqlite: DatabaseSync;
  let db: D1Database;
  beforeEach(() => {
    sqlite = openMemoryDb();
    db = d1(sqlite);
  });
  afterEach(() => { sqlite.close(); });

  it('ignores placeholder syntax in quoted strings, identifiers and comments', async () => {
    const row = await siteStatement(db, `
      SELECT 'it''s ?site -- ?3' AS "?5site" /* ?7site */,
             ?site AS [site?], -- ?9site
             ? AS \`value\`\`?site\`,
             ?site AS "other""?site"
    `, '4u3d', '4u3d', 'example').first();
    expect(row).toEqual({ '?5site': "it's ?site -- ?3", 'site?': '3d4u', 'value`?site': '4u3d', 'other"?site': 'example' });
  });

  it('preserves SQLite numbering in subqueries and rewrites only the marked use of shared slots', async () => {
    const read = () => siteStatement(db, `
      SELECT (SELECT ?3site) AS physical, ?3 AS original, ? AS tail,
             (SELECT ?1site) AS legacy_physical, ?1 AS legacy_original, ?2 AS middle,
             ? AS last
    `, '3d4u', 'keep', '4u3d', '3d4u', 'last').first();
    const original = { original: '4u3d', tail: '3d4u', legacy_original: '3d4u', middle: 'keep', last: 'last' };
    expect(await read()).toEqual({ ...original, physical: '3d4u', legacy_physical: '3d4u' });
    sqlite.exec('CREATE TABLE site_key_4u3d_migrated (applied INTEGER PRIMARY KEY)');
    expect(await read()).toEqual({ ...original, physical: '4u3d', legacy_physical: '4u3d' });
  });

  it('preserves implicit aliases whose SQLite identifier starts with site', async () => {
    const row = await siteStatement(db, 'SELECT ?site$label, ?2siteé, ?site_2, ?site2, ?site AS physical',
      '4u3d', '4u3d', '4u3d', '4u3d', '4u3d').first();
    expect(row).toEqual({ site$label: '4u3d', siteé: '4u3d', site_2: '4u3d', site2: '4u3d', physical: '3d4u' });
  });
});
