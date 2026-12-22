import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = new Map<string, unknown>();
const createAlarm = vi.fn();
const clearAlarm = vi.fn(async () => true);
let clipboard = '';

vi.stubGlobal('browser', {
  storage: {
    session: {
      get: async (key: string) => (session.has(key) ? { [key]: session.get(key) } : {}),
      set: async (items: Record<string, unknown>) =>
        Object.entries(items).forEach(([k, v]) => session.set(k, v)),
      remove: async (key: string) => void session.delete(key),
    },
  },
  alarms: { create: createAlarm, clear: clearAlarm },
});
Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: {
    readText: async () => clipboard,
    writeText: async (text: string) => void (clipboard = text),
  },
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
    clipboard = 'secret';
  });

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
});
