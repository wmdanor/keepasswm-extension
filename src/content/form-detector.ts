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

/**
 * Whether this element on its own is painted as is. Any filter counts as hidden, because many of
 * them can make content invisible and only the browser can tell what one ends up looking like.
 */
export function isElementUnaltered(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  const opacity = style.opacity === '' ? 1 : Number(style.opacity);
  return opacity >= MIN_EFFECTIVE_OPACITY && (!style.filter || style.filter === 'none');
}

export function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected || !el.checkVisibility({ visibilityProperty: true })) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;

  const rect = el.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 14) return false;

  let effectiveOpacity = 1;
  let cur: HTMLElement | null = el;

  while (cur) {
    if (cur.getAttribute('aria-hidden') === 'true') return false;

    const style = window.getComputedStyle(cur);
    if (style.opacity !== '') {
      const op = Number(style.opacity);
      if (Number.isFinite(op)) {
        effectiveOpacity *= op;
      }
    }
    // Shadows and similar filters are common around login forms, so only refuse the fading one
    if (style.filter?.includes('opacity(')) return false;
    if (effectiveOpacity < MIN_EFFECTIVE_OPACITY) return false;

    const clipPath = (style.clipPath || '').replace(/\s+/g, '');
    if (clipPath === 'inset(100%)' || clipPath === 'circle(0px)' || clipPath === 'circle(0%)') {
      return false;
    }
    const clip = (style.clip || '').replace(/\s+/g, '');
    if (clip === 'rect(0px,0px,0px,0px)') {
      return false;
    }

    if (cur !== el && cur !== document.documentElement) {
      const clipsOverflow =
        style.overflow === 'hidden' ||
        style.overflow === 'clip' ||
        style.overflowX === 'hidden' ||
        style.overflowY === 'hidden';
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
        if ((aRect.width > 0 && aRect.width < 20) || (aRect.height > 0 && aRect.height < 14)) {
          return false;
        }
      }
    }

    const root: Node = cur.getRootNode();
    cur = cur.parentElement ?? (root instanceof ShadowRoot ? (root.host as HTMLElement) : null);
  }

  return true;
}

/**
 * Verifies the input is visible and not obscured by a clickjacking overlay at its center.
 */
export function isInputAccessibleAtPoint(
  input: HTMLInputElement,
  ignoreHost?: HTMLElement | null,
): boolean {
  if (!isElementVisible(input)) return false;

  if (typeof document.elementFromPoint !== 'function') return true;
  const rect = input.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;

  if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) {
    return false;
  }

  const root = input.getRootNode();
  const hit =
    root instanceof ShadowRoot && typeof root.elementFromPoint === 'function'
      ? root.elementFromPoint(cx, cy)
      : document.elementFromPoint(cx, cy);

  if (hit === input || (hit && hit === ignoreHost) || (hit && input.contains(hit))) {
    return true;
  }

  // Allow associated <label> covering/wrapping the input
  if (hit instanceof HTMLLabelElement && (hit.control === input || hit.contains(input))) {
    return true;
  }

  return false;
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
