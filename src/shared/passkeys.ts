export const MAX_PASSKEY_DEPTH = 8;
export const MAX_PASSKEY_NODES = 512;
export const MAX_PASSKEY_ARRAY_LENGTH = 128;
export const MAX_PASSKEY_KEYS = 64;
export const MAX_PASSKEY_STRING_LENGTH = 16_384;
export const MAX_PASSKEY_BUFFER_BYTES = 12_288;
export const MAX_PASSKEY_JSON_BYTES = 65_536;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const utf8Encoder = new TextEncoder();

const arrayBufferByteLength = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  'byteLength',
)?.get;

function isArrayBuffer(value: unknown): value is ArrayBuffer {
  if (!value || typeof value !== 'object' || !arrayBufferByteLength) return false;
  try {
    arrayBufferByteLength.call(value);
    return true;
  } catch {
    return false;
  }
}

/** Unlike `instanceof`, also recognizes buffers created in another frame without trusting Symbol.toStringTag. */
export function isBufferSource(value: unknown): value is BufferSource {
  return ArrayBuffer.isView(value) || isArrayBuffer(value);
}

/**
 * Validates and copies WebAuthn `publicKey` options with strict bounds on depth, node count,
 * container sizes, string/buffer sizes, cycles, and final UTF-8 JSON size.
 */
export function sanitizePublicKeyOptions(
  input: unknown,
  encodeBuffer?: (buffer: BufferSource) => string,
): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || isBufferSource(input)) {
    throw new Error('Invalid passkey options');
  }

  let nodes = 0;
  const active = new WeakSet<object>();

  const visit = (value: unknown, depth: number): unknown => {
    if (++nodes > MAX_PASSKEY_NODES) {
      throw new Error('Passkey options exceed node limit');
    }
    if (value === null || typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        throw new Error('Passkey options contain an invalid number');
      }
      return value;
    }
    if (typeof value === 'string') {
      if (value.length > MAX_PASSKEY_STRING_LENGTH) {
        throw new Error('Passkey options contain an oversized string');
      }
      return value;
    }
    if (typeof value !== 'object') {
      throw new Error('Passkey options contain an unsupported value');
    }

    if (isBufferSource(value)) {
      if (!encodeBuffer) {
        throw new Error('Passkey options contain raw binary data');
      }
      if (value.byteLength > MAX_PASSKEY_BUFFER_BYTES) {
        throw new Error('Passkey options contain an oversized buffer');
      }
      const encoded = encodeBuffer(value);
      if (encoded.length > MAX_PASSKEY_STRING_LENGTH) {
        throw new Error('Passkey options contain an oversized buffer');
      }
      return encoded;
    }

    if (depth >= MAX_PASSKEY_DEPTH) {
      throw new Error('Passkey options exceed nesting limit');
    }
    if (active.has(value)) {
      throw new Error('Passkey options contain a circular reference');
    }
    active.add(value);
    try {
      if (Array.isArray(value)) {
        if (value.length > MAX_PASSKEY_ARRAY_LENGTH) {
          throw new Error('Passkey options contain an oversized array');
        }
        const out: unknown[] = new Array(value.length);
        for (let i = 0; i < value.length; i++) {
          const item = value[i];
          if (item === undefined || typeof item === 'function') {
            throw new Error('Passkey options contain an unsupported array element');
          }
          out[i] = visit(item, depth + 1);
        }
        return out;
      }

      const out: Record<string, unknown> = Object.create(null);
      const src = value as Record<string, unknown>;
      const keys = Object.keys(src);
      if (keys.length > MAX_PASSKEY_KEYS) {
        throw new Error('Passkey options contain too many properties');
      }
      for (const key of keys) {
        if (key.length > MAX_PASSKEY_STRING_LENGTH) {
          throw new Error('Passkey options contain an oversized key');
        }
        if (FORBIDDEN_KEYS.has(key)) continue;
        const prop = src[key];
        if (prop === undefined || typeof prop === 'function') continue;
        out[key] = visit(prop, depth + 1);
      }
      return out;
    } finally {
      active.delete(value);
    }
  };

  const sanitized = visit(input, 0) as Record<string, unknown>;
  const json = JSON.stringify(sanitized);
  if (utf8Encoder.encode(json).byteLength > MAX_PASSKEY_JSON_BYTES) {
    throw new Error('Passkey options exceed size limit');
  }
  return sanitized;
}
