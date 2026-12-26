// Migration 0121: the owner board's minutes log gains the 'newsletters' and 'seo' setup parts. SQLite can't change a
// CHECK, so marketing_minutes is rebuilt; this checks it on a copy that already has rows, as live publiSH does.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

const DIR = path.join(process.cwd(), 'migrations');
const FILES = readdirSync(DIR).filter((n) => n.endsWith('.sql')).sort();
const MIGRATION = '0121_setup_parts_newsletters_seo.sql';
const apply = (db: DatabaseSync, files: string[]) => {
  for (const f of files) db.exec(readFileSync(path.join(DIR, f), 'utf8'));
};
const rows = (db: DatabaseSync) => db.prepare('SELECT id, site_key, day, part, minutes, note, created_at FROM marketing_minutes ORDER BY id').all();
const columns = (db: DatabaseSync) => db.prepare(`SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info('marketing_minutes') ORDER BY cid`).all();
const indexes = (db: DatabaseSync) =>
  db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'marketing_minutes' AND sql IS NOT NULL ORDER BY name`).all();

describe('migration 0121', () => {
  it('is the next file after 0120 and before 0123', () => {
    expect(FILES).toContain(MIGRATION);
    const i = FILES.indexOf(MIGRATION);
    expect(FILES[i - 1] < MIGRATION && MIGRATION < FILES[i + 1]).toBe(true);
  });

  it('rebuilds marketing_minutes keeping every row, id and column and its index, and allows the two new parts', () => {
    const db = openMemoryDb();
    apply(db, FILES.filter((f) => f < MIGRATION));
    const insert = db.prepare('INSERT INTO marketing_minutes (id, site_key, day, part, minutes, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    insert.run(1, 'testcandles', '2026-12-10', 'site', 90, 'Pages and photos', '2026-12-10 18:00:00');
    insert.run(2, 'testcandles', '2026-12-11', 'help', 15, '', '2026-12-11 09:30:00');
    insert.run(7, 'testdiner', '2026-12-12', 'mail', 40, 'Mailbox move, “quotes” and émojis 🎉', '2026-12-12 20:15:00');
    // A new part is refused before 0121 (the board says it couldn't be saved).
    expect(() => insert.run(8, 'testdiner', '2026-12-13', 'newsletters', 20, '', '2026-12-13 10:00:00')).toThrow(/CHECK/);
    const before = { rows: rows(db), columns: columns(db), indexes: indexes(db) };
    expect(before.rows).toHaveLength(3);

    apply(db, [MIGRATION]);

    expect(rows(db)).toEqual(before.rows);
    expect(columns(db)).toEqual(before.columns);
    expect(indexes(db)).toEqual(before.indexes);
    expect(indexes(db).map((r) => (r as { name: string }).name)).toEqual(['marketing_minutes_site']);
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE name LIKE 'marketing_minutes%' ORDER BY name`).all()).toEqual([{ name: 'marketing_minutes' }, { name: 'marketing_minutes_site' }]);
    // The two new parts go in; anything else, or no minutes, is still refused.
    const stmt = db.prepare('INSERT INTO marketing_minutes (site_key, day, part, minutes) VALUES (?, ?, ?, ?) RETURNING id');
    const add = (...args: unknown[]) => stmt.all(...args)[0] as { id: number };
    const a = add('testdiner', '2026-12-13', 'newsletters', 20);
    const b = add('testdiner', '2026-12-13', 'seo', 30);
    // New ids carry on after the highest kept one.
    expect(a.id).toBeGreaterThan(7);
    expect(b.id).toBeGreaterThan(a.id);
    expect(() => add('testdiner', '2026-12-13', 'bogus', 10)).toThrow(/CHECK/);
    expect(() => add('testdiner', '2026-12-13', 'seo', 0)).toThrow(/CHECK/);
    // Defaults still apply.
    expect(db.prepare('SELECT note, created_at IS NOT NULL AS dated FROM marketing_minutes WHERE id = ?').all(a.id)).toEqual([{ note: '', dated: 1 }]);
    // Every later migration still applies on top.
    apply(db, FILES.filter((f) => f > MIGRATION));
  });

  it('carries the id counter over, so an id deleted before the migration is never handed out again', () => {
    for (const rowsLeft of [1, 0]) {
      const db = openMemoryDb();
      apply(db, FILES.filter((f) => f < MIGRATION));
      const insert = db.prepare('INSERT INTO marketing_minutes (site_key, day, part, minutes) VALUES (?, ?, ?, ?)');
      for (let i = 0; i < 5; i++) insert.run('testcandles', '2026-12-10', 'site', 10);
      // The newest rows deleted (all of them in the second pass): the old counter is 5.
      db.exec(rowsLeft ? 'DELETE FROM marketing_minutes WHERE id > 1' : 'DELETE FROM marketing_minutes');
      apply(db, [MIGRATION]);
      expect(db.prepare(`SELECT name, seq FROM sqlite_sequence WHERE name LIKE 'marketing_minutes%'`).all(), String(rowsLeft)).toEqual([{ name: 'marketing_minutes', seq: 5 }]);
      const next = db.prepare(`INSERT INTO marketing_minutes (site_key, day, part, minutes) VALUES ('testdiner', '2026-12-13', 'seo', 5) RETURNING id`).all()[0] as { id: number };
      expect(next.id, String(rowsLeft)).toBe(6);
    }
  });

  it('adds the stalled-campaign state: one email_send_state row at most, the hold and the logged choice on campaigns', () => {
    const db = openMemoryDb();
    apply(db, FILES);
    const cols = (db.prepare(`SELECT name FROM pragma_table_info('email_campaigns')`).all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['held_at', 'released_at', 'held_choice', 'held_choice_at', 'held_choice_by']));
    db.exec(`INSERT INTO email_send_state (id, tracked_since) VALUES (1, '2027-01-01 00:00:00')`);
    expect(() => db.exec(`INSERT INTO email_send_state (id) VALUES (2)`)).toThrow(/CHECK/);
    db.exec(`INSERT INTO email_campaigns (subject, held_choice) VALUES ('a', 'send'), ('b', 'drop'), ('c', NULL)`);
    expect(() => db.exec(`INSERT INTO email_campaigns (subject, held_choice) VALUES ('d', 'maybe')`)).toThrow(/CHECK/);
  });

  it('on an empty table too, and the whole set applies from scratch', () => {
    const db = openMemoryDb();
    apply(db, FILES);
    expect(rows(db)).toEqual([]);
    expect(indexes(db).map((r) => (r as { name: string }).name)).toEqual(['marketing_minutes_site']);
  });
});
