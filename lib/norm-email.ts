// An email address as the site stores and compares it. Its own module with no imports, so the Worker entry's scheduled
// jobs (custom-worker.js: relative imports only) can use it too; lib/contacts.ts re-exports it.
export function normEmail(email: string): string {
  return String(email ?? '').trim().toLowerCase();
}

/**
 * The mailbox an address delivers to, for LIMITS and opt-outs only (never to send to): lower case, no "+tag" in the
 * local part, and for Gmail no dots and one domain (googlemail.com is gmail.com). So robin+1@gmail.com,
 * r.obin@googlemail.com and Robin@gmail.com all count as robin@gmail.com.
 */
export function mailboxKey(email: string): string {
  const e = normEmail(email);
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  let local = e.slice(0, at).split('+')[0];
  let domain = e.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local || e.slice(0, at)}@${domain}`;
}

/**
 * mailboxKey as an SQL expression over the column `col` (SQLite / D1), so rows stored before any key was kept are still
 * found by mailbox (lib/first-order.ts). Same rules; tested against mailboxKey (__tests__/first-order.test.ts).
 */
export function mailboxSql(col: string): string {
  const e = `lower(trim(${col}))`;
  const at = `instr(${e}, '@')`;
  const local = `substr(${e}, 1, ${at} - 1)`;
  const domain = `substr(${e}, ${at} + 1)`;
  const untagged = `CASE WHEN instr(${local}, '+') > 0 THEN substr(${local}, 1, instr(${local}, '+') - 1) ELSE ${local} END`;
  const box = `CASE WHEN ${domain} IN ('gmail.com', 'googlemail.com') THEN replace(${untagged}, '.', '') ELSE ${untagged} END`;
  const dom = `CASE WHEN ${domain} = 'googlemail.com' THEN 'gmail.com' ELSE ${domain} END`;
  return `(CASE WHEN ${at} < 2 THEN ${e} ELSE (CASE WHEN ${box} = '' THEN ${local} ELSE ${box} END) || '@' || ${dom} END)`;
}
