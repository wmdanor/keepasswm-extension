import { EFF_LARGE_WORDS } from './eff-large-wordlist';
import { randomInt } from './password';

const WORDS = EFF_LARGE_WORDS.trim().split(/\s+/);
const SUFFIX_RANGE = 90;

function clampWordCount(wordCount: number): number {
  return Math.max(3, Math.min(10, Math.floor(wordCount)));
}

export function generatePassphrase(wordCount = 5, separator = '-'): string {
  const words: string[] = [];
  for (let i = 0; i < clampWordCount(wordCount); i++) {
    const word = WORDS[randomInt(WORDS.length)]!;
    words.push(i === 0 ? word[0]!.toUpperCase() + word.slice(1) : word);
  }
  const suffix = randomInt(SUFFIX_RANGE) + 10;
  return `${words.join(separator)}${separator}${suffix}`;
}

/** Entropy of the random choices made, which is what an attacker who knows the wordlist faces. */
export function passphraseEntropyBits(wordCount: number): number {
  return Math.floor(
    clampWordCount(wordCount) * Math.log2(WORDS.length) + Math.log2(SUFFIX_RANGE),
  );
}
