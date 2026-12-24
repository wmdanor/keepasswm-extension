import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  type BgRequest,
  type BgResponse,
  type ConnectionStatus,
  type ExtensionSettings,
} from '@shared/types';
import { OptionsApp } from '../src/ui/options/OptionsApp';

function makeStatus(overrides: Partial<ConnectionStatus> = {}): ConnectionStatus {
  return {
    phase: 'ready',
    keepassxcVersion: '2.8.0-wm',
    databaseHash: 'db-hash-1',
    associationId: 'pair-id-1',
    nativeHost: 'io.github.wmdanor.keepasswm',
    lastError: null,
    lastErrorCode: null,
    lastConnectedAt: 1700000000000,
    reconnectAttempt: 0,
    latencyMs: 12,
    ...overrides,
  };
}

let root: HTMLElement;
let currentSettings: ExtensionSettings;
let currentStatus: ConnectionStatus;
let sendMessageMock: ReturnType<typeof vi.fn<(req: BgRequest) => Promise<BgResponse>>>;

function rowByTitle(title: string): HTMLElement {
  const row = [...root.querySelectorAll<HTMLElement>('.setting-row')].find(
    (el) => el.querySelector('.setting-title')?.textContent?.trim() === title,
  );
  if (!row) throw new Error(`Setting row not found: ${title}`);
  return row;
}

function changeSelect(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function changeInput(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function toggleCheckbox(input: HTMLInputElement, checked: boolean): void {
  input.checked = checked;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('OptionsApp', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-theme');
    currentSettings = { ...DEFAULT_SETTINGS };
    currentStatus = makeStatus();
    sendMessageMock = vi.fn(async (req: BgRequest): Promise<BgResponse> => {
      switch (req.type) {
        case 'GET_SETTINGS':
          return { ok: true, data: { ...currentSettings } };
        case 'GET_STATUS':
          return { ok: true, data: { ...currentStatus } };
        case 'UPDATE_SETTINGS':
          currentSettings = { ...currentSettings, ...req.patch };
          return { ok: true, data: { ...currentSettings } };
        case 'WAKE':
          return { ok: true, data: { ...currentStatus } };
        case 'CLEAR_ASSOCIATIONS':
          currentStatus = makeStatus({ phase: 'unassociated', associationId: null });
          return { ok: true, data: { ...currentStatus } };
        default:
          return { ok: true, data: null };
      }
    });

    vi.stubGlobal('browser', {
      runtime: { sendMessage: sendMessageMock },
    });
    root = document.body.appendChild(document.createElement('div'));
  });

  afterEach(() => {
    render(null, root);
    root.remove();
    document.documentElement.removeAttribute('data-theme');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('loads settings and connection diagnostics on mount and sets document data-theme', async () => {
    currentSettings = { ...DEFAULT_SETTINGS, theme: 'dark' };
    currentStatus = makeStatus({
      phase: 'error',
      keepassxcVersion: '2.8.0-wm',
      latencyMs: 42,
      lastError: 'Native host timed out',
    });

    render(<OptionsApp />, root);

    await vi.waitFor(() =>
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark'),
    );
    expect(root.textContent).toContain('KeePassWM Settings');
    expect(root.textContent).toContain('Phase: error');
    expect(root.textContent).toContain('KeePassWM 2.8.0-wm');
    expect(root.textContent).toContain('42ms');
    expect(root.textContent).toContain('Native host timed out');
  });

  it('updates theme preference (light/dark/system) and auto-clears the saved notice', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<OptionsApp />, root);
    await vi.waitFor(() =>
      expect(document.documentElement.getAttribute('data-theme')).toBe('system'),
    );

    const themeSelect = rowByTitle('Theme').querySelector('select')!;

    changeSelect(themeSelect, 'dark');
    await vi.waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('dark'));
    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'UPDATE_SETTINGS',
      patch: { theme: 'dark' },
    });
    expect(root.textContent).toContain('Settings saved');

    await vi.advanceTimersByTimeAsync(1700);
    await vi.waitFor(() => expect(root.textContent).not.toContain('Settings saved'));

    changeSelect(themeSelect, 'light');
    await vi.waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('light'));
    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'UPDATE_SETTINGS',
      patch: { theme: 'light' },
    });
  });

  it('runs Wake & Test and Clear Pairings while disabling buttons during in-flight requests', async () => {
    let resolveWake!: (res: BgResponse) => void;
    sendMessageMock.mockImplementation(async (req: BgRequest): Promise<BgResponse> => {
      if (req.type === 'GET_SETTINGS') return { ok: true, data: { ...currentSettings } };
      if (req.type === 'GET_STATUS') return { ok: true, data: makeStatus({ phase: 'disconnected', keepassxcVersion: null, latencyMs: null }) };
      if (req.type === 'WAKE') {
        return new Promise((resolve) => {
          resolveWake = resolve;
        });
      }
      if (req.type === 'CLEAR_ASSOCIATIONS') {
        return { ok: true, data: makeStatus({ phase: 'unassociated', associationId: null }) };
      }
      return { ok: true, data: null };
    });

    render(<OptionsApp />, root);
    await vi.waitFor(() => expect(root.textContent).toContain('Phase: disconnected'));

    const wakeBtn = rowByTitle('Connection Status').querySelector('button')!;
    const clearBtn = rowByTitle('Database Pairings').querySelector('button')!;

    wakeBtn.click();
    await vi.waitFor(() => expect(wakeBtn.disabled).toBe(true));
    expect(clearBtn.disabled).toBe(true);
    expect(sendMessageMock).toHaveBeenCalledWith({ type: 'WAKE', triggerUnlock: false });

    resolveWake({ ok: true, data: makeStatus({ phase: 'ready', latencyMs: 7 }) });
    await vi.waitFor(() => expect(root.textContent).toContain('Phase: ready'));
    expect(wakeBtn.disabled).toBe(false);
    expect(root.textContent).toContain('Status: ready');

    clearBtn.click();
    await vi.waitFor(() => expect(root.textContent).toContain('Phase: unassociated'));
    expect(sendMessageMock).toHaveBeenCalledWith({ type: 'CLEAR_ASSOCIATIONS' });
    expect(root.textContent).toContain('Cleared stored database pairings');
  });

  it('trims native host name and falls back to default when cleared', async () => {
    render(<OptionsApp />, root);
    await vi.waitFor(() => expect(root.textContent).toContain('Phase: ready'));

    const hostInput = rowByTitle('Native Messaging Host Name').querySelector('input')!;
    changeInput(hostInput, '  org.example.custom_host  ');
    await vi.waitFor(() =>
      expect(sendMessageMock).toHaveBeenCalledWith({
        type: 'UPDATE_SETTINGS',
        patch: { nativeHostName: 'org.example.custom_host' },
      }),
    );

    changeInput(hostInput, '   ');
    await vi.waitFor(() =>
      expect(sendMessageMock).toHaveBeenCalledWith({
        type: 'UPDATE_SETTINGS',
        patch: { nativeHostName: DEFAULT_SETTINGS.nativeHostName },
      }),
    );
  });

  it('persists autofill checkboxes, clipboard timeout, and clamped password generator defaults', async () => {
    render(<OptionsApp />, root);
    await vi.waitFor(() => expect(root.textContent).toContain('Phase: ready'));

    toggleCheckbox(rowByTitle('Auto-Wake on Input Focus').querySelector('input')!, false);
    toggleCheckbox(rowByTitle('Inline Field Icon').querySelector('input')!, false);
    toggleCheckbox(rowByTitle('Save & Update Login Prompts').querySelector('input')!, false);
    toggleCheckbox(rowByTitle('Passkeys (WebAuthn)').querySelector('input')!, false);
    toggleCheckbox(rowByTitle('Exclude Ambiguous Characters').querySelector('input')!, true);

    await vi.waitFor(() => expect(currentSettings.excludeAmbiguous).toBe(true));
    expect(currentSettings.autoWakeOnFocus).toBe(false);
    expect(currentSettings.showInlineIcon).toBe(false);
    expect(currentSettings.showSavePrompt).toBe(false);
    expect(currentSettings.enablePasskeys).toBe(false);

    const clipboardSelect = rowByTitle('Clear Clipboard After Copying').querySelector('select')!;
    changeSelect(clipboardSelect, '0');
    await vi.waitFor(() => expect(currentSettings.clipboardClearSeconds).toBe(0));

    const lengthInput = rowByTitle('Default Length').querySelector('input')!;
    changeInput(lengthInput, '32');
    await vi.waitFor(() => expect(currentSettings.defaultPasswordLength).toBe(32));

    changeInput(lengthInput, '3');
    await vi.waitFor(() => expect(currentSettings.defaultPasswordLength).toBe(8));

    changeInput(lengthInput, '999');
    await vi.waitFor(() => expect(currentSettings.defaultPasswordLength).toBe(128));

    changeInput(lengthInput, '');
    await vi.waitFor(() => expect(currentSettings.defaultPasswordLength).toBe(20));
  });
});
