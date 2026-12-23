import { sha256Hex } from '@shared/digest';
import type { OffscreenRequest } from '@shared/types';

export const CLIPBOARD_ALARM = 'clear-clipboard';

// Kept in memory by the browser, never on disk, and still there after the background script stops
const KEY_COPIED_DIGEST = 'copied_digest';

/** Chromium only; not part of the Firefox type definitions. */
interface OffscreenApi {
  createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void>;
  closeDocument(): Promise<void>;
}

let timer: ReturnType<typeof setTimeout> | undefined;

async function clearIfHolding(expected: string): Promise<void> {
  // Chromium's service worker has navigator.clipboard, but refuses to read it
  const { offscreen } = browser as unknown as { offscreen?: OffscreenApi };
  if (offscreen) {
    await offscreen.createDocument({
      url: 'offscreen/index.html',
      reasons: ['CLIPBOARD'],
      justification: 'Removes a copied password from the clipboard',
    });
    try {
      await browser.runtime.sendMessage({
        type: 'OFFSCREEN_CLEAR_CLIPBOARD',
        digest: expected,
      } satisfies OffscreenRequest);
    } finally {
      await offscreen.closeDocument();
    }
    return;
  }
  if ((await sha256Hex(await navigator.clipboard.readText())) === expected) {
    await navigator.clipboard.writeText('');
  }
}

/** Empties the clipboard if it still holds the last secret copied from the popup. */
export async function clearCopiedSecret(): Promise<void> {
  const expected = (await browser.storage.session.get(KEY_COPIED_DIGEST))[KEY_COPIED_DIGEST];
  await browser.storage.session.remove(KEY_COPIED_DIGEST);
  if (!expected) return;
  try {
    await clearIfHolding(expected);
  } catch {
    // Another application owns the clipboard, so our secret is no longer on it
  }
}

export async function scheduleClipboardClear(value: string, seconds: number): Promise<void> {
  clearTimeout(timer);
  await browser.alarms.clear(CLIPBOARD_ALARM);
  await browser.storage.session.remove(KEY_COPIED_DIGEST);
  if (seconds <= 0 || !value) return;
  await browser.storage.session.set({ [KEY_COPIED_DIGEST]: await sha256Hex(value) });
  browser.alarms.create(CLIPBOARD_ALARM, { when: Date.now() + seconds * 1000 });
  // Chromium delays alarms to 30 seconds or more, but keeps this script running for that long
  if (seconds < 30) timer = setTimeout(() => void clearCopiedSecret(), seconds * 1000);
}
