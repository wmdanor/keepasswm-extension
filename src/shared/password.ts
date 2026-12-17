import type { PasswordGenOptions, PasswordStrengthResult } from './types';

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';
const SYMBOLS = '!@#$%^&*()-_=+[]{}|;:,.<>?';
const AMBIGUOUS = new Set(['0', 'O', 'o', '1', 'l', 'I', '|']);

const WORDLIST = [
  'amber', 'anchor', 'apricot', 'atlas', 'aurora', 'bamboo', 'beacon', 'breeze',
  'canyon', 'cedar', 'cipher', 'cobalt', 'comet', 'coral', 'crimson', 'crystal',
  'delta', 'drift', 'ember', 'emerald', 'falcon', 'fjord', 'flint', 'forest',
  'frost', 'galaxy', 'glacier', 'granite', 'harbor', 'hazel', 'horizon', 'indigo',
  'island', 'ivory', 'jasper', 'juniper', 'kestrel', 'lagoon', 'lantern', 'laurel',
  'linden', 'lotus', 'magnet', 'maple', 'marble', 'meadow', 'mercury', 'mineral',
  'monarch', 'nebula', 'nectar', 'obsidian', 'olive', 'onyx', 'opal', 'orbit',
  'orchid', 'osprey', 'pebble', 'phoenix', 'pine', 'planet', 'plaza', 'prism',
  'quartz', 'quiver', 'raven', 'redwood', 'ridge', 'ripple', 'river', 'saffron',
  'sage', 'sapphire', 'sequoia', 'shadow', 'sierra', 'silver', 'solstice', 'sparrow',
  'spruce', 'summit', 'timber', 'topaz', 'torrent', 'tundra', 'umber', 'valley',
  'velvet', 'verbena', 'vertex', 'violet', 'voyager', 'walnut', 'willow', 'zephyr',
];

function randomInt(max: number): number {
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

export function generateLocalPassword(opts: PasswordGenOptions): string {
  const length = Math.max(8, Math.min(128, Math.floor(opts.length)));
  const pools: string[] = [];
  if (opts.lowercase) pools.push(filterAmbiguous(LOWER, opts.excludeAmbiguous));
  if (opts.uppercase) pools.push(filterAmbiguous(UPPER, opts.excludeAmbiguous));
  if (opts.digits) pools.push(filterAmbiguous(DIGITS, opts.excludeAmbiguous));
  if (opts.symbols) pools.push(filterAmbiguous(SYMBOLS, opts.excludeAmbiguous));

  if (pools.length === 0) {
    pools.push(LOWER, UPPER, DIGITS);
  }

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

export function generatePassphrase(wordCount = 5, separator = '-'): string {
  const count = Math.max(3, Math.min(10, Math.floor(wordCount)));
  const words: string[] = [];
  for (let i = 0; i < count; i++) {
    const word = WORDLIST[randomInt(WORDLIST.length)]!;
    words.push(i === 0 ? word[0]!.toUpperCase() + word.slice(1) : word);
  }
  const suffix = randomInt(90) + 10;
  return `${words.join(separator)}${separator}${suffix}`;
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  if (!password) {
    return { quality: 'empty', label: 'Empty', entropyBits: 0, score: 0 };
  }

  let charsetSize = 0;
  if (/[a-z]/.test(password)) charsetSize += 26;
  if (/[A-Z]/.test(password)) charsetSize += 26;
  if (/[0-9]/.test(password)) charsetSize += 10;
  if (/[^a-zA-Z0-9]/.test(password)) charsetSize += 32;

  const uniqueChars = new Set(password).size;
  const varietyFactor = Math.min(1, uniqueChars / Math.max(1, password.length * 0.65));
  const rawEntropy = password.length * Math.log2(Math.max(2, charsetSize));
  const entropyBits = Math.round(rawEntropy * (0.6 + 0.4 * varietyFactor));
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
