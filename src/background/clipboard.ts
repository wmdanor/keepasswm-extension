let clearTimer: ReturnType<typeof setTimeout> | null = null;
let copiedDigest: string | null = null;

async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Empties the clipboard if it still holds the last secret copied from the popup. */
export async function clearCopiedSecret(): Promise<void> {
  if (clearTimer) clearTimeout(clearTimer);
  clearTimer = null;
  const expected = copiedDigest;
  copiedDigest = null;
  if (!expected) return;
  try {
    if ((await digest(await navigator.clipboard.readText())) === expected) {
      await navigator.clipboard.writeText('');
    }
  } catch {
    // Another application owns the clipboard, so our secret is no longer on it
  }
}

export async function scheduleClipboardClear(value: string, seconds: number): Promise<void> {
  if (clearTimer) clearTimeout(clearTimer);
  clearTimer = null;
  copiedDigest = null;
  if (seconds <= 0 || !value) return;
  const next = await digest(value);
  if (clearTimer) clearTimeout(clearTimer);
  copiedDigest = next;
  clearTimer = setTimeout(() => void clearCopiedSecret(), seconds * 1000);
}
