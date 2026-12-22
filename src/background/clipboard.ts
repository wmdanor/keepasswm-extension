export const CLIPBOARD_ALARM = 'clear-clipboard';

// Kept in memory by Firefox, never on disk, and still there after the background script stops
const KEY_COPIED_DIGEST = 'copied_digest';

async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Empties the clipboard if it still holds the last secret copied from the popup. */
export async function clearCopiedSecret(): Promise<void> {
  const expected = (await browser.storage.session.get(KEY_COPIED_DIGEST))[KEY_COPIED_DIGEST];
  await browser.storage.session.remove(KEY_COPIED_DIGEST);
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
  await browser.alarms.clear(CLIPBOARD_ALARM);
  await browser.storage.session.remove(KEY_COPIED_DIGEST);
  if (seconds <= 0 || !value) return;
  await browser.storage.session.set({ [KEY_COPIED_DIGEST]: await digest(value) });
  browser.alarms.create(CLIPBOARD_ALARM, { when: Date.now() + seconds * 1000 });
}
