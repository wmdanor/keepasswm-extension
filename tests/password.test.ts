import { describe, expect, it } from 'vitest';
import {
  evaluatePasswordStrength,
  generateLocalPassword,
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

  it('evaluates password strength consistently', () => {
    expect(evaluatePasswordStrength('').quality).toBe('empty');
    expect(evaluatePasswordStrength('1234').quality).toBe('bad');
    const generated = generateLocalPassword({
      length: 22,
      uppercase: true,
      lowercase: true,
      digits: true,
      symbols: true,
      excludeAmbiguous: false,
    });
    const strong = evaluatePasswordStrength(generated);
    expect(['good', 'excellent']).toContain(strong.quality);
    expect(strong.score).toBeGreaterThanOrEqual(80);
  });
});
