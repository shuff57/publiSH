/**
 * Find-or-create a customer by email, safely under concurrency.
 *
 * - The email is normalised (trim + lowercase).
 * - Legacy rows may hold mixed-case emails, so lookup is case-insensitive,
 *   preferring the row whose stored email is already exactly lowercase
 *   (the one login/password-reset can find), then the oldest.
 * - Otherwise an atomic INSERT ... ON CONFLICT(email) DO UPDATE ... RETURNING
 *   returns the existing id when a concurrent request inserted it first,
 *   instead of a UNIQUE-violation 500.
 *
 * Never overwrites profile fields of an existing row; callers decide that.
 */
export async function upsertCustomerByEmail(
  db: D1Database,
  input: { name: string; email: string; phone?: string | null; address?: string | null }
): Promise<{ id: number; existed: boolean } | null> {
  const email = normalizeEmail(input.email);
  const existing = await db
    .prepare(
      'SELECT id FROM customers WHERE lower(email) = ? ORDER BY (email = ?) DESC, id LIMIT 1'
    )
    .bind(email, email)
    .first<{ id: number }>();
  if (existing) return { id: existing.id, existed: true };

  const ins = await db
    .prepare(
      `INSERT INTO customers (name, email, phone, address) VALUES (?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET email = excluded.email
       RETURNING id`
    )
    .bind(input.name, email, input.phone ?? null, input.address ?? null)
    .first<{ id: number }>();
  return ins ? { id: ins.id, existed: false } : null;
}

export function normalizeEmail(email: string): string {
  return String(email).trim().toLowerCase();
}
