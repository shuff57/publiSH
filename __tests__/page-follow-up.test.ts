import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { followUpChanges, readFollowUp, saveFollowUp } from '@/lib/ai/follow-up';
import { d1, openMemoryDb } from './helpers/sqlite-d1';

it('keeps saved answers when a question changes and keeps pages and fields independent', async () => {
  const sqlite = openMemoryDb();
  sqlite.exec(readFileSync('migrations/0124_page_follow_up.sql', 'utf8'));
  const db = d1(sqlite);
  const repair = '["faq","items.0.a","Repairs","sample"]';
  const pickup = '["faq","items.1.a","Pickup","sample"]';
  const question = 'How long do repairs take?';
  const answer = { question, answer: 'Usually five days.' };

  await saveFollowUp(db, 'home', [{ key: repair, question }, { key: pickup, question: 'When can I pick up?' }]);
  await saveFollowUp(db, 'home', [{ key: repair, answer }]);
  await saveFollowUp(db, 'home', [{ key: repair, question: 'How long do repairs take in summer?' }]);
  await saveFollowUp(db, 'maker', [{ key: repair, question: 'When are you open?' }]);

  expect(await readFollowUp(db, 'home')).toEqual({
    [repair]: { question: 'How long do repairs take in summer?', answer },
    [pickup]: { question: 'When can I pick up?' },
  });
  expect(await readFollowUp(db, 'maker')).toEqual({ [repair]: { question: 'When are you open?' } });

  await saveFollowUp(db, 'home', [{ key: repair, answer: null }]);
  expect((await readFollowUp(db, 'home'))[repair]).toEqual({ question: 'How long do repairs take in summer?' });
  sqlite.close();
});

it('rejects an oversized or empty update and accepts blank answers as an explicit edit', () => {
  const key = '["faq","items.0.a","Repairs","sample"]';
  expect(followUpChanges([{ key }])).toBeNull();
  expect(followUpChanges([{ key, answer: { question: 'How long?', answer: 'x'.repeat(600) } }])).toBeNull();
  expect(followUpChanges([{ key, answer: { question: 'How long?', answer: '' } }]))
    .toEqual([{ key, answer: { question: 'How long?', answer: '' } }]);
});
