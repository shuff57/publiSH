import { stableSiteKey } from './sites';

// The server supplies a per-admin, per-shop recovery key only after checking
// the admin session. The key stays in memory. Only ciphertext goes to disk.
const encode = (data: Uint8Array) => {
  let s = '';
  for (const n of data) s += String.fromCharCode(n);
  return btoa(s);
};
const decode = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const encoder = new TextEncoder();

export async function recoveryKey(secret: string, shop: string, id: string, email: string) {
  if (!id || !shop || secret.length < 32) return null;
  const root = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const scope = JSON.stringify(['product-recovery:v1', stableSiteKey(shop), id, email]);
  return encode(new Uint8Array(await crypto.subtle.sign('HMAC', root, encoder.encode(scope))));
}

export async function productRecovery(material: string, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, page?: string) {
  const bytes = decode(material);
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
  // Authenticate each page's identity and leave existing product drafts readable.
  const scope = page ? { additionalData: encoder.encode('page:v1:' + page) } : {};
  const slot = (page ? 'publish.page.v1.' + encodeURIComponent(page) + '.' : 'publish.product.v1.') + encode(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  let previous = storage.getItem(slot);
  let revision = 0;
  return {
    async read() {
      if (!previous) return null;
      const raw = decode(previous);
      const content = await crypto.subtle.decrypt({ name: 'AES-GCM', ...scope, iv: raw.slice(0, 12) }, key, raw.slice(12));
      return new TextDecoder().decode(content);
    },
    async write(value: string | null) {
      const current = ++revision;
      let next = null;
      if (value !== null) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', ...scope, iv }, key, encoder.encode(value));
        const raw = new Uint8Array(12 + cipher.byteLength);
        raw.set(iv);
        raw.set(new Uint8Array(cipher), 12);
        next = encode(raw);
      }
      // A slower encryption must never resurrect a discarded or saved draft.
      if (current !== revision) return false;
      if (storage.getItem(slot) !== previous) throw new Error('Product changed in another tab');
      if (next === null) storage.removeItem(slot);
      else storage.setItem(slot, next);
      previous = next;
      return true;
    },
  };
}
