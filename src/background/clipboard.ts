import { sha256Hex } from '@shared/digest';
import type { OffscreenRequest } from '@shared/types';

export const CLIPBOARD_ALARM = 'clear-clipboard';

// Kept in memory by the browser, never on disk, and still there after the background script stops
const KEY_COPIED_DIGEST = 'copied_digest';

/** Chromium only; not part of the Firefox type definitions. */
interface OffscreenApi {
  createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void>;
  closeDocument(): Promise<void>;
  hasDocument?(): Promise<boolean>;
}

interface RuntimeWithContexts {
  getContexts?(filter: { contextTypes: string[] }): Promise<Array<{ contextType: string }>>;
}

let timer: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<void> = Promise.resolve();

function enqueue(task: () => Promise<void>): Promise<void> {
  const next = queue.then(task, task);
  queue = next.catch(() => {});
  return next;
}

async function hasOpenOffscreenDocument(offscreen: OffscreenApi): Promise<boolean> {
  const runtime = browser.runtime as unknown as RuntimeWithContexts;
  if (typeof runtime.getContexts === 'function') {
    const contexts = await runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    return contexts.length > 0;
  }
  if (typeof offscreen.hasDocument === 'function') {
    return offscreen.hasDocument();
  }
  return false;
}

async function clearIfHolding(expected: string): Promise<void> {
  // Chromium's service worker has navigator.clipboard, but refuses to read it
  const { offscreen } = browser as unknown as { offscreen?: OffscreenApi };
  if (offscreen) {
    if (await hasOpenOffscreenDocument(offscreen)) {
      await offscreen.closeDocument().catch(() => {});
    }
    try {
      await offscreen.createDocument({
        url: 'offscreen/index.html',
        reasons: ['CLIPBOARD'],
        justification: 'Removes a copied password from the clipboard',
      });
    } catch (err) {
      // Handle a stale document when runtime.getContexts is unavailable
      const msg = err instanceof Error ? err.message : String(err);
      if (!/already exists|single offscreen/i.test(msg)) throw err;
    }
    try {
      await browser.runtime.sendMessage({
        type: 'OFFSCREEN_CLEAR_CLIPBOARD',
        digest: expected,
      } satisfies OffscreenRequest);
    } finally {
      await offscreen.closeDocument().catch(() => {});
    }
    return;
  }
  if ((await sha256Hex(await navigator.clipboard.readText())) === expected) {
    await navigator.clipboard.writeText('');
  }
}

/** Empties the clipboard if it still holds the last secret copied from the popup. */
export function clearCopiedSecret(): Promise<void> {
  return enqueue(async () => {
    clearTimeout(timer);
    timer = undefined;
    await browser.alarms.clear(CLIPBOARD_ALARM);
    const expected = (await browser.storage.session.get(KEY_COPIED_DIGEST))[KEY_COPIED_DIGEST];
    await browser.storage.session.remove(KEY_COPIED_DIGEST);
    if (!expected) return;
    try {
      await clearIfHolding(expected);
    } catch {
      // Another application owns the clipboard, so our secret is no longer on it
    }
  });
}

export function scheduleClipboardClear(value: string, seconds: number): Promise<void> {
  return enqueue(async () => {
    clearTimeout(timer);
    timer = undefined;
    await browser.alarms.clear(CLIPBOARD_ALARM);
    await browser.storage.session.remove(KEY_COPIED_DIGEST);
    if (seconds <= 0 || !value) return;
    await browser.storage.session.set({ [KEY_COPIED_DIGEST]: await sha256Hex(value) });
    browser.alarms.create(CLIPBOARD_ALARM, { when: Date.now() + seconds * 1000 });
    // Chromium delays alarms to 30 seconds or more, but keeps this script running for that long
    if (seconds < 30) timer = setTimeout(() => void clearCopiedSecret(), seconds * 1000);
  });
}
