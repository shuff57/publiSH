// A drop store's short note and quick facts (components/admin-ui/PieceForm.tsx): checked, saved, and left alone by
// a save that doesn't send them.
import { describe, expect, it } from 'vitest';
import { validatePiece } from '@/lib/catalog-validate';
import { savePiece } from '@/lib/catalog';
import { d1, openMemoryDb } from './helpers/sqlite-d1';
import { readFileSync, readdirSync } from 'node:fs';

const body = { name: 'Vest', price: 250, images: [], finishes: [], sizes: [], stock: { kind: 'in-stock', qty: 1 }, visible: true };
const parsed = (extra: object) => {
  const v = validatePiece({ ...body, ...extra });
  if (!v.ok) throw new Error(v.error);
  return v.value;
};

describe('a drop store’s note and quick facts', () => {
  it('are trimmed, blank facts dropped, and too many refused', () => {
    expect(parsed({ note: ' Only a few left! ', quickFacts: [' True vintage ', ''] })).toMatchObject({ note: 'Only a few left!', quickFacts: ['True vintage'] });
    expect(validatePiece({ ...body, quickFacts: Array(9).fill('x') })).toEqual({ ok: false, error: 'Keep it to 8 quick facts.' });
    expect(parsed({})).not.toHaveProperty('note');
    expect(parsed({})).not.toHaveProperty('quickFacts');
  });

  it('are saved when sent, and kept by a save that sends neither', async () => {
    const sqlite = openMemoryDb();
    for (const f of readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'));
    const db = d1(sqlite);
    const id = await savePiece(db, parsed({ note: 'Only a few left!', quickFacts: ['True vintage'] }));
    const row = () => sqlite.prepare('SELECT note, quick_facts FROM products WHERE id = ?').all(id)[0] as { note: string; quick_facts: string };
    expect({ ...row() }).toEqual({ note: 'Only a few left!', quick_facts: '["True vintage"]' });
    await savePiece(db, parsed({}), id);
    expect({ ...row() }).toEqual({ note: 'Only a few left!', quick_facts: '["True vintage"]' });
    await savePiece(db, parsed({ note: '', quickFacts: [] }), id);
    expect({ ...row() }).toEqual({ note: '', quick_facts: '[]' });
  });
});
