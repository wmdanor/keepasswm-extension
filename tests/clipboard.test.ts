import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = new Map<string, unknown>();
const createAlarm = vi.fn();
const clearAlarm = vi.fn(async () => true);
let clipboard = '';
const offscreen = { createDocument: vi.fn(async () => {}), closeDocument: vi.fn(async () => {}) };
const sendToOffscreen = vi.fn(async (_message: unknown) => true);

const browserApi = {
  storage: {
    session: {
      get: async (key: string) => (session.has(key) ? { [key]: session.get(key) } : {}),
      set: async (items: Record<string, unknown>) =>
        Object.entries(items).forEach(([k, v]) => session.set(k, v)),
      remove: async (key: string) => void session.delete(key),
    },
  },
  alarms: { create: createAlarm, clear: clearAlarm },
  runtime: { sendMessage: sendToOffscreen },
};

const readText = vi.fn(async () => clipboard);
Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: { readText, writeText: async (text: string) => void (clipboard = text) },
});

/** Imports the module afresh, as Firefox does after it stopped an idle background script. */
async function startBackground() {
  vi.resetModules();
  return import('@background/clipboard');
}

describe('background/clipboard', () => {
  beforeEach(() => {
    session.clear();
    vi.clearAllMocks();
    readText.mockImplementation(async () => clipboard);
    clipboard = 'secret';
    vi.stubGlobal('browser', browserApi);
  });

  afterEach(() => vi.useRealTimers());

  it('clears the secret even if the background script was stopped in between', async () => {
    const before = await startBackground();
    await before.scheduleClipboardClear('secret', 60);
    expect(createAlarm).toHaveBeenCalledWith(before.CLIPBOARD_ALARM, { when: expect.any(Number) });
    expect(JSON.stringify([...session])).not.toContain('secret');

    await (await startBackground()).clearCopiedSecret();
    expect(clipboard).toBe('');
  });

  it('leaves alone what was copied since', async () => {
    const { scheduleClipboardClear, clearCopiedSecret } = await startBackground();
    await scheduleClipboardClear('secret', 60);
    clipboard = 'something else';
    await clearCopiedSecret();
    expect(clipboard).toBe('something else');
  });

  it('cancels an earlier clear when clearing is turned off', async () => {
    const { scheduleClipboardClear, clearCopiedSecret } = await startBackground();
    await scheduleClipboardClear('secret', 60);
    createAlarm.mockClear();
    await scheduleClipboardClear('secret', 0);
    expect(clearAlarm).toHaveBeenCalled();
    expect(createAlarm).not.toHaveBeenCalled();
    await clearCopiedSecret();
    expect(clipboard).toBe('secret');
  });

  it('uses an offscreen page in Chromium, where the background script cannot read the clipboard', async () => {
    vi.stubGlobal('browser', { ...browserApi, offscreen });
    readText.mockRejectedValue(new Error('Read not supported in Worker'));
    const { scheduleClipboardClear, clearCopiedSecret } = await startBackground();
    await scheduleClipboardClear('secret', 60);
    sendToOffscreen.mockRejectedValueOnce(new Error('page crashed'));
    await clearCopiedSecret();
    expect(sendToOffscreen).toHaveBeenCalledWith({
      type: 'OFFSCREEN_CLEAR_CLIPBOARD',
      digest: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(offscreen.closeDocument).toHaveBeenCalledOnce();

    await clearCopiedSecret();
    expect(offscreen.createDocument).toHaveBeenCalledOnce();
  });

  it('does not wait for the alarm when Chromium would delay it, and restarts for a new copy', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { scheduleClipboardClear } = await startBackground();
    await scheduleClipboardClear('first', 15);
    await vi.advanceTimersByTimeAsync(10_000);
    await scheduleClipboardClear('secret', 15);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(clipboard).toBe('secret');
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(clipboard).toBe(''));
  });

  it('cancels pending timers and alarms when clearCopiedSecret runs early and serializes concurrent calls', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('browser', { ...browserApi, offscreen });
    const { scheduleClipboardClear, clearCopiedSecret } = await startBackground();
    await scheduleClipboardClear('secret', 15);
    clearAlarm.mockClear();

    await Promise.all([clearCopiedSecret(), clearCopiedSecret()]);
    expect(clearAlarm).toHaveBeenCalledWith('clear-clipboard');
    expect(offscreen.createDocument).toHaveBeenCalledOnce();
    expect(sendToOffscreen).toHaveBeenCalledOnce();
    expect(offscreen.closeDocument).toHaveBeenCalledOnce();

    // New copy scheduled while a clear runs must not have its digest wiped out by the earlier clear
    await Promise.all([clearCopiedSecret(), scheduleClipboardClear('newer', 60)]);
    expect(session.size).toBe(1);
    vi.advanceTimersByTime(20_000);
    expect(offscreen.createDocument).toHaveBeenCalledOnce();
  });

  it('cleans up stale offscreen documents via getContexts and recovers from already-exists errors', async () => {
    const getContexts = vi.fn(async () => [{ contextType: 'OFFSCREEN_DOCUMENT' }]);
    vi.stubGlobal('browser', {
      ...browserApi,
      runtime: { ...browserApi.runtime, getContexts },
      offscreen,
    });
    const { scheduleClipboardClear, clearCopiedSecret } = await startBackground();
    await scheduleClipboardClear('secret', 60);
    await clearCopiedSecret();
    expect(getContexts).toHaveBeenCalledWith({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    expect(offscreen.closeDocument).toHaveBeenCalledTimes(2);
    expect(offscreen.createDocument).toHaveBeenCalledOnce();
    expect(sendToOffscreen).toHaveBeenCalledOnce();

    // Fallback when runtime.getContexts is absent and createDocument reports a stale document
    vi.clearAllMocks();
    vi.stubGlobal('browser', { ...browserApi, offscreen });
    offscreen.createDocument.mockRejectedValueOnce(new Error('Only a single offscreen document may be created'));
    await scheduleClipboardClear('secret-2', 60);
    await clearCopiedSecret();
    expect(sendToOffscreen).toHaveBeenCalledOnce();
    expect(offscreen.closeDocument).toHaveBeenCalledOnce();
  });
});
