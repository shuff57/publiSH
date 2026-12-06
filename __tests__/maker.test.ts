// 4U3D maker words: the migration seed, and the fallback when the table is missing. Since the page
// builder they only seed the built-in Home and Maker layouts. Runs the real migrations against node:sqlite.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { getMakerPage, SAMPLE_MAKER } from '@/lib/maker';

let sqlite: DatabaseSync;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  db = d1(sqlite);
});

describe('maker words', () => {
  it('the migration seeds the same sample copy the code falls back to', async () => {
    expect(await getMakerPage(db)).toEqual(SAMPLE_MAKER);
  });

  it('falls back to the sample when the table is missing', async () => {
    sqlite.exec('DROP TABLE maker_page');
    expect(await getMakerPage(db)).toEqual(SAMPLE_MAKER);
  });
});
