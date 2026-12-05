export function formatPrice(price: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(price);
}

export function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export function parseJsonField<T>(value: string | null): T {
  if (!value) return [] as unknown as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return [] as unknown as T;
  }
}

export function serializeJsonField(value: unknown): string {
  return JSON.stringify(value);
}

/**
 * Cryptographically secure random ID using the Web Crypto API (works in Workers).
 * Returns lowercase alphanumeric.
 */
export function randomId(len: number): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

/**
 * Trims and clamps a string. Returns null if empty after trim. Used to enforce
 * length caps on user-supplied free-text fields before D1 inserts.
 */
export function clampString(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Line label with size, matching the checkout summary's "Name (M)" style.
 */
export function withSize(name: string, size: string | null | undefined): string {
  return size ? `${name} (${size})` : name;
}
