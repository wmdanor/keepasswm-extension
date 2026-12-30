import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ShadowOverlayHost, type OverlayCallbacks, type OverlayState } from '@content/autofill-ui';
import {
  checkInputsAccessible,
  hasActiveViewTransition,
  isElementVisible,
  isInputAccessibleAtPoint,
  safeContains,
  safeDocumentBody,
  safeFormAction,
  scanDocumentForFields,
} from '@content/form-detector';
import { DEFAULT_SETTINGS } from '@shared/types';

function mockRect(el: Element, width = 220, height = 34, top = 100, left = 100): void {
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
        nativeHost: 'io.github.wmdanor.keepasswm',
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

  it('rejects host and documentElement CSS disguise tampering (mask-image, translate, scale, zoom, mix-blend-mode, clip)', () => {
    const overlay = new ShadowOverlayHost();
    overlay.ensureMounted('light');
    const host = overlay.getHostElement()!;
    expect(overlay.isPresentedToUser()).toBe(true);

    const hostOverrides: Array<[string, string]> = [
      ['mask-image', 'linear-gradient(transparent, transparent)'],
      ['translate', '9999px 0px'],
      ['scale', '0.01'],
      ['rotate', '180deg'],
      ['mix-blend-mode', 'difference'],
      ['zoom', '0.01'],
      ['content-visibility', 'hidden'],
      ['clip', 'rect(0px, 0px, 0px, 0px)'],
      ['display', 'none'],
      ['top', '9999px'],
    ];
    for (const [prop, val] of hostOverrides) {
      host.style.setProperty(prop, val, 'important');
      expect(overlay.isPresentedToUser(), `host ${prop}: ${val}`).toBe(false);
      overlay.ensureMounted('light');
      expect(overlay.isPresentedToUser()).toBe(true);
    }

    const rootOverrides: Array<[string, string]> = [
      ['mask-image', 'linear-gradient(transparent, transparent)'],
      ['mix-blend-mode', 'multiply'],
      ['clip-path', 'inset(50%)'],
      ['transform', 'scale(0.1)'],
      ['translate', '500px 0px'],
      ['scale', '0.1'],
      ['zoom', '0.5'],
    ];
    for (const [prop, val] of rootOverrides) {
      document.documentElement.style.setProperty(prop, val);
      expect(overlay.isPresentedToUser(), `root ${prop}: ${val}`).toBe(false);
      document.documentElement.style.removeProperty(prop);
      expect(overlay.isPresentedToUser()).toBe(true);
    }

    host.remove();
  });

  it('rejects overlay presentation when a page modal dialog or fullscreen element uses the top layer', () => {
    const overlay = new ShadowOverlayHost();
    overlay.ensureMounted('light');
    const host = overlay.getHostElement()!;
    expect(overlay.isPresentedToUser()).toBe(true);

    const dialog = document.createElement('dialog');
    document.body.appendChild(dialog);
    const origQsa = document.querySelectorAll.bind(document);
    const qsaSpy = vi.spyOn(document, 'querySelectorAll').mockImplementation((selector: string) => {
      if (selector === ':modal') return [dialog] as unknown as NodeListOf<Element>;
      return origQsa(selector);
    });
    expect(overlay.isPresentedToUser()).toBe(false);
    qsaSpy.mockRestore();
    dialog.remove();
    expect(overlay.isPresentedToUser()).toBe(true);

    const prevFsDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement');
    let fakeFullscreen: Element | null = document.documentElement;
    Object.defineProperty(Document.prototype, 'fullscreenElement', {
      configurable: true,
      get: () => fakeFullscreen,
    });
    try {
      expect(overlay.isPresentedToUser()).toBe(false);
      fakeFullscreen = null;
      expect(overlay.isPresentedToUser()).toBe(true);
    } finally {
      if (prevFsDesc) {
        Object.defineProperty(Document.prototype, 'fullscreenElement', prevFsDesc);
      } else {
        delete (Document.prototype as unknown as Record<string, unknown>).fullscreenElement;
      }
    }

    host.remove();
  });

  it('rejects off-screen, overflow-shifted, clip-path, and mask-image hidden inputs', () => {
    // Off-screen input (left: -9999px)
    const offscreen = document.createElement('input');
    offscreen.type = 'password';
    document.body.appendChild(offscreen);
    mockRect(offscreen, 220, 34, 100, -9999);
    expect(isElementVisible(offscreen)).toBe(false);

    // Input shifted outside an overflow: hidden ancestor
    const clipParent = document.createElement('div');
    clipParent.style.overflow = 'hidden';
    const shifted = document.createElement('input');
    shifted.type = 'password';
    clipParent.appendChild(shifted);
    document.body.appendChild(clipParent);
    mockRect(clipParent, 200, 40, 100, 100);
    mockRect(shifted, 200, 34, 100, 400);
    expect(isElementVisible(shifted)).toBe(false);

    // Non-exact clip-path and mask-image
    const clipped = document.createElement('input');
    clipped.type = 'password';
    clipped.style.clipPath = 'inset(50%)';
    document.body.appendChild(clipped);
    mockRect(clipped);
    expect(isElementVisible(clipped)).toBe(false);

    const masked = document.createElement('input');
    masked.type = 'password';
    masked.style.setProperty('mask-image', 'linear-gradient(transparent, transparent)');
    document.body.appendChild(masked);
    mockRect(masked);
    expect(isElementVisible(masked)).toBe(false);
  });

  it('rejects opaque pointer-events: none clickjacking covers and occluded outer shadow hosts', () => {
    const input = document.createElement('input');
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    expect(isInputAccessibleAtPoint(input)).toBe(true);

    // Hidden opacity:0 pointer-events:none wrapper must NOT false-positive
    const hiddenBackdrop = document.createElement('div');
    hiddenBackdrop.style.position = 'fixed';
    hiddenBackdrop.style.pointerEvents = 'none';
    hiddenBackdrop.style.backgroundColor = 'rgb(255, 255, 255)';
    hiddenBackdrop.style.opacity = '0';
    document.body.appendChild(hiddenBackdrop);
    mockRect(hiddenBackdrop, 400, 200, 50, 50);
    expect(isInputAccessibleAtPoint(input)).toBe(true);

    // Visible opaque pointer-events:none cover over the input center MUST be rejected
    hiddenBackdrop.style.opacity = '1';
    expect(isInputAccessibleAtPoint(input)).toBe(false);
    hiddenBackdrop.remove();
    efpSpy.mockRestore();

    // Input inside a shadow root whose outer host is occluded in the document
    const shadowHost = document.createElement('div');
    document.body.appendChild(shadowHost);
    const shadow = shadowHost.attachShadow({ mode: 'open' });
    const shadowInput = document.createElement('input');
    shadowInput.type = 'password';
    shadow.appendChild(shadowInput);
    mockRect(shadowInput, 220, 34, 100, 100);

    const blocker = document.createElement('div');
    document.body.appendChild(blocker);
    Object.defineProperty(shadow, 'elementFromPoint', {
      configurable: true,
      value: vi.fn().mockReturnValue(shadowInput),
    });
    const docEfp = vi.spyOn(document, 'elementFromPoint').mockReturnValue(blocker);
    expect(isInputAccessibleAtPoint(shadowInput)).toBe(false);

    docEfp.mockReturnValue(shadowHost);
    expect(isInputAccessibleAtPoint(shadowInput)).toBe(true);
    docEfp.mockRestore();
  });

  it('uses elementsFromPoint to detect pointer-events:auto covers hidden beneath the overlay host and rejects overflow:auto clipping (M1)', () => {
    const input = document.createElement('input');
    input.type = 'password';
    const decoy = document.createElement('div');
    const host = document.createElement('div');
    document.body.appendChild(input);
    document.body.appendChild(decoy);
    document.body.appendChild(host);
    mockRect(input, 48, 34, 100, 100);

    const prevEfp = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [host, decoy, input],
    });
    try {
      expect(isInputAccessibleAtPoint(input, host)).toBe(false);
    } finally {
      if (prevEfp) {
        Object.defineProperty(document, 'elementsFromPoint', prevEfp);
      } else {
        delete (document as unknown as Record<string, unknown>).elementsFromPoint;
      }
    }

    // Input shifted inside an overflow: auto 1x1 ancestor must be rejected
    const scrollWrap = document.createElement('div');
    scrollWrap.style.overflow = 'auto';
    const scrolledInput = document.createElement('input');
    scrolledInput.type = 'password';
    scrollWrap.appendChild(scrolledInput);
    document.body.appendChild(scrollWrap);
    mockRect(scrollWrap, 1, 1, 100, 100);
    mockRect(scrolledInput, 48, 34, 100, 100);
    expect(isElementVisible(scrolledInput)).toBe(false);
  });

  it('handles z-index:-1 backgrounds without false positives while rejecting shadow DOM, preceding positioned, and box-shadow pointer-events:none covers (M2)', () => {
    const coverHost = document.createElement('div');
    document.body.appendChild(coverHost);
    const coverShadow = coverHost.attachShadow({ mode: 'open' });

    const precedingCover = document.createElement('div');
    precedingCover.style.position = 'relative';
    precedingCover.style.pointerEvents = 'none';
    precedingCover.style.boxShadow = 'inset 0 0 0 999px rgb(255, 255, 255)';
    document.body.appendChild(precedingCover);

    const input = document.createElement('input');
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      // Legitimate z-index: -1 fixed background must NOT block autofill
      const bgLayer = document.createElement('div');
      bgLayer.style.position = 'fixed';
      bgLayer.style.zIndex = '-1';
      bgLayer.style.pointerEvents = 'none';
      bgLayer.style.backgroundColor = 'rgb(240, 240, 240)';
      document.body.appendChild(bgLayer);
      mockRect(bgLayer, 500, 500, 0, 0);
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // Transparent rgba(255, 255, 255, 0) cover must NOT false-positive
      const clearOverlay = document.createElement('div');
      clearOverlay.style.position = 'fixed';
      clearOverlay.style.pointerEvents = 'none';
      clearOverlay.style.backgroundColor = 'rgba(255, 255, 255, 0)';
      document.body.appendChild(clearOverlay);
      mockRect(clearOverlay, 500, 500, 0, 0);
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      clearOverlay.remove();

      // Preceding position:relative box-shadow pointer-events:none cover MUST be rejected
      mockRect(precedingCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      precedingCover.remove();

      // Opaque pointer-events:none cover inside an open Shadow DOM MUST be rejected
      const shadowCover = document.createElement('div');
      shadowCover.style.position = 'fixed';
      shadowCover.style.pointerEvents = 'none';
      shadowCover.style.backgroundColor = 'rgb(255, 255, 255)';
      coverShadow.appendChild(shadowCover);
      mockRect(shadowCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
    } finally {
      efpSpy.mockRestore();
    }
  });

  it('detects closed Shadow DOM top-layer elements via browser.dom.openOrClosedShadowRoot and blocks will-change/offset-path/webkit-mask-box-image tampering (M3)', () => {
    const overlay = new ShadowOverlayHost();
    overlay.ensureMounted('light');
    const host = overlay.getHostElement()!;
    expect(overlay.isPresentedToUser()).toBe(true);

    // will-change and offset-path tampering on host and documentElement
    for (const [prop, val] of [
      ['will-change', 'transform'],
      ['offset-path', 'path("M 300 400")'],
      ['margin-left', '200px'],
      ['width', '500px'],
    ] as const) {
      host.style.setProperty(prop, val, 'important');
      expect(overlay.isPresentedToUser(), `host ${prop}: ${val}`).toBe(false);
      overlay.ensureMounted('light');
      expect(overlay.isPresentedToUser()).toBe(true);
    }

    // Chromium closed Shadow DOM top-layer dialog detected via browser.dom.openOrClosedShadowRoot
    const closedHost = document.createElement('div');
    document.body.appendChild(closedHost);
    const closedShadow = closedHost.attachShadow({ mode: 'closed' });
    const modal = document.createElement('dialog');
    closedShadow.appendChild(modal);
    const origShadowQsa = closedShadow.querySelectorAll.bind(closedShadow);
    vi.spyOn(closedShadow, 'querySelectorAll').mockImplementation((selector: string) => {
      if (selector === ':modal') return [modal] as unknown as NodeListOf<Element>;
      return origShadowQsa(selector);
    });

    const prevBrowser = (globalThis as Record<string, unknown>).browser;
    vi.stubGlobal('browser', {
      dom: {
        openOrClosedShadowRoot: (el: Element) => (el === closedHost ? closedShadow : null),
      },
    });
    try {
      expect(overlay.isPresentedToUser()).toBe(false);
    } finally {
      if (prevBrowser === undefined) {
        delete (globalThis as Record<string, unknown>).browser;
      } else {
        vi.stubGlobal('browser', prevBrowser);
      }
      closedHost.remove();
      host.remove();
    }
  });

  it('rejects active CSS animations/transitions and computed host style overrides (Round-2 #1)', () => {
    const overlay = new ShadowOverlayHost();
    overlay.ensureMounted('light');
    const host = overlay.getHostElement()!;
    expect(overlay.isPresentedToUser()).toBe(true);

    // Active CSS transition/animation returned by host.getAnimations() must fail closed
    const origGetAnimations = host.getAnimations;
    Object.defineProperty(host, 'getAnimations', {
      configurable: true,
      value: () => [{} as Animation],
    });
    expect(overlay.isPresentedToUser()).toBe(false);
    Object.defineProperty(host, 'getAnimations', {
      configurable: true,
      value: origGetAnimations ?? (() => []),
    });
    expect(overlay.isPresentedToUser()).toBe(true);

    // Inline transition/animation property tampering must be rejected
    for (const [prop, val] of [
      ['animation-name', 'slide-away'],
      ['transition-property', 'left'],
      ['transition-duration', '10s'],
    ] as const) {
      host.style.setProperty(prop, val, 'important');
      expect(overlay.isPresentedToUser(), `host ${prop}: ${val}`).toBe(false);
      overlay.ensureMounted('light');
      expect(overlay.isPresentedToUser()).toBe(true);
    }

    // Computed style divergence (e.g. mid-transition computed values despite intact inline !important)
    const origGetComputedStyle = window.getComputedStyle.bind(window);
    const computedTamperCases: Array<[string, Partial<CSSStyleDeclaration> & Record<string, string>]> = [
      ['left', { left: '9999px' }],
      ['overflowX', { overflowX: 'hidden' }],
      ['backdrop-filter', { 'backdrop-filter': 'blur(24px)' }],
      ['-webkit-backdrop-filter', { '-webkit-backdrop-filter': 'blur(24px)' }],
      ['contain', { contain: 'paint' }],
    ];
    for (const [label, overrides] of computedTamperCases) {
      const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
        const real = origGetComputedStyle(el, pseudo);
        if (el !== host) return real;
        return new Proxy(real, {
          get(target, prop, receiver) {
            if (typeof prop === 'string' && prop in overrides) {
              return overrides[prop];
            }
            if (prop === 'getPropertyValue') {
              return (name: string) =>
                name in overrides ? overrides[name]! : target.getPropertyValue(name);
            }
            const val = Reflect.get(target, prop, receiver);
            return typeof val === 'function' ? val.bind(target) : val;
          },
        });
      });
      try {
        expect(overlay.isPresentedToUser(), `computed ${label}`).toBe(false);
      } finally {
        spy.mockRestore();
      }
    }

    host.remove();
  });

  it('rejects ancestor stacking-context covers, outset box-shadow, outline, and positioned pseudo-element covers (Round-2 #2)', () => {
    const inputWrap = document.createElement('div');
    inputWrap.style.position = 'relative';
    inputWrap.style.zIndex = '0';
    const input = document.createElement('input');
    input.type = 'password';
    inputWrap.appendChild(input);
    document.body.appendChild(inputWrap);
    mockRect(input, 220, 34, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // 1. Static child inside a preceding fixed z-index:9999 ancestor stacking context
      const highCtx = document.createElement('div');
      highCtx.style.position = 'fixed';
      highCtx.style.zIndex = '9999';
      highCtx.style.pointerEvents = 'none';
      const staticChild = document.createElement('div');
      staticChild.style.pointerEvents = 'none';
      staticChild.style.backgroundColor = 'rgb(255, 255, 255)';
      highCtx.appendChild(staticChild);
      document.body.insertBefore(highCtx, inputWrap);
      mockRect(staticChild, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);

      // 2. Child with z-index:-1 inside fixed z-index:9999 ancestor still paints above inputWrap (z-index:0)
      staticChild.style.position = 'relative';
      staticChild.style.zIndex = '-1';
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      highCtx.remove();

      // 3. Preceding position:absolute (z-index:auto) ancestor lifting static cover over static input
      inputWrap.style.position = '';
      inputWrap.style.zIndex = '';
      const absCtx = document.createElement('div');
      absCtx.style.position = 'absolute';
      const liftedChild = document.createElement('div');
      liftedChild.style.pointerEvents = 'none';
      liftedChild.style.backgroundColor = 'rgb(255, 255, 255)';
      absCtx.appendChild(liftedChild);
      document.body.insertBefore(absCtx, inputWrap);
      mockRect(liftedChild, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      absCtx.remove();

      // 4. Outset box-shadow on a 1x1 off-center element reaching input center (210, 117)
      const shadowCover = document.createElement('div');
      shadowCover.style.position = 'fixed';
      shadowCover.style.pointerEvents = 'none';
      shadowCover.style.boxShadow = '0px 0px 0px 500px rgb(255, 255, 255)';
      document.body.appendChild(shadowCover);
      mockRect(shadowCover, 1, 1, 10, 10);
      expect(isInputAccessibleAtPoint(input)).toBe(false);

      // Transparent outset box-shadow must NOT false-positive
      shadowCover.style.boxShadow = '0px 0px 0px 500px rgba(255, 255, 255, 0)';
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      shadowCover.remove();

      // 5. Opaque outline on a 1x1 off-center element covering input center
      const outlineCover = document.createElement('div');
      outlineCover.style.position = 'fixed';
      outlineCover.style.pointerEvents = 'none';
      outlineCover.style.outlineStyle = 'solid';
      outlineCover.style.outlineWidth = '500px';
      outlineCover.style.outlineColor = 'rgb(255, 255, 255)';
      document.body.appendChild(outlineCover);
      mockRect(outlineCover, 1, 1, 10, 10);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      outlineCover.remove();

      // 6. 0x0 element with fixed opaque ::after pseudo-element covering viewport
      const pseudoHost = document.createElement('div');
      pseudoHost.style.position = 'fixed';
      pseudoHost.style.pointerEvents = 'none';
      document.body.appendChild(pseudoHost);
      mockRect(pseudoHost, 0, 0, 0, 0);
      const origGcs = window.getComputedStyle.bind(window);
      const gcsSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
        if (el === pseudoHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'fixed',
            top: '0px',
            left: '0px',
            width: '1000px',
            height: '1000px',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        return origGcs(el, pseudo);
      });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        gcsSpy.mockRestore();
        pseudoHost.remove();
      }
    } finally {
      efpSpy.mockRestore();
    }
  });

  it('rejects opaque <label for="..."> covers while still allowing transparent covering labels (Round-2 #3)', () => {
    const input = document.createElement('input');
    input.type = 'password';
    input.id = 'pw-field';
    const label = document.createElement('label');
    label.htmlFor = 'pw-field';
    label.textContent = 'Password';
    document.body.appendChild(input);
    document.body.appendChild(label);
    mockRect(input, 220, 34, 100, 100);
    mockRect(label, 220, 34, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(label);
    try {
      // Transparent covering label (e.g. floating label) remains allowed
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // Opaque pointer-events:auto covering label MUST be rejected
      label.style.backgroundColor = 'rgb(255, 255, 255)';
      expect(isInputAccessibleAtPoint(input)).toBe(false);

      // Opaque pointer-events:none covering label MUST also be rejected
      label.style.pointerEvents = 'none';
      efpSpy.mockReturnValue(input);
      expect(isInputAccessibleAtPoint(input)).toBe(false);

      // Removing opacity/background restores accessibility
      label.style.backgroundColor = 'transparent';
      expect(isInputAccessibleAtPoint(input)).toBe(true);
    } finally {
      efpSpy.mockRestore();
    }
  });

  it('discovers below-the-fold and fixed-modal inputs while enforcing viewport bounds at interaction time (Round-3 #1)', () => {
    // Below-the-fold input must be discovered by scanDocumentForFields() yet blocked until scrolled into view
    const belowFold = document.createElement('input');
    belowFold.type = 'password';
    document.body.appendChild(belowFold);
    mockRect(belowFold, 220, 34, 2400, 100);
    expect(isElementVisible(belowFold)).toBe(true);
    expect(scanDocumentForFields(document)).toHaveLength(1);
    expect(isInputAccessibleAtPoint(belowFold)).toBe(false);
    belowFold.remove();

    // Fixed modal inside body { overflow-x: hidden } with zero-height body must remain visible
    document.body.style.overflowX = 'hidden';
    const bodyRectSpy = vi.spyOn(document.body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1024, 0));
    const modal = document.createElement('div');
    modal.style.position = 'fixed';
    const modalInput = document.createElement('input');
    modalInput.type = 'password';
    modal.appendChild(modalInput);
    document.body.appendChild(modal);
    mockRect(modalInput, 220, 34, 100, 100);
    try {
      expect(isElementVisible(modalInput)).toBe(true);
    } finally {
      bodyRectSpy.mockRestore();
      document.body.style.overflowX = '';
      modal.remove();
    }
  });

  it('handles pseudo-element geometry, static z-index, sandwiched covers under transparent labels, and negative outline-offset (Round-3 #2-#5)', () => {
    const input = document.createElement('input');
    input.type = 'password';
    input.id = 'pw-r3';
    // position: static with z-index: 9999 — CSS ignores z-index on static elements!
    input.style.zIndex = '9999';
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      // 1. Fixed z-index: 1 cover MUST still be rejected even when static input sets z-index: 9999
      const lowFixedCover = document.createElement('div');
      lowFixedCover.style.position = 'fixed';
      lowFixedCover.style.zIndex = '1';
      lowFixedCover.style.pointerEvents = 'none';
      lowFixedCover.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(lowFixedCover);
      mockRect(lowFixedCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      lowFixedCover.remove();

      // 2. Negative outline-offset drawing inward over input center MUST be rejected
      const inwardOutline = document.createElement('div');
      inwardOutline.style.position = 'fixed';
      inwardOutline.style.pointerEvents = 'none';
      inwardOutline.style.outlineStyle = 'solid';
      inwardOutline.style.outlineWidth = '100px';
      inwardOutline.style.outlineOffset = '-100px';
      inwardOutline.style.outlineColor = 'rgb(255, 255, 255)';
      document.body.appendChild(inwardOutline);
      mockRect(inwardOutline, 220, 100, 80, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      inwardOutline.remove();

      // 3. Unrelated off-site decorative position:absolute ::after MUST NOT false-positive,
      //    while a pointer-events:auto host (or ancestor) with fixed pointer-events:none ::after covering input MUST be rejected
      const decor = document.createElement('div');
      decor.style.position = 'relative';
      decor.style.pointerEvents = 'none';
      document.body.appendChild(decor);
      mockRect(decor, 10, 10, 480, 480);

      const autoHost = document.createElement('div');
      document.body.appendChild(autoHost);
      mockRect(autoHost, 0, 0, 0, 0);

      let enableAutoCover = false;
      const origGcs = window.getComputedStyle.bind(window);
      const gcsSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
        if (el === decor && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'rgb(255, 0, 0)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'absolute',
            top: '0px',
            left: '0px',
            width: '10px',
            height: '10px',
            zIndex: 'auto',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        if (enableAutoCover && el === autoHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'fixed',
            top: '0px',
            left: '0px',
            width: '1000px',
            height: '1000px',
            zIndex: 'auto',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        return origGcs(el, pseudo);
      });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(true);
        enableAutoCover = true;
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        gcsSpy.mockRestore();
        decor.remove();
        autoHost.remove();
      }
    } finally {
      efpSpy.mockRestore();
    }

    // 4. Transparent <label> above an opaque pointer-events:auto cover above <input> MUST be rejected
    const label = document.createElement('label');
    label.htmlFor = 'pw-r3';
    const cover = document.createElement('div');
    document.body.appendChild(cover);
    document.body.appendChild(label);
    mockRect(label, 220, 34, 100, 100);
    mockRect(cover, 220, 34, 100, 100);

    const prevEfp = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [label, cover, input],
    });
    try {
      expect(isInputAccessibleAtPoint(input)).toBe(false);
    } finally {
      if (prevEfp) {
        Object.defineProperty(document, 'elementsFromPoint', prevEfp);
      } else {
        delete (document as unknown as Record<string, unknown>).elementsFromPoint;
      }
      label.remove();
      cover.remove();
    }
  });

  it('catches pointer-events:none host pseudos, positioned ancestor ::before, slotted shadow covers, scrolled/transformed/outset pseudos, static stacking contexts, and DOM clobbering', () => {
    const input = document.createElement('input');
    input.type = 'password';
    input.style.position = 'relative';
    input.style.zIndex = '1';
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      // 1. Preceding pointer-events:none static host with fixed z-index:9999 ::after MUST be caught
      const peNoneHost = document.createElement('div');
      peNoneHost.style.pointerEvents = 'none';
      document.body.insertBefore(peNoneHost, input);
      mockRect(peNoneHost, 0, 0, 0, 0);

      const origGcs = window.getComputedStyle.bind(window);
      let mode: 'host-pseudo' | 'ancestor-before' | 'scrolled-decor' | 'pseudo-outset' | 'pseudo-transform' | 'pseudo-relative' =
        'host-pseudo';

      const form = document.createElement('form');
      form.style.position = 'relative';
      const innerInput = document.createElement('input');
      innerInput.type = 'password';
      form.appendChild(innerInput);
      document.body.appendChild(form);
      mockRect(form, 300, 100, 80, 80);
      mockRect(innerInput, 220, 34, 100, 100);

      const decorTop = document.createElement('div');
      document.body.appendChild(decorTop);
      mockRect(decorTop, 0, 0, -500, 0);

      const gcsSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
        if (mode === 'host-pseudo' && el === peNoneHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'fixed',
            top: '0px',
            left: '0px',
            width: '1000px',
            height: '1000px',
            zIndex: '9999',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        if (mode === 'ancestor-before' && el === form && pseudo === '::before') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'absolute',
            top: '0px',
            left: '0px',
            width: '300px',
            height: '100px',
            zIndex: 'auto',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        if (mode === 'scrolled-decor' && el === decorTop && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'absolute',
            top: '0px',
            left: '0px',
            width: '1000px',
            height: '200px',
            zIndex: '999',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        if (mode === 'pseudo-outset' && el === peNoneHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'transparent',
            backgroundImage: 'none',
            boxShadow: '0px 0px 0px 500px rgb(255, 255, 255)',
            position: 'fixed',
            top: '0px',
            left: '0px',
            width: '0px',
            height: '0px',
            zIndex: '9999',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        if (mode === 'pseudo-transform' && el === peNoneHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'fixed',
            top: '-500px',
            left: '0px',
            width: '400px',
            height: '200px',
            transform: 'translateY(550px)',
            zIndex: '9999',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        if (mode === 'pseudo-relative' && el === peNoneHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'relative',
            top: '90px',
            left: '90px',
            width: '300px',
            height: '100px',
            zIndex: '9999',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        return origGcs(el, pseudo);
      });

      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);

        // 2. Positioned ancestor <form> (z-index: auto) with ::before covering static <input>
        mode = 'ancestor-before';
        efpSpy.mockReturnValue(innerInput);
        expect(isInputAccessibleAtPoint(innerInput)).toBe(false);

        // 3. Scrolled page: top-of-document absolute ::after (top:0 height:200px) scrolled offscreen
        //    at scrollY=1000 MUST NOT block an input at viewport y=100
        mode = 'scrolled-decor';
        efpSpy.mockReturnValue(input);
        const origScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY');
        Object.defineProperty(window, 'scrollY', { configurable: true, value: 1000 });
        try {
          expect(isInputAccessibleAtPoint(input)).toBe(true);
        } finally {
          if (origScrollY) {
            Object.defineProperty(window, 'scrollY', origScrollY);
          } else {
            Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
          }
        }

        // 4. 0x0 pseudo-element with outset box-shadow covering input
        mode = 'pseudo-outset';
        expect(isInputAccessibleAtPoint(input)).toBe(false);

        // 5. Transformed offscreen pseudo-element shifted onto input
        mode = 'pseudo-transform';
        expect(isInputAccessibleAtPoint(input)).toBe(false);

        // 6. position: relative pseudo-element shifted outside hostRect onto input
        mode = 'pseudo-relative';
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        gcsSpy.mockRestore();
        peNoneHost.remove();
        form.remove();
        decorTop.remove();
      }

      // 7. Preceding static cover with will-change: transform (stacking context) paints above static input
      const staticInput = document.createElement('input');
      staticInput.type = 'password';
      const willChangeCover = document.createElement('div');
      willChangeCover.style.pointerEvents = 'none';
      willChangeCover.style.willChange = 'transform';
      willChangeCover.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(willChangeCover);
      document.body.appendChild(staticInput);
      mockRect(willChangeCover, 300, 100, 80, 80);
      mockRect(staticInput, 220, 34, 100, 100);
      efpSpy.mockReturnValue(staticInput);
      expect(isInputAccessibleAtPoint(staticInput)).toBe(false);
      willChangeCover.remove();
      staticInput.remove();

      // 8. Slotted light-DOM input covered by a shadow-DOM cover after <slot> MUST be rejected
      const slotHost = document.createElement('div');
      const shadow = slotHost.attachShadow({ mode: 'open' });
      const slot = document.createElement('slot');
      const shadowCover = document.createElement('div');
      shadowCover.style.position = 'relative';
      shadowCover.style.pointerEvents = 'none';
      shadowCover.style.backgroundColor = 'rgb(255, 255, 255)';
      shadow.appendChild(slot);
      shadow.appendChild(shadowCover);
      const slottedInput = document.createElement('input');
      slottedInput.type = 'password';
      slottedInput.style.position = 'relative';
      slotHost.appendChild(slottedInput);
      document.body.appendChild(slotHost);
      mockRect(slotHost, 300, 100, 80, 80);
      mockRect(shadowCover, 300, 100, 80, 80);
      mockRect(slottedInput, 220, 34, 100, 100);
      efpSpy.mockReturnValue(slottedInput);
      expect(isInputAccessibleAtPoint(slottedInput)).toBe(false);
      slotHost.remove();

      // 9. DOM clobbering <form><input name="openOrClosedShadowRoot"></form> must not break scanning
      const clobberForm = document.createElement('form');
      const clobberInput = document.createElement('input');
      clobberInput.type = 'password';
      clobberInput.name = 'openOrClosedShadowRoot';
      clobberForm.appendChild(clobberInput);
      document.body.appendChild(clobberForm);
      mockRect(clobberInput, 220, 34, 100, 100);
      expect(() => scanDocumentForFields(document)).not.toThrow();
      clobberForm.remove();
    } finally {
      efpSpy.mockRestore();
      input.remove();
    }
  });

  it('blocks visibility:hidden ancestor overrides, slotted hidden inputs, border-image/margin/offset-path pseudos, positioned-host static pseudos, negative-z targets, invert(0.5), stacked low-opacity covers, and outer CSS token tampering', () => {
    // 1. Overlay tokens live on closed-shadow .kp-root, not overridable via :host custom properties
    const overlay = new ShadowOverlayHost();
    const outerStyle = document.createElement('style');
    outerStyle.textContent = 'html > div[popover="manual"] { --kp-bg: transparent !important; --kp-text: transparent !important; }';
    document.head.appendChild(outerStyle);
    const dummyInput = document.createElement('input');
    dummyInput.type = 'password';
    document.body.appendChild(dummyInput);
    mockRect(dummyInput, 220, 34, 100, 100);
    overlay.renderState(
      {
        fields: [
          {
            input: dummyInput,
            kind: 'password',
            group: {
              container: document.body,
              usernameField: null,
              passwordField: dummyInput,
              confirmPasswordField: null,
              totpField: null,
              isNewPasswordFlow: false,
            },
          },
        ],
        activeField: null,
        popoverOpen: false,
        showGeneratorInPopover: false,
        loadingEntries: false,
        entries: [],
        status: null,
        settings: { ...DEFAULT_SETTINGS },
        pendingSave: null,
        savingPending: false,
        saveError: null,
        activeIndex: 0,
      },
      makeCallbacks(),
    );
    const overlayHost = overlay.getHostElement();
    expect(overlayHost).not.toBeNull();
    // Ensure mount is isolated and host itself remains presented cleanly
    expect(overlay.isPresentedToUser()).toBe(true);
    overlay.renderState(
      {
        fields: [],
        activeField: null,
        popoverOpen: false,
        showGeneratorInPopover: false,
        loadingEntries: false,
        entries: [],
        status: null,
        settings: { ...DEFAULT_SETTINGS },
        pendingSave: null,
        savingPending: false,
        saveError: null,
        activeIndex: 0,
      },
      makeCallbacks(),
    );
    outerStyle.remove();

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(dummyInput);
    try {
      // 2. visibility:hidden wrapper containing visibility:visible pointer-events:none cover MUST be rejected
      const hiddenWrap = document.createElement('div');
      hiddenWrap.style.visibility = 'hidden';
      const visChild = document.createElement('div');
      visChild.style.position = 'fixed';
      visChild.style.visibility = 'visible';
      visChild.style.pointerEvents = 'none';
      visChild.style.backgroundColor = 'rgb(255, 255, 255)';
      hiddenWrap.appendChild(visChild);
      document.body.appendChild(hiddenWrap);
      mockRect(hiddenWrap, 0, 0, 0, 0);
      mockRect(visChild, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
      hiddenWrap.remove();

      // 3. visibility:hidden host with visibility:visible ::after pseudo-element MUST be rejected
      const visHiddenHost = document.createElement('div');
      visHiddenHost.style.visibility = 'hidden';
      document.body.appendChild(visHiddenHost);
      mockRect(visHiddenHost, 400, 200, 50, 50);

      // 4. Preceding position:absolute (z-index:auto) host with static ::after covering static input
      const absHost = document.createElement('div');
      absHost.style.position = 'absolute';
      document.body.insertBefore(absHost, dummyInput);
      mockRect(absHost, 400, 200, 50, 50);

      const origGcs = window.getComputedStyle.bind(window);
      let mode: 'vis-pseudo' | 'margin-pseudo' | 'offset-path-pseudo' | 'abs-host-static-pseudo' = 'vis-pseudo';
      const gcsSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
        if (mode === 'vis-pseudo' && el === visHiddenHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'fixed',
            top: '0px',
            left: '0px',
            width: '1000px',
            height: '1000px',
            zIndex: 'auto',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        if (mode === 'margin-pseudo' && el === visHiddenHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'fixed',
            top: '-500px',
            left: '0px',
            marginTop: '550px',
            width: '400px',
            height: '200px',
            zIndex: 'auto',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        if (mode === 'offset-path-pseudo' && el === visHiddenHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'fixed',
            top: '-500px',
            left: '-500px',
            width: '10px',
            height: '10px',
            zIndex: 'auto',
            getPropertyValue: (p: string) => (p === 'offset-path' ? 'path("M 0 0 L 800 800")' : ''),
          } as unknown as CSSStyleDeclaration;
        }
        if (mode === 'abs-host-static-pseudo' && el === absHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            position: 'static',
            zIndex: 'auto',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        return origGcs(el, pseudo);
      });
      try {
        expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
        mode = 'margin-pseudo';
        expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
        mode = 'offset-path-pseudo';
        expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
        mode = 'abs-host-static-pseudo';
        expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
      } finally {
        gcsSpy.mockRestore();
        visHiddenHost.remove();
        absHost.remove();
      }

      // 5. border-image fill cover with transparent background/border MUST be rejected
      const borderImgCover = document.createElement('div');
      borderImgCover.style.position = 'fixed';
      borderImgCover.style.pointerEvents = 'none';
      borderImgCover.style.backgroundColor = 'transparent';
      borderImgCover.style.borderWidth = '1px';
      borderImgCover.style.borderStyle = 'solid';
      borderImgCover.style.borderColor = 'transparent';
      borderImgCover.style.setProperty('border-image-source', 'linear-gradient(white, white)');
      document.body.appendChild(borderImgCover);
      mockRect(borderImgCover, 400, 200, 50, 50);
      expect(window.getComputedStyle(borderImgCover).getPropertyValue('border-image-source')).toContain(
        'linear-gradient',
      );
      expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
      borderImgCover.remove();

      // 6. Preceding normal-flow cover paints above a negative z-index target regardless of DOM order
      const negTarget = document.createElement('input');
      negTarget.type = 'password';
      negTarget.style.position = 'relative';
      negTarget.style.zIndex = '-1';
      const precedingFlowCover = document.createElement('div');
      precedingFlowCover.style.pointerEvents = 'none';
      precedingFlowCover.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(precedingFlowCover);
      document.body.appendChild(negTarget);
      mockRect(precedingFlowCover, 400, 200, 50, 50);
      mockRect(negTarget, 220, 34, 100, 100);
      efpSpy.mockReturnValue(negTarget);
      expect(isInputAccessibleAtPoint(negTarget)).toBe(false);
      precedingFlowCover.remove();
      negTarget.remove();

      // 7. Strict filter allowlist: reject invert(0.5), allow pure drop-shadow(...)
      const filterInput = document.createElement('input');
      filterInput.type = 'password';
      document.body.appendChild(filterInput);
      mockRect(filterInput, 220, 34, 100, 100);
      filterInput.style.filter = 'drop-shadow(0px 2px 4px rgba(0, 0, 0, 0.2))';
      expect(isElementVisible(filterInput)).toBe(true);
      filterInput.style.filter = 'invert(0.5)';
      expect(isElementVisible(filterInput)).toBe(false);
      filterInput.remove();

      // 8. Slotted light-DOM input wrapped in opacity:0.01 inside Shadow DOM MUST be rejected
      const slotHost = document.createElement('div');
      const shadow = slotHost.attachShadow({ mode: 'open' });
      const hiddenShadowWrap = document.createElement('div');
      hiddenShadowWrap.style.opacity = '0.01';
      const slot = document.createElement('slot');
      hiddenShadowWrap.appendChild(slot);
      shadow.appendChild(hiddenShadowWrap);
      const slottedInput = document.createElement('input');
      slottedInput.type = 'password';
      slotHost.appendChild(slottedInput);
      document.body.appendChild(slotHost);
      mockRect(slotHost, 300, 100, 80, 80);
      mockRect(hiddenShadowWrap, 300, 100, 80, 80);
      mockRect(slottedInput, 220, 34, 100, 100);
      expect(isElementVisible(slottedInput)).toBe(false);
      slotHost.remove();

      // 9. Stacked low-opacity (0.05) pointer-events:none covers exceeding 15% cumulative occlusion MUST be rejected
      efpSpy.mockReturnValue(dummyInput);
      const stacked: HTMLElement[] = [];
      for (let i = 0; i < 4; i++) {
        const layer = document.createElement('div');
        layer.style.position = 'fixed';
        layer.style.pointerEvents = 'none';
        layer.style.opacity = '0.05';
        layer.style.backgroundColor = 'rgb(255, 255, 255)';
        document.body.appendChild(layer);
        mockRect(layer, 400, 200, 50, 50);
        stacked.push(layer);
      }
      expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
      stacked.forEach((l) => l.remove());
    } finally {
      efpSpy.mockRestore();
      dummyInput.remove();
    }
  });

  it('hardens randomized CSS tokens, form DOM clobbering, stacked rgba/box-shadow, negative-z ancestor, SVG child/drop-shadow covers, and ReDoS-free filter checks (Round-5)', () => {
    // 1. Randomized --kp-* CSS tokens per closed Shadow DOM mount & transparent popover background guard
    const createdShadows: ShadowRoot[] = [];
    const origAttachShadow = Element.prototype.attachShadow;
    const attachSpy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (
      this: Element,
      init: ShadowRootInit,
    ) {
      const sr = origAttachShadow.call(this, init);
      createdShadows.push(sr);
      return sr;
    });
    const hostA = new ShadowOverlayHost();
    const hostB = new ShadowOverlayHost();
    try {
      hostA.ensureMounted('light');
      hostB.ensureMounted('dark');
      expect(createdShadows.length).toBeGreaterThanOrEqual(2);
      const cssA = createdShadows[0]!.querySelector('style')?.textContent ?? '';
      const cssB = createdShadows[1]!.querySelector('style')?.textContent ?? '';
      expect(cssA).not.toContain('--kp-bg:');
      expect(cssB).not.toContain('--kp-bg:');
      const matchA = cssA.match(/--kp-([0-9a-f]{12})-bg:/);
      const matchB = cssB.match(/--kp-([0-9a-f]{12})-bg:/);
      expect(matchA).not.toBeNull();
      expect(matchB).not.toBeNull();
      expect(matchA![1]).not.toBe(matchB![1]);

      // Transparent popover panel inside shadow mount must fail isPresentedToUser()
      const mountA = createdShadows[0]!.querySelector('.kp-root')!;
      const fakePop = document.createElement('div');
      fakePop.className = 'kp-popover';
      fakePop.style.backgroundColor = 'rgba(0, 0, 0, 0)';
      mountA.appendChild(fakePop);
      expect(hostA.isPresentedToUser()).toBe(false);
    } finally {
      attachSpy.mockRestore();
      hostA.getHostElement()?.remove();
      hostB.getHostElement()?.remove();
    }

    // 2. HTMLFormElement [LegacyOverrideBuiltIns] DOM clobbering (assignedSlot, parentElement, contains, compareDocumentPosition, getAttribute, getRootNode) + cycle protection
    const hiddenWrap = document.createElement('div');
    hiddenWrap.style.opacity = '0.01';
    const clobberForm = document.createElement('form');
    for (const name of [
      'assignedSlot',
      'parentElement',
      'contains',
      'compareDocumentPosition',
      'getAttribute',
      'getRootNode',
      'tagName',
      'ownerDocument',
      'children',
      'childNodes',
    ]) {
      const dec = document.createElement('input');
      dec.type = 'hidden';
      dec.name = name;
      clobberForm.appendChild(dec);
    }
    const clobberPw = document.createElement('input');
    clobberPw.type = 'password';
    clobberForm.appendChild(clobberPw);
    hiddenWrap.appendChild(clobberForm);
    document.body.appendChild(hiddenWrap);
    mockRect(clobberPw, 220, 34, 100, 100);
    // Must detect outer opacity:0.01 without infinite loop or throwing even when form properties are clobbered
    expect(isElementVisible(clobberPw)).toBe(false);

    // Also test non-hidden clobbered form with a real covering pointer-events:none overlay
    hiddenWrap.style.opacity = '1';
    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(clobberPw);
    const dummyInput = document.createElement('input');
    dummyInput.type = 'password';
    document.body.appendChild(dummyInput);
    mockRect(dummyInput, 220, 34, 100, 100);
    try {
      expect(isInputAccessibleAtPoint(clobberPw)).toBe(true);
      const formCover = document.createElement('div');
      formCover.style.position = 'fixed';
      formCover.style.pointerEvents = 'none';
      formCover.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(formCover);
      mockRect(formCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(clobberPw)).toBe(false);
      formCover.remove();
      hiddenWrap.remove();

      // 3. Stacked low-alpha rgba(..., 0.05) covers and multi-layer box-shadow covers
      efpSpy.mockReturnValue(dummyInput);
      expect(isInputAccessibleAtPoint(dummyInput)).toBe(true);

      const rgbaLayers: HTMLElement[] = [];
      for (let i = 0; i < 4; i++) {
        const layer = document.createElement('div');
        layer.style.position = 'fixed';
        layer.style.pointerEvents = 'none';
        layer.style.backgroundColor = 'rgba(255, 255, 255, 0.05)';
        document.body.appendChild(layer);
        mockRect(layer, 400, 200, 50, 50);
        rgbaLayers.push(layer);
      }
      expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
      rgbaLayers.forEach((l) => l.remove());

      const multiInsetShadow = document.createElement('div');
      multiInsetShadow.style.position = 'fixed';
      multiInsetShadow.style.pointerEvents = 'none';
      multiInsetShadow.style.backgroundColor = 'transparent';
      multiInsetShadow.style.boxShadow = Array(4)
        .fill('inset 0px 0px 0px 100px rgba(255, 255, 255, 0.05)')
        .join(', ');
      document.body.appendChild(multiInsetShadow);
      mockRect(multiInsetShadow, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
      multiInsetShadow.remove();

      const multiOutsetShadow = document.createElement('div');
      multiOutsetShadow.style.position = 'fixed';
      multiOutsetShadow.style.pointerEvents = 'none';
      multiOutsetShadow.style.backgroundColor = 'transparent';
      multiOutsetShadow.style.boxShadow = Array(4)
        .fill('0px 0px 0px 500px rgba(255, 255, 255, 0.05)')
        .join(', ');
      document.body.appendChild(multiOutsetShadow);
      mockRect(multiOutsetShadow, 0, 0, 0, 0);
      expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
      multiOutsetShadow.remove();

      // 4. Negative-z-index input obscured by non-stacking-context pointer-events:none ancestor
      const negAnc = document.createElement('div');
      negAnc.style.pointerEvents = 'none';
      negAnc.style.backgroundColor = 'rgb(255, 255, 255)';
      const negInput = document.createElement('input');
      negInput.type = 'password';
      negInput.style.position = 'relative';
      negInput.style.zIndex = '-1';
      negAnc.appendChild(negInput);
      document.body.appendChild(negAnc);
      mockRect(negAnc, 400, 200, 50, 50);
      mockRect(negInput, 220, 34, 100, 100);
      efpSpy.mockReturnValue(negInput);
      expect(isInputAccessibleAtPoint(negInput)).toBe(false);

      // When ancestor itself establishes a stacking context (position:relative; z-index:0),
      // its own background paints BEHIND its negative-z child (no false positive).
      negAnc.style.position = 'relative';
      negAnc.style.zIndex = '0';
      expect(isInputAccessibleAtPoint(negInput)).toBe(true);

      // Normal non-negative input inside a non-SC pointer-events:none ancestor is NOT obscured.
      negAnc.style.position = 'static';
      negAnc.style.zIndex = 'auto';
      negInput.style.zIndex = 'auto';
      expect(isInputAccessibleAtPoint(negInput)).toBe(true);
      negAnc.remove();

      // 5a. SVG child <rect> inside 0x0 overflow:visible <svg> covering input
      efpSpy.mockReturnValue(dummyInput);
      const svgCover = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svgCover.style.position = 'fixed';
      svgCover.style.pointerEvents = 'none';
      svgCover.style.overflow = 'visible';
      const svgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      svgRect.setAttribute('fill', 'rgb(255, 255, 255)');
      svgRect.style.pointerEvents = 'none';
      svgCover.appendChild(svgRect);
      document.body.appendChild(svgCover);
      mockRect(svgCover, 0, 0, 0, 0);
      mockRect(svgRect, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
      svgCover.remove();

      // 5b. Shifted filter: drop-shadow(...) cover projecting over input
      const dropCover = document.createElement('div');
      dropCover.style.position = 'fixed';
      dropCover.style.pointerEvents = 'none';
      dropCover.style.backgroundColor = 'transparent';
      dropCover.style.filter = 'drop-shadow(250px 0px 0px rgb(255, 255, 255))';
      document.body.appendChild(dropCover);
      mockRect(dropCover, 220, 60, 90, -150);
      expect(isInputAccessibleAtPoint(dummyInput)).toBe(false);
      dropCover.remove();

      // 6. Linear-time filter check (no ReDoS on long repeated drop-shadow prefix + invalid tail)
      const redosInput = document.createElement('input');
      redosInput.type = 'password';
      redosInput.style.filter =
        'drop-shadow(0px 0px 0px rgba(0,0,0,0.2)) '.repeat(40) + 'blur(5px)';
      document.body.appendChild(redosInput);
      mockRect(redosInput, 220, 34, 100, 100);
      const t0 = performance.now();
      expect(isElementVisible(redosInput)).toBe(false);
      expect(performance.now() - t0).toBeLessThan(100);
      redosInput.remove();
    } finally {
      efpSpy.mockRestore();
      dummyInput.remove();
    }
  });

  it('blocks pointer-events:auto overflow/SVG-stroke covers, host box-shadow tampering, SVG url filters, 0x0 drop-shadow containers, rounded outset shadows, and content-visibility:auto covers (Round-6)', () => {
    const input = document.createElement('input');
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100);
    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);

    try {
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // 1a. Default pointer-events:auto 1x1 element with outset box-shadow covering input
      const autoBoxShadow = document.createElement('div');
      autoBoxShadow.style.position = 'fixed';
      autoBoxShadow.style.zIndex = '9999';
      autoBoxShadow.style.boxShadow = '0px 0px 0px 500px rgb(255, 255, 255)';
      document.body.appendChild(autoBoxShadow);
      mockRect(autoBoxShadow, 1, 1, 10, 10);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      autoBoxShadow.remove();

      // 1b. Default pointer-events:auto 1x1 element with outline covering input
      const autoOutline = document.createElement('div');
      autoOutline.style.position = 'fixed';
      autoOutline.style.zIndex = '9999';
      autoOutline.style.outlineStyle = 'solid';
      autoOutline.style.outlineWidth = '500px';
      autoOutline.style.outlineColor = 'rgb(255, 255, 255)';
      document.body.appendChild(autoOutline);
      mockRect(autoOutline, 1, 1, 10, 10);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      autoOutline.remove();

      // 1c. Default pointer-events:auto ::after pseudo-element with outset box-shadow covering input
      const autoPseudoHost = document.createElement('div');
      autoPseudoHost.style.position = 'fixed';
      autoPseudoHost.style.zIndex = '9999';
      document.body.appendChild(autoPseudoHost);
      mockRect(autoPseudoHost, 1, 1, 10, 10);
      const origGcs = window.getComputedStyle.bind(window);
      const pseudoSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === autoPseudoHost && pseudo === '::after') {
            return {
              content: '""',
              display: 'block',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'auto',
              backgroundColor: 'transparent',
              backgroundImage: 'none',
              boxShadow: '0px 0px 0px 500px rgb(255, 255, 255)',
              position: 'fixed',
              top: '10px',
              left: '10px',
              width: '1px',
              height: '1px',
              zIndex: '9999',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return origGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        pseudoSpy.mockRestore();
        autoPseudoHost.remove();
      }

      // 1d. SVG <rect fill="white" style="pointer-events: stroke"> paints without hit-testing
      const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svgEl.style.position = 'fixed';
      svgEl.style.zIndex = '9999';
      const svgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      svgRect.setAttribute('fill', 'rgb(255, 255, 255)');
      svgRect.style.pointerEvents = 'stroke';
      svgEl.appendChild(svgRect);
      document.body.appendChild(svgEl);
      mockRect(svgEl, 0, 0, 0, 0);
      mockRect(svgRect, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      svgEl.remove();

      // 2. Overlay host paint tampering (box-shadow / outline / padding+background) & root animations
      const overlay = new ShadowOverlayHost();
      overlay.ensureMounted('light');
      const hostEl = overlay.getHostElement()!;
      expect(hostEl.style.getPropertyValue('box-shadow')).toBe('none');
      expect(hostEl.style.getPropertyPriority('box-shadow')).toBe('important');
      expect(hostEl.style.getPropertyValue('outline-style')).toBe('none');
      expect(hostEl.style.getPropertyPriority('outline-style')).toBe('important');
      expect(overlay.isPresentedToUser()).toBe(true);
      expect(isInputAccessibleAtPoint(input, hostEl)).toBe(true);

      // Tamper host with box-shadow: both isPresentedToUser and isInputAccessibleAtPoint must reject
      hostEl.style.setProperty('box-shadow', '210px 167px 0px 120px rgb(255, 255, 255)', 'important');
      expect(overlay.isPresentedToUser()).toBe(false);
      expect(isInputAccessibleAtPoint(input, hostEl)).toBe(false);
      overlay.ensureMounted('light');
      expect(overlay.isPresentedToUser()).toBe(true);

      // Active animation on documentElement must reject isPresentedToUser
      const prevRootAnim = Object.getOwnPropertyDescriptor(document.documentElement, 'getAnimations');
      Object.defineProperty(document.documentElement, 'getAnimations', {
        configurable: true,
        value: () => [{}],
      });
      try {
        expect(overlay.isPresentedToUser()).toBe(false);
      } finally {
        if (prevRootAnim) {
          Object.defineProperty(document.documentElement, 'getAnimations', prevRootAnim);
        } else {
          delete (document.documentElement as unknown as Record<string, unknown>).getAnimations;
        }
        hostEl.remove();
      }

      // 3a. Transparent cover with SVG filter: url(#flood) must be rejected
      const svgFilterCover = document.createElement('div');
      svgFilterCover.style.position = 'fixed';
      svgFilterCover.style.pointerEvents = 'none';
      svgFilterCover.style.zIndex = '9999';
      svgFilterCover.style.filter = 'url(#flood)';
      document.body.appendChild(svgFilterCover);
      mockRect(svgFilterCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      svgFilterCover.remove();

      // 3b. 0x0 overflow:visible container with filter: drop-shadow(...) wrapping an off-screen child
      const zeroDropParent = document.createElement('div');
      zeroDropParent.style.position = 'fixed';
      zeroDropParent.style.pointerEvents = 'none';
      zeroDropParent.style.zIndex = '9999';
      zeroDropParent.style.filter = 'drop-shadow(250px 0px 0px rgb(255, 255, 255))';
      const offscreenChild = document.createElement('div');
      offscreenChild.style.backgroundColor = 'rgb(0, 0, 0)';
      zeroDropParent.appendChild(offscreenChild);
      document.body.appendChild(zeroDropParent);
      mockRect(zeroDropParent, 0, 0, 0, 0);
      mockRect(offscreenChild, 220, 60, 90, -150);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      zeroDropParent.remove();

      // 3c. Large border-radius: 50% element with outset box-shadow covering corner area inside AABB
      const roundedShadowCover = document.createElement('div');
      roundedShadowCover.style.position = 'fixed';
      roundedShadowCover.style.pointerEvents = 'none';
      roundedShadowCover.style.zIndex = '9999';
      roundedShadowCover.style.borderTopLeftRadius = '50%';
      roundedShadowCover.style.boxShadow = '0px 0px 0px 500px rgb(255, 255, 255)';
      document.body.appendChild(roundedShadowCover);
      mockRect(roundedShadowCover, 1000, 1000, 0, 0);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      roundedShadowCover.remove();

      // 4. Preceding cover with content-visibility: auto establishes a stacking context above a following static input
      const cvCover = document.createElement('div');
      cvCover.style.pointerEvents = 'none';
      cvCover.style.backgroundColor = 'rgb(255, 255, 255)';
      cvCover.style.setProperty('content-visibility', 'auto');
      document.body.insertBefore(cvCover, input);
      mockRect(cvCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      cvCover.remove();

      // 5. Round-7: host::backdrop and host backdrop-filter/dimension tampering MUST fail both checks
      const overlay2 = new ShadowOverlayHost();
      overlay2.ensureMounted('light');
      const host2 = overlay2.getHostElement()!;
      expect(overlay2.isPresentedToUser()).toBe(true);
      expect(isInputAccessibleAtPoint(input, host2)).toBe(true);

      const bdOrigGcs = window.getComputedStyle.bind(window);
      const bdSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === host2 && pseudo === '::backdrop') {
            return {
              display: 'block',
              visibility: 'visible',
              backgroundColor: 'rgb(255, 255, 255)',
              backgroundImage: 'none',
              boxShadow: 'none',
              outlineStyle: 'none',
              outlineWidth: '0px',
              filter: 'none',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return bdOrigGcs(el, pseudo);
        });
      try {
        expect(overlay2.isPresentedToUser()).toBe(false);
        expect(isInputAccessibleAtPoint(input, host2)).toBe(false);
      } finally {
        bdSpy.mockRestore();
      }

      // Host backdrop-filter + non-zero width tampering (toolbar-popup CMD_FILL_CREDENTIALS path)
      host2.style.setProperty('width', '500px', 'important');
      host2.style.setProperty('backdrop-filter', 'brightness(0)', 'important');
      expect(isInputAccessibleAtPoint(input, host2)).toBe(false);
      host2.remove();

      // 6. Round-7: 1x1 overflow:visible container with filter: drop-shadow(...) wrapping off-screen child
      const oneByOneDrop = document.createElement('div');
      oneByOneDrop.style.position = 'fixed';
      oneByOneDrop.style.zIndex = '9999';
      oneByOneDrop.style.filter = 'drop-shadow(250px 0px 0px rgb(255, 255, 255))';
      const offChild2 = document.createElement('div');
      offChild2.style.backgroundColor = 'rgb(0, 0, 0)';
      oneByOneDrop.appendChild(offChild2);
      document.body.appendChild(oneByOneDrop);
      mockRect(oneByOneDrop, 1, 1, 0, 0);
      mockRect(offChild2, 220, 60, 90, -150);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      oneByOneDrop.remove();

      // 7. Round-7: rounded (border-radius: 50%) outline cover painting inside AABB corner
      const roundedOutline = document.createElement('div');
      roundedOutline.style.position = 'fixed';
      roundedOutline.style.zIndex = '9999';
      roundedOutline.style.borderTopLeftRadius = '50%';
      roundedOutline.style.outlineStyle = 'solid';
      roundedOutline.style.outlineWidth = '500px';
      roundedOutline.style.outlineColor = 'rgb(255, 255, 255)';
      document.body.appendChild(roundedOutline);
      mockRect(roundedOutline, 1000, 1000, 0, 0);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      roundedOutline.remove();

      // 8. Round-8: page-owned top-layer :popover-open ::backdrop and negative-z top-layer covers
      const pagePopover = document.createElement('div');
      pagePopover.style.position = 'fixed';
      pagePopover.style.pointerEvents = 'none';
      pagePopover.style.zIndex = '-1';
      pagePopover.style.backgroundColor = 'transparent';
      document.body.appendChild(pagePopover);
      mockRect(pagePopover, 0, 0, 0, 0);
      const origMatches = pagePopover.matches.bind(pagePopover);
      vi.spyOn(pagePopover, 'matches').mockImplementation((sel: string) =>
        sel === ':popover-open' ? true : origMatches(sel),
      );
      const popOrigGcs = window.getComputedStyle.bind(window);
      const popBdSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === pagePopover && pseudo === '::backdrop') {
            return {
              display: 'block',
              visibility: 'visible',
              backgroundColor: 'rgb(255, 255, 255)',
              backgroundImage: 'none',
              boxShadow: 'none',
              outlineStyle: 'none',
              outlineWidth: '0px',
              filter: 'none',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return popOrigGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        popBdSpy.mockRestore();
      }
      // Even without ::backdrop paint, a negative-z-index top-layer cover still paints above document inputs
      pagePopover.style.backgroundColor = 'rgb(255, 255, 255)';
      mockRect(pagePopover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      pagePopover.remove();

      // 9. Round-8: transform: scale(100) amplifies outset box-shadow / outline / drop-shadow extents
      const scaledShadow = document.createElement('div');
      scaledShadow.style.position = 'fixed';
      scaledShadow.style.zIndex = '9999';
      scaledShadow.style.transform = 'scale(100)';
      scaledShadow.style.boxShadow = '0px 0px 0px 5px rgb(255, 255, 255)';
      document.body.appendChild(scaledShadow);
      mockRect(scaledShadow, 5, 5, 10, 10);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      scaledShadow.remove();

      // 10. Round-8: thick rounded border (border-radius: 50%) blocks, while thin rounded focus ring does NOT false-positive
      const thinRing = document.createElement('div');
      thinRing.style.position = 'fixed';
      thinRing.style.pointerEvents = 'none';
      thinRing.style.border = '1px solid rgb(0, 100, 255)';
      thinRing.style.borderTopLeftRadius = '6px';
      thinRing.style.borderTopRightRadius = '6px';
      thinRing.style.borderBottomRightRadius = '6px';
      thinRing.style.borderBottomLeftRadius = '6px';
      document.body.appendChild(thinRing);
      mockRect(thinRing, 220, 34, 100, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      thinRing.remove();

      const thickRoundedBorder = document.createElement('div');
      thickRoundedBorder.style.position = 'fixed';
      thickRoundedBorder.style.pointerEvents = 'none';
      thickRoundedBorder.style.zIndex = '9999';
      thickRoundedBorder.style.borderTopWidth = '200px';
      thickRoundedBorder.style.borderTopStyle = 'solid';
      thickRoundedBorder.style.borderTopColor = 'rgb(255, 255, 255)';
      thickRoundedBorder.style.borderLeftWidth = '200px';
      thickRoundedBorder.style.borderLeftStyle = 'solid';
      thickRoundedBorder.style.borderLeftColor = 'rgb(255, 255, 255)';
      thickRoundedBorder.style.borderTopLeftRadius = '50%';
      document.body.appendChild(thickRoundedBorder);
      mockRect(thickRoundedBorder, 1000, 1000, 0, 0);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      thickRoundedBorder.remove();
    } finally {
      efpSpy.mockRestore();
      input.remove();
    }
  });

  it('blocks Document/Form DOM clobbering, anisotropic scale(100,1) covers, transformed-host pseudos, and top-layer descendant/multi-top-layer covers (Round-9)', () => {
    const input = document.createElement('input');
    input.type = 'password';
    input.style.position = 'relative';
    input.style.zIndex = '10';
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100); // center (210, 117)

    // 1a. Document elementsFromPoint/elementFromPoint clobbering MUST NOT skip hit-testing (recovers prototype or fails closed)
    const prevEfps = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    const prevEfp = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    const clobberImg = document.createElement('img');
    const protoEfpSpy = vi.spyOn(Document.prototype, 'elementFromPoint').mockReturnValue(clobberImg);
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: clobberImg });
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: clobberImg });
    try {
      expect(isInputAccessibleAtPoint(input)).toBe(false);
    } finally {
      protoEfpSpy.mockRestore();
      if (prevEfps) Object.defineProperty(document, 'elementsFromPoint', prevEfps);
      else delete (document as unknown as Record<string, unknown>).elementsFromPoint;
      if (prevEfp) Object.defineProperty(document, 'elementFromPoint', prevEfp);
      else delete (document as unknown as Record<string, unknown>).elementFromPoint;
    }

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // 1b. HTMLFormElement with <input name="matches"> clobbering form.matches MUST still detect top-layer cover
      const clobberedTopForm = document.createElement('form');
      clobberedTopForm.style.position = 'fixed';
      clobberedTopForm.style.pointerEvents = 'none';
      clobberedTopForm.style.zIndex = '-1';
      clobberedTopForm.style.backgroundColor = 'rgb(255, 255, 255)';
      const matchesInput = document.createElement('input');
      matchesInput.type = 'hidden';
      matchesInput.name = 'matches';
      clobberedTopForm.appendChild(matchesInput);
      document.body.appendChild(clobberedTopForm);
      mockRect(clobberedTopForm, 400, 200, 50, 50);
      Object.defineProperty(clobberedTopForm, 'matches', { configurable: true, value: matchesInput });
      const origProtoMatches = Element.prototype.matches;
      const protoMatchesSpy = vi
        .spyOn(Element.prototype, 'matches')
        .mockImplementation(function (this: Element, sel: string) {
          if (this === clobberedTopForm && sel === ':popover-open') return true;
          return origProtoMatches.call(this, sel);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        protoMatchesSpy.mockRestore();
        clobberedTopForm.remove();
      }

      // 2a. Anisotropic transform: scale(100, 1) with box-shadow shifted vertically over input
      const anisoShadow = document.createElement('div');
      anisoShadow.style.position = 'fixed';
      anisoShadow.style.zIndex = '9999';
      anisoShadow.style.transform = 'scale(100, 1)';
      anisoShadow.style.boxShadow = '0px 100px 0px 0px rgb(255, 255, 255)';
      document.body.appendChild(anisoShadow);
      mockRect(anisoShadow, 300, 40, 0, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      anisoShadow.remove();

      // 2b. Anisotropic transform: scale(100, 1) with filter: drop-shadow shifted vertically over input
      const anisoDrop = document.createElement('div');
      anisoDrop.style.position = 'fixed';
      anisoDrop.style.zIndex = '9999';
      anisoDrop.style.transform = 'scale(100, 1)';
      anisoDrop.style.filter = 'drop-shadow(0px 100px 0px rgb(255, 255, 255))';
      document.body.appendChild(anisoDrop);
      mockRect(anisoDrop, 300, 40, 0, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      anisoDrop.remove();

      // 2c. Anisotropic transform: scale(100, 1) with outline + positive outline-offset over input
      const anisoOutline = document.createElement('div');
      anisoOutline.style.position = 'fixed';
      anisoOutline.style.zIndex = '9999';
      anisoOutline.style.transform = 'scale(100, 1)';
      anisoOutline.style.outlineStyle = 'solid';
      anisoOutline.style.outlineWidth = '100px';
      anisoOutline.style.outlineOffset = '10px';
      anisoOutline.style.outlineColor = 'rgb(255, 255, 255)';
      document.body.appendChild(anisoOutline);
      mockRect(anisoOutline, 400, 20, 200, 50); // top outline spans y in [90, 190] covering y=117
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      anisoOutline.remove();

      // 3. Transformed 0x0 host (transform: scale(100)) with small ::after pseudo-element scaled to 500x500
      const scaledHost = document.createElement('div');
      scaledHost.style.position = 'fixed';
      scaledHost.style.pointerEvents = 'none';
      scaledHost.style.zIndex = '9999';
      scaledHost.style.transform = 'scale(100)';
      document.body.appendChild(scaledHost);
      mockRect(scaledHost, 0, 0, 0, 0);
      const origGcs = window.getComputedStyle.bind(window);
      const scaledPseudoSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === scaledHost && pseudo === '::after') {
            return {
              content: '""',
              display: 'block',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'none',
              position: 'absolute',
              top: '0px',
              left: '0px',
              width: '5px',
              height: '5px',
              backgroundColor: 'rgb(255, 255, 255)',
              backgroundImage: 'none',
              boxShadow: 'none',
              outlineStyle: 'none',
              outlineWidth: '0px',
              filter: 'none',
              transform: 'none',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return origGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        scaledPseudoSpy.mockRestore();
        scaledHost.remove();
      }

      // 4a. Transparent top-layer popover containing opaque pointer-events:none child over z-index:10 input
      const transparentTopParent = document.createElement('div');
      transparentTopParent.style.position = 'fixed';
      transparentTopParent.style.pointerEvents = 'none';
      transparentTopParent.style.backgroundColor = 'transparent';
      transparentTopParent.style.zIndex = '0';
      const opaqueTopChild = document.createElement('div');
      opaqueTopChild.style.position = 'fixed';
      opaqueTopChild.style.pointerEvents = 'none';
      opaqueTopChild.style.backgroundColor = 'rgb(255, 255, 255)';
      transparentTopParent.appendChild(opaqueTopChild);
      document.body.appendChild(transparentTopParent);
      mockRect(transparentTopParent, 400, 200, 50, 50);
      mockRect(opaqueTopChild, 400, 200, 50, 50);
      const origTopMatches = transparentTopParent.matches.bind(transparentTopParent);
      vi.spyOn(transparentTopParent, 'matches').mockImplementation((sel: string) =>
        sel === ':popover-open' ? true : origTopMatches(sel),
      );
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      transparentTopParent.remove();

      // 4b. Input inside ancestor modal dialog stays accessible, while a second unrelated top-layer cover blocks it
      const ancestorDialog = document.createElement('dialog');
      ancestorDialog.setAttribute('open', '');
      const dialogInput = document.createElement('input');
      dialogInput.type = 'password';
      ancestorDialog.appendChild(dialogInput);
      document.body.appendChild(ancestorDialog);
      mockRect(ancestorDialog, 400, 200, 50, 50);
      mockRect(dialogInput, 220, 34, 100, 100);
      const origDlgMatches = ancestorDialog.matches.bind(ancestorDialog);
      vi.spyOn(ancestorDialog, 'matches').mockImplementation((sel: string) =>
        sel === ':modal' ? true : origDlgMatches(sel),
      );
      efpSpy.mockReturnValue(dialogInput);
      expect(isInputAccessibleAtPoint(dialogInput)).toBe(true);

      const secondTopLayer = document.createElement('div');
      secondTopLayer.style.position = 'fixed';
      secondTopLayer.style.pointerEvents = 'none';
      secondTopLayer.style.zIndex = '-1';
      secondTopLayer.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.insertBefore(secondTopLayer, ancestorDialog);
      mockRect(secondTopLayer, 400, 200, 50, 50);
      const origSecondMatches = secondTopLayer.matches.bind(secondTopLayer);
      vi.spyOn(secondTopLayer, 'matches').mockImplementation((sel: string) =>
        sel === ':popover-open' ? true : origSecondMatches(sel),
      );
      expect(isInputAccessibleAtPoint(dialogInput)).toBe(false);
      secondTopLayer.remove();
      ancestorDialog.remove();

      // 5a. Round-10: single-element composed anisotropic scale + rotation MUST NOT cancel expansion
      efpSpy.mockReturnValue(input);
      const composedSingle = document.createElement('div');
      composedSingle.style.position = 'fixed';
      composedSingle.style.zIndex = '9999';
      composedSingle.style.setProperty('scale', '20 0.5');
      composedSingle.style.transform = 'rotate(90deg) scale(0.5, 20)';
      composedSingle.style.boxShadow = '0px 1px 0px 1px rgb(255, 255, 255)';
      document.body.appendChild(composedSingle);
      mockRect(composedSingle, 100, 100, 50, -300); // 400px right of -200 covers cx=210
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      composedSingle.remove();

      // 5b. Round-10: parent/child composed anisotropic scale + rotation with outline MUST NOT cancel
      const composedParent = document.createElement('div');
      composedParent.style.position = 'fixed';
      composedParent.style.zIndex = '9999';
      composedParent.style.transform = 'scale(20, 0.5)';
      const composedChild = document.createElement('div');
      composedChild.style.transform = 'rotate(90deg) scale(0.5, 20)';
      composedChild.style.outlineStyle = 'solid';
      composedChild.style.outlineWidth = '2px';
      composedChild.style.outlineColor = 'rgb(255, 255, 255)';
      composedParent.appendChild(composedChild);
      document.body.appendChild(composedParent);
      mockRect(composedParent, 0, 0, 0, 0);
      mockRect(composedChild, 100, 100, 50, -300);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      composedParent.remove();

      // 6a. Round-10: sequential chained filter: drop-shadow(...) compounding shifts +600px over input
      const chainedDrop = document.createElement('div');
      chainedDrop.style.position = 'fixed';
      chainedDrop.style.zIndex = '9999';
      chainedDrop.style.filter =
        'drop-shadow(300px 0px 0px rgb(255, 255, 255)) drop-shadow(300px 0px 0px rgb(255, 255, 255))';
      document.body.appendChild(chainedDrop);
      mockRect(chainedDrop, 220, 200, 50, -500);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      chainedDrop.remove();

      // 6b. Round-10: 0x0 container with filter: drop-shadow(...) projecting off-screen ::after pseudo-element
      const pseudoDropHost = document.createElement('div');
      pseudoDropHost.style.position = 'fixed';
      pseudoDropHost.style.zIndex = '9999';
      pseudoDropHost.style.filter = 'drop-shadow(300px 0px 0px rgb(255, 255, 255))';
      document.body.appendChild(pseudoDropHost);
      mockRect(pseudoDropHost, 0, 0, 0, 0);
      const dropOrigGcs = window.getComputedStyle.bind(window);
      const dropPseudoSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === pseudoDropHost && pseudo === '::after') {
            return {
              content: '""',
              display: 'block',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'auto',
              position: 'absolute',
              top: '50px',
              left: '-200px',
              width: '220px',
              height: '200px',
              backgroundColor: 'rgb(255, 255, 255)',
              backgroundImage: 'none',
              boxShadow: 'none',
              outlineStyle: 'none',
              outlineWidth: '0px',
              filter: 'none',
              transform: 'none',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return dropOrigGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        dropPseudoSpy.mockRestore();
        pseudoDropHost.remove();
      }

      // 7. Round-10: :fullscreen pseudo-class matching catches shadow-tree fullscreen top-layer covers
      const shadowFsCover = document.createElement('div');
      shadowFsCover.style.position = 'fixed';
      shadowFsCover.style.pointerEvents = 'none';
      shadowFsCover.style.zIndex = '-1';
      shadowFsCover.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(shadowFsCover);
      mockRect(shadowFsCover, 400, 200, 50, 50);
      const origFsMatches = shadowFsCover.matches.bind(shadowFsCover);
      vi.spyOn(shadowFsCover, 'matches').mockImplementation((sel: string) =>
        sel === ':fullscreen' ? true : origFsMatches(sel),
      );
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      shadowFsCover.remove();

      // 8a. Round-11: 3D perspective / translateZ on ::after pseudo-element fails closed
      const perspHost = document.createElement('div');
      perspHost.style.position = 'fixed';
      perspHost.style.pointerEvents = 'none';
      perspHost.style.zIndex = '9999';
      document.body.appendChild(perspHost);
      mockRect(perspHost, 10, 10, 0, 0);
      const pOrigGcs = window.getComputedStyle.bind(window);
      const perspPseudoSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === perspHost && pseudo === '::after') {
            return {
              content: '""',
              display: 'block',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'none',
              position: 'absolute',
              top: '0px',
              left: '0px',
              width: '10px',
              height: '10px',
              backgroundColor: 'rgb(255, 255, 255)',
              backgroundImage: 'none',
              boxShadow: 'none',
              outlineStyle: 'none',
              outlineWidth: '0px',
              filter: 'none',
              transform: 'perspective(10px) translateZ(9.9px)',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return pOrigGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        perspPseudoSpy.mockRestore();
        perspHost.remove();
      }

      // 8b. Round-11: ancestor perspective + individual 3D translate Z fails closed on outset box-shadow
      const perspParent = document.createElement('div');
      perspParent.style.position = 'fixed';
      perspParent.style.zIndex = '9999';
      perspParent.style.setProperty('perspective', '10px');
      const perspChild = document.createElement('div');
      perspChild.style.setProperty('translate', '0px 0px 9.9px');
      perspChild.style.boxShadow = '0px 0px 0px 5px rgb(255, 255, 255)';
      perspParent.appendChild(perspChild);
      document.body.appendChild(perspParent);
      mockRect(perspParent, 0, 0, 0, 0);
      mockRect(perspChild, 10, 10, 0, 0);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      perspParent.remove();

      // 9a. Round-11: opacity:0 top-layer element with painted ::backdrop MUST still block
      const zeroOpPop = document.createElement('div');
      zeroOpPop.style.position = 'fixed';
      zeroOpPop.style.pointerEvents = 'none';
      zeroOpPop.style.opacity = '0';
      document.body.appendChild(zeroOpPop);
      mockRect(zeroOpPop, 0, 0, 0, 0);
      const origZeroMatches = zeroOpPop.matches.bind(zeroOpPop);
      vi.spyOn(zeroOpPop, 'matches').mockImplementation((sel: string) =>
        sel === ':popover-open' ? true : origZeroMatches(sel),
      );
      const zeroOrigGcs = window.getComputedStyle.bind(window);
      const zeroBdSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === zeroOpPop && pseudo === '::backdrop') {
            return {
              display: 'block',
              visibility: 'visible',
              opacity: '1',
              backgroundColor: 'rgb(255, 255, 255)',
              backgroundImage: 'none',
              boxShadow: 'none',
              outlineStyle: 'none',
              outlineWidth: '0px',
              filter: 'none',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return zeroOrigGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        zeroBdSpy.mockRestore();
        zeroOpPop.remove();
      }

      // 9b. Round-11: opacity:0 DOM ancestor MUST NOT suppress opaque top-layer descendant cover
      const zeroOpAnc = document.createElement('div');
      zeroOpAnc.style.opacity = '0';
      const opaqueTopInZeroAnc = document.createElement('div');
      opaqueTopInZeroAnc.style.position = 'fixed';
      opaqueTopInZeroAnc.style.pointerEvents = 'none';
      opaqueTopInZeroAnc.style.backgroundColor = 'rgb(255, 255, 255)';
      zeroOpAnc.appendChild(opaqueTopInZeroAnc);
      document.body.appendChild(zeroOpAnc);
      mockRect(zeroOpAnc, 0, 0, 0, 0);
      mockRect(opaqueTopInZeroAnc, 400, 200, 50, 50);
      const origAncTopMatches = opaqueTopInZeroAnc.matches.bind(opaqueTopInZeroAnc);
      vi.spyOn(opaqueTopInZeroAnc, 'matches').mockImplementation((sel: string) =>
        sel === ':popover-open' ? true : origAncTopMatches(sel),
      );
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      zeroOpAnc.remove();

      // 10a. Round-11: filter: blur(150px) overflow from adjacent opaque cover MUST block
      const blurCover = document.createElement('div');
      blurCover.style.position = 'fixed';
      blurCover.style.zIndex = '9999';
      blurCover.style.backgroundColor = 'rgb(255, 255, 255)';
      blurCover.style.filter = 'blur(150px)';
      document.body.appendChild(blurCover);
      mockRect(blurCover, 80, 200, 50, 0); // right edge at 80, blurred 450px over cx=210
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      blurCover.remove();

      // 10b. Round-11: 0x0 element with outset box-shadow projected by filter: drop-shadow(...) MUST block
      const shadowFilterHost = document.createElement('div');
      shadowFilterHost.style.position = 'fixed';
      shadowFilterHost.style.zIndex = '9999';
      shadowFilterHost.style.boxShadow = '0px 0px 0px 60px rgb(255, 255, 255)';
      shadowFilterHost.style.filter = 'drop-shadow(300px 0px 0px rgb(255, 255, 255))';
      document.body.appendChild(shadowFilterHost);
      mockRect(shadowFilterHost, 0, 0, 117, -100); // shadow [-160..-40] shifted +300 -> [140..260] covering cx=210
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      shadowFilterHost.remove();

      // 11a. Round-12: 45-degree rotated box-shadow spread extends SQRT2 * spread vertically onto input
      const rot45Shadow = document.createElement('div');
      rot45Shadow.style.position = 'fixed';
      rot45Shadow.style.zIndex = '9999';
      rot45Shadow.style.transform = 'rotate(45deg)';
      rot45Shadow.style.boxShadow = '0px 0px 0px 600px rgb(255, 255, 255)';
      document.body.appendChild(rot45Shadow);
      mockRect(rot45Shadow, 2, 2, -500, 210); // bottom -498 + 600 = 102 < 117, but SQRT2*600 = 848 reaches +350
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      rot45Shadow.remove();

      // 11b. Round-12: 45-degree rotated outline extends SQRT2 * outlineWidth vertically onto input
      const rot45Outline = document.createElement('div');
      rot45Outline.style.position = 'fixed';
      rot45Outline.style.zIndex = '9999';
      rot45Outline.style.transform = 'rotate(45deg)';
      rot45Outline.style.outlineStyle = 'solid';
      rot45Outline.style.outlineWidth = '600px';
      rot45Outline.style.outlineColor = 'rgb(255, 255, 255)';
      document.body.appendChild(rot45Outline);
      mockRect(rot45Outline, 2, 2, -500, 210);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      rot45Outline.remove();

      // 12a. Round-12: visibility:hidden parent with filter:drop-shadow still projects visibility:visible child
      const visHiddenFilterParent = document.createElement('div');
      visHiddenFilterParent.style.position = 'fixed';
      visHiddenFilterParent.style.zIndex = '9999';
      visHiddenFilterParent.style.visibility = 'hidden';
      visHiddenFilterParent.style.filter = 'drop-shadow(350px 0px 0px rgb(255, 255, 255))';
      const visVisibleChild = document.createElement('div');
      visVisibleChild.style.visibility = 'visible';
      visVisibleChild.style.backgroundColor = 'rgb(255, 255, 255)';
      visHiddenFilterParent.appendChild(visVisibleChild);
      document.body.appendChild(visHiddenFilterParent);
      mockRect(visHiddenFilterParent, 220, 80, 80, -250);
      mockRect(visVisibleChild, 220, 80, 80, -250);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      visHiddenFilterParent.remove();

      // 12b. Round-12: overflow:hidden transparent parent with opaque child and filter:blur(150px) MUST block
      const clippedBlurParent = document.createElement('div');
      clippedBlurParent.style.position = 'fixed';
      clippedBlurParent.style.zIndex = '9999';
      clippedBlurParent.style.overflow = 'hidden';
      clippedBlurParent.style.backgroundColor = 'transparent';
      clippedBlurParent.style.filter = 'blur(150px)';
      const clippedOpaqueChild = document.createElement('div');
      clippedOpaqueChild.style.backgroundColor = 'rgb(255, 255, 255)';
      clippedBlurParent.appendChild(clippedOpaqueChild);
      document.body.appendChild(clippedBlurParent);
      mockRect(clippedBlurParent, 280, 200, 50, -200); // right edge at +80, blurred 450px across cx=210
      mockRect(clippedOpaqueChild, 280, 200, 50, -200);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      clippedBlurParent.remove();

      // 13a. Round-13: will-change: scroll-position & container-type: inline-size MUST NOT create false stacking contexts
      const wcWrap = document.createElement('div');
      wcWrap.style.setProperty('will-change', 'scroll-position');
      const wcCover = document.createElement('div');
      wcCover.style.position = 'fixed';
      wcCover.style.pointerEvents = 'none';
      wcCover.style.zIndex = '9999';
      wcCover.style.backgroundColor = 'rgb(255, 255, 255)';
      wcWrap.appendChild(wcCover);
      document.body.insertBefore(wcWrap, input);
      mockRect(wcWrap, 0, 0, 0, 0);
      mockRect(wcCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      wcWrap.remove();

      const ctWrap = document.createElement('div');
      ctWrap.style.setProperty('container-type', 'inline-size');
      const ctCover = document.createElement('div');
      ctCover.style.position = 'fixed';
      ctCover.style.pointerEvents = 'none';
      ctCover.style.zIndex = '9999';
      ctCover.style.backgroundColor = 'rgb(255, 255, 255)';
      ctWrap.appendChild(ctCover);
      document.body.insertBefore(ctWrap, input);
      mockRect(ctWrap, 0, 0, 0, 0);
      mockRect(ctCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      ctWrap.remove();

      // 14a. Round-13: off-screen pointer-events:auto text-shadow cover with color:transparent MUST block
      const textShadowCover = document.createElement('div');
      textShadowCover.style.position = 'fixed';
      textShadowCover.style.zIndex = '9999';
      textShadowCover.style.color = 'transparent';
      textShadowCover.style.textShadow = '400px 0px 0px rgb(255, 255, 255)';
      textShadowCover.textContent = '████████';
      document.body.appendChild(textShadowCover);
      mockRect(textShadowCover, 220, 60, 90, -250);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      textShadowCover.remove();

      // 14b. Plain-text placeholder spans over an input do not act as solid opaque covers
      const placeholderSpan = document.createElement('span');
      placeholderSpan.style.position = 'fixed';
      placeholderSpan.style.pointerEvents = 'none';
      placeholderSpan.style.zIndex = '9999';
      placeholderSpan.style.color = 'rgb(100, 116, 139)';
      placeholderSpan.textContent = 'Username';
      document.body.appendChild(placeholderSpan);
      mockRect(placeholderSpan, 220, 34, 100, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      placeholderSpan.remove();

      // 15. Round-13: Shadow DOM <slot> projecting light-DOM child through 0x0 filtered wrapper MUST block
      const slotHost = document.createElement('div');
      const slotShadow = slotHost.attachShadow({ mode: 'open' });
      const slotFilterWrap = document.createElement('div');
      slotFilterWrap.style.position = 'fixed';
      slotFilterWrap.style.zIndex = '9999';
      slotFilterWrap.style.filter = 'drop-shadow(350px 0px 0px rgb(255, 255, 255))';
      const slotEl = document.createElement('slot');
      slotFilterWrap.appendChild(slotEl);
      slotShadow.appendChild(slotFilterWrap);
      const slottedLightChild = document.createElement('div');
      slottedLightChild.style.backgroundColor = 'rgb(255, 255, 255)';
      slotHost.appendChild(slottedLightChild);
      document.body.appendChild(slotHost);
      mockRect(slotHost, 0, 0, 0, 0);
      mockRect(slotFilterWrap, 0, 0, 0, 0);
      mockRect(slotEl, 0, 0, 0, 0);
      mockRect(slottedLightChild, 220, 80, 80, -250);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      slotHost.remove();

      // 16. Round-13: inward ancestor outline (outline-offset < 0) paints over normal-flow input
      const outlineAnc = document.createElement('div');
      outlineAnc.style.outlineStyle = 'solid';
      outlineAnc.style.outlineWidth = '60px';
      outlineAnc.style.outlineOffset = '-60px';
      outlineAnc.style.outlineColor = 'rgb(255, 255, 255)';
      const normalFlowInput = document.createElement('input');
      normalFlowInput.type = 'password';
      outlineAnc.appendChild(normalFlowInput);
      document.body.appendChild(outlineAnc);
      mockRect(outlineAnc, 220, 34, 100, 100);
      mockRect(normalFlowInput, 220, 34, 100, 100);
      efpSpy.mockReturnValue(normalFlowInput);
      expect(isInputAccessibleAtPoint(normalFlowInput)).toBe(false);
      // Normal non-negative ancestor focus ring still allows access
      outlineAnc.style.outlineWidth = '2px';
      outlineAnc.style.outlineOffset = '2px';
      expect(isInputAccessibleAtPoint(normalFlowInput)).toBe(true);
      outlineAnc.remove();
    } finally {
      efpSpy.mockRestore();
      input.remove();
    }
  });

  it('allows styled placeholders, floating label children, whitespace pseudos, and distant rotated icons while blocking real covers', () => {
    const input = document.createElement('input');
    input.id = 'styled-pw';
    input.type = 'password';
    const label = document.createElement('label');
    label.htmlFor = 'styled-pw';
    const matLabel = document.createElement('mat-label');
    matLabel.textContent = 'Password';
    label.appendChild(matLabel);
    document.body.appendChild(label);
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100);
    mockRect(label, 220, 34, 100, 100);
    mockRect(matLabel, 220, 34, 100, 100);

    const prevEfps = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [matLabel, label, input],
    });
    try {
      // 1. Transparent <label for><mat-label>…</mat-label></label> crossing the center of the input is allowed
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // An opaque background on the inner <mat-label> is still rejected
      matLabel.style.backgroundColor = 'rgb(255, 255, 255)';
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      matLabel.style.backgroundColor = 'transparent';
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // 2. Material UI-style ::before underline with non-breaking space content ("\00a0") is allowed,
      // while image content (url(...)) on ::before is still rejected
      const muiWrap = document.createElement('div');
      muiWrap.style.position = 'relative';
      document.body.appendChild(muiWrap);
      mockRect(muiWrap, 220, 34, 100, 100);
      const origGcs = window.getComputedStyle.bind(window);
      let pseudoContent = '"\\00a0"';
      const muiSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === muiWrap && pseudo === '::before') {
            return {
              content: pseudoContent,
              display: 'block',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'none',
              position: 'absolute',
              top: '0px',
              left: '0px',
              right: '0px',
              bottom: '0px',
              width: '220px',
              height: '34px',
              backgroundColor: 'transparent',
              backgroundImage: 'none',
              boxShadow: 'none',
              outlineStyle: 'none',
              outlineWidth: '0px',
              borderBottomStyle: 'solid',
              borderBottomWidth: '1px',
              borderBottomColor: 'rgba(0, 0, 0, 0.42)',
              filter: 'none',
              transform: 'none',
              color: 'rgb(0, 0, 0)',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return origGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(true);
        pseudoContent = '"\u00a0"';
        expect(isInputAccessibleAtPoint(input)).toBe(true);
        pseudoContent = 'url("data:image/svg+xml,<svg/>")';
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        muiSpy.mockRestore();
        muiWrap.remove();
      }

      // 3. Distant rotated icons with ::before glyphs or borders must NOT block autofill,
      // while a rotated scaled host whose ::before genuinely reaches the input still blocks
      const chevron = document.createElement('i');
      chevron.style.position = 'fixed';
      chevron.style.pointerEvents = 'none';
      chevron.style.transform = 'rotate(180deg)';
      document.body.appendChild(chevron);
      mockRect(chevron, 20, 20, 700, 40);

      const rotatedReachHost = document.createElement('div');
      rotatedReachHost.style.position = 'fixed';
      rotatedReachHost.style.pointerEvents = 'none';
      rotatedReachHost.style.zIndex = '9999';
      rotatedReachHost.style.transform = 'rotate(45deg) scale(10)';
      mockRect(rotatedReachHost, 20, 20, 80, 80);

      const rotOrigGcs = window.getComputedStyle.bind(window);
      const rotSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === chevron && pseudo === '::before') {
            return {
              content: '"\\25be"',
              display: 'block',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'none',
              position: 'static',
              width: '12px',
              height: '12px',
              backgroundColor: 'transparent',
              backgroundImage: 'none',
              borderRightStyle: 'solid',
              borderRightWidth: '2px',
              borderRightColor: 'rgb(0, 0, 0)',
              borderBottomStyle: 'solid',
              borderBottomWidth: '2px',
              borderBottomColor: 'rgb(0, 0, 0)',
              boxShadow: 'none',
              outlineStyle: 'none',
              outlineWidth: '0px',
              filter: 'none',
              transform: 'none',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          if (el === rotatedReachHost && pseudo === '::before') {
            return {
              content: '""',
              display: 'block',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'none',
              position: 'absolute',
              top: '0px',
              left: '0px',
              width: '20px',
              height: '20px',
              backgroundColor: 'rgb(255, 255, 255)',
              backgroundImage: 'none',
              boxShadow: 'none',
              outlineStyle: 'none',
              outlineWidth: '0px',
              filter: 'none',
              transform: 'none',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return rotOrigGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(true);
        document.body.appendChild(rotatedReachHost);
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        rotSpy.mockRestore();
        chevron.remove();
        rotatedReachHost.remove();
      }

      // 4. Painted element missing from elementsFromPoint is rejected, while an overflow-clipped
      // element outside its clipping container does not cause a false positive
      const nonHitCover = document.createElement('div');
      nonHitCover.style.position = 'fixed';
      nonHitCover.style.zIndex = '9999';
      nonHitCover.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(nonHitCover);
      mockRect(nonHitCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      nonHitCover.remove();

      const clipBox = document.createElement('div');
      clipBox.style.overflow = 'hidden';
      const clippedChild = document.createElement('div');
      clippedChild.style.backgroundColor = 'rgb(255, 255, 255)';
      clipBox.appendChild(clippedChild);
      document.body.appendChild(clipBox);
      mockRect(clipBox, 200, 40, 500, 100);
      mockRect(clippedChild, 200, 500, 80, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      clipBox.remove();
    } finally {
      if (prevEfps) {
        Object.defineProperty(document, 'elementsFromPoint', prevEfps);
      } else {
        delete (document as unknown as Record<string, unknown>).elementsFromPoint;
      }
      label.remove();
      input.remove();
    }
  });

  it('batches multi-input accessibility checks cleanly across large DOMs', () => {
    const user = document.createElement('input');
    user.type = 'text';
    const pass = document.createElement('input');
    pass.type = 'password';
    document.body.appendChild(user);
    document.body.appendChild(pass);
    mockRect(user, 220, 34, 100, 100);
    mockRect(pass, 220, 34, 160, 100);

    const frag = document.createDocumentFragment();
    const container = document.createElement('div');
    for (let i = 0; i < 400; i++) {
      const node = document.createElement('div');
      node.textContent = `item-${i}`;
      frag.appendChild(node);
    }
    container.appendChild(frag);
    document.body.appendChild(container);

    const coverPassOnly = document.createElement('div');
    coverPassOnly.style.position = 'fixed';
    coverPassOnly.style.pointerEvents = 'none';
    coverPassOnly.style.zIndex = '9999';
    coverPassOnly.style.backgroundColor = 'rgb(255, 255, 255)';
    document.body.appendChild(coverPassOnly);
    mockRect(coverPassOnly, 240, 40, 155, 95);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockImplementation((_x, y) =>
      y < 140 ? user : pass,
    );
    try {
      const accessible = checkInputsAccessible([user, pass]);
      expect(accessible.has(user)).toBe(true);
      expect(accessible.has(pass)).toBe(false);
    } finally {
      efpSpy.mockRestore();
      coverPassOnly.remove();
      container.remove();
      user.remove();
      pass.remove();
    }
  });

  it('keeps inputs inside a top-layer modal accessible over lower-layer page backgrounds', () => {
    const pageHeader = document.createElement('div');
    pageHeader.style.position = 'fixed';
    pageHeader.style.zIndex = '99999';
    pageHeader.style.backgroundColor = 'rgb(255, 255, 255)';
    document.body.appendChild(pageHeader);
    mockRect(pageHeader, 400, 200, 50, 50);

    const modal = document.createElement('dialog');
    modal.setAttribute('open', '');
    const input = document.createElement('input');
    input.type = 'password';
    modal.appendChild(input);
    document.body.appendChild(modal);
    mockRect(modal, 300, 150, 75, 75);
    mockRect(input, 220, 34, 100, 100);

    const origMatches = modal.matches.bind(modal);
    vi.spyOn(modal, 'matches').mockImplementation((sel: string) =>
      sel === ':modal' ? true : origMatches(sel),
    );
    const prevEfps = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [input, modal],
    });
    try {
      // Lower-layer pageHeader missing from elementsFromPoint must not block top-layer modal input
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // A painted cover inside the same modal missing from elementsFromPoint MUST still block
      const innerCover = document.createElement('div');
      innerCover.style.position = 'fixed';
      innerCover.style.zIndex = '1';
      innerCover.style.backgroundColor = 'rgb(255, 255, 255)';
      modal.appendChild(innerCover);
      mockRect(innerCover, 300, 150, 75, 75);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      innerCover.remove();
    } finally {
      if (prevEfps) {
        Object.defineProperty(document, 'elementsFromPoint', prevEfps);
      } else {
        delete (document as unknown as Record<string, unknown>).elementsFromPoint;
      }
      modal.remove();
      pageHeader.remove();
    }
  });

  it('hardens pseudo clipping, shadow top-layer propagation, fullscreenElement clobbering, stacked label alpha, and scientific-notation shadow lengths', () => {
    const input = document.createElement('input');
    input.id = 'audit-fix-pw';
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100);

    // 1. <object id="fullscreenElement"> must NOT spoof top-layer fullscreen detection
    const fakeFs = document.createElement('object');
    fakeFs.id = 'fullscreenElement';
    document.body.appendChild(fakeFs);
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: fakeFs,
    });
    const prevFsProto = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement');
    if (!prevFsProto?.get) {
      Object.defineProperty(Document.prototype, 'fullscreenElement', {
        configurable: true,
        get: () => null,
      });
    }
    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      // Even if input is inside fakeFs, an external cover must still block (fakeFs is not top-layer)
      fakeFs.appendChild(input);
      const extCover = document.createElement('div');
      extCover.style.position = 'fixed';
      extCover.style.pointerEvents = 'none';
      extCover.style.zIndex = '9999';
      extCover.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(extCover);
      mockRect(extCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      extCover.remove();
      document.body.appendChild(input);

      // 2. Scientific-notation computed box-shadow spread (e.g. 1e+07px) MUST still block
      const sciShadow = document.createElement('div');
      sciShadow.style.position = 'fixed';
      sciShadow.style.pointerEvents = 'none';
      sciShadow.style.zIndex = '9999';
      sciShadow.style.boxShadow = 'rgb(255, 255, 255) 0px 0px 0px 1e+07px';
      document.body.appendChild(sciShadow);
      mockRect(sciShadow, 1, 1, 10, 10);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      sciShadow.remove();

      // 3. display: contents ancestor with overflow:hidden and 0px size does NOT clip its painted child
      const contentsWrap = document.createElement('div');
      contentsWrap.style.display = 'contents';
      contentsWrap.style.overflow = 'hidden';
      contentsWrap.style.width = '0px';
      contentsWrap.style.height = '0px';
      const unclippedChild = document.createElement('div');
      unclippedChild.style.position = 'fixed';
      unclippedChild.style.pointerEvents = 'none';
      unclippedChild.style.zIndex = '9999';
      unclippedChild.style.backgroundColor = 'rgb(255, 255, 255)';
      contentsWrap.appendChild(unclippedChild);
      document.body.appendChild(contentsWrap);
      mockRect(contentsWrap, 0, 0, 500, 500);
      mockRect(unclippedChild, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      contentsWrap.remove();

      // 4. position:fixed host inside an overflow:hidden ancestor: its position:absolute ::after is NOT clipped
      const clipAnc = document.createElement('div');
      clipAnc.style.overflow = 'hidden';
      const fixedHost = document.createElement('div');
      fixedHost.style.position = 'fixed';
      fixedHost.style.pointerEvents = 'none';
      fixedHost.style.zIndex = '9999';
      clipAnc.appendChild(fixedHost);
      document.body.appendChild(clipAnc);
      mockRect(clipAnc, 40, 40, 500, 500);
      mockRect(fixedHost, 400, 200, 50, 50);

      const origGcs = window.getComputedStyle.bind(window);
      const pseudoSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === fixedHost && pseudo === '::after') {
            return {
              content: '""',
              display: 'block',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'none',
              position: 'absolute',
              top: '0px',
              left: '0px',
              width: '400px',
              height: '200px',
              backgroundColor: 'rgb(255, 255, 255)',
              backgroundImage: 'none',
              boxShadow: 'none',
              outlineStyle: 'none',
              outlineWidth: '0px',
              filter: 'none',
              transform: 'none',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return origGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        pseudoSpy.mockRestore();
        clipAnc.remove();
      }

      // 5. Non-slotted cover inside a shadow root attached under a top-layer element inherits top-layer precedence
      input.style.position = 'relative';
      input.style.zIndex = '100';
      const topLayerHost = document.createElement('div');
      const shadow = topLayerHost.attachShadow({ mode: 'open' });
      const shadowCover = document.createElement('div');
      shadowCover.style.position = 'fixed';
      shadowCover.style.pointerEvents = 'none';
      shadowCover.style.zIndex = '-1';
      shadowCover.style.backgroundColor = 'rgb(255, 255, 255)';
      shadow.appendChild(shadowCover);
      document.body.insertBefore(topLayerHost, input);
      mockRect(shadowCover, 400, 200, 50, 50);
      const origHostMatches = topLayerHost.matches.bind(topLayerHost);
      vi.spyOn(topLayerHost, 'matches').mockImplementation((sel: string) =>
        sel === ':popover-open' ? true : origHostMatches(sel),
      );
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        topLayerHost.remove();
        input.style.position = '';
        input.style.zIndex = '';
      }

      // 6. Stacking multiple <=0.05-alpha spans inside a covering <label for="..."> must fail cumulative transmittance
      const label = document.createElement('label');
      label.htmlFor = 'audit-fix-pw';
      const spans: HTMLSpanElement[] = [];
      for (let i = 0; i < 6; i++) {
        const sp = document.createElement('span');
        sp.style.position = 'fixed';
        sp.style.backgroundColor = 'rgba(255, 255, 255, 0.04)';
        label.appendChild(sp);
        mockRect(sp, 220, 34, 100, 100);
        spans.push(sp);
      }
      document.body.appendChild(label);
      mockRect(label, 220, 34, 100, 100);

      const prevEfps = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
      Object.defineProperty(document, 'elementsFromPoint', {
        configurable: true,
        value: () => [...spans, label, input],
      });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        if (prevEfps) {
          Object.defineProperty(document, 'elementsFromPoint', prevEfps);
        } else {
          delete (document as unknown as Record<string, unknown>).elementsFromPoint;
        }
        label.remove();
      }
    } finally {
      efpSpy.mockRestore();
      delete (document as unknown as Record<string, unknown>).fullscreenElement;
      if (prevFsProto) {
        Object.defineProperty(Document.prototype, 'fullscreenElement', prevFsProto);
      } else {
        delete (Document.prototype as unknown as Record<string, unknown>).fullscreenElement;
      }
      fakeFs.remove();
      input.remove();
    }
  });

  it('rejects non-clipping display/clip-margin/will-change bypasses, top-layer label opacity, slotted top-layer descendants, and object/embed covers', () => {
    const input = document.createElement('input');
    input.id = 'audit-fix-m123';
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      // 1. display: inline with overflow: hidden does NOT clip painted child cover
      const inlineWrap = document.createElement('span');
      inlineWrap.style.display = 'inline';
      inlineWrap.style.overflow = 'hidden';
      const inlineChild = document.createElement('div');
      inlineChild.style.pointerEvents = 'none';
      inlineChild.style.backgroundColor = 'rgb(255, 255, 255)';
      inlineWrap.appendChild(inlineChild);
      document.body.appendChild(inlineWrap);
      mockRect(inlineWrap, 10, 10, 500, 500);
      mockRect(inlineChild, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      inlineWrap.remove();

      // 2. contain: paint with non-zero overflow-clip-margin does NOT claim cover is clipped away
      const containWrap = document.createElement('div');
      containWrap.style.setProperty('contain', 'paint');
      containWrap.style.setProperty('overflow-clip-margin', '500px');
      const containChild = document.createElement('div');
      containChild.style.pointerEvents = 'none';
      containChild.style.backgroundColor = 'rgb(255, 255, 255)';
      containWrap.appendChild(containChild);
      document.body.appendChild(containWrap);
      mockRect(containWrap, 10, 10, 500, 500);
      mockRect(containChild, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      containWrap.remove();

      // 3. overflow: hidden + will-change: -webkit-backdrop-filter must NOT clip a position: fixed cover
      const wcWrap = document.createElement('div');
      wcWrap.style.overflow = 'hidden';
      wcWrap.style.setProperty('will-change', '-webkit-backdrop-filter');
      const wcFixed = document.createElement('div');
      wcFixed.style.position = 'fixed';
      wcFixed.style.pointerEvents = 'none';
      wcFixed.style.zIndex = '9999';
      wcFixed.style.backgroundColor = 'rgb(255, 255, 255)';
      wcWrap.appendChild(wcFixed);
      document.body.appendChild(wcWrap);
      mockRect(wcWrap, 10, 10, 500, 500);
      mockRect(wcFixed, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      wcWrap.remove();

      // 4. <object> and <embed> with pointer-events: none MUST be treated as opaque replaced covers
      for (const tag of ['object', 'embed'] as const) {
        const rep = document.createElement(tag);
        rep.style.position = 'fixed';
        rep.style.pointerEvents = 'none';
        rep.style.zIndex = '9999';
        document.body.appendChild(rep);
        mockRect(rep, 400, 200, 50, 50);
        expect(isInputAccessibleAtPoint(input), `${tag} cover`).toBe(false);
        rep.remove();
      }

      // 5. Light-DOM descendant inside a wrapper slotted into a top-layer shadow container inherits top-layer order
      input.style.position = 'relative';
      input.style.zIndex = '100';
      const slotHost = document.createElement('div');
      slotHost.style.position = 'relative';
      slotHost.style.zIndex = '-1';
      const sr = slotHost.attachShadow({ mode: 'open' });
      const topWrap = document.createElement('div');
      const slot = document.createElement('slot');
      topWrap.appendChild(slot);
      sr.appendChild(topWrap);
      const slottedParent = document.createElement('div');
      const slottedDesc = document.createElement('div');
      slottedDesc.style.position = 'fixed';
      slottedDesc.style.pointerEvents = 'none';
      slottedDesc.style.backgroundColor = 'rgb(255, 255, 255)';
      slottedParent.appendChild(slottedDesc);
      slotHost.appendChild(slottedParent);
      document.body.insertBefore(slotHost, input);
      mockRect(slottedDesc, 400, 200, 50, 50);
      const origTopMatches = topWrap.matches.bind(topWrap);
      vi.spyOn(topWrap, 'matches').mockImplementation((sel: string) =>
        sel === ':popover-open' ? true : origTopMatches(sel),
      );
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        slotHost.remove();
        input.style.position = '';
        input.style.zIndex = '';
      }

      // 6. Top-layer <label for="..."> under an opacity:0 ancestor paints at full opacity and MUST block
      const zeroAnc = document.createElement('div');
      zeroAnc.style.opacity = '0';
      const topLabel = document.createElement('label');
      topLabel.htmlFor = 'audit-fix-m123';
      topLabel.style.position = 'fixed';
      topLabel.style.backgroundColor = 'rgb(255, 255, 255)';
      zeroAnc.appendChild(topLabel);
      document.body.appendChild(zeroAnc);
      mockRect(topLabel, 220, 34, 100, 100);
      const origLblMatches = topLabel.matches.bind(topLabel);
      vi.spyOn(topLabel, 'matches').mockImplementation((sel: string) =>
        sel === ':popover-open' ? true : origLblMatches(sel),
      );
      const prevEfps = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
      Object.defineProperty(document, 'elementsFromPoint', {
        configurable: true,
        value: () => [topLabel, input],
      });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        if (prevEfps) {
          Object.defineProperty(document, 'elementsFromPoint', prevEfps);
        } else {
          delete (document as unknown as Record<string, unknown>).elementsFromPoint;
        }
        zeroAnc.remove();
      }
    } finally {
      efpSpy.mockRestore();
      input.remove();
    }
  });

  it('rejects content-visibility:hidden self-paint, shadow covers inside labels, view-transition/preserve-3d stacking, filter clip-margin, display:contents text-shadow, and ::first-letter covers', () => {
    const input = document.createElement('input');
    input.id = 'audit-fix-m1to6';
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      // M1: content-visibility: hidden element STILL paints its own opaque background box
      const cvBox = document.createElement('div');
      cvBox.style.position = 'fixed';
      cvBox.style.pointerEvents = 'none';
      cvBox.style.zIndex = '9999';
      cvBox.style.setProperty('content-visibility', 'hidden');
      cvBox.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(cvBox);
      mockRect(cvBox, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      cvBox.remove();

      // M2: Shadow host inside covering <label for="..."> with opaque pointer-events:auto shadow cover MUST block
      const label = document.createElement('label');
      label.htmlFor = 'audit-fix-m1to6';
      const labelHost = document.createElement('div');
      const labelShadow = labelHost.attachShadow({ mode: 'open' });
      const innerShadowCover = document.createElement('div');
      innerShadowCover.style.position = 'fixed';
      innerShadowCover.style.zIndex = '9999';
      innerShadowCover.style.backgroundColor = 'rgb(255, 255, 255)';
      labelShadow.appendChild(innerShadowCover);
      label.appendChild(labelHost);
      document.body.appendChild(label);
      mockRect(label, 220, 34, 100, 100);
      mockRect(labelHost, 220, 34, 100, 100);
      mockRect(innerShadowCover, 220, 34, 100, 100);
      const prevEfps = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
      Object.defineProperty(document, 'elementsFromPoint', {
        configurable: true,
        value: () => [labelHost, label, input],
      });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        if (prevEfps) {
          Object.defineProperty(document, 'elementsFromPoint', prevEfps);
        } else {
          delete (document as unknown as Record<string, unknown>).elementsFromPoint;
        }
        label.remove();
      }

      // M3: Preceding normal-flow cover with view-transition-name or transform-style:preserve-3d paints above following normal-flow input
      for (const [prop, val] of [
        ['view-transition-name', 'cover-layer'],
        ['transform-style', 'preserve-3d'],
      ] as const) {
        const scCover = document.createElement('div');
        scCover.style.pointerEvents = 'none';
        scCover.style.backgroundColor = 'rgb(255, 255, 255)';
        scCover.style.setProperty(prop, val);
        document.body.insertBefore(scCover, input);
        mockRect(scCover, 400, 200, 50, 50);
        expect(isInputAccessibleAtPoint(input), `${prop}: ${val}`).toBe(false);
        scCover.remove();
      }

      // M4: overflow:clip + non-zero overflow-clip-margin + filter:drop-shadow still collects overflowing children
      const clipFilterWrap = document.createElement('div');
      clipFilterWrap.style.position = 'fixed';
      clipFilterWrap.style.zIndex = '9999';
      clipFilterWrap.style.overflow = 'clip';
      clipFilterWrap.style.setProperty('overflow-clip-margin', '500px');
      clipFilterWrap.style.filter = 'drop-shadow(0px 0px 0px rgb(255, 255, 255))';
      const clipFilterChild = document.createElement('div');
      clipFilterChild.style.backgroundColor = 'rgb(255, 255, 255)';
      clipFilterWrap.appendChild(clipFilterChild);
      document.body.appendChild(clipFilterWrap);
      mockRect(clipFilterWrap, 10, 10, 500, 500);
      mockRect(clipFilterChild, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      clipFilterWrap.remove();

      // M5: display:contents element with text-shadow anchors on its layout ancestor rect rather than (0,0)
      const layoutParent = document.createElement('div');
      layoutParent.style.position = 'fixed';
      layoutParent.style.pointerEvents = 'none';
      layoutParent.style.zIndex = '9999';
      const contentsText = document.createElement('span');
      contentsText.style.display = 'contents';
      contentsText.style.pointerEvents = 'none';
      contentsText.style.textShadow = '0px 0px 40px rgb(255, 255, 255)';
      contentsText.textContent = 'XXXX';
      layoutParent.appendChild(contentsText);
      document.body.appendChild(layoutParent);
      mockRect(layoutParent, 220, 34, 100, 100);
      mockRect(contentsText, 0, 0, 0, 0);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      layoutParent.remove();

      // M6: ::first-letter opaque background cover on pointer-events:none text element MUST block
      const typoHost = document.createElement('div');
      typoHost.style.position = 'fixed';
      typoHost.style.pointerEvents = 'none';
      typoHost.style.zIndex = '9999';
      typoHost.textContent = 'Cover';
      document.body.appendChild(typoHost);
      mockRect(typoHost, 220, 34, 100, 100);
      const origGcs = window.getComputedStyle.bind(window);
      const typoSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === typoHost && pseudo === '::first-letter') {
            return {
              display: 'inline',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'none',
              fontSize: '200px',
              backgroundColor: 'rgb(255, 255, 255)',
              backgroundImage: 'none',
              boxShadow: 'none',
              borderTopStyle: 'none',
              borderRightStyle: 'none',
              borderBottomStyle: 'none',
              borderLeftStyle: 'none',
              textShadow: 'none',
              paddingLeft: '0px',
              paddingRight: '0px',
              paddingTop: '0px',
              paddingBottom: '0px',
              borderLeftWidth: '0px',
              borderRightWidth: '0px',
              borderTopWidth: '0px',
              borderBottomWidth: '0px',
              marginLeft: '0px',
              marginTop: '0px',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return origGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        typoSpy.mockRestore();
        typoHost.remove();
      }
    } finally {
      efpSpy.mockRestore();
      input.remove();
    }
  });

  it('fails closed during active View Transitions in both overlay presentation and input accessibility', () => {
    const input = document.createElement('input');
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100);

    const host = new ShadowOverlayHost();
    host.ensureMounted('light');

    const prevDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'activeViewTransition');
    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      expect(hasActiveViewTransition(document)).toBe(false);
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      expect(host.isPresentedToUser()).toBe(true);

      Object.defineProperty(Document.prototype, 'activeViewTransition', {
        configurable: true,
        get: () => ({ finished: Promise.resolve() }),
      });
      expect(hasActiveViewTransition(document)).toBe(true);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      expect(host.isPresentedToUser()).toBe(false);

      // DOM clobbering (element named activeViewTransition) must not trigger false positives or override prototype getter
      Object.defineProperty(Document.prototype, 'activeViewTransition', {
        configurable: true,
        get: () => null,
      });
      const clobber = document.createElement('img');
      clobber.setAttribute('name', 'activeViewTransition');
      document.body.appendChild(clobber);
      try {
        expect(hasActiveViewTransition(document)).toBe(false);
        expect(isInputAccessibleAtPoint(input)).toBe(true);
      } finally {
        clobber.remove();
      }
    } finally {
      if (prevDesc) {
        Object.defineProperty(Document.prototype, 'activeViewTransition', prevDesc);
      } else {
        delete (Document.prototype as unknown as Record<string, unknown>).activeViewTransition;
      }
      efpSpy.mockRestore();
      host.renderState(
        {
          fields: [],
          activeField: null,
          popoverOpen: false,
          showGeneratorInPopover: false,
          loadingEntries: false,
          entries: [],
          status: null,
          settings: { ...DEFAULT_SETTINGS, showInlineIcon: false },
          pendingSave: null,
          savingPending: false,
          saveError: null,
          activeIndex: 0,
        },
        makeCallbacks(),
      );
      input.remove();
    }
  });

  it('rejects center-pinhole occlusion via multi-point interior sampling while allowing edge icons', () => {
    const input = document.createElement('input');
    input.type = 'password';
    document.body.appendChild(input);
    // Input rect: left=100..300 (w=200), top=100..136 (h=36), center=(200, 118)
    mockRect(input, 200, 36, 100, 100);

    const cover = document.createElement('div');
    document.body.appendChild(cover);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockImplementation((x, y) => {
      // Simulate 4 quadrant covers leaving only a 2x2px pinhole around center (200, 118)
      if (Math.abs(x - 200) <= 1 && Math.abs(y - 118) <= 1) return input;
      return cover;
    });
    try {
      expect(isInputAccessibleAtPoint(input)).toBe(false);
    } finally {
      efpSpy.mockRestore();
    }

    // Legitimate leading left icon (100..132) and trailing right password-toggle icon (256..300) stay outside sample points
    const edgeIcon = document.createElement('button');
    document.body.appendChild(edgeIcon);
    const edgeSpy = vi.spyOn(document, 'elementFromPoint').mockImplementation((x) => {
      if (x <= 132 || x >= 256) return edgeIcon;
      return input;
    });
    try {
      expect(isInputAccessibleAtPoint(input)).toBe(true);
    } finally {
      edgeSpy.mockRestore();
      edgeIcon.remove();
      cover.remove();
      input.remove();
    }
  });

  it('honors Flex/Grid CSS order paint inversion and detects replaced content, column-rule, native controls, list-style-image, thick text-decoration, and safeDocumentBody', () => {
    // 1. Flex/Grid CSS order paint-order inversion (including through display:contents)
    const flexBox = document.createElement('div');
    flexBox.style.display = 'flex';
    const contentsWrap = document.createElement('div');
    contentsWrap.style.display = 'contents';
    const flexCover = document.createElement('div');
    flexCover.style.position = 'relative';
    flexCover.style.order = '2';
    flexCover.style.pointerEvents = 'none';
    flexCover.style.backgroundColor = 'rgb(255, 0, 0)';
    contentsWrap.appendChild(flexCover);
    const flexInput = document.createElement('input');
    flexInput.type = 'password';
    flexInput.style.position = 'relative';
    flexInput.style.order = '1';
    flexBox.appendChild(contentsWrap);
    flexBox.appendChild(flexInput);
    document.body.appendChild(flexBox);
    mockRect(flexBox, 300, 100, 80, 80);
    mockRect(flexCover, 220, 36, 100, 100);
    mockRect(flexInput, 220, 36, 100, 100);

    const efpFlex = vi.spyOn(document, 'elementFromPoint').mockReturnValue(flexInput);
    try {
      expect(isInputAccessibleAtPoint(flexInput)).toBe(false);
      // When cover has a lower order than the input, it paints behind the input
      flexCover.style.order = '0';
      expect(isInputAccessibleAtPoint(flexInput)).toBe(true);
    } finally {
      efpFlex.mockRestore();
      flexBox.remove();
    }

    // 2. Opaque CSS/HTML paint primitives
    const input = document.createElement('input');
    input.id = 'paint-primitives-pw';
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 220, 36, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      // 2a. Replaced element content: url(...)
      const rep = document.createElement('div');
      rep.style.position = 'fixed';
      rep.style.pointerEvents = 'none';
      rep.style.zIndex = '9999';
      rep.style.content = 'url("data:image/svg+xml,<svg/>")';
      document.body.appendChild(rep);
      mockRect(rep, 300, 100, 80, 80);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      rep.remove();

      // 2b. Multi-column column-rule
      const col = document.createElement('div');
      col.style.position = 'fixed';
      col.style.pointerEvents = 'none';
      col.style.zIndex = '9999';
      col.style.setProperty('column-count', '2');
      col.style.setProperty('column-rule-style', 'solid');
      col.style.setProperty('column-rule-width', '400px');
      col.style.setProperty('column-rule-color', 'rgb(255, 0, 0)');
      document.body.appendChild(col);
      mockRect(col, 40, 60, 90, 180);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      col.remove();

      // 2c. Native-painted form controls (<input type="color">, <progress>, <meter>)
      for (const makeCtrl of [
        () => {
          const el = document.createElement('input');
          el.type = 'color';
          return el;
        },
        () => document.createElement('progress'),
        () => document.createElement('meter'),
      ]) {
        const ctrl = makeCtrl();
        ctrl.style.position = 'fixed';
        ctrl.style.pointerEvents = 'none';
        ctrl.style.zIndex = '9999';
        document.body.appendChild(ctrl);
        mockRect(ctrl, 300, 100, 80, 80);
        expect(isInputAccessibleAtPoint(input)).toBe(false);
        ctrl.remove();
      }

      // 2d. display: list-item with list-style-image: url(...) (pointer-events: none outside marker)
      const li = document.createElement('div');
      li.style.display = 'list-item';
      li.style.position = 'fixed';
      li.style.pointerEvents = 'none';
      li.style.zIndex = '9999';
      li.style.setProperty('list-style-image', 'url("data:image/svg+xml,<svg/>")');
      document.body.appendChild(li);
      mockRect(li, 10, 36, 100, 330);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      li.remove();

      // Normal pointer-events:auto list-item with custom bullet elsewhere in viewport must NOT block
      const benignLi = document.createElement('li');
      benignLi.style.display = 'list-item';
      benignLi.style.setProperty('list-style-image', 'url("data:image/svg+xml,<svg/>")');
      document.body.appendChild(benignLi);
      mockRect(benignLi, 120, 20, 500, 20);
      const prevEfps = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
      Object.defineProperty(document, 'elementsFromPoint', {
        configurable: true,
        value: (x: number, y: number) => (y >= 500 ? [benignLi] : [input]),
      });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(true);
      } finally {
        if (prevEfps) Object.defineProperty(document, 'elementsFromPoint', prevEfps);
        else delete (document as unknown as Record<string, unknown>).elementsFromPoint;
        benignLi.remove();
      }

      // 2e. Thick opaque text-decoration cover blocks, while thin underline on floating text does not
      const thickTd = document.createElement('div');
      thickTd.style.position = 'fixed';
      thickTd.style.pointerEvents = 'none';
      thickTd.style.zIndex = '9999';
      thickTd.style.textDecorationLine = 'line-through';
      thickTd.style.setProperty('text-decoration-thickness', '600px');
      thickTd.style.setProperty('text-decoration-color', 'rgb(255, 0, 0)');
      thickTd.textContent = 'Cover';
      document.body.appendChild(thickTd);
      mockRect(thickTd, 220, 36, 100, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      thickTd.remove();

      const thinTd = document.createElement('span');
      thinTd.style.position = 'fixed';
      thinTd.style.pointerEvents = 'none';
      thinTd.style.zIndex = '9999';
      thinTd.style.fontSize = '14px';
      thinTd.style.textDecorationLine = 'underline';
      thinTd.style.setProperty('text-decoration-thickness', 'auto');
      thinTd.style.setProperty('text-decoration-color', 'rgb(0, 0, 0)');
      thinTd.textContent = 'Placeholder';
      document.body.appendChild(thinTd);
      mockRect(thinTd, 220, 36, 100, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      thinTd.remove();

      // 3. safeDocumentBody resists DOM clobbering
      const realBody = document.body;
      const clobberBody = document.createElement('img');
      clobberBody.setAttribute('name', 'body');
      document.body.appendChild(clobberBody);
      try {
        expect(safeDocumentBody(document)).toBe(realBody);
      } finally {
        clobberBody.remove();
      }
    } finally {
      efpSpy.mockRestore();
      input.remove();
    }
  });

  it('resists HTMLFormElement textContent/contains/action clobbering, shifted in-flow pseudos, ancestor grid ::before order, and thick -webkit-text-stroke covers', () => {
    // 1. Clobbered <form> properties (textContent, contains, action) must not throw or skip later covers
    const clobberedForm = document.createElement('form');
    clobberedForm.setAttribute('action', 'https://example.test/login');
    const tcClobber = document.createElement('input');
    tcClobber.name = 'textContent';
    const containsClobber = document.createElement('input');
    containsClobber.name = 'contains';
    const actionClobber = document.createElement('input');
    actionClobber.name = 'action';
    const btn = document.createElement('button');
    document.body.appendChild(clobberedForm);
    clobberedForm.append(tcClobber, containsClobber, actionClobber, btn);
    Object.defineProperty(clobberedForm, 'textContent', { configurable: true, value: tcClobber });
    Object.defineProperty(clobberedForm, 'contains', { configurable: true, value: containsClobber });
    Object.defineProperty(clobberedForm, 'action', { configurable: true, value: actionClobber });
    clobberedForm.style.textDecorationLine = 'line-through';
    clobberedForm.style.setProperty('text-decoration-thickness', '600px');
    mockRect(clobberedForm, 200, 40, 20, 20);

    const input = document.createElement('input');
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 200, 40, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      expect(safeContains(clobberedForm, btn)).toBe(true);
      expect(safeFormAction(clobberedForm)).toContain('https://example.test/login');
      // Must not throw during scanNonHitTestedCovers even with clobbered form.textContent
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // Cover placed AFTER clobbered form must still block (scan must not abort on clobbered form)
      const laterCover = document.createElement('div');
      laterCover.style.position = 'fixed';
      laterCover.style.pointerEvents = 'none';
      laterCover.style.zIndex = '9999';
      laterCover.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(laterCover);
      mockRect(laterCover, 300, 100, 80, 80);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      laterCover.remove();
    } finally {
      efpSpy.mockRestore();
      clobberedForm.remove();
      input.remove();
    }

    // 2. In-flow ::after with negative margin-top over child input in fixed-height block container
    const blkHost = document.createElement('div');
    const blkInput = document.createElement('input');
    blkInput.type = 'password';
    blkHost.appendChild(blkInput);
    document.body.appendChild(blkHost);
    mockRect(blkHost, 200, 40, 100, 100);
    mockRect(blkInput, 200, 40, 100, 100);
    const efpBlk = vi.spyOn(document, 'elementFromPoint').mockReturnValue(blkInput);
    const origGcs = window.getComputedStyle.bind(window);
    const blkPseudoSpy = vi
      .spyOn(window, 'getComputedStyle')
      .mockImplementation((el: Element, pseudo?: string | null) => {
        if (el === blkHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            position: 'static',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            width: '200px',
            height: '40px',
            marginTop: '-40px',
            marginLeft: '0px',
            marginRight: '0px',
            marginBottom: '0px',
            paddingTop: '0px',
            paddingRight: '0px',
            paddingBottom: '0px',
            paddingLeft: '0px',
            borderTopWidth: '0px',
            borderRightWidth: '0px',
            borderBottomWidth: '0px',
            borderLeftWidth: '0px',
            borderTopStyle: 'none',
            borderRightStyle: 'none',
            borderBottomStyle: 'none',
            borderLeftStyle: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            outlineStyle: 'none',
            textShadow: 'none',
            filter: 'none',
            transform: 'none',
            boxSizing: 'border-box',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        return origGcs(el, pseudo);
      });
    try {
      expect(isInputAccessibleAtPoint(blkInput)).toBe(false);
    } finally {
      blkPseudoSpy.mockRestore();
      efpBlk.mockRestore();
      blkHost.remove();
    }

    // 3. Ancestor grid ::before with higher CSS order paints above child input
    const gridHost = document.createElement('div');
    gridHost.style.display = 'grid';
    const gridInput = document.createElement('input');
    gridInput.type = 'password';
    gridInput.style.order = '0';
    gridHost.appendChild(gridInput);
    document.body.appendChild(gridHost);
    mockRect(gridHost, 200, 40, 100, 100);
    mockRect(gridInput, 200, 40, 100, 100);
    let beforeOrder = '10';
    const efpGrid = vi.spyOn(document, 'elementFromPoint').mockReturnValue(gridInput);
    const gridPseudoSpy = vi
      .spyOn(window, 'getComputedStyle')
      .mockImplementation((el: Element, pseudo?: string | null) => {
        if (el === gridHost && pseudo === '::before') {
          return {
            content: '""',
            display: 'block',
            position: 'static',
            order: beforeOrder,
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            width: '200px',
            height: '40px',
            marginTop: '0px',
            marginLeft: '0px',
            marginRight: '0px',
            marginBottom: '0px',
            paddingTop: '0px',
            paddingRight: '0px',
            paddingBottom: '0px',
            paddingLeft: '0px',
            borderTopWidth: '0px',
            borderRightWidth: '0px',
            borderBottomWidth: '0px',
            borderLeftWidth: '0px',
            borderTopStyle: 'none',
            borderRightStyle: 'none',
            borderBottomStyle: 'none',
            borderLeftStyle: 'none',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            outlineStyle: 'none',
            textShadow: 'none',
            filter: 'none',
            transform: 'none',
            boxSizing: 'border-box',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        return origGcs(el, pseudo);
      });
    try {
      expect(isInputAccessibleAtPoint(gridInput)).toBe(false);
      beforeOrder = '-1';
      expect(isInputAccessibleAtPoint(gridInput)).toBe(true);
    } finally {
      gridPseudoSpy.mockRestore();
      efpGrid.mockRestore();
      gridHost.remove();
    }

    // 4. Thick -webkit-text-stroke cover blocks, while thin 1px decorative stroke stays allowed
    const strokeInput = document.createElement('input');
    strokeInput.type = 'password';
    document.body.appendChild(strokeInput);
    mockRect(strokeInput, 200, 40, 100, 100);
    const efpStroke = vi.spyOn(document, 'elementFromPoint').mockReturnValue(strokeInput);
    try {
      const thickStroke = document.createElement('div');
      thickStroke.style.position = 'fixed';
      thickStroke.style.pointerEvents = 'none';
      thickStroke.style.zIndex = '9999';
      thickStroke.style.setProperty('-webkit-text-stroke-width', '120px');
      thickStroke.style.setProperty('-webkit-text-stroke-color', 'rgb(255, 255, 255)');
      thickStroke.textContent = 'X';
      document.body.appendChild(thickStroke);
      mockRect(thickStroke, 200, 40, 100, 100);
      expect(isInputAccessibleAtPoint(strokeInput)).toBe(false);
      thickStroke.remove();

      const thinStroke = document.createElement('span');
      thinStroke.style.position = 'fixed';
      thinStroke.style.pointerEvents = 'none';
      thinStroke.style.zIndex = '9999';
      thinStroke.style.setProperty('-webkit-text-stroke-width', '1px');
      thinStroke.style.setProperty('-webkit-text-stroke-color', 'rgb(0, 0, 0)');
      thinStroke.textContent = 'Label';
      document.body.appendChild(thinStroke);
      mockRect(thinStroke, 200, 40, 100, 100);
      expect(isInputAccessibleAtPoint(strokeInput)).toBe(true);
      thinStroke.remove();
    } finally {
      efpStroke.mockRestore();
      strokeInput.remove();
    }
  });

  it('rejects SVG stroke overflow, solid block-glyph or oversized foreground text covers, audio[controls], ::placeholder, and ::details-content covers', () => {
    const input = document.createElement('input');
    input.id = 'svg-text-ua-pw';
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 200, 40, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      // 1a. SVG zero-height <line> with wide stroke-width
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.style.position = 'fixed';
      svg.style.pointerEvents = 'none';
      svg.style.zIndex = '9999';
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('stroke', 'rgb(0, 255, 0)');
      line.setAttribute('stroke-width', '200');
      line.style.pointerEvents = 'none';
      svg.appendChild(line);
      document.body.appendChild(svg);
      mockRect(svg, 400, 400, 0, 0);
      mockRect(line, 400, 0, 120, 0);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      line.remove();

      // 1b. SVG 1x1 <rect> outside input rect with stroke-width: 1000
      const rectEl = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rectEl.setAttribute('fill', 'none');
      rectEl.setAttribute('stroke', 'rgb(0, 255, 0)');
      rectEl.setAttribute('stroke-width', '1000');
      rectEl.style.pointerEvents = 'none';
      svg.appendChild(rectEl);
      mockRect(rectEl, 1, 1, 0, 0);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      svg.remove();

      // 2a. Oversized / solid block-glyph foreground text cover
      const blockText = document.createElement('div');
      blockText.style.position = 'fixed';
      blockText.style.pointerEvents = 'none';
      blockText.style.zIndex = '9999';
      blockText.style.fontSize = '200px';
      blockText.style.color = 'rgb(0, 255, 0)';
      blockText.textContent = '\u2588\u2588\u2588\u2588';
      document.body.appendChild(blockText);
      mockRect(blockText, 200, 40, 100, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      blockText.remove();

      // 2b. Transform-scaled 16px span text cover
      const scaleWrap = document.createElement('div');
      scaleWrap.style.position = 'fixed';
      scaleWrap.style.pointerEvents = 'none';
      scaleWrap.style.zIndex = '9999';
      scaleWrap.style.transform = 'scale(30)';
      const scaleSpan = document.createElement('span');
      scaleSpan.style.fontSize = '16px';
      scaleSpan.style.color = 'rgb(0, 255, 0)';
      scaleSpan.style.pointerEvents = 'none';
      scaleSpan.textContent = 'M';
      scaleWrap.appendChild(scaleSpan);
      document.body.appendChild(scaleWrap);
      mockRect(scaleWrap, 300, 200, 50, 50);
      mockRect(scaleSpan, 300, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      scaleWrap.remove();

      // Adjacent large heading right below the input stays allowed (no false positive)
      const heading = document.createElement('h2');
      heading.style.fontSize = '40px';
      heading.style.color = 'rgb(0, 0, 0)';
      heading.textContent = 'Create account';
      document.body.appendChild(heading);
      mockRect(heading, 300, 48, 136, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      heading.remove();

      // 2c. Non-target transparent borderless <input value="████"> cover
      const fakeInput = document.createElement('input');
      fakeInput.value = '\u2588\u2588\u2588\u2588';
      fakeInput.style.position = 'fixed';
      fakeInput.style.pointerEvents = 'none';
      fakeInput.style.zIndex = '9999';
      fakeInput.style.backgroundColor = 'transparent';
      fakeInput.style.borderStyle = 'none';
      fakeInput.style.color = 'rgb(0, 255, 0)';
      fakeInput.style.fontSize = '200px';
      document.body.appendChild(fakeInput);
      mockRect(fakeInput, 200, 40, 100, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      fakeInput.remove();

      // 2d. Normal 14px unscaled floating placeholder text stays allowed
      const normalPlaceholder = document.createElement('span');
      normalPlaceholder.style.position = 'fixed';
      normalPlaceholder.style.pointerEvents = 'none';
      normalPlaceholder.style.zIndex = '9999';
      normalPlaceholder.style.fontSize = '14px';
      normalPlaceholder.style.color = 'rgb(100, 100, 100)';
      normalPlaceholder.textContent = 'Password';
      document.body.appendChild(normalPlaceholder);
      mockRect(normalPlaceholder, 200, 40, 100, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      normalPlaceholder.remove();

      // 3a. Native <audio controls> cover
      const audio = document.createElement('audio');
      audio.setAttribute('controls', '');
      audio.style.display = 'block';
      audio.style.position = 'fixed';
      audio.style.pointerEvents = 'none';
      audio.style.zIndex = '9999';
      document.body.appendChild(audio);
      mockRect(audio, 300, 60, 90, 80);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      audio.remove();

      // 3b. Transparent borderless <input placeholder="x"> with opaque ::placeholder background
      const phCover = document.createElement('input');
      phCover.placeholder = 'x';
      phCover.style.position = 'fixed';
      phCover.style.pointerEvents = 'none';
      phCover.style.zIndex = '9999';
      phCover.style.backgroundColor = 'transparent';
      phCover.style.borderStyle = 'none';
      document.body.appendChild(phCover);
      mockRect(phCover, 200, 40, 100, 100);
      const origGcs = window.getComputedStyle.bind(window);
      const phSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === phCover && pseudo === '::placeholder') {
            return {
              display: 'block',
              visibility: 'visible',
              opacity: '1',
              backgroundColor: 'rgb(0, 255, 0)',
              backgroundImage: 'none',
              boxShadow: 'none',
              borderTopStyle: 'none',
              borderRightStyle: 'none',
              borderBottomStyle: 'none',
              borderLeftStyle: 'none',
              outlineStyle: 'none',
              textShadow: 'none',
              filter: 'none',
              color: 'transparent',
              fontSize: '14px',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return origGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        phSpy.mockRestore();
        phCover.remove();
      }

      // 3c. <details open> with fixed opaque ::details-content cover
      const det = document.createElement('details');
      det.setAttribute('open', '');
      det.style.pointerEvents = 'none';
      document.body.appendChild(det);
      mockRect(det, 10, 10, 0, 0);
      const detSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === det && pseudo === '::details-content') {
            return {
              display: 'block',
              position: 'fixed',
              top: '0px',
              left: '0px',
              right: '0px',
              bottom: '0px',
              width: '1000px',
              height: '800px',
              marginTop: '0px',
              marginRight: '0px',
              marginBottom: '0px',
              marginLeft: '0px',
              paddingTop: '0px',
              paddingRight: '0px',
              paddingBottom: '0px',
              paddingLeft: '0px',
              borderTopWidth: '0px',
              borderRightWidth: '0px',
              borderBottomWidth: '0px',
              borderLeftWidth: '0px',
              borderTopStyle: 'none',
              borderRightStyle: 'none',
              borderBottomStyle: 'none',
              borderLeftStyle: 'none',
              boxSizing: 'border-box',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'none',
              zIndex: '9999',
              backgroundColor: 'rgb(0, 255, 0)',
              backgroundImage: 'none',
              boxShadow: 'none',
              outlineStyle: 'none',
              textShadow: 'none',
              filter: 'none',
              transform: 'none',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return origGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        detSpy.mockRestore();
        det.remove();
      }
    } finally {
      efpSpy.mockRestore();
      input.remove();
    }
  });

  it('rejects zoomed/typographic text covers, ancestor following text, details-content overflow, SVG non-scaling-stroke, transparent select covers, and multi-line/unbroken text overflow', () => {
    const input = document.createElement('input');
    input.id = 'r7-cover-pw';
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 200, 40, 100, 100);

    const origGcs = window.getComputedStyle.bind(window);
    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      // 1a. CSS zoom-scaled 16px text cover
      const zoomWrap = document.createElement('div');
      zoomWrap.style.position = 'fixed';
      zoomWrap.style.pointerEvents = 'none';
      zoomWrap.style.zIndex = '9999';
      zoomWrap.style.setProperty('zoom', '20');
      const zoomSpan = document.createElement('span');
      zoomSpan.style.fontSize = '16px';
      zoomSpan.style.color = 'rgb(0, 255, 0)';
      zoomSpan.style.pointerEvents = 'none';
      zoomSpan.textContent = 'M';
      zoomWrap.appendChild(zoomSpan);
      document.body.appendChild(zoomWrap);
      mockRect(zoomWrap, 300, 200, 50, 50);
      mockRect(zoomSpan, 300, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      zoomWrap.remove();

      // 1b. Scaled host with transparent text color and opaque ::first-line
      const flHost = document.createElement('div');
      flHost.style.position = 'fixed';
      flHost.style.pointerEvents = 'none';
      flHost.style.zIndex = '9999';
      flHost.style.transform = 'scale(20)';
      flHost.style.fontSize = '16px';
      flHost.style.color = 'transparent';
      flHost.textContent = 'M';
      document.body.appendChild(flHost);
      mockRect(flHost, 300, 200, 50, 50);
      const flSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === flHost && pseudo === '::first-line') {
            return {
              display: 'inline',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'none',
              fontSize: '16px',
              color: 'rgb(0, 255, 0)',
              backgroundColor: 'rgba(0, 0, 0, 0)',
              backgroundImage: 'none',
              boxShadow: 'none',
              textShadow: 'none',
              borderTopStyle: 'none',
              borderRightStyle: 'none',
              borderBottomStyle: 'none',
              borderLeftStyle: 'none',
              borderTopWidth: '0px',
              borderRightWidth: '0px',
              borderBottomWidth: '0px',
              borderLeftWidth: '0px',
              paddingTop: '0px',
              paddingRight: '0px',
              paddingBottom: '0px',
              paddingLeft: '0px',
              marginTop: '0px',
              marginRight: '0px',
              marginBottom: '0px',
              marginLeft: '0px',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return origGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        flSpy.mockRestore();
        flHost.remove();
      }

      // 2. Ancestor direct text strictly following a normal-flow input vs preceding direct text
      const ancWrap = document.createElement('div');
      ancWrap.style.fontSize = '200px';
      ancWrap.style.color = 'rgb(0, 255, 0)';
      const ancInput = document.createElement('input');
      ancInput.type = 'password';
      ancWrap.appendChild(document.createTextNode('Sign in'));
      ancWrap.appendChild(ancInput);
      document.body.appendChild(ancWrap);
      mockRect(ancWrap, 300, 200, 50, 50);
      mockRect(ancInput, 200, 40, 100, 100);
      efpSpy.mockReturnValue(ancInput);
      // Direct text strictly BEFORE input does not paint above it
      expect(isInputAccessibleAtPoint(ancInput)).toBe(true);
      // Direct text strictly AFTER input paints above normal-flow input (Step 7)
      ancWrap.appendChild(document.createTextNode('\u2588\u2588\u2588\u2588'));
      expect(isInputAccessibleAtPoint(ancInput)).toBe(false);
      ancWrap.remove();
      efpSpy.mockReturnValue(input);

      // 3. pointer-events: auto ::details-content with non-hit-tested outset box-shadow when <details> is behind <input> in elementsFromPoint
      const det = document.createElement('details');
      det.setAttribute('open', '');
      document.body.appendChild(det);
      mockRect(det, 20, 20, 100, 100);
      const origEfps = document.elementsFromPoint;
      const efpsMock = vi.fn(() => [input, det, document.body, document.documentElement]);
      Object.defineProperty(document, 'elementsFromPoint', {
        configurable: true,
        writable: true,
        value: efpsMock,
      });
      const dcSpy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el: Element, pseudo?: string | null) => {
          if (el === det && pseudo === '::details-content') {
            return {
              display: 'block',
              position: 'fixed',
              top: '100px',
              left: '100px',
              width: '20px',
              height: '20px',
              marginTop: '0px',
              marginRight: '0px',
              marginBottom: '0px',
              marginLeft: '0px',
              paddingTop: '0px',
              paddingRight: '0px',
              paddingBottom: '0px',
              paddingLeft: '0px',
              borderTopWidth: '0px',
              borderRightWidth: '0px',
              borderBottomWidth: '0px',
              borderLeftWidth: '0px',
              borderTopStyle: 'none',
              borderRightStyle: 'none',
              borderBottomStyle: 'none',
              borderLeftStyle: 'none',
              boxSizing: 'border-box',
              visibility: 'visible',
              opacity: '1',
              pointerEvents: 'auto',
              zIndex: '9999',
              backgroundColor: 'rgba(0, 0, 0, 0)',
              backgroundImage: 'none',
              boxShadow: '0px 0px 0px 300px rgb(0, 255, 0)',
              outlineStyle: 'none',
              textShadow: 'none',
              filter: 'none',
              transform: 'none',
              getPropertyValue: () => '',
            } as unknown as CSSStyleDeclaration;
          }
          return origGcs(el, pseudo);
        });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        dcSpy.mockRestore();
        if (origEfps) {
          Object.defineProperty(document, 'elementsFromPoint', {
            configurable: true,
            writable: true,
            value: origEfps,
          });
        } else {
          delete (document as unknown as Record<string, unknown>).elementsFromPoint;
        }
        det.remove();
      }

      // 4. SVG vector-effect="non-scaling-stroke" under downscaled getScreenCTM()
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.style.position = 'fixed';
      svg.style.pointerEvents = 'none';
      svg.style.zIndex = '9999';
      const rectEl = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rectEl.setAttribute('fill', 'none');
      rectEl.setAttribute('stroke', 'rgb(0, 255, 0)');
      rectEl.setAttribute('stroke-width', '500');
      rectEl.setAttribute('vector-effect', 'non-scaling-stroke');
      rectEl.style.pointerEvents = 'none';
      (rectEl as unknown as { getScreenCTM: () => DOMMatrix }).getScreenCTM = () =>
        ({ a: 0.01, b: 0, c: 0, d: 0.01, e: 0, f: 0 }) as DOMMatrix;
      svg.appendChild(rectEl);
      document.body.appendChild(svg);
      mockRect(svg, 400, 400, 0, 0);
      mockRect(rectEl, 1, 1, 0, 0);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      svg.remove();

      // 5. Transparent borderless appearance:none <select> with opaque block-glyph <option>
      const sel = document.createElement('select');
      sel.style.position = 'fixed';
      sel.style.pointerEvents = 'none';
      sel.style.zIndex = '9999';
      sel.style.appearance = 'none';
      sel.style.backgroundColor = 'transparent';
      sel.style.borderStyle = 'none';
      sel.style.color = 'rgb(0, 255, 0)';
      sel.style.fontSize = '200px';
      const opt = document.createElement('option');
      opt.textContent = '\u2588\u2588\u2588\u2588';
      sel.appendChild(opt);
      document.body.appendChild(sel);
      mockRect(sel, 250, 60, 90, 90);
      mockRect(opt, 0, 0, 0, 0);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      sel.remove();

      // 6a. Multi-line white-space:pre-wrap vertical overflow from box height >= fontSize
      const multiLine = document.createElement('div');
      multiLine.style.position = 'fixed';
      multiLine.style.pointerEvents = 'none';
      multiLine.style.zIndex = '9999';
      multiLine.style.fontSize = '40px';
      multiLine.style.whiteSpace = 'pre-wrap';
      multiLine.style.color = 'rgb(0, 255, 0)';
      multiLine.textContent = 'M\nM\nM\nM';
      document.body.appendChild(multiLine);
      mockRect(multiLine, 250, 40, 20, 90);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      multiLine.remove();

      // 6b. Single unbroken token horizontal overflow under white-space:normal
      const unbroken = document.createElement('div');
      unbroken.style.position = 'fixed';
      unbroken.style.pointerEvents = 'none';
      unbroken.style.zIndex = '9999';
      unbroken.style.fontSize = '40px';
      unbroken.style.color = 'rgb(0, 255, 0)';
      unbroken.textContent = 'MMMMMMMMMMMM';
      document.body.appendChild(unbroken);
      mockRect(unbroken, 45, 50, 95, 20);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      unbroken.remove();
    } finally {
      efpSpy.mockRestore();
      input.remove();
    }
  });
});
