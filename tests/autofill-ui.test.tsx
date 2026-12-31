import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShadowOverlayHost, type OverlayCallbacks, type OverlayState } from '@content/autofill-ui';
import type { DetectedField } from '@content/form-detector';
import {
  DEFAULT_SETTINGS,
  type ConnectionPhase,
  type ConnectionStatus,
  type LoginEntry,
  type PendingSavePrompt,
} from '@shared/types';

function makeRect(top: number, left: number, width = 240, height = 36): DOMRect {
  return new DOMRect(left, top, width, height);
}

function makeField(
  kind: DetectedField['kind'] = 'username',
  rect: DOMRect = makeRect(100, 80),
): DetectedField {
  const input = document.createElement('input');
  input.type = kind === 'password' || kind === 'new-password' ? 'password' : 'text';
  document.body.appendChild(input);
  vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(rect);
  return {
    input,
    kind,
    group: {
      container: document.body,
      usernameField: kind === 'username' ? input : null,
      passwordField: kind === 'password' || kind === 'new-password' ? input : null,
      confirmPasswordField: null,
      totpField: kind === 'totp' ? input : null,
      isNewPasswordFlow: kind === 'new-password',
    },
  };
}

function makeStatus(
  phase: ConnectionPhase,
  overrides: Partial<ConnectionStatus> = {},
): ConnectionStatus {
  return {
    phase,
    keepassxcVersion: '2.8.0-wm',
    databaseHash: 'hash-1',
    associationId: 'assoc-1',
    nativeHost: 'io.github.wmdanor.keepasswm',
    lastError: null,
    lastErrorCode: null,
    lastConnectedAt: 1700000000000,
    reconnectAttempt: 0,
    latencyMs: 6,
    ...overrides,
  };
}

function makeCallbacks(): OverlayCallbacks {
  return {
    onIconClick: vi.fn(),
    onSelectEntry: vi.fn(),
    onUseGeneratedPassword: vi.fn(),
    onUnlockClick: vi.fn(),
    onReconnectClick: vi.fn(),
    onAssociateClick: vi.fn(),
    onClosePopover: vi.fn(),
    onSavePending: vi.fn(),
    onDismissPending: vi.fn(),
  };
}

function makeState(overrides: Partial<OverlayState> = {}): OverlayState {
  return {
    fields: [],
    activeField: null,
    popoverOpen: false,
    showGeneratorInPopover: false,
    loadingEntries: false,
    entries: [],
    status: makeStatus('ready'),
    settings: { ...DEFAULT_SETTINGS },
    pendingSave: null,
    savingPending: false,
    saveError: null,
    activeIndex: 0,
    ...overrides,
  };
}

function dispatchTrusted(target: EventTarget, event: Event): void {
  Object.defineProperty(event, 'isTrusted', { value: true });
  target.dispatchEvent(event);
}

function trustedClick(el: Element): void {
  dispatchTrusted(el, new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
}

function untrustedClick(el: Element): void {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
}

const SAMPLE_ENTRIES: LoginEntry[] = [
  {
    uuid: 'u-alpha',
    name: 'Alpha Mail',
    login: 'alice@example.test',
    password: 'synthetic-password-1',
    totp: '654321',
  },
  {
    uuid: 'u-beta',
    name: '',
    login: '',
    password: 'synthetic-password-2',
  },
];

describe('ShadowOverlayHost & OverlayApp (autofill-ui)', () => {
  let overlay: ShadowOverlayHost;
  let callbacks: OverlayCallbacks;
  let capturedShadow: ShadowRoot | null;
  let attachShadowSpy: { mockRestore(): void };

  beforeEach(() => {
    document.body.innerHTML = '';
    capturedShadow = null;
    const origAttachShadow = Element.prototype.attachShadow;
    attachShadowSpy = vi
      .spyOn(Element.prototype, 'attachShadow')
      .mockImplementation(function (this: Element, init: ShadowRootInit) {
        const root = origAttachShadow.call(this, init);
        capturedShadow = root;
        return root;
      });
    overlay = new ShadowOverlayHost();
    callbacks = makeCallbacks();
  });

  afterEach(() => {
    overlay.renderState(makeState(), callbacks);
    attachShadowSpy.mockRestore();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('mounts a closed Shadow DOM with theme attribute, updates theme live, tracks containsTarget, and unmounts when idle', () => {
    const field = makeField('username');
    overlay.renderState(
      makeState({
        fields: [field],
        settings: { ...DEFAULT_SETTINGS, theme: 'light' },
      }),
      callbacks,
    );

    const host = overlay.getHostElement();
    expect(host).not.toBeNull();
    expect(host!.shadowRoot).toBeNull();
    expect(capturedShadow).not.toBeNull();
    expect(host!.getAttribute('data-theme')).toBe('light');
    expect(capturedShadow!.querySelector('style')?.textContent).toContain('.kp-popover');

    const badge = capturedShadow!.querySelector('.kp-badge-btn')!;
    expect(overlay.containsTarget(host)).toBe(true);
    expect(overlay.containsTarget(badge)).toBe(true);
    expect(overlay.containsTarget(field.input)).toBe(false);
    expect(overlay.containsTarget(null)).toBe(false);

    // Theme updates in place without re-creating host
    overlay.renderState(
      makeState({
        fields: [field],
        settings: { ...DEFAULT_SETTINGS, theme: 'dark' },
      }),
      callbacks,
    );
    expect(overlay.getHostElement()).toBe(host);
    expect(host!.getAttribute('data-theme')).toBe('dark');

    // Idle state removes host
    overlay.renderState(makeState(), callbacks);
    expect(overlay.getHostElement()).toBeNull();
    expect(overlay.containsTarget(host)).toBe(false);
  });

  it('renders inline field icons with phase state, filters tiny/offscreen/disabled fields, and requires trusted mousedown', () => {
    const visibleField = makeField('username', makeRect(120, 60, 220, 34));
    const tinyField = makeField('password', makeRect(180, 60, 24, 14));
    const offscreenField = makeField('username', makeRect(-80, 60, 220, 34));

    overlay.renderState(
      makeState({
        fields: [visibleField, tinyField, offscreenField],
        status: makeStatus('ready'),
      }),
      callbacks,
    );

    const badges = capturedShadow!.querySelectorAll<HTMLButtonElement>('.kp-badge-btn');
    expect(badges).toHaveLength(1);
    expect(badges[0]!.getAttribute('data-state')).toBe('ready');

    // Untrusted mousedown is ignored; trusted mousedown calls onIconClick
    badges[0]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(callbacks.onIconClick).not.toHaveBeenCalled();

    dispatchTrusted(
      badges[0]!,
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true }),
    );
    expect(callbacks.onIconClick).toHaveBeenCalledWith(visibleField);

    // Locked & disconnected phases update data-state
    overlay.renderState(
      makeState({ fields: [visibleField], status: makeStatus('locked') }),
      callbacks,
    );
    expect(capturedShadow!.querySelector('.kp-badge-btn')?.getAttribute('data-state')).toBe('locked');

    overlay.renderState(
      makeState({ fields: [visibleField], status: makeStatus('disconnected') }),
      callbacks,
    );
    expect(capturedShadow!.querySelector('.kp-badge-btn')?.getAttribute('data-state')).toBe('offline');

    // Disabling showInlineIcon unmounts when popover/save are closed
    overlay.renderState(
      makeState({
        fields: [visibleField],
        settings: { ...DEFAULT_SETTINGS, showInlineIcon: false },
      }),
      callbacks,
    );
    expect(overlay.getHostElement()).toBeNull();
  });

  it('renders locked, unassociated, disconnected, error, and connecting popover states with trusted action guards', () => {
    const field = makeField('username');

    // Locked
    overlay.renderState(
      makeState({
        fields: [field],
        activeField: field,
        popoverOpen: true,
        status: makeStatus('locked'),
      }),
      callbacks,
    );
    expect(capturedShadow!.textContent).toContain('Your KeePassWM vault is locked.');
    expect(capturedShadow!.querySelector('.kp-dot')?.getAttribute('data-phase')).toBe('locked');
    const unlockBtn = [...capturedShadow!.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Unlock KeePassWM',
    )!;
    untrustedClick(unlockBtn);
    expect(callbacks.onUnlockClick).not.toHaveBeenCalled();
    trustedClick(unlockBtn);
    expect(callbacks.onUnlockClick).toHaveBeenCalledTimes(1);

    // Unassociated
    overlay.renderState(
      makeState({
        fields: [field],
        activeField: field,
        popoverOpen: true,
        status: makeStatus('unassociated'),
      }),
      callbacks,
    );
    expect(capturedShadow!.textContent).toContain('Pair this browser with your open KeePassWM database.');
    const connectBtn = [...capturedShadow!.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Connect Database',
    )!;
    untrustedClick(connectBtn);
    expect(callbacks.onAssociateClick).not.toHaveBeenCalled();
    trustedClick(connectBtn);
    expect(callbacks.onAssociateClick).toHaveBeenCalledTimes(1);

    // Error with custom lastError
    overlay.renderState(
      makeState({
        fields: [field],
        activeField: field,
        popoverOpen: true,
        status: makeStatus('error', { lastError: 'Native messaging pipe closed' }),
      }),
      callbacks,
    );
    expect(capturedShadow!.textContent).toContain('Native messaging pipe closed');
    const reconnectBtn = [...capturedShadow!.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Wake & Reconnect',
    )!;
    untrustedClick(reconnectBtn);
    expect(callbacks.onReconnectClick).not.toHaveBeenCalled();
    trustedClick(reconnectBtn);
    expect(callbacks.onReconnectClick).toHaveBeenCalledTimes(1);

    // Disconnected fallback message
    overlay.renderState(
      makeState({
        fields: [field],
        activeField: field,
        popoverOpen: true,
        status: makeStatus('disconnected', { lastError: null }),
      }),
      callbacks,
    );
    expect(capturedShadow!.textContent).toContain('KeePassWM is not reachable.');

    // Connecting & handshaking
    for (const phase of ['connecting', 'handshaking'] as const) {
      overlay.renderState(
        makeState({
          fields: [field],
          activeField: field,
          popoverOpen: true,
          status: makeStatus(phase),
        }),
        callbacks,
      );
      expect(capturedShadow!.textContent).toContain('Connecting to KeePassWM…');
    }

    // Close button guard
    const closeBtn = capturedShadow!.querySelector<HTMLButtonElement>('button[title="Close (Esc)"]')!;
    untrustedClick(closeBtn);
    expect(callbacks.onClosePopover).not.toHaveBeenCalled();
    trustedClick(closeBtn);
    expect(callbacks.onClosePopover).toHaveBeenCalledTimes(1);
  });

  it('renders loading, empty, and activeIndex-highlighted entry lists with 2FA pills and trusted selection', () => {
    const field = makeField('username');

    // Loading state
    overlay.renderState(
      makeState({
        fields: [field],
        activeField: field,
        popoverOpen: true,
        loadingEntries: true,
        entries: [],
      }),
      callbacks,
    );
    expect(capturedShadow!.textContent).toContain('Loading logins…');

    // Empty state
    overlay.renderState(
      makeState({
        fields: [field],
        activeField: field,
        popoverOpen: true,
        loadingEntries: false,
        entries: [],
      }),
      callbacks,
    );
    expect(capturedShadow!.textContent).toContain('No saved logins for this site.');

    // Entries with activeIndex === 0
    overlay.renderState(
      makeState({
        fields: [field],
        activeField: field,
        popoverOpen: true,
        entries: SAMPLE_ENTRIES,
        activeIndex: 0,
      }),
      callbacks,
    );
    let items = capturedShadow!.querySelectorAll<HTMLButtonElement>('.kp-item');
    expect(items).toHaveLength(2);
    expect(items[0]!.getAttribute('data-active')).toBe('true');
    expect(items[1]!.getAttribute('data-active')).toBe('false');
    expect(items[0]!.querySelector('.kp-item-title')?.textContent).toBe('Alpha Mail');
    expect(items[0]!.querySelector('.kp-item-sub')?.textContent).toBe('alice@example.test');
    expect(items[0]!.querySelector('.kp-pill')?.textContent).toBe('2FA');
    expect(items[1]!.querySelector('.kp-item-title')?.textContent).toBe('Untitled');
    expect(items[1]!.querySelector('.kp-item-sub')?.textContent).toBe('No username');
    expect(items[1]!.querySelector('.kp-pill')).toBeNull();

    // Update activeIndex === 1 (e.g. ArrowDown)
    overlay.renderState(
      makeState({
        fields: [field],
        activeField: field,
        popoverOpen: true,
        entries: SAMPLE_ENTRIES,
        activeIndex: 1,
      }),
      callbacks,
    );
    items = capturedShadow!.querySelectorAll<HTMLButtonElement>('.kp-item');
    expect(items[0]!.getAttribute('data-active')).toBe('false');
    expect(items[1]!.getAttribute('data-active')).toBe('true');

    // Selection requires trusted click
    untrustedClick(items[0]!);
    expect(callbacks.onSelectEntry).not.toHaveBeenCalled();
    trustedClick(items[0]!);
    expect(callbacks.onSelectEntry).toHaveBeenCalledWith(SAMPLE_ENTRIES[0], field);

    // Popover notice explains when inline autofill is paused (e.g. inside a page modal dialog)
    overlay.renderState(
      makeState({
        fields: [field],
        activeField: field,
        popoverOpen: true,
        entries: SAMPLE_ENTRIES,
        popoverNotice: 'Use the KeePassWM toolbar button instead.',
      }),
      callbacks,
    );
    expect(capturedShadow!.querySelector('.kp-pop-notice')?.textContent).toContain(
      'Use the KeePassWM toolbar button instead.',
    );
  });

  it('flips popover above the input when near the bottom of the viewport', () => {
    const lowField = makeField('password', makeRect(window.innerHeight - 60, 80, 240, 36));
    overlay.renderState(
      makeState({
        fields: [lowField],
        activeField: lowField,
        popoverOpen: true,
        entries: SAMPLE_ENTRIES,
      }),
      callbacks,
    );

    const popover = capturedShadow!.querySelector<HTMLElement>('.kp-popover')!;
    const topPx = Number.parseFloat(popover.style.top);
    expect(topPx).toBeLessThan(window.innerHeight - 60);
  });

  it('shows inline password generator for new-password fields, regenerates on trusted click, and fills suggested password', async () => {
    const newPwField = makeField('new-password');
    overlay.renderState(
      makeState({
        fields: [newPwField],
        activeField: newPwField,
        popoverOpen: true,
        settings: { ...DEFAULT_SETTINGS, defaultPasswordLength: 24 },
      }),
      callbacks,
    );

    const preview = capturedShadow!.querySelector('.kp-gen-preview span')!;
    const initialPw = preview.textContent ?? '';
    expect(initialPw).toHaveLength(24);

    // Regenerate ignores untrusted clicks and updates on trusted click
    const regenBtn = capturedShadow!.querySelector<HTMLButtonElement>(
      'button[title="Generate new password"]',
    )!;
    untrustedClick(regenBtn);
    expect(preview.textContent).toBe(initialPw);

    trustedClick(regenBtn);
    await vi.waitFor(() => expect(preview.textContent).not.toBe(initialPw));
    const nextPw = preview.textContent ?? '';
    expect(nextPw).toHaveLength(24);

    const fillBtn = [...capturedShadow!.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Fill Suggested Password',
    )!;
    untrustedClick(fillBtn);
    expect(callbacks.onUseGeneratedPassword).not.toHaveBeenCalled();

    trustedClick(fillBtn);
    expect(callbacks.onUseGeneratedPassword).toHaveBeenCalledWith(nextPw, newPwField);
  });

  it('renders Save and Update cards, supports editing/visibility toggle, enforces trusted save, and handles cross-origin hidden passwords', async () => {
    const pendingSave: PendingSavePrompt = {
      id: 'save-1',
      origin: 'https://account.example.test',
      login: 'alice@example.test',
      password: 'Initial-Password-1!',
      isUpdate: false,
      detectedAt: 1000,
    };

    act(() => {
      overlay.renderState(makeState({ pendingSave }), callbacks);
    });

    expect(capturedShadow!.querySelector('[role="dialog"]')).not.toBeNull();
    expect(capturedShadow!.textContent).toContain('Save login in KeePassWM?');
    expect(capturedShadow!.textContent).toContain('https://account.example.test');

    const [loginInput, pwInput] = [
      ...capturedShadow!.querySelectorAll<HTMLInputElement>('.kp-save-card input'),
    ];
    expect(loginInput!.value).toBe('alice@example.test');
    expect(pwInput!.type).toBe('password');
    expect(pwInput!.value).toBe('Initial-Password-1!');

    // Toggle Show / Hide password
    const showBtn = [...capturedShadow!.querySelectorAll<HTMLButtonElement>('.kp-save-card button')].find(
      (b) => b.textContent?.trim() === 'Show',
    )!;
    showBtn.click();
    await vi.waitFor(() => expect(pwInput!.type).toBe('text'));

    // Edit username & password
    act(() => {
      loginInput!.value = 'alice.updated@example.test';
      loginInput!.dispatchEvent(new Event('input', { bubbles: true }));
      pwInput!.value = 'Updated-Password-2!';
      pwInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Save requires trusted click
    const saveBtn = [...capturedShadow!.querySelectorAll<HTMLButtonElement>('.kp-save-card button')].find(
      (b) => b.textContent?.trim() === 'Save Login',
    )!;
    untrustedClick(saveBtn);
    expect(callbacks.onSavePending).not.toHaveBeenCalled();

    trustedClick(saveBtn);
    expect(callbacks.onSavePending).toHaveBeenCalledWith(
      'alice.updated@example.test',
      'Updated-Password-2!',
    );

    // Saving state disables buttons and displays error if provided
    act(() => {
      overlay.renderState(
        makeState({
          pendingSave,
          savingPending: true,
          saveError: 'KeePassWM rejected write',
        }),
        callbacks,
      );
    });
    expect(capturedShadow!.textContent).toContain('Saving…');
    expect(capturedShadow!.textContent).toContain('KeePassWM rejected write');
    const actionButtons = [
      ...capturedShadow!.querySelectorAll<HTMLButtonElement>('.kp-save-actions button'),
    ];
    expect(actionButtons.every((b) => b.disabled)).toBe(true);

    // New cross-origin update prompt resets fields and hides password input
    const crossOriginUpdate: PendingSavePrompt = {
      id: 'save-2',
      origin: 'https://auth.example.test',
      login: 'bob@example.test',
      password: null,
      isUpdate: true,
      detectedAt: 2000,
    };
    act(() => {
      overlay.renderState(makeState({ pendingSave: crossOriginUpdate }), callbacks);
    });
    await vi.waitFor(() =>
      expect(capturedShadow!.textContent).toContain('Update login in KeePassWM?'),
    );
    expect(capturedShadow!.textContent).toContain(
      'Hidden, because it was typed on another page address.',
    );

    const updateBtn = [...capturedShadow!.querySelectorAll<HTMLButtonElement>('.kp-save-card button')].find(
      (b) => b.textContent?.trim() === 'Update Password',
    )!;
    trustedClick(updateBtn);
    expect(callbacks.onSavePending).toHaveBeenLastCalledWith('bob@example.test', null);

    // Dismiss via Not Now and close button
    const notNowBtn = [...capturedShadow!.querySelectorAll<HTMLButtonElement>('.kp-save-card button')].find(
      (b) => b.textContent?.trim() === 'Not Now',
    )!;
    notNowBtn.click();
    expect(callbacks.onDismissPending).toHaveBeenCalledTimes(1);

    const dismissBtn = capturedShadow!.querySelector<HTMLButtonElement>(
      '.kp-save-card button[title="Dismiss"]',
    )!;
    dismissBtn.click();
    expect(callbacks.onDismissPending).toHaveBeenCalledTimes(2);
  });

  it('scrubs edited pending save login, password, and visibility state when pendingSave becomes null', async () => {
    const first: PendingSavePrompt = {
      id: 'save-scrub-1',
      origin: 'https://account.example.test',
      login: 'alice@example.test',
      password: 'Secret-Value-1!',
      isUpdate: false,
      detectedAt: 5000,
    };

    act(() => {
      overlay.renderState(makeState({ pendingSave: first }), callbacks);
    });
    const showBtn = [...capturedShadow!.querySelectorAll<HTMLButtonElement>('.kp-save-card button')].find(
      (b) => b.textContent?.trim() === 'Show',
    )!;
    showBtn.click();
    await vi.waitFor(() =>
      expect(capturedShadow!.querySelectorAll<HTMLInputElement>('.kp-save-card input')[1]?.type).toBe('text'),
    );

    // Clear pendingSave to null so useEffect scrubs editLogin, editPassword, and showPw
    act(() => {
      overlay.renderState(makeState({ pendingSave: null }), callbacks);
    });

    // Re-open with a new prompt having the SAME detectedAt and null password
    const second: PendingSavePrompt = {
      id: 'save-scrub-2',
      origin: 'https://other.example.test',
      login: '',
      password: null,
      isUpdate: true,
      detectedAt: 5000,
    };
    act(() => {
      overlay.renderState(makeState({ pendingSave: second }), callbacks);
    });
    const inputs = [...capturedShadow!.querySelectorAll<HTMLInputElement>('.kp-save-card input')];
    expect(inputs).toHaveLength(1);
    expect(inputs[0]!.value).toBe('');
    expect(capturedShadow!.textContent).not.toContain('Secret-Value-1!');
    expect(capturedShadow!.textContent).not.toContain('alice@example.test');
    const saveBtn = [...capturedShadow!.querySelectorAll<HTMLButtonElement>('.kp-save-card button')].find(
      (b) => b.textContent?.trim() === 'Update Password',
    )!;
    trustedClick(saveBtn);
    expect(callbacks.onSavePending).toHaveBeenLastCalledWith('', null);
  });
});
