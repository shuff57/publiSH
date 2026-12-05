// Private listings (Admin → Custom): saving, the secret link, status, and that checkout only takes one
// with its token, before it expires, once.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { getListing, getListingByToken, isExpired, listListings, privateLineOk, saveListing } from '@/lib/private-listings';
import { getPiecesForCheckout, listLoosePieces } from '@/lib/catalog';
import { validateListing } from '@/lib/catalog-validate';

let sqlite: DatabaseSync;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;
beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  db = d1(sqlite);
});

const input = { name: 'Teal lattice vase', story: 'As agreed.', price: 120, images: [], forNote: 'Avery', expiresOn: '2099-01-31' };

describe('private listings', () => {
  it('saves a one-off piece with a secret token, kept out of the menu and the admin piece list', async () => {
    const id = await saveListing(db, input);
    const l = (await getListing(db, id))!;
    expect(l.token).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(l.status).toBe('open');
    expect(l.piece.stock).toEqual({ kind: 'limited', total: 1, remaining: 1 });
    expect(l.piece.menuId).toBeNull();
    expect((await getListingByToken(db, l.token))?.piece.id).toBe(id);
    expect(await getListingByToken(db, 'nope')).toBeNull();
    expect(await listLoosePieces(db)).toEqual([]);
    expect((await listListings(db)).map((x) => x.piece.id)).toEqual([id]);
  });

  it('is paid once its stock is gone, and editing never puts it back on sale', async () => {
    const id = await saveListing(db, input);
    sqlite.exec(`UPDATE products SET stock_qty = 0 WHERE id = ${id}`);
    expect((await getListing(db, id))!.status).toBe('paid');
    await saveListing(db, { ...input, price: 99 }, id);
    const l = (await getListing(db, id))!;
    expect(l.status).toBe('paid');
    expect(l.piece.price).toBe(99);
  });

  it('expires at the end of its day; no date means never', async () => {
    const id = await saveListing(db, { ...input, expiresOn: '2020-01-01' });
    expect((await getListing(db, id))!.status).toBe('expired');
    expect(isExpired('2020-01-01 23:59:59', Date.parse('2020-01-01T23:00:00Z'))).toBe(false);
    expect(isExpired(null)).toBe(false);
  });

  it('checkout sees the token and expiry, and only the right token passes', async () => {
    const id = await saveListing(db, input);
    const token = (await getListing(db, id))!.token;
    const found = (await getPiecesForCheckout(db, [id])).get(id)!;
    expect(found.onCurrentMenu).toBe(false);
    const row = { private_token: found.privateToken, private_expires_at: found.privateExpiresAt };
    expect(privateLineOk(row, token)).toBe(true);
    expect(privateLineOk(row, 'wrong')).toBe(false);
    expect(privateLineOk(row, undefined)).toBe(false);
    expect(privateLineOk({ ...row, private_expires_at: '2020-01-01 23:59:59' }, token)).toBe(false);
    expect(privateLineOk({ private_token: null }, token)).toBe(false);
  });

  it('validates the form', () => {
    expect(validateListing({ ...input, price: '0.25' })).toMatchObject({ ok: false });
    expect(validateListing({ ...input, name: '' })).toMatchObject({ ok: false });
    expect(validateListing({ ...input, expiresOn: '31/01/2099' })).toMatchObject({ ok: false });
    expect(validateListing({ ...input, expiresOn: '' })).toMatchObject({ ok: true, value: { expiresOn: null } });
    expect(validateListing({ ...input, images: ['javascript:alert(1)'] })).toMatchObject({ ok: false });
  });
});
