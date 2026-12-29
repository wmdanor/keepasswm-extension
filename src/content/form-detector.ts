export type DetectedFieldKind = 'username' | 'password' | 'new-password' | 'totp';

export interface DetectedField {
  input: HTMLInputElement;
  kind: DetectedFieldKind;
  group: DetectedCredentialGroup;
}

export interface DetectedCredentialGroup {
  container: HTMLElement;
  usernameField: HTMLInputElement | null;
  passwordField: HTMLInputElement | null;
  confirmPasswordField: HTMLInputElement | null;
  totpField: HTMLInputElement | null;
  isNewPasswordFlow: boolean;
}

const EXCLUDED_INPUT_TYPES = new Set([
  'hidden',
  'submit',
  'button',
  'reset',
  'checkbox',
  'radio',
  'file',
  'image',
  'range',
  'color',
  'date',
  'datetime-local',
  'month',
  'week',
  'time',
  'search',
]);

const USERNAME_HINTS =
  /\b(user(name|id)?|login|email|e-mail|account|identifier|handle|member|sign[-_ ]?in)\b/i;
const NEW_PASSWORD_HINTS =
  /\b(new[-_ ]?pass|confirm[-_ ]?pass|repeat[-_ ]?pass|retype[-_ ]?pass|create[-_ ]?pass|register|sign[-_ ]?up)\b/i;
const TOTP_HINTS =
  /\b(otp|totp|2fa|mfa|two[-_ ]?factor|authenticator|verification[-_ ]?code|security[-_ ]?code|passcode|token)\b/i;
const ANTI_USERNAME_HINTS =
  /\b(search|query|filter|coupon|promo|voucher|newsletter|subscribe|card|cc-|cvv|cvc|iban|zip|postal|city|street|address|phone|captcha|comment|message|subject|title)\b/i;

const MIN_EFFECTIVE_OPACITY = 0.85;

/** The shadow root of an element, including a closed one, which only extensions can open. */
function shadowRootOf(el: Element): ShadowRoot | null {
  return (
    (el as Element & { openOrClosedShadowRoot?: ShadowRoot | null }).openOrClosedShadowRoot ??
    el.shadowRoot
  );
}

export function* shadowRootsUnder(root: Document | ShadowRoot): Generator<ShadowRoot> {
  for (const el of root.querySelectorAll('*')) {
    const shadow = shadowRootOf(el);
    if (shadow) {
      yield shadow;
      yield* shadowRootsUnder(shadow);
    }
  }
}

function hasOpaquePaint(style: CSSStyleDeclaration, el: Element): boolean {
  const bg = (style.backgroundColor || '').replace(/\s+/g, '').toLowerCase();
  if (bg && bg !== 'transparent' && bg !== 'rgba(0,0,0,0)') {
    return true;
  }
  const bgImage = (style.backgroundImage || '').trim().toLowerCase();
  if (bgImage && bgImage !== 'none') return true;
  const backdrop = (
    style.getPropertyValue('backdrop-filter') ||
    style.getPropertyValue('-webkit-backdrop-filter') ||
    ''
  )
    .trim()
    .toLowerCase();
  if (backdrop && backdrop !== 'none') return true;

  const tag = el.tagName.toUpperCase();
  if (tag === 'IMG' || tag === 'SVG' || tag === 'CANVAS' || tag === 'IFRAME' || tag === 'VIDEO') {
    return true;
  }
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim().length > 0) {
      return true;
    }
  }
  return false;
}

function hasEffectiveVisibility(el: Element): boolean {
  let effectiveOpacity = 1;
  let cur: HTMLElement | null = el instanceof HTMLElement ? el : el.parentElement;
  while (cur) {
    const style = window.getComputedStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return false;
    }
    if (style.opacity !== '') {
      const op = Number(style.opacity);
      if (Number.isFinite(op)) {
        effectiveOpacity *= op;
      }
    }
    if (effectiveOpacity <= 0.05) return false;
    const root: Node = cur.getRootNode();
    cur = cur.parentElement ?? (root instanceof ShadowRoot ? (root.host as HTMLElement) : null);
  }
  return true;
}

function isOccludedByPointerEventsNoneCover(
  target: HTMLElement,
  cx: number,
  cy: number,
  ignoreHost?: HTMLElement | null,
): boolean {
  const doc = target.ownerDocument;
  const root: Document | ShadowRoot =
    target.getRootNode() instanceof ShadowRoot ? (target.getRootNode() as ShadowRoot) : doc;
  const targetStyle = window.getComputedStyle(target);
  const targetZ = Number.parseInt(targetStyle.zIndex, 10);
  const targetZNum = Number.isFinite(targetZ) ? targetZ : 0;

  // Track all ancestors across shadow boundaries so an enclosing shadow host is never treated as a cover
  const ancestors = new Set<Element>();
  let anc: HTMLElement | null = target;
  while (anc) {
    ancestors.add(anc);
    const ancRoot: Node = anc.getRootNode();
    anc = anc.parentElement ?? (ancRoot instanceof ShadowRoot ? (ancRoot.host as HTMLElement) : null);
  }

  const checkRoot = (searchRoot: Document | ShadowRoot): boolean => {
    for (const el of Array.from(searchRoot.querySelectorAll('*'))) {
      if (el === target || el === ignoreHost || ancestors.has(el)) continue;
      if (target.contains(el) || el.contains(target)) continue;
      if (el instanceof HTMLLabelElement && (el.control === target || el.contains(target))) continue;

      const style = window.getComputedStyle(el);
      if (style.pointerEvents !== 'none') continue;
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
        continue;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (cx < rect.left || cx > rect.right || cy < rect.top || cy > rect.bottom) continue;

      if (!hasOpaquePaint(style, el) || !hasEffectiveVisibility(el)) continue;

      const pos = style.position;
      const elZ = Number.parseInt(style.zIndex, 10);
      const isPositionedAbove =
        pos === 'fixed' ||
        pos === 'sticky' ||
        pos === 'absolute' ||
        (Number.isFinite(elZ) && elZ > targetZNum);
      const isFollowingInDom =
        Boolean(target.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);

      if (isPositionedAbove || isFollowingInDom) {
        return true;
      }
    }
    return false;
  };

  if (checkRoot(root)) return true;
  if (root !== doc && checkRoot(doc)) return true;
  return false;
}

/**
 * Whether this element on its own is painted as is. Any filter, mask, blend mode, clip,
 * transform/zoom, or display/visibility alteration counts as altered.
 */
export function isElementUnaltered(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
    return false;
  }
  const opacity = style.opacity === '' ? 1 : Number(style.opacity);
  if (!Number.isFinite(opacity) || opacity < MIN_EFFECTIVE_OPACITY) return false;
  if (style.filter && style.filter !== 'none') return false;
  if (style.mixBlendMode && style.mixBlendMode !== 'normal') return false;
  if (style.clipPath && style.clipPath !== 'none') return false;
  const maskImage = (
    style.getPropertyValue('mask-image') ||
    style.getPropertyValue('-webkit-mask-image') ||
    ''
  ).trim();
  if (maskImage && maskImage !== 'none') return false;
  if (style.clip && style.clip !== 'auto') return false;
  if (style.transform && style.transform !== 'none') return false;
  const translate = style.getPropertyValue('translate').trim();
  if (translate && translate !== 'none') return false;
  const rotate = style.getPropertyValue('rotate').trim();
  if (rotate && rotate !== 'none') return false;
  const scale = style.getPropertyValue('scale').trim();
  if (scale && scale !== 'none') return false;
  const contentVis = style.getPropertyValue('content-visibility').trim();
  if (contentVis && contentVis !== 'visible') return false;
  const zoom = style.getPropertyValue('zoom').trim();
  if (zoom && zoom !== 'normal' && zoom !== '1') {
    const zoomNum = Number(zoom);
    if (!Number.isFinite(zoomNum) || zoomNum !== 1) return false;
  }
  return true;
}

export function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected || !el.checkVisibility({ visibilityProperty: true })) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;

  const rect = el.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 14) return false;

  // Element must actually intersect the viewport with a usable visible area (blocks off-screen fields)
  let visLeft = Math.max(rect.left, 0);
  let visTop = Math.max(rect.top, 0);
  let visRight = Math.min(rect.right, window.innerWidth);
  let visBottom = Math.min(rect.bottom, window.innerHeight);
  if (visRight - visLeft < 20 || visBottom - visTop < 14) return false;

  let effectiveOpacity = 1;
  let cur: HTMLElement | null = el;

  while (cur) {
    if (cur.getAttribute('aria-hidden') === 'true') return false;

    const style = window.getComputedStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return false;
    }
    if (style.opacity !== '') {
      const op = Number(style.opacity);
      if (Number.isFinite(op)) {
        effectiveOpacity *= op;
      }
    }
    // Reject filters that can hide or severely distort inputs (opacity, blur, zero brightness/contrast, SVG url)
    const filter = (style.filter || '').toLowerCase();
    if (
      filter.includes('opacity(') ||
      filter.includes('blur(') ||
      filter.includes('brightness(0') ||
      filter.includes('contrast(0') ||
      filter.includes('url(')
    ) {
      return false;
    }
    if (effectiveOpacity < MIN_EFFECTIVE_OPACITY) return false;

    if (style.mixBlendMode && style.mixBlendMode !== 'normal') return false;

    const clipPath = (style.clipPath || '').trim().toLowerCase();
    if (clipPath && clipPath !== 'none') return false;

    const maskImage = (
      style.getPropertyValue('mask-image') ||
      style.getPropertyValue('-webkit-mask-image') ||
      ''
    )
      .trim()
      .toLowerCase();
    if (maskImage && maskImage !== 'none') return false;

    const clip = (style.clip || '').trim().toLowerCase();
    if (clip && clip !== 'auto') return false;

    const contentVis = style.getPropertyValue('content-visibility').trim().toLowerCase();
    if (contentVis === 'hidden') return false;

    if (cur !== el && cur !== document.documentElement) {
      const clipsOverflow =
        style.overflow === 'hidden' ||
        style.overflow === 'clip' ||
        style.overflowX === 'hidden' ||
        style.overflowX === 'clip' ||
        style.overflowY === 'hidden' ||
        style.overflowY === 'clip';
      if (clipsOverflow) {
        if (
          style.width === '0px' ||
          style.height === '0px' ||
          style.maxWidth === '0px' ||
          style.maxHeight === '0px'
        ) {
          return false;
        }
        const aRect = cur.getBoundingClientRect();
        if (aRect.width > 0 || aRect.height > 0) {
          if (aRect.width < 20 || aRect.height < 14) {
            return false;
          }
          visLeft = Math.max(visLeft, aRect.left);
          visTop = Math.max(visTop, aRect.top);
          visRight = Math.min(visRight, aRect.right);
          visBottom = Math.min(visBottom, aRect.bottom);
          if (visRight - visLeft < 20 || visBottom - visTop < 14) {
            return false;
          }
        }
      }
    }

    const root: Node = cur.getRootNode();
    cur = cur.parentElement ?? (root instanceof ShadowRoot ? (root.host as HTMLElement) : null);
  }

  return true;
}

/**
 * Verifies the input is visible and not obscured by a clickjacking overlay at its center,
 * walking through any enclosing shadow hosts up to the document and checking pointer-events: none covers.
 */
export function isInputAccessibleAtPoint(
  input: HTMLInputElement,
  ignoreHost?: HTMLElement | null,
): boolean {
  if (!isElementVisible(input)) return false;

  const rect = input.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;

  if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) {
    return false;
  }

  if (typeof document.elementFromPoint === 'function') {
    let target: HTMLElement = input;
    while (true) {
      const root = target.getRootNode();
      const hit =
        root instanceof ShadowRoot && typeof root.elementFromPoint === 'function'
          ? root.elementFromPoint(cx, cy)
          : document.elementFromPoint(cx, cy);

      const isAllowedHit =
        hit === target ||
        (hit !== null && hit === ignoreHost) ||
        (hit !== null && target.contains(hit)) ||
        (target === input &&
          hit instanceof HTMLLabelElement &&
          (hit.control === input || hit.contains(input)));

      if (!isAllowedHit) {
        return false;
      }

      if (root instanceof ShadowRoot && root.host instanceof HTMLElement) {
        target = root.host;
      } else {
        break;
      }
    }
  }

  if (isOccludedByPointerEventsNoneCover(input, cx, cy, ignoreHost)) {
    return false;
  }

  return true;
}

function getFieldTextSignals(input: HTMLInputElement): string {
  const parts: string[] = [
    input.name,
    input.id,
    input.placeholder,
    input.getAttribute('aria-label') ?? '',
    input.getAttribute('autocomplete') ?? '',
    input.getAttribute('data-testid') ?? '',
  ];

  // Check associated <label>
  for (const label of input.labels ?? []) {
    parts.push(label.textContent ?? '');
  }

  return parts.join(' ').trim();
}

function isTotpInput(input: HTMLInputElement, signals: string): boolean {
  const ac = (input.getAttribute('autocomplete') ?? '').toLowerCase();
  if (ac.includes('one-time-code')) return true;
  if (input.type === 'password') return false;

  const inputMode = (input.getAttribute('inputmode') ?? '').toLowerCase();
  const maxLen = input.maxLength;
  const looksLikeShortCode =
    (maxLen >= 4 && maxLen <= 8) || inputMode === 'numeric' || input.type === 'number';

  if (TOTP_HINTS.test(signals) && (looksLikeShortCode || input.type === 'text' || input.type === 'tel')) {
    return true;
  }
  return false;
}

function isUsernameCandidate(input: HTMLInputElement, signals: string, hasSiblingPassword: boolean): boolean {
  const type = (input.type || 'text').toLowerCase();
  if (EXCLUDED_INPUT_TYPES.has(type) || type === 'password') return false;
  if (input.readOnly || input.disabled) return false;
  if (input.getAttribute('role') === 'searchbox' || input.getAttribute('role') === 'combobox') {
    return false;
  }

  const ac = (input.getAttribute('autocomplete') ?? '').toLowerCase();
  if (ac.includes('username') || ac.includes('email')) return true;
  if (ac.startsWith('cc-') || ac === 'one-time-code') return false;

  if (ANTI_USERNAME_HINTS.test(signals)) return false;
  if (type === 'email') return true;
  if (USERNAME_HINTS.test(signals)) return true;

  // If there's a password input in the same form/container, a preceding text/tel input is very likely the username
  if (hasSiblingPassword && (type === 'text' || type === 'tel')) {
    return true;
  }
  return false;
}

function collectVisibleInputs(root: Document | ShadowRoot): HTMLInputElement[] {
  const results: HTMLInputElement[] = [];
  const stack: Array<Document | ShadowRoot | Element> = [root];

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node instanceof HTMLInputElement) {
      if (!EXCLUDED_INPUT_TYPES.has((node.type || 'text').toLowerCase()) && isElementVisible(node)) {
        results.push(node);
      }
      continue;
    }

    const shadow = node instanceof Element ? shadowRootOf(node) : null;
    if (shadow) stack.push(shadow);

    const children = node.children;
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      if (child) stack.push(child);
    }
  }

  return results;
}

function findLogicalContainer(input: HTMLInputElement): HTMLElement {
  if (input.form) return input.form;

  // Walk up a few ancestors looking for a modal/card/section container in SPAs without <form>
  let cur: HTMLElement | null = input.parentElement;
  let best: HTMLElement = document.body || document.documentElement;
  for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
    const role = cur.getAttribute('role');
    const tag = cur.tagName.toLowerCase();
    if (
      role === 'dialog' ||
      role === 'form' ||
      tag === 'section' ||
      tag === 'main' ||
      tag === 'article'
    ) {
      return cur;
    }
    if (cur.querySelectorAll('input').length >= 2) {
      best = cur;
      break;
    }
    cur = cur.parentElement;
  }
  return best;
}

export function scanDocumentForFields(root: Document = document): DetectedField[] {
  const allInputs = collectVisibleInputs(root);
  if (allInputs.length === 0) return [];

  // Group inputs by logical container
  const byContainer = new Map<HTMLElement, HTMLInputElement[]>();
  for (const input of allInputs) {
    const container = findLogicalContainer(input);
    const list = byContainer.get(container) ?? [];
    list.push(input);
    byContainer.set(container, list);
  }

  const detected: DetectedField[] = [];

  for (const [container, inputs] of byContainer.entries()) {
    const passwordInputs = inputs.filter(
      (i) => (i.type || '').toLowerCase() === 'password' && !i.readOnly && !i.disabled,
    );

    const hasPassword = passwordInputs.length > 0;
    let usernameField: HTMLInputElement | null = null;
    let passwordField: HTMLInputElement | null = null;
    let confirmPasswordField: HTMLInputElement | null = null;
    let totpField: HTMLInputElement | null = null;
    let isNewPasswordFlow = false;

    if (passwordInputs.length >= 2) {
      // Change password (old + new + confirm) or signup (new + confirm)
      isNewPasswordFlow = true;
      if (passwordInputs.length >= 3) {
        passwordField = passwordInputs[1]!;
        confirmPasswordField = passwordInputs[2]!;
      } else {
        passwordField = passwordInputs[0]!;
        confirmPasswordField = passwordInputs[1]!;
      }
    } else if (passwordInputs.length === 1) {
      passwordField = passwordInputs[0]!;
      const signals = getFieldTextSignals(passwordField);
      const ac = (passwordField.getAttribute('autocomplete') ?? '').toLowerCase();
      if (ac.includes('new-password') || NEW_PASSWORD_HINTS.test(signals)) {
        isNewPasswordFlow = true;
      }
    }

    for (const input of inputs) {
      if (input === passwordField || input === confirmPasswordField) continue;
      const signals = getFieldTextSignals(input);

      if (!totpField && isTotpInput(input, signals)) {
        totpField = input;
        continue;
      }

      if (!usernameField && isUsernameCandidate(input, signals, hasPassword)) {
        // Prefer input that appears before the password field if one exists
        if (
          !passwordField ||
          Boolean(
            input.compareDocumentPosition(passwordField) & Node.DOCUMENT_POSITION_FOLLOWING,
          )
        ) {
          usernameField = input;
        }
      }
    }

    if (!usernameField && !passwordField && !totpField) {
      continue;
    }

    const group: DetectedCredentialGroup = {
      container,
      usernameField,
      passwordField,
      confirmPasswordField,
      totpField,
      isNewPasswordFlow,
    };

    if (usernameField) {
      detected.push({ input: usernameField, kind: 'username', group });
    }
    if (passwordField) {
      detected.push({
        input: passwordField,
        kind: isNewPasswordFlow ? 'new-password' : 'password',
        group,
      });
    }
    if (confirmPasswordField) {
      detected.push({
        input: confirmPasswordField,
        kind: 'new-password',
        group,
      });
    }
    if (totpField) {
      detected.push({ input: totpField, kind: 'totp', group });
    }
  }

  return detected;
}

/** Whether a button does something else, such as "show password", in a form with its own submit. */
export function isSideButton(btn: HTMLButtonElement | HTMLInputElement): boolean {
  return (
    btn.type !== 'submit' &&
    Array.from(btn.form?.elements ?? []).some((el) => 'type' in el && el.type === 'submit')
  );
}

/**
 * Framework-safe input value setter (works with React, Vue, Angular, Svelte, and vanilla DOM).
 */
export function fillInputValue(input: HTMLInputElement, value: string): void {
  if (!input.isConnected || input.disabled || input.readOnly) return;

  input.focus({ preventScroll: true });

  const nativeSetter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set;

  if (nativeSetter) {
    nativeSetter.call(input, value);
  } else {
    input.value = value;
  }

  input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, composed: true, key: 'Unidentified' }));
}
