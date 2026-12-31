import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShadowOverlayHost, type OverlayCallbacks, type OverlayState } from '@content/autofill-ui';
import {
  checkInputsAccessible,
  isElementVisible,
  isHostPaintTampered,
  isInputAccessibleAtPoint,
  safeContains,
  safeDocumentBody,
  safeFormAction,
  scanDocumentForFields,
} from '@content/form-detector';
import { DEFAULT_SETTINGS } from '@shared/types';

function mockRect(el: Element, width = 220, height = 34, left = 100, top = 100): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, top, width, height));
}

describe('security hardening (Issue #7 / 1Leak & DOM clickjacking defenses)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.documentElement.style.cssText = '';
    document.body.style.cssText = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    document.documentElement.style.cssText = '';
    document.body.style.cssText = '';
    vi.restoreAllMocks();
  });

  it('mounts overlay inside a closed Shadow DOM without a predictable static ID and unmounts when idle', () => {
    const overlay = new ShadowOverlayHost();
    const callbacks: OverlayCallbacks = {
      onIconClick: () => {},
      onSelectEntry: () => {},
      onUseGeneratedPassword: () => {},
      onUnlockClick: () => {},
      onReconnectClick: () => {},
      onAssociateClick: () => {},
      onClosePopover: () => {},
      onSavePending: () => {},
      onDismissPending: () => {},
    };

    const input = document.createElement('input');
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input);

    const activeState: OverlayState = {
      fields: [
        {
          input,
          kind: 'password',
          group: {
            container: document.body,
            usernameField: null,
            passwordField: input,
            confirmPasswordField: null,
            totpField: null,
            isNewPasswordFlow: false,
          },
        },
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
      activeField: null,
      popoverOpen: false,
      showGeneratorInPopover: false,
      loadingEntries: false,
      entries: [],
      settings: { ...DEFAULT_SETTINGS },
      pendingSave: null,
      savingPending: false,
      saveError: null,
      activeIndex: 0,
    };

    overlay.renderState(activeState, callbacks);
    const host = overlay.getHostElement();
    expect(host).not.toBeNull();
    expect(host!.shadowRoot).toBeNull();
    expect(host!.id).toBe('');
    expect(document.getElementById('kpxc-modern-overlay-host')).toBeNull();

    overlay.renderState({ ...activeState, fields: [], activeField: null, popoverOpen: false }, callbacks);
    expect(overlay.getHostElement()).toBeNull();
    expect(host!.isConnected).toBe(false);
  });

  it('rejects inputs hidden via low-opacity, filters, overflow clipping, clip-path, mask, or negative off-screen positions', () => {
    const wrapper = document.createElement('div');
    wrapper.style.opacity = '0.05';
    const hiddenInput = document.createElement('input');
    hiddenInput.type = 'password';
    wrapper.appendChild(hiddenInput);
    document.body.appendChild(wrapper);
    mockRect(hiddenInput);
    expect(isElementVisible(hiddenInput)).toBe(false);
    expect(scanDocumentForFields(document)).toHaveLength(0);
    wrapper.remove();

    const clipWrap = document.createElement('div');
    clipWrap.style.overflow = 'hidden';
    clipWrap.style.height = '0px';
    const clippedInput = document.createElement('input');
    clippedInput.type = 'password';
    clipWrap.appendChild(clippedInput);
    document.body.appendChild(clipWrap);
    mockRect(clippedInput);
    expect(isElementVisible(clippedInput)).toBe(false);
    clipWrap.remove();

    const input = document.createElement('input');
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input);
    expect(isElementVisible(input)).toBe(true);

    document.documentElement.style.opacity = '0.01';
    expect(isElementVisible(input)).toBe(false);
    document.documentElement.style.opacity = '';

    for (const badFilter of ['opacity(1%)', 'invert(0.5)', 'contrast(0)', 'blur(20px)', 'url(#f)']) {
      document.body.style.filter = badFilter;
      expect(isElementVisible(input)).toBe(false);
    }
    // Benign drop-shadow on ancestor stays allowed (ReDoS-free linear-time allowlist)
    document.body.style.filter = 'drop-shadow(0px 2px 4px rgba(0, 0, 0, 0.2))';
    expect(isElementVisible(input)).toBe(true);
    document.body.style.filter = '';

    input.style.clipPath = 'inset(50%)';
    expect(isElementVisible(input)).toBe(false);
    input.style.clipPath = '';

    input.style.setProperty('mask-image', 'linear-gradient(transparent, transparent)');
    expect(isElementVisible(input)).toBe(false);
    input.style.removeProperty('mask-image');

    mockRect(input, 220, 34, -500, 100);
    expect(isElementVisible(input)).toBe(false);

    // Below-the-fold input is discoverable, but rejected at interaction time until scrolled in view
    mockRect(input, 220, 34, 100, window.innerHeight + 300);
    expect(isElementVisible(input)).toBe(true);
    expect(isInputAccessibleAtPoint(input)).toBe(false);
  });

  it('rejects overlay presentation on host/root tampering, animations, paint overrides, and top-layer elements', () => {
    const overlay = new ShadowOverlayHost();
    overlay.ensureMounted('light');
    const host = overlay.getHostElement()!;
    expect(overlay.isPresentedToUser()).toBe(true);

    for (const filter of ['opacity(1e-7)', 'contrast(0)', 'blur(50px)']) {
      document.documentElement.style.filter = filter;
      expect(overlay.isPresentedToUser()).toBe(false);
    }
    document.documentElement.style.filter = '';

    for (const [prop, val] of [
      ['mask-image', 'linear-gradient(transparent, transparent)'],
      ['-webkit-mask-box-image', 'url(x.png)'],
      ['translate', '9999px 0'],
      ['scale', '0.01'],
      ['zoom', '0.1'],
      ['mix-blend-mode', 'difference'],
      ['clip', 'rect(0px, 0px, 0px, 0px)'],
      ['will-change', 'opacity'],
      ['offset-path', 'path("M 0 0 L 100 100")'],
    ] as const) {
      document.documentElement.style.setProperty(prop, val);
      expect(overlay.isPresentedToUser()).toBe(false);
      document.documentElement.style.removeProperty(prop);
    }

    host.style.setProperty('opacity', '0.01', 'important');
    expect(overlay.isPresentedToUser()).toBe(false);
    overlay.ensureMounted('light');
    expect(overlay.isPresentedToUser()).toBe(true);

    // Host paint tampering via ::backdrop or ::before/::after
    const origGcs = window.getComputedStyle.bind(window);
    const backdropSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      if (el === host && pseudo === '::backdrop') {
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
      return origGcs(el, pseudo);
    });
    expect(isHostPaintTampered(host)).toBe(true);
    expect(overlay.isPresentedToUser()).toBe(false);
    backdropSpy.mockRestore();

    // Active CSS animation on host fails closed
    const prevGetAnim = Object.getOwnPropertyDescriptor(host, 'getAnimations');
    Object.defineProperty(host, 'getAnimations', { configurable: true, value: () => [{} as Animation] });
    expect(overlay.isPresentedToUser()).toBe(false);
    if (prevGetAnim) Object.defineProperty(host, 'getAnimations', prevGetAnim);
    else delete (host as unknown as Record<string, unknown>).getAnimations;

    // Page modal dialog, fullscreen, active view transition, and closed shadow top-layer fail closed
    const dlg = document.createElement('dialog');
    document.body.appendChild(dlg);
    const qsaSpy = vi.spyOn(document, 'querySelectorAll').mockImplementation((sel: string) => {
      if (sel === ':modal') return [dlg] as unknown as NodeListOf<Element>;
      return Document.prototype.querySelectorAll.call(document, sel);
    });
    expect(overlay.isPresentedToUser()).toBe(false);
    qsaSpy.mockRestore();
    dlg.remove();

    const prevVt = Object.getOwnPropertyDescriptor(document, 'activeViewTransition');
    Object.defineProperty(document, 'activeViewTransition', { configurable: true, value: {} });
    expect(overlay.isPresentedToUser()).toBe(false);
    if (prevVt) Object.defineProperty(document, 'activeViewTransition', prevVt);
    else delete (document as unknown as Record<string, unknown>).activeViewTransition;

    // Closed Shadow DOM top-layer element detected via browser.dom.openOrClosedShadowRoot
    const closedHost = document.createElement('div');
    const closedShadow = closedHost.attachShadow({ mode: 'closed' });
    const innerPop = document.createElement('div');
    closedShadow.appendChild(innerPop);
    document.body.appendChild(closedHost);
    const origBrowser = (globalThis as Record<string, unknown>).browser;
    (globalThis as Record<string, unknown>).browser = {
      dom: { openOrClosedShadowRoot: (el: Element) => (el === closedHost ? closedShadow : null) },
    };
    const shadowQsaSpy = vi.spyOn(closedShadow, 'querySelectorAll').mockImplementation((sel: string) => {
      if (sel === ':popover-open') return [innerPop] as unknown as NodeListOf<Element>;
      return ShadowRoot.prototype.querySelectorAll.call(closedShadow, sel);
    });
    try {
      expect(overlay.isPresentedToUser()).toBe(false);
    } finally {
      shadowQsaSpy.mockRestore();
      (globalThis as Record<string, unknown>).browser = origBrowser;
      closedHost.remove();
    }

    // Reparenting host out of documentElement fails closed
    document.body.appendChild(host);
    expect(overlay.isPresentedToUser()).toBe(false);
    host.remove();
  });

  it('randomizes overlay CSS tokens per mount so page @property rules cannot poison styles', () => {
    const capturedStyles: string[] = [];
    const origAttach = Element.prototype.attachShadow;
    const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (
      this: Element,
      init: ShadowRootInit,
    ) {
      const root = origAttach.call(this, init);
      const origAppend = root.appendChild.bind(root);
      vi.spyOn(root, 'appendChild').mockImplementation((node: Node) => {
        if (node instanceof HTMLStyleElement) capturedStyles.push(node.textContent ?? '');
        return origAppend(node);
      });
      return root;
    });

    try {
      const o1 = new ShadowOverlayHost();
      o1.ensureMounted('light');
      o1.getHostElement()!.remove();

      const o2 = new ShadowOverlayHost();
      o2.ensureMounted('light');
      o2.getHostElement()!.remove();

      expect(capturedStyles).toHaveLength(2);
      expect(capturedStyles[0]).not.toContain('--kp-bg:');
      expect(capturedStyles[0]).not.toBe(capturedStyles[1]);
    } finally {
      spy.mockRestore();
    }
  });

  it('enforces hit-testing, outer shadow host checks, multi-point sampling, and transparent vs opaque covering labels', () => {
    const input = document.createElement('input');
    input.id = 'pw-hit';
    input.type = 'password';
    const decoy = document.createElement('div');
    document.body.appendChild(input);
    document.body.appendChild(decoy);
    mockRect(input);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(decoy);
    expect(isInputAccessibleAtPoint(input)).toBe(false);
    efpSpy.mockReturnValue(input);
    expect(isInputAccessibleAtPoint(input)).toBe(true);

    // Center-pinhole cover: center hits input while inset interior point hits cover
    efpSpy.mockImplementation((x: number, y: number) => {
      if (Math.abs(x - 210) < 2 && Math.abs(y - 117) < 2) return input;
      return decoy;
    });
    expect(isInputAccessibleAtPoint(input)).toBe(false);

    // Transparent covering <label for="..."> is allowed; opaque label is refused
    const lbl = document.createElement('label');
    lbl.htmlFor = 'pw-hit';
    document.body.appendChild(lbl);
    mockRect(lbl, 220, 34, 100, 100);
    efpSpy.mockReturnValue(lbl);
    expect(isInputAccessibleAtPoint(input)).toBe(true);

    lbl.style.backgroundColor = 'rgb(255, 255, 255)';
    expect(isInputAccessibleAtPoint(input)).toBe(false);
    lbl.style.backgroundColor = 'rgba(0, 0, 0, 0.08)';
    expect(isInputAccessibleAtPoint(input)).toBe(true);
    lbl.remove();

    // Outer shadow host occluded at document level rejects shadow input
    const shadowHost = document.createElement('div');
    const shadow = shadowHost.attachShadow({ mode: 'open' });
    const shadowInput = document.createElement('input');
    shadowInput.type = 'password';
    shadow.appendChild(shadowInput);
    document.body.appendChild(shadowHost);
    mockRect(shadowHost);
    mockRect(shadowInput);

    Object.defineProperty(shadow, 'elementFromPoint', {
      configurable: true,
      value: () => shadowInput,
    });
    efpSpy.mockReturnValue(decoy);
    expect(isInputAccessibleAtPoint(shadowInput)).toBe(false);
    efpSpy.mockReturnValue(shadowHost);
    expect(isInputAccessibleAtPoint(shadowInput)).toBe(true);
    shadowHost.remove();
    efpSpy.mockRestore();
  });

  it('detects non-hit-tested box, border, outline, shadow, replaced, SVG, and pseudo covers while respecting z-index:-1 and top-layer modals', () => {
    const input = document.createElement('input');
    input.type = 'password';
    document.body.appendChild(input);
    mockRect(input, 220, 34, 100, 100);

    const prevEfps = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [input, document.body, document.documentElement],
    });

    try {
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // 1. Opaque pointer-events: none background cover
      const bgCover = document.createElement('div');
      bgCover.style.position = 'fixed';
      bgCover.style.pointerEvents = 'none';
      bgCover.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(bgCover);
      mockRect(bgCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);

      // z-index: -1 fixed background behind the form is allowed
      bgCover.style.zIndex = '-1';
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      bgCover.remove();

      // 2. Omitted-from-hit-test element without pointer-events: none is still detected
      const omittedCover = document.createElement('div');
      omittedCover.style.position = 'fixed';
      omittedCover.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(omittedCover);
      mockRect(omittedCover, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      omittedCover.remove();

      // 3. Outset box-shadow and solid outline from a tiny off-center element
      const shadowCover = document.createElement('div');
      shadowCover.style.position = 'fixed';
      shadowCover.style.pointerEvents = 'none';
      shadowCover.style.boxShadow = '0px 0px 0px 500px rgb(255, 255, 255)';
      document.body.appendChild(shadowCover);
      mockRect(shadowCover, 1, 1, 10, 10);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      shadowCover.style.boxShadow = '0px 0px 0px 500px rgba(255, 255, 255, 0)';
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      shadowCover.remove();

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

      // 4. Replaced/embedded content (iframe, img, object, embed, audio[controls]) & SVG shape/stroke
      for (const tagName of ['iframe', 'img', 'object', 'embed'] as const) {
        const el = document.createElement(tagName);
        el.style.position = 'fixed';
        el.style.pointerEvents = 'none';
        document.body.appendChild(el);
        mockRect(el, 400, 200, 50, 50);
        expect(isInputAccessibleAtPoint(input)).toBe(false);
        el.remove();
      }

      const audio = document.createElement('audio');
      audio.setAttribute('controls', '');
      audio.style.display = 'inline-block';
      audio.style.position = 'fixed';
      audio.style.pointerEvents = 'none';
      document.body.appendChild(audio);
      mockRect(audio, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      audio.remove();

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.style.position = 'fixed';
      svg.style.pointerEvents = 'none';
      const rectEl = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rectEl.setAttribute('fill', 'rgb(255, 255, 255)');
      svg.appendChild(rectEl);
      document.body.appendChild(svg);
      mockRect(svg, 0, 0, 0, 0);
      mockRect(rectEl, 400, 200, 50, 50);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      svg.remove();

      // 5. Fixed ::after pseudo cover on a 0x0 host
      const styleTag = document.createElement('style');
      styleTag.textContent = '#zero-pseudo::after { content: ""; position: fixed; inset: 0; background: #fff; }';
      document.head.appendChild(styleTag);
      const zeroHost = document.createElement('div');
      zeroHost.id = 'zero-pseudo';
      zeroHost.style.pointerEvents = 'none';
      document.body.appendChild(zeroHost);
      mockRect(zeroHost, 0, 0, 0, 0);
      const origGcs = window.getComputedStyle.bind(window);
      const pseudoSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
        if (el === zeroHost && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            position: 'fixed',
            top: '0px',
            left: '0px',
            right: '0px',
            bottom: '0px',
            width: 'auto',
            height: 'auto',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            outlineStyle: 'none',
            outlineWidth: '0px',
            borderTopWidth: '0px',
            borderRightWidth: '0px',
            borderBottomWidth: '0px',
            borderLeftWidth: '0px',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        return origGcs(el, pseudo);
      });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        pseudoSpy.mockRestore();
        zeroHost.remove();
        styleTag.remove();
      }
    } finally {
      if (prevEfps) Object.defineProperty(document, 'elementsFromPoint', prevEfps);
      else delete (document as unknown as Record<string, unknown>).elementsFromPoint;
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
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      const innerCover = document.createElement('div');
      innerCover.style.position = 'fixed';
      innerCover.style.zIndex = '1';
      innerCover.style.backgroundColor = 'rgb(255, 255, 255)';
      modal.appendChild(innerCover);
      mockRect(innerCover, 300, 150, 75, 75);
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      innerCover.remove();
    } finally {
      if (prevEfps) Object.defineProperty(document, 'elementsFromPoint', prevEfps);
      else delete (document as unknown as Record<string, unknown>).elementsFromPoint;
      modal.remove();
      pageHeader.remove();
    }
  });

  it('allows rounded field wrappers with outlines (Tailwind v4), 3D CSS elsewhere on the page, subtle focus tints, placeholders, MUI underlines, and distant rotated icons', () => {
    // 1. Tailwind v4 rounded input group with outline-offset: -2px and outline-offset: 2px
    const wrapper = document.createElement('div');
    wrapper.style.borderRadius = '6px';
    wrapper.style.outlineStyle = 'solid';
    wrapper.style.outlineWidth = '2px';
    wrapper.style.outlineColor = 'rgb(37, 99, 235)';
    wrapper.style.outlineOffset = '-2px';
    const input = document.createElement('input');
    input.type = 'password';
    wrapper.appendChild(input);
    document.body.appendChild(wrapper);
    mockRect(wrapper, 240, 36, 100, 100);
    mockRect(input, 240, 36, 100, 100);

    const efpSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(input);
    try {
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      wrapper.style.outlineOffset = '2px';
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // Hole-collapsing thick negative-offset outline on ancestor must still block
      wrapper.style.outlineWidth = '25px';
      wrapper.style.outlineOffset = '-25px';
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      wrapper.style.outlineStyle = 'none';
      wrapper.style.outlineWidth = '0px';
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      // 2. 3D CSS elsewhere on the page (flip card, rotateX with box-shadow, preserve-3d, body perspective)
      document.body.style.setProperty('perspective', '1000px');
      const card3d = document.createElement('div');
      card3d.style.position = 'fixed';
      card3d.style.pointerEvents = 'none';
      card3d.style.transform = 'rotateX(1deg)';
      card3d.style.boxShadow = '0px 4px 12px rgba(0, 0, 0, 0.2)';
      card3d.style.backgroundColor = 'rgb(255, 255, 255)';
      document.body.appendChild(card3d);
      mockRect(card3d, 200, 120, 620, 100);

      const flipCard = document.createElement('div');
      flipCard.style.position = 'fixed';
      flipCard.style.pointerEvents = 'none';
      flipCard.style.transform = 'rotateY(180deg)';
      flipCard.style.setProperty('transform-style', 'preserve-3d');
      flipCard.textContent = 'Flip card content';
      document.body.appendChild(flipCard);
      mockRect(flipCard, 200, 120, 620, 260);

      expect(isInputAccessibleAtPoint(input)).toBe(true);
      card3d.remove();
      flipCard.remove();
      document.body.style.removeProperty('perspective');

      // 3. Subtle 8% and 12% translucent focus tints are allowed; >= 20% and stacked layers > 15% block
      const tint = document.createElement('div');
      tint.style.position = 'fixed';
      tint.style.pointerEvents = 'none';
      tint.style.backgroundColor = 'rgba(0, 0, 0, 0.08)';
      document.body.appendChild(tint);
      mockRect(tint, 240, 36, 100, 100);
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      tint.style.backgroundColor = 'rgba(59, 130, 246, 0.12)';
      expect(isInputAccessibleAtPoint(input)).toBe(true);

      tint.style.backgroundColor = 'rgba(0, 0, 0, 0.2)';
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      tint.remove();

      const stacked: HTMLDivElement[] = [];
      for (let i = 0; i < 4; i++) {
        const layer = document.createElement('div');
        layer.style.position = 'fixed';
        layer.style.pointerEvents = 'none';
        layer.style.backgroundColor = 'rgba(0, 0, 0, 0.05)';
        document.body.appendChild(layer);
        mockRect(layer, 240, 36, 100, 100);
        stacked.push(layer);
      }
      expect(isInputAccessibleAtPoint(input)).toBe(false);
      for (const layer of stacked) layer.remove();

      // 4. Styled placeholder span, MUI ::before NBSP border-bottom, and distant rotated icon
      const ph = document.createElement('span');
      ph.textContent = 'Password';
      ph.style.position = 'fixed';
      ph.style.pointerEvents = 'none';
      ph.style.color = 'rgb(100, 116, 139)';
      document.body.appendChild(ph);
      mockRect(ph, 200, 20, 108, 108);
      expect(isInputAccessibleAtPoint(input)).toBe(true);
      ph.remove();

      wrapper.style.position = 'relative';
      const origGcs = window.getComputedStyle.bind(window);
      let pseudoContent = '"\\a0"';
      const muiSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
        if (el === wrapper && pseudo === '::before') {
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
            width: '240px',
            height: '36px',
            backgroundColor: 'transparent',
            backgroundImage: 'none',
            boxShadow: 'none',
            outlineStyle: 'none',
            outlineWidth: '0px',
            borderBottomStyle: 'solid',
            borderBottomWidth: '1px',
            borderBottomColor: 'rgba(0, 0, 0, 0.42)',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        return origGcs(el, pseudo);
      });
      try {
        expect(isInputAccessibleAtPoint(input)).toBe(true);
        pseudoContent = 'url("data:image/svg+xml,<svg/>")';
        expect(isInputAccessibleAtPoint(input)).toBe(false);
      } finally {
        muiSpy.mockRestore();
      }
    } finally {
      efpSpy.mockRestore();
      wrapper.remove();
    }
  });

  it('resists Document and HTMLFormElement DOM clobbering on contains, action, matches, and body', () => {
    const form = document.createElement('form');
    form.action = 'https://example.test/login';
    const child = document.createElement('input');
    child.name = 'contains';
    const actionClobber = document.createElement('input');
    actionClobber.name = 'action';
    form.appendChild(child);
    form.appendChild(actionClobber);
    document.body.appendChild(form);

    const container = document.createElement('div');
    const nested = document.createElement('span');
    container.appendChild(nested);
    document.body.appendChild(container);
    Object.defineProperty(container, 'contains', { configurable: true, value: nested });
    Object.defineProperty(form, 'action', { configurable: true, value: actionClobber });
    expect(safeContains(container, nested)).toBe(true);
    expect(safeFormAction(form)).toContain('/login');
    container.remove();

    Object.defineProperty(document, 'body', { configurable: true, value: { clobbered: true } });
    try {
      expect(safeDocumentBody(document)).toBeInstanceOf(HTMLElement);
    } finally {
      delete (document as unknown as Record<string, unknown>).body;
    }

    // Shadowed non-callable document.elementFromPoint fails closed
    const pw = document.createElement('input');
    pw.type = 'password';
    document.body.appendChild(pw);
    mockRect(pw);
    const prevEfp = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: 'clobbered' });
    try {
      expect(isInputAccessibleAtPoint(pw)).toBe(false);
    } finally {
      if (prevEfp) Object.defineProperty(document, 'elementFromPoint', prevEfp);
      else delete (document as unknown as Record<string, unknown>).elementFromPoint;
      pw.remove();
      form.remove();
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
    mockRect(pass, 220, 34, 100, 160);

    const container = document.createElement('div');
    for (let i = 0; i < 600; i++) {
      const d = document.createElement('div');
      mockRect(d, 40, 20, 600, 600 + i * 25);
      container.appendChild(d);
    }
    document.body.appendChild(container);

    const coverPassOnly = document.createElement('div');
    coverPassOnly.style.position = 'fixed';
    coverPassOnly.style.pointerEvents = 'none';
    coverPassOnly.style.backgroundColor = 'rgb(255, 255, 255)';
    document.body.appendChild(coverPassOnly);
    mockRect(coverPassOnly, 240, 50, 90, 150);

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

  it('allows decorative background layers behind positioned forms, soft blurred field shadows, and zero-scale pseudos while blocking foreground covers', () => {
    // 1. Positioned outer wrapper with decorative pointer-events:none background layer before positioned <main>
    const outer = document.createElement('div');
    outer.style.position = 'relative';
    const bgLayer = document.createElement('div');
    bgLayer.style.position = 'absolute';
    bgLayer.style.backgroundColor = 'rgb(238, 238, 255)';
    bgLayer.style.pointerEvents = 'none';
    const bgImg = document.createElement('img');
    bgImg.style.pointerEvents = 'none';
    bgLayer.appendChild(bgImg);

    const main = document.createElement('main');
    main.style.position = 'relative';
    const user = document.createElement('input');
    user.type = 'text';
    user.style.boxShadow = '0px 7px 29px rgba(100, 100, 111, 0.2)';
    const pass = document.createElement('input');
    pass.type = 'password';
    pass.style.boxShadow = '0px 7px 29px rgba(100, 100, 111, 0.2)';
    main.appendChild(user);
    main.appendChild(pass);

    outer.appendChild(bgLayer);
    outer.appendChild(main);
    document.body.appendChild(outer);

    mockRect(outer, 400, 260, 50, 50);
    mockRect(bgLayer, 400, 260, 50, 50);
    mockRect(bgImg, 400, 260, 50, 50);
    mockRect(main, 320, 200, 80, 80);
    mockRect(user, 220, 36, 100, 100);
    mockRect(pass, 220, 36, 100, 144); // 8px gap between fields

    const prevEfps = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: (_x: number, y: number) => [y < 140 ? user : pass, main, outer, document.body],
    });

    try {
      const ok = checkInputsAccessible([user, pass]);
      expect(ok.has(user)).toBe(true);
      expect(ok.has(pass)).toBe(true);

      // Focus glow shadow with 10px gap also keeps both fields accessible
      user.style.boxShadow = '0px 0px 25px rgba(0, 123, 255, 0.5)';
      mockRect(pass, 220, 36, 100, 146);
      const okFocus = checkInputsAccessible([user, pass]);
      expect(okFocus.has(user)).toBe(true);
      expect(okFocus.has(pass)).toBe(true);

      // Zero-scale pseudo-element (e.g. animated hover underline at scaleX(0)) does not block
      const origGcs = window.getComputedStyle.bind(window);
      const scaleSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
        if (el === main && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            position: 'absolute',
            top: '0px',
            left: '0px',
            right: '0px',
            bottom: '0px',
            width: '320px',
            height: '200px',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            outlineStyle: 'none',
            outlineWidth: '0px',
            transform: 'matrix(0, 0, 0, 1, 0, 0)',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        return origGcs(el, pseudo);
      });
      try {
        expect(isInputAccessibleAtPoint(user)).toBe(true);
      } finally {
        scaleSpy.mockRestore();
      }

      // A foreground pointer-events:none cover placed AFTER <main> inside the same wrapper MUST block
      const fgCover = document.createElement('div');
      fgCover.style.position = 'absolute';
      fgCover.style.backgroundColor = 'rgb(255, 255, 255)';
      fgCover.style.pointerEvents = 'none';
      outer.appendChild(fgCover);
      mockRect(fgCover, 400, 260, 50, 50);
      expect(isInputAccessibleAtPoint(user)).toBe(false);
      fgCover.remove();
    } finally {
      if (prevEfps) Object.defineProperty(document, 'elementsFromPoint', prevEfps);
      else delete (document as unknown as Record<string, unknown>).elementsFromPoint;
      outer.remove();
    }
  });

  it('keeps z-axis zero scale pseudos, high-alpha blurred outset/inset shadows, and nested descendant pseudos blocking', () => {
    const wrap = document.createElement('div');
    wrap.className = 'nested-wrap';
    wrap.style.position = 'relative';
    const inner = document.createElement('div');
    inner.style.position = 'relative';
    const user = document.createElement('input');
    user.type = 'text';
    const pass = document.createElement('input');
    pass.type = 'password';
    inner.appendChild(user);
    inner.appendChild(pass);
    wrap.appendChild(inner);
    document.body.appendChild(wrap);

    mockRect(wrap, 300, 200, 50, 50);
    mockRect(inner, 300, 200, 50, 50);
    mockRect(user, 160, 36, 120, 132);
    mockRect(pass, 160, 36, 120, 176);

    const prevEfps = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: (_x: number, y: number) => [y < 172 ? user : pass, inner, wrap, document.body],
    });

    const origGcs = window.getComputedStyle.bind(window);
    const makePseudoStyle = (transform: string, scaleVal: string) =>
      ({
        content: '""',
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        pointerEvents: 'none',
        position: 'absolute',
        top: '0px',
        left: '0px',
        right: '0px',
        bottom: '0px',
        width: '300px',
        height: '200px',
        backgroundColor: 'rgb(255, 255, 255)',
        backgroundImage: 'none',
        boxShadow: 'none',
        outlineStyle: 'none',
        outlineWidth: '0px',
        transform,
        getPropertyValue: (prop: string) => (prop === 'scale' ? scaleVal : ''),
      }) as unknown as CSSStyleDeclaration;

    try {
      // 1. scale: 1 1 0 and transform: scale3d(1, 1, 0) collapse only Z, NOT 2D area -> MUST block
      for (const [transform, scaleVal] of [
        ['none', '1 1 0'],
        ['scale3d(1, 1, 0)', 'none'],
      ] as const) {
        const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
          if (el === inner && pseudo === '::after') return makePseudoStyle(transform, scaleVal);
          return origGcs(el, pseudo);
        });
        try {
          expect(isInputAccessibleAtPoint(user)).toBe(false);
        } finally {
          spy.mockRestore();
        }
      }

      // 2. scale: 0 1 and transform: scaleX(0) collapse a 2D axis -> MUST allow
      for (const [transform, scaleVal] of [
        ['none', '0 1'],
        ['scaleX(0)', 'none'],
      ] as const) {
        const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
          if (el === inner && pseudo === '::after') return makePseudoStyle(transform, scaleVal);
          return origGcs(el, pseudo);
        });
        try {
          expect(isInputAccessibleAtPoint(user)).toBe(true);
        } finally {
          spy.mockRestore();
        }
      }

      // 3. High-alpha blurred outset shadow at 60px (0.3 * blur) past edge -> MUST block
      const outsetEl = document.createElement('div');
      outsetEl.style.position = 'absolute';
      outsetEl.style.pointerEvents = 'none';
      outsetEl.style.boxShadow = '0px 0px 200px 0px rgb(255, 255, 255)';
      wrap.appendChild(outsetEl);
      mockRect(outsetEl, 400, 300, 0, -210); // bottom edge at y=90, input center at y=150 (60px = 0.3 * blur)
      expect(isInputAccessibleAtPoint(user)).toBe(false);
      outsetEl.remove();

      // 4. High-alpha blurred inset shadow on 300x200 overlay over centered input -> MUST block
      const insetEl = document.createElement('div');
      insetEl.style.position = 'absolute';
      insetEl.style.pointerEvents = 'none';
      insetEl.style.boxShadow = 'inset 0px 0px 180px 0px rgb(255, 255, 255)';
      wrap.appendChild(insetEl);
      mockRect(insetEl, 300, 200, 50, 50);
      expect(isInputAccessibleAtPoint(user)).toBe(false);
      insetEl.remove();

      // 5. Soft field shadow (8px gap) and focus glow (10px gap) remain allowed
      user.style.boxShadow = '0px 7px 29px rgba(100, 100, 111, 0.2)';
      pass.style.boxShadow = '0px 7px 29px rgba(100, 100, 111, 0.2)';
      expect(checkInputsAccessible([user, pass]).size).toBe(2);
      user.style.boxShadow = '0px 0px 25px rgba(0, 123, 255, 0.5)';
      mockRect(pass, 160, 36, 120, 178); // 10px gap
      expect(checkInputsAccessible([user, pass]).size).toBe(2);
      user.style.boxShadow = '';
      pass.style.boxShadow = '';

      // 6. Descendant nested pseudo selector `.nested-wrap { ::after { ... } }` indexes `.nested-wrap *`
      const origStyleSheets = Object.getOwnPropertyDescriptor(document, 'styleSheets');
      const fakeSheet = {
        cssRules: [
          {
            selectorText: '.nested-wrap',
            style: { getPropertyValue: () => '' },
            cssRules: [
              {
                selectorText: '::after',
                style: { getPropertyValue: (p: string) => (p === 'content' ? '""' : '') },
              },
            ],
          },
        ],
      };
      Object.defineProperty(document, 'styleSheets', {
        configurable: true,
        get: () => [fakeSheet],
      });
      // Non-tiny, non-overlapping host so only stylesheet candidate discovery triggers checking `inner::after`
      mockRect(inner, 10, 10, 0, 0);
      const nestedSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
        if (el === inner && pseudo === '::after') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'none',
            position: 'fixed',
            top: '50px',
            left: '50px',
            width: '300px',
            height: '200px',
            backgroundColor: 'rgb(255, 255, 255)',
            backgroundImage: 'none',
            boxShadow: 'none',
            outlineStyle: 'none',
            outlineWidth: '0px',
            transform: 'none',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration;
        }
        return origGcs(el, pseudo);
      });
      try {
        expect(isInputAccessibleAtPoint(user)).toBe(false);
      } finally {
        nestedSpy.mockRestore();
        if (origStyleSheets) Object.defineProperty(document, 'styleSheets', origStyleSheets);
        else delete (document as unknown as Record<string, unknown>).styleSheets;
      }
    } finally {
      if (prevEfps) Object.defineProperty(document, 'elementsFromPoint', prevEfps);
      else delete (document as unknown as Record<string, unknown>).elementsFromPoint;
      wrap.remove();
    }
  });

  it('ignores outline-width when outline is disabled in stylesheets and respects clip-path clipping on shadow overlays', () => {
    const user = document.createElement('input');
    user.type = 'text';
    user.autocomplete = 'username';
    const decoy = document.createElement('div');
    decoy.style.position = 'fixed';
    decoy.style.pointerEvents = 'none';
    decoy.style.boxShadow = '0 0 0 500px rgb(255, 255, 255)';
    const clipAncestor = document.createElement('div');
    clipAncestor.style.position = 'relative';
    clipAncestor.appendChild(decoy);
    document.body.appendChild(user);
    document.body.appendChild(clipAncestor);
    mockRect(user, 180, 36, 100, 100);
    mockRect(clipAncestor, 20, 20, 10, 10);
    mockRect(decoy, 10, 10, 10, 10);

    const prevEfps = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [user, document.body, document.documentElement],
    });
    const origStyleSheets = Object.getOwnPropertyDescriptor(document, 'styleSheets');
    const origGcs = window.getComputedStyle.bind(window);
    const noopSheet = {
      cssRules: [
        {
          selectorText: '.outline-off',
          style: {
            getPropertyValue: (p: string) =>
              p === 'outline-style' ? 'none' : p === 'outline-width' ? 'medium' : '',
          },
        },
        {
          selectorText: '.outline-shorthand-off',
          style: {
            getPropertyValue: (p: string) =>
              p === 'outline' ? '2px none red' : p === 'outline-width' ? '2px' : '',
          },
        },
      ],
    };
    Object.defineProperty(document, 'styleSheets', {
      configurable: true,
      get: () => [noopSheet],
    });

    try {
      // Unclipped giant shadow must block
      expect(isInputAccessibleAtPoint(user)).toBe(false);

      // Strictly zero-area clip-path shapes on the element itself must NOT falsely block
      for (const cp of [
        'inset(50%)',
        'rect(0px 10px 0px 10px)',
        'xywh(0px 0px 0px 100%)',
        'circle(0px at 50% 50%)',
        'ellipse(0px 50px)',
        'polygon(0 0, 0 0, 0 0)',
        'polygon(50% 0, 50% 100%, 50% 50%)',
        'polygon(0 10px, 100% 10px, 50% 10px)',
      ]) {
        decoy.style.clipPath = cp;
        expect(isInputAccessibleAtPoint(user), cp).toBe(true);
      }

      // Clipped on ancestor also unblocks the child's giant shadow
      decoy.style.clipPath = '';
      clipAncestor.style.clipPath = 'inset(50%)';
      expect(isInputAccessibleAtPoint(user)).toBe(true);
      clipAncestor.style.clipPath = '';

      // Unknown, malformed, or non-zero-area clip-paths fail conservatively (still block)
      for (const cp of [
        'url(#unknown-mask)',
        'polygon(invalid, syntax)',
        'polygon(0 0, 10px 0, 10px 5px)',
        'inset(0px 10px 0px 0px)',
        'rect(0px, 10px, 0px, 10px)',
        'ellipse(0px invalid)',
        'ellipse(0px)',
        'xywh(0px 0px 0px -10px)',
      ]) {
        decoy.style.clipPath = cp;
        expect(isInputAccessibleAtPoint(user), cp).toBe(false);
      }

      // Rotated offset-path box with non-zero-area clip-path stays blocked; zero-area unblocks
      decoy.style.setProperty('offset-path', 'path("M 0 0 L 200 200")');
      decoy.style.clipPath = 'polygon(0 0, 10px 0, 10px 5px)';
      expect(isInputAccessibleAtPoint(user)).toBe(false);
      decoy.style.clipPath = 'inset(50%)';
      expect(isInputAccessibleAtPoint(user)).toBe(true);
      decoy.style.removeProperty('offset-path');

      // Transformed element stays blocked on non-zero-area clip-path; zero-area still unblocks
      decoy.style.clipPath = 'polygon(0 0, 10px 0, 10px 5px)';
      decoy.style.transform = 'scale(100)';
      expect(isInputAccessibleAtPoint(user)).toBe(false);
      decoy.style.clipPath = 'inset(50%)';
      expect(isInputAccessibleAtPoint(user)).toBe(true);
      decoy.style.transform = '';
      decoy.style.clipPath = '';

      // SVG cover under a scaled viewBox and SVG shape inside a clipped <g> must stay blocked
      // for non-zero-area clip-paths, while zero-area clip-path still unblocks.
      const svgCover = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svgCover.setAttribute('viewBox', '0 0 10 10');
      svgCover.style.position = 'fixed';
      svgCover.style.pointerEvents = 'none';
      const svgGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      const svgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      svgRect.setAttribute('width', '10');
      svgRect.setAttribute('height', '10');
      svgRect.setAttribute('fill', 'rgb(255, 255, 255)');
      svgGroup.appendChild(svgRect);
      svgCover.appendChild(svgGroup);
      document.body.appendChild(svgCover);
      mockRect(svgCover, 400, 200, 50, 50);
      mockRect(svgGroup, 400, 200, 50, 50);
      mockRect(svgRect, 400, 200, 50, 50);
      try {
        // Temporarily disable decoy shadow so only SVG occlusion is evaluated
        decoy.style.boxShadow = 'none';
        svgRect.style.clipPath = 'polygon(0 0, 10px 0, 10px 5px)';
        expect(isInputAccessibleAtPoint(user)).toBe(false);
        svgRect.style.clipPath = '';
        svgGroup.style.clipPath = 'inset(0px 10px 0px 0px)';
        expect(isInputAccessibleAtPoint(user)).toBe(false);
        svgGroup.style.clipPath = 'inset(50%)';
        expect(isInputAccessibleAtPoint(user)).toBe(true);
      } finally {
        svgCover.remove();
        decoy.style.boxShadow = '0 0 0 500px rgb(255, 255, 255)';
      }

      // Stylesheet rules disabling outline must not cause unrelated elements to be indexed,
      // while var(...) references containing none/hidden as hyphenated segments MUST still be indexed.
      const varSheet = {
        cssRules: [
          ...noopSheet.cssRules,
          {
            selectorText: '.outline-var-none',
            style: {
              getPropertyValue: (p: string) =>
                p === 'outline' ? 'var(--outline-none, 2px solid red)' : '',
            },
          },
          {
            selectorText: '.outline-var-hidden',
            style: {
              getPropertyValue: (p: string) =>
                p === 'outline' ? 'var(--border-hidden)' : '',
            },
          },
        ],
      };
      Object.defineProperty(document, 'styleSheets', {
        configurable: true,
        get: () => [varSheet],
      });
      const plain = document.createElement('span');
      plain.className = 'outline-off outline-shorthand-off';
      const varNoneEl = document.createElement('span');
      varNoneEl.className = 'outline-var-none';
      const varHiddenEl = document.createElement('span');
      varHiddenEl.className = 'outline-var-hidden';
      document.body.appendChild(plain);
      document.body.appendChild(varNoneEl);
      document.body.appendChild(varHiddenEl);
      mockRect(plain, 20, 20, 900, 900);
      mockRect(varNoneEl, 20, 20, 900, 900);
      mockRect(varHiddenEl, 20, 20, 900, 900);
      const gcsSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => origGcs(el, pseudo));
      try {
        // Check without decoy occlusion so the scan inspects every stylesheet candidate
        decoy.style.boxShadow = 'none';
        expect(isInputAccessibleAtPoint(user)).toBe(true);
        expect(gcsSpy.mock.calls.some(([el]) => el === plain)).toBe(false);
        expect(gcsSpy.mock.calls.some(([el]) => el === varNoneEl)).toBe(true);
        expect(gcsSpy.mock.calls.some(([el]) => el === varHiddenEl)).toBe(true);
      } finally {
        gcsSpy.mockRestore();
        plain.remove();
        varNoneEl.remove();
        varHiddenEl.remove();
      }
    } finally {
      if (origStyleSheets) Object.defineProperty(document, 'styleSheets', origStyleSheets);
      else delete (document as unknown as Record<string, unknown>).styleSheets;
      if (prevEfps) Object.defineProperty(document, 'elementsFromPoint', prevEfps);
      else delete (document as unknown as Record<string, unknown>).elementsFromPoint;
      user.remove();
      clipAncestor.remove();
    }
  });
});
