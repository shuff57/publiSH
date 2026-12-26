// Tokenize SQL in source order. A quote or comment consumes its entire token
// before scanning for parameters again. SQLite block comments end at the first */.
// SQLite identifiers can also contain dollar signs and non-ASCII characters.
const sqlTokens = /'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|\?(\d*)(site(?![\w$\u0080-\uFFFF]))?/g;

// Resolve ?site parameters inside the SQL statement, so an operation spanning
// 0137 still addresses the same row. Other fields can contain either spelling.
export function siteStatement<T>(db: { prepare(sql: string): { bind(...values: unknown[]): T } }, sql: string, ...values: unknown[]): T {
  let next = 0;
  const query = sql.replace(sqlTokens, (token, number: string | undefined, site: string | undefined) => {
    if (number === undefined) return token;
    const index = number ? Number(number) - 1 : next;
    next = Math.max(next, index + 1);
    const parameter = '?' + number;
    if (!site || (values[index] !== '3d4u' && values[index] !== '4u3d')) return parameter;
    // Keep one placeholder in its original slot. Only this use of the value
    // is rewritten, even when an unmarked parameter shares the same slot.
    return `(CASE WHEN EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'site_key_4u3d_migrated') THEN '4u3d' ELSE replace(${parameter}, '4u3d', '3d4u') END)`;
  });
  return db.prepare(query).bind(...values);
}
