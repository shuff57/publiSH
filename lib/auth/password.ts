/**
 * Password hashing using Web Crypto API (PBKDF2).
 * Uses ONLY crypto.subtle and crypto.getRandomValues — compatible with Cloudflare Workers.
 * bcrypt/argon2/Node.js crypto are NOT available on Workers.
 */

import { bufferToHex, hexToBuffer, constantTimeEqual } from './hex';

const ITERATIONS = 100_000;
const HASH_BYTES = 32;
const SALT_BYTES = 16;

async function deriveKey(password: string, saltBuffer: ArrayBuffer): Promise<ArrayBuffer> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  return crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBuffer, iterations: ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    HASH_BYTES * 8
  );
}

export async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const saltBuffer = crypto.getRandomValues(new Uint8Array(SALT_BYTES)).buffer;
  const hashBuffer = await deriveKey(password, saltBuffer);
  return {
    hash: bufferToHex(hashBuffer),
    salt: bufferToHex(saltBuffer),
  };
}

export async function verifyPassword(
  password: string,
  hash: string,
  salt: string
): Promise<boolean> {
  const saltBuffer = hexToBuffer(salt);
  const hashBuffer = await deriveKey(password, saltBuffer);
  return constantTimeEqual(bufferToHex(hashBuffer), hash);
}
