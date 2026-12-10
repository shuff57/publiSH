// The owner's edited copies of the policy pages (migration 0078, docs/policy-picker-design.md slice 2).
// A page shows its copy while one exists; "Back to ready-made" deletes it (its versions stay).
import type { Block, PolicyPage } from './policy-blocks';
import { FEATURE_LABELS, currentFeatures, readyMadeDate, type Feature } from './policy-ready-made';
import type { BusinessKind } from './privacy-kinds';

export const KEEP_VERSIONS = 10;

export interface PolicyDoc {
  page: PolicyPage;
  blocks: Block[];
  basedOnKind: BusinessKind;
  basedOnDate: string;
  features: Feature[];
  editedAt: string;
}

interface Row {
  page: string;
  blocks: string;
  based_on_kind: string;
  based_on_date: string;
  features: string;
  edited_at: string;
}

function parse(row: Row | null): PolicyDoc | null {
  if (!row) return null;
  try {
    const blocks = JSON.parse(row.blocks) as Block[];
    if (!Array.isArray(blocks)) return null;
    const features = JSON.parse(row.features) as Feature[];
    return { page: row.page as PolicyPage, blocks, basedOnKind: row.based_on_kind as BusinessKind, basedOnDate: row.based_on_date, features: Array.isArray(features) ? features : [], editedAt: row.edited_at };
  } catch (err) {
    console.error('[policy-docs] a saved copy is unreadable; showing the ready-made page', err);
    return null;
  }
}

/** The page's edited copy, or null. A database without migration 0078 has none: the ready-made page shows. */
export async function getPolicyDoc(db: D1Database, page: PolicyPage): Promise<PolicyDoc | null> {
  try {
    return parse(await db.prepare('SELECT page, blocks, based_on_kind, based_on_date, features, edited_at FROM policy_docs WHERE page = ?').bind(page).first<Row>());
  } catch (err) {
    console.error('[policy-docs] read failed; showing the ready-made page', err);
    return null;
  }
}

export async function listPolicyDocs(db: D1Database): Promise<PolicyDoc[]> {
  try {
    const { results } = await db.prepare('SELECT page, blocks, based_on_kind, based_on_date, features, edited_at FROM policy_docs').all<Row>();
    return (results ?? []).map((r) => parse(r)).filter((d): d is PolicyDoc => !!d);
  } catch {
    return [];
  }
}

async function addVersion(db: D1Database, page: PolicyPage, blocks: Block[], note: string, now: Date) {
  await db.batch([
    db.prepare('INSERT INTO policy_doc_versions (page, blocks, note, created_at) VALUES (?, ?, ?, ?)').bind(page, JSON.stringify(blocks), note, now.toISOString()),
    db
      .prepare(`DELETE FROM policy_doc_versions WHERE page = ?1 AND id NOT IN (SELECT id FROM policy_doc_versions WHERE page = ?1 ORDER BY id DESC LIMIT ?2)`)
      .bind(page, KEEP_VERSIONS),
  ]);
}

/** First copy, taken from the ready-made page. Refuses when a copy already exists. */
export async function createPolicyDoc(db: D1Database, page: PolicyPage, d: { blocks: Block[]; kind: BusinessKind; date: string; features: Feature[] }, now = new Date()): Promise<boolean> {
  const res = await db
    .prepare('INSERT OR IGNORE INTO policy_docs (page, blocks, based_on_kind, based_on_date, features, edited_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(page, JSON.stringify(d.blocks), d.kind, d.date, JSON.stringify(d.features), now.toISOString())
    .run();
  if (!(res.meta?.changes ?? 0)) return false;
  await addVersion(db, page, d.blocks, 'Copied from the ready-made policy', now);
  return true;
}

export async function savePolicyDoc(db: D1Database, page: PolicyPage, blocks: Block[], note = 'Saved', now = new Date()): Promise<boolean> {
  const res = await db.prepare('UPDATE policy_docs SET blocks = ?, edited_at = ? WHERE page = ?').bind(JSON.stringify(blocks), now.toISOString(), page).run();
  if (!(res.meta?.changes ?? 0)) return false;
  await addVersion(db, page, blocks, note, now);
  return true;
}

/** "Back to ready-made": the copy goes; its versions stay, so it can be looked at or restored later. */
export async function discardPolicyDoc(db: D1Database, page: PolicyPage, now = new Date()): Promise<boolean> {
  const doc = await getPolicyDoc(db, page);
  if (!doc) return false;
  await addVersion(db, page, doc.blocks, 'Before going back to the ready-made policy', now);
  await db.prepare('DELETE FROM policy_docs WHERE page = ?').bind(page).run();
  return true;
}

export interface PolicyVersion {
  id: number;
  note: string;
  createdAt: string;
}

export async function listPolicyVersions(db: D1Database, page: PolicyPage): Promise<PolicyVersion[]> {
  try {
    const { results } = await db.prepare('SELECT id, note, created_at FROM policy_doc_versions WHERE page = ? ORDER BY id DESC LIMIT ?').bind(page, KEEP_VERSIONS).all<{ id: number; note: string; created_at: string }>();
    return (results ?? []).map((r) => ({ id: r.id, note: r.note, createdAt: r.created_at }));
  } catch {
    return [];
  }
}

export async function getPolicyVersion(db: D1Database, page: PolicyPage, id: number): Promise<Block[] | null> {
  const row = await db.prepare('SELECT blocks FROM policy_doc_versions WHERE page = ? AND id = ?').bind(page, id).first<{ blocks: string }>();
  try {
    const blocks = row ? (JSON.parse(row.blocks) as Block[]) : null;
    return Array.isArray(blocks) ? blocks : null;
  } catch {
    return null;
  }
}

/** What to tell the owner about a copy (the cost of editing): parts the site has gained, and a newer ready-made version. */
export interface PolicyNotice {
  kind: 'features' | 'ready-made';
  text: string;
}

export async function policyNotices(db: D1Database, doc: PolicyDoc): Promise<PolicyNotice[]> {
  const out: PolicyNotice[] = [];
  const now = await currentFeatures(db);
  const gained = now.filter((f) => !doc.features.includes(f));
  if (gained.length) {
    out.push({ kind: 'features', text: `Your site now has ${gained.map((f) => FEATURE_LABELS[f]).join(', ')}. Your wording doesn't mention ${gained.length === 1 ? 'it' : 'them'}.` });
  }
  const ready = readyMadeDate(doc.page, doc.basedOnKind);
  if (ready > doc.basedOnDate) {
    out.push({ kind: 'ready-made', text: `The ready-made version changed on ${ready}. Read it with Read the ready-made version, or start again from it.` });
  }
  return out;
}
