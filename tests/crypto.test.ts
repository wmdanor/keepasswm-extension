import { describe, expect, it } from 'vitest';
import {
  decryptPayload,
  encryptPayload,
  generateKeyPair,
  generateNonce,
  incrementNonce,
  toBase64,
} from '@protocol/crypto';

describe('protocol/crypto', () => {
  it('increments 24-byte nonces in little-endian order with carry', () => {
    const nonce = new Uint8Array(24);
    nonce[0] = 0xff;
    nonce[1] = 0xff;
    nonce[2] = 0x05;

    const next = incrementNonce(nonce);
    expect(next[0]).toBe(0x00);
    expect(next[1]).toBe(0x00);
    expect(next[2]).toBe(0x06);
    // Original buffer must not be mutated
    expect(nonce[0]).toBe(0xff);
  });

  it('encrypts and decrypts JSON payloads between client and server keypairs', () => {
    const client = generateKeyPair();
    const server = generateKeyPair();
    const nonce = generateNonce();

    const encrypted = encryptPayload(
      { action: 'get-logins', url: 'https://example.com' },
      nonce,
      server.publicKey,
      client.secretKey,
    );

    const decrypted = decryptPayload<{ action: string; url: string }>(
      encrypted,
      toBase64(nonce),
      client.publicKey,
      server.secretKey,
    );

    expect(decrypted).toEqual({
      action: 'get-logins',
      url: 'https://example.com',
    });
  });

  it('throws on tampered ciphertext', () => {
    const client = generateKeyPair();
    const server = generateKeyPair();
    const nonce = generateNonce();

    const encrypted = encryptPayload({ secret: 'top' }, nonce, server.publicKey, client.secretKey);
    const corrupted = encrypted.slice(0, -4) + 'AAAA';

    expect(() =>
      decryptPayload(corrupted, toBase64(nonce), client.publicKey, server.secretKey),
    ).toThrow();
  });
});
