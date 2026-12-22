import type { PasswordGenOptions, PasswordStrengthResult } from './types';

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';
const SYMBOLS = '!@#$%^&*()-_=+[]{}|;:,.<>?';
const AMBIGUOUS = new Set(['0', 'O', 'o', '1', 'l', 'I', '|']);

export function randomInt(max: number): number {
  if (max <= 0) return 0;
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / max) * max;
  let value: number;
  do {
    crypto.getRandomValues(buf);
    value = buf[0] ?? 0;
  } while (value >= limit);
  return value % max;
}

function filterAmbiguous(chars: string, exclude: boolean): string {
  if (!exclude) return chars;
  return [...chars].filter((ch) => !AMBIGUOUS.has(ch)).join('');
}

function clampLength(length: number): number {
  return Math.max(8, Math.min(128, Math.floor(length)));
}

function characterPools(opts: PasswordGenOptions): string[] {
  const pools: string[] = [];
  if (opts.lowercase) pools.push(filterAmbiguous(LOWER, opts.excludeAmbiguous));
  if (opts.uppercase) pools.push(filterAmbiguous(UPPER, opts.excludeAmbiguous));
  if (opts.digits) pools.push(filterAmbiguous(DIGITS, opts.excludeAmbiguous));
  if (opts.symbols) pools.push(filterAmbiguous(SYMBOLS, opts.excludeAmbiguous));
  return pools.length > 0 ? pools : [LOWER, UPPER, DIGITS];
}

export function generateLocalPassword(opts: PasswordGenOptions): string {
  const length = clampLength(opts.length);
  const pools = characterPools(opts);
  const combined = pools.join('');
  const chars: string[] = [];

  // Guarantee at least one character from each selected pool
  for (const pool of pools) {
    if (chars.length < length && pool.length > 0) {
      chars.push(pool[randomInt(pool.length)]!);
    }
  }

  while (chars.length < length) {
    chars.push(combined[randomInt(combined.length)]!);
  }

  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = tmp;
  }

  return chars.join('');
}

/**
 * Entropy of the random choices made. This cannot be worked out from a password someone chose:
 * rating those takes a dictionary, which KeePassXC has and shows for every entry.
 */
export function passwordEntropyBits(opts: PasswordGenOptions): number {
  return Math.floor(clampLength(opts.length) * Math.log2(characterPools(opts).join('').length));
}

export function rateEntropy(entropyBits: number): PasswordStrengthResult {
  const score = Math.min(100, Math.round((entropyBits / 110) * 100));

  if (entropyBits < 32) {
    return { quality: 'bad', label: 'Very Weak', entropyBits, score };
  }
  if (entropyBits < 48) {
    return { quality: 'poor', label: 'Weak', entropyBits, score };
  }
  if (entropyBits < 68) {
    return { quality: 'weak', label: 'Fair', entropyBits, score };
  }
  if (entropyBits < 92) {
    return { quality: 'good', label: 'Good', entropyBits, score };
  }
  return { quality: 'excellent', label: 'Excellent', entropyBits, score };
}
