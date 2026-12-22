import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ShadowOverlayHost, type OverlayCallbacks, type OverlayState } from '@content/autofill-ui';
import {
  isElementVisible,
  isInputAccessibleAtPoint,
  scanDocumentForFields,
} from '@content/form-detector';
import { DEFAULT_SETTINGS } from '@shared/types';

function mockRect(el: HTMLElement, width = 220, height = 34, top = 100, left = 100): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    width,
    height,
    top,
    left,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  });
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

describe('security hardening (Issue #7 / 1Leak & DOM clickjacking defenses)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.querySelectorAll('[data-theme]').forEach((el) => el.remove());
  });

  it('mounts overlay inside a closed Shadow DOM without a predictable static ID and unmounts when idle', () => {
    const overlay = new ShadowOverlayHost();
    const callbacks = makeCallbacks();
    const input = document.createElement('input');
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input);

    const fields = scanDocumentForFields(document);
    expect(fields).toHaveLength(1);

    const activeState: OverlayState = {
      fields,
      activeField: fields[0]!,
      popoverOpen: true,
      showGeneratorInPopover: false,
      loadingEntries: false,
      entries: [
        { uuid: 'u1', name: 'Secret Bank', login: 'alice@example.com', password: 'pw' },
      ],
      status: {
        phase: 'ready',
        keepassxcVersion: '2.8.0',
        databaseHash: 'hash',
        associationId: 'id',
        nativeHost: 'org.keepassxc.keepassxc_modern',
        lastError: null,
        lastErrorCode: null,
        lastConnectedAt: Date.now(),
        reconnectAttempt: 0,
        latencyMs: 5,
      },
      settings: { ...DEFAULT_SETTINGS },
      pendingSave: null,
      savingPending: false,
      saveError: null,
      activeIndex: 0,
    };

    overlay.renderState(activeState, callbacks);

    const host = overlay.getHostElement();
    expect(host).not.toBeNull();
    // Closed Shadow DOM: page scripts must see shadowRoot === null
    expect(host!.shadowRoot).toBeNull();
    // No predictable static ID
    expect(host!.id).toBe('');
    expect(document.getElementById('kpxc-modern-overlay-host')).toBeNull();

    // When idle (no fields, popover closed, no save card), host element is removed from DOM
    overlay.renderState(
      { ...activeState, fields: [], activeField: null, popoverOpen: false },
      callbacks,
    );
    expect(overlay.getHostElement()).toBeNull();
    expect(host!.isConnected).toBe(false);
  });

  it('rejects inputs hidden via low-opacity or overflow-clipped ancestors (DEF CON 33 / 1Leak hiding)', () => {
    // Low-opacity ancestor (e.g. opacity: 0.01 clickjacking wrapper)
    const wrapper = document.createElement('div');
    wrapper.style.opacity = '0.05';
    const hiddenInput = document.createElement('input');
    hiddenInput.type = 'password';
    wrapper.appendChild(hiddenInput);
    document.body.appendChild(wrapper);
    mockRect(hiddenInput);

    expect(isElementVisible(hiddenInput)).toBe(false);
    expect(scanDocumentForFields(document)).toHaveLength(0);

    // Overflow-hidden 0px clipped ancestor
    const clipWrap = document.createElement('div');
    clipWrap.style.overflow = 'hidden';
    clipWrap.style.height = '0px';
    const clippedInput = document.createElement('input');
    clippedInput.type = 'password';
    clipWrap.appendChild(clippedInput);
    document.body.appendChild(clipWrap);
    mockRect(clippedInput);

    expect(isElementVisible(clippedInput)).toBe(false);
  });

  it('rejects inputs obscured by a covering overlay element at their center', () => {
    const input = document.createElement('input');
    input.type = 'password';
    const decoyOverlay = document.createElement('div');
    document.body.appendChild(input);
    document.body.appendChild(decoyOverlay);
    mockRect(input);

    const spy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(decoyOverlay);
    expect(isInputAccessibleAtPoint(input)).toBe(false);

    spy.mockReturnValue(input);
    expect(isInputAccessibleAtPoint(input)).toBe(true);
    spy.mockRestore();
  });

  it('rejects inputs on a page made transparent at its root or through filters', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    mockRect(input);
    expect(isElementVisible(input)).toBe(true);

    document.documentElement.style.opacity = '0.01';
    expect(isElementVisible(input)).toBe(false);
    document.documentElement.style.opacity = '';

    document.body.style.filter = 'opacity(1%)';
    expect(isElementVisible(input)).toBe(false);
    document.body.style.filter = '';
  });

  it('does not trust filters or page popovers to leave the overlay visible', () => {
    const overlay = new ShadowOverlayHost();
    overlay.ensureMounted('light');
    for (const filter of ['opacity(1e-7)', 'contrast(0)', 'blur(50px)']) {
      document.documentElement.style.filter = filter;
      expect(overlay.isPresentedToUser()).toBe(false);
    }
    document.documentElement.style.filter = '';
    expect(overlay.isPresentedToUser()).toBe(true);
    overlay.getHostElement()!.remove();
  });

  it('notices when the page tampers with the overlay host', () => {
    const overlay = new ShadowOverlayHost();
    overlay.ensureMounted('light');
    const host = overlay.getHostElement()!;
    expect(overlay.isPresentedToUser()).toBe(true);

    host.style.setProperty('opacity', '0.01', 'important');
    expect(overlay.isPresentedToUser()).toBe(false);
    overlay.ensureMounted('light');
    expect(overlay.isPresentedToUser()).toBe(true);

    document.body.appendChild(host);
    expect(overlay.isPresentedToUser()).toBe(false);
    host.remove();
  });
});
