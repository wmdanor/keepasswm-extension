import { describe, expect, it } from 'vitest';
import {
  generateLocalPassword,
  passwordEntropyBits,
  rateEntropy,
} from '@shared/password';
import { generatePassphrase, passphraseEntropyBits } from '@shared/passphrase';

describe('shared/password', () => {
  it('generates password respecting length and character classes', () => {
    const pw = generateLocalPassword({
      length: 24,
      uppercase: true,
      lowercase: true,
      digits: true,
      symbols: true,
      excludeAmbiguous: true,
    });

    expect(pw).toHaveLength(24);
    expect(/[A-Z]/.test(pw)).toBe(true);
    expect(/[a-z]/.test(pw)).toBe(true);
    expect(/[0-9]/.test(pw)).toBe(true);
    expect(/[^A-Za-z0-9]/.test(pw)).toBe(true);
    expect(/[0Oo1lI|]/.test(pw)).toBe(false);
  });

  it('generates multi-word passphrases with numeric suffix', () => {
    const phrase = generatePassphrase(5, '-');
    const parts = phrase.split('-');
    expect(parts).toHaveLength(6);
    expect(/^\d{2}$/.test(parts[5]!)).toBe(true);
    expect(passphraseEntropyBits(5)).toBeGreaterThanOrEqual(70);
  });

  it('rates generated passwords by the choices that made them', () => {
    const all = { uppercase: true, lowercase: true, digits: true, symbols: true };
    const opts = { ...all, length: 20, excludeAmbiguous: false };
    expect(passwordEntropyBits(opts)).toBe(Math.floor(20 * Math.log2(62 + 26)));
    expect(rateEntropy(passwordEntropyBits(opts)).quality).toBe('excellent');

    const digitsOnly = { length: 8, uppercase: false, lowercase: false, digits: true, symbols: false };
    expect(rateEntropy(passwordEntropyBits({ ...digitsOnly, excludeAmbiguous: false })).quality).toBe('bad');
  });
});
