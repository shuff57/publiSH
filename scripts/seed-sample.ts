#!/usr/bin/env tsx
/**
 * Load the sample Winter and Harvest menus into the LOCAL D1 database, so the shop has
 * something to show before the maker adds real pieces. Safe to re-run: it replaces the
 * sample menus (matched by slug) and their pieces, and leaves everything else alone.
 *
 *   npm run db:migrate:local && npm run seed:sample
 *   npm run seed:sample -- --staging     (the private staging copy on workers.dev)
 *
 * Local or staging only. There is deliberately no way to point it at production.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MENUS, PIECES, type Piece } from './sample-menu';
import { D1_PROD_NAME, D1_STAGING_NAME } from './site-target';

const q = (v: string | number | null | undefined): string =>
  v == null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`;

function stockCols(p: Piece): [string, number, number | null, number | null] {
  const s = p.stock;
  if (s.kind === 'limited') return ['limited', s.remaining, s.total, null];
  if (s.kind === 'in-stock') return ['in-stock', s.qty, null, null];
  return ['made-to-order', 0, null, s.leadDays];
}

const slugs = MENUS.map((m) => q(m.slug)).join(', ');
const sql: string[] = [
  `DELETE FROM products WHERE menu_id IN (SELECT id FROM menus WHERE slug IN (${slugs}));`,
  `DELETE FROM menus WHERE slug IN (${slugs});`,
  // Retire any other current menu so the sample Winter menu can be current.
  `UPDATE menus SET status = 'past' WHERE status = 'current';`,
];

for (const m of MENUS) {
  sql.push(
    `INSERT INTO menus (slug, title, served, status, accent, note, cover, courses) VALUES (${[
      q(m.slug),
      q(m.title),
      q(m.served),
      q(m.status),
      q(m.accent),
      q(m.note),
      q(m.cover),
      q(JSON.stringify(m.courses.map((c) => c.name))),
    ].join(', ')});`
  );
  let position = 0;
  for (const course of m.courses) {
    for (const slug of course.pieces) {
      const p = PIECES.find((x) => x.slug === slug);
      if (!p) throw new Error(`Sample menu ${m.slug} lists unknown piece ${slug}`);
      const [kind, qty, total, lead] = stockCols(p);
      sql.push(
        `INSERT INTO products (slug, name, price, images, description, menu_id, course, short, material, care,
           stock_kind, stock_qty, stock_total, lead_days, finishes, size_options, personalization, visible, position)
         VALUES (${[
           q(p.slug),
           q(p.name),
           p.price,
           q(JSON.stringify(p.images)),
           q(p.story),
           `(SELECT id FROM menus WHERE slug = ${q(m.slug)})`,
           q(p.course),
           q(p.short),
           q(p.material),
           q(p.care),
           q(kind),
           qty,
           total ?? 'NULL',
           lead ?? 'NULL',
           q(JSON.stringify(p.finishes ?? [])),
           q(JSON.stringify(p.sizes ?? [])),
           p.personalization ? q(JSON.stringify(p.personalization)) : 'NULL',
           1,
           position++,
         ].join(', ')});`
      );
    }
  }
}

const dir = mkdtempSync(path.join(tmpdir(), '4u3d-seed-'));
const file = path.join(dir, 'sample.sql');
writeFileSync(file, sql.join('\n') + '\n');
try {
  const staging = process.argv.includes('--staging');
  const target = staging
    ? [D1_STAGING_NAME, '--remote', '--env', 'staging']
    : [D1_PROD_NAME, '--local'];
  execFileSync('npx', ['wrangler', 'd1', 'execute', ...target, `--file=${file}`], {
    stdio: 'inherit',
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' },
  });
  console.log(`\nLoaded ${MENUS.length} sample menus and ${PIECES.length} pieces into the ${process.argv.includes('--staging') ? 'staging' : 'local'} database.`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
