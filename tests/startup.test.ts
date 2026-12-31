import { expect, it, vi } from 'vitest';
import type { BgResponse, ExtensionSettings } from '@shared/types';

it('waits for the stored settings when an event restarts the background script', async () => {
  let onMessage!: (msg: unknown, sender: unknown) => Promise<BgResponse<ExtensionSettings>>;
  let settingsRead!: (stored: unknown) => void;
  const connectNative = vi.fn((_host: string) => {
    throw new Error('not running');
  });
  const event = () => ({ addListener: vi.fn() });
  vi.stubGlobal('browser', {
    runtime: {
      id: 'ext',
      getURL: (path: string) => `chrome-extension://ext/${path}`,
      connectNative,
      sendMessage: async () => {},
      onMessage: { addListener: (cb: typeof onMessage) => (onMessage = cb) },
    },
    storage: {
      local: {
        get: (key: string) =>
          key === 'kpxc_settings_v1'
            ? new Promise((resolve) => (settingsRead = (stored) => resolve({ [key]: stored })))
            : Promise.resolve({}),
      },
    },
    alarms: { onAlarm: event() },
    tabs: { query: async () => [], onActivated: event(), onUpdated: event(), onRemoved: event() },
    webNavigation: { onCommitted: event() },
    windows: { WINDOW_ID_NONE: -1, onFocusChanged: event() },
    commands: { onCommand: event() },
    action: new Proxy({}, { get: () => async () => {} }),
  });
  await import('@background/index');

  const reply = onMessage(
    { type: 'GET_SETTINGS' },
    { id: 'ext', url: 'chrome-extension://ext/popup/index.html' },
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(connectNative).not.toHaveBeenCalled();

  settingsRead({ enablePasskeys: false, nativeHostName: 'custom.host' });
  expect(await reply).toMatchObject({ ok: true, data: { enablePasskeys: false } });
  await vi.waitFor(() => expect(connectNative).toHaveBeenCalledWith('custom.host'));
});
