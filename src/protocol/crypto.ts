import nacl from 'tweetnacl';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface KeyPairB64 {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
  publicKeyB64: string;
}

export function generateKeyPair(): KeyPairB64 {
  const pair = nacl.box.keyPair();
  return {
    publicKey: pair.publicKey,
    secretKey: pair.secretKey,
    publicKeyB64: toBase64(pair.publicKey),
  };
}

export function generateNonce(): Uint8Array {
  return nacl.randomBytes(nacl.box.nonceLength);
}

export function generateClientId(): string {
  return toBase64(nacl.randomBytes(nacl.box.nonceLength));
}

/**
 * Matches libsodium's sodium_increment(n, 24): little-endian unsigned integer + 1.
 */
export function incrementNonce(nonce: Uint8Array): Uint8Array {
  const next = new Uint8Array(nonce);
  let carry = 1;
  for (let i = 0; i < next.length && carry > 0; i++) {
    const sum = next[i]! + carry;
    next[i] = sum & 0xff;
    carry = sum >> 8;
  }
  return next;
}

export function incrementNonceB64(nonceB64: string): string {
  return toBase64(incrementNonce(fromBase64(nonceB64)));
}

export function encryptPayload(
  payload: Record<string, unknown>,
  nonce: Uint8Array,
  serverPublicKey: Uint8Array,
  clientSecretKey: Uint8Array,
): string {
  const plaintext = textEncoder.encode(JSON.stringify(payload));
  const box = nacl.box(plaintext, nonce, serverPublicKey, clientSecretKey);
  return toBase64(box);
}

export function decryptPayload<T = Record<string, unknown>>(
  encryptedB64: string,
  nonceB64: string,
  serverPublicKey: Uint8Array,
  clientSecretKey: Uint8Array,
): T {
  const ciphertext = fromBase64(encryptedB64);
  const nonce = fromBase64(nonceB64);
  const opened = nacl.box.open(ciphertext, nonce, serverPublicKey, clientSecretKey);
  if (!opened) {
    throw new Error('Failed to decrypt message from KeePassWM');
  }
  return JSON.parse(textDecoder.decode(opened)) as T;
}
