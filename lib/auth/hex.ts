export function bufferToHex(buf: Uint8Array | ArrayBuffer): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hexToBuffer(hex: string): ArrayBuffer {
  // Guard malformed input: parseInt on a non-hex pair returns NaN, which
  // Uint8Array silently coerces to 0 — that would mask bugs in any caller
  // that ever passes non-DB-sourced hex. Throw instead.
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new Error('Invalid hex string');
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes.buffer;
}

// Length-independent equality on equal-length strings. Workers don't expose
// crypto.subtle.timingSafeEqual, so we hand-roll a constant-time XOR-OR loop.
// (Length-mismatch returns early — fine here because PBKDF2 output is fixed.)
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
