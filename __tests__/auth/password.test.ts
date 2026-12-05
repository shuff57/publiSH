import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword } from '@/lib/auth/password';

describe('hashPassword / verifyPassword', () => {
  it('produces a hash and salt', async () => {
    const { hash, salt } = await hashPassword('testpassword123');
    expect(hash).toHaveLength(64); // 32 bytes hex
    expect(salt).toHaveLength(32); // 16 bytes hex
  });

  it('verifyPassword returns true for correct password', async () => {
    const { hash, salt } = await hashPassword('mySecret!');
    const valid = await verifyPassword('mySecret!', hash, salt);
    expect(valid).toBe(true);
  });

  it('verifyPassword returns false for wrong password', async () => {
    const { hash, salt } = await hashPassword('mySecret!');
    const valid = await verifyPassword('wrongpassword', hash, salt);
    expect(valid).toBe(false);
  });

  it('different passwords produce different hashes', async () => {
    const a = await hashPassword('password1');
    const b = await hashPassword('password2');
    expect(a.hash).not.toBe(b.hash);
  });

  it('same password with different salts produces different hashes', async () => {
    const a = await hashPassword('samepassword');
    const b = await hashPassword('samepassword');
    // Different salts → different hashes
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
  });
});
