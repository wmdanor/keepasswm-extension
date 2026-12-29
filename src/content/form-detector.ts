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
  const firefoxShadow = (el as Element & { openOrClosedShadowRoot?: ShadowRoot | null })
    .openOrClosedShadowRoot;
  if (firefoxShadow) return firefoxShadow;
  const domApi = (
    globalThis as typeof globalThis & {
      browser?: { dom?: { openOrClosedShadowRoot?: (node: Element) => ShadowRoot | null } };
    }
  ).browser?.dom;
  if (typeof domApi?.openOrClosedShadowRoot === 'function') {
    try {
      const shadow = domApi.openOrClosedShadowRoot(el);
      if (shadow) return shadow;
    } catch {
      // Ignore elements ineligible for shadow roots
    }
  }
  return el.shadowRoot;
}

export function* shadowRootsUnder(
  root: Document | ShadowRoot,
  ignoreHost?: HTMLElement | null,
): Generator<ShadowRoot> {
  for (const el of root.querySelectorAll('*')) {
    if (ignoreHost && el === ignoreHost) continue;
    const shadow = shadowRootOf(el);
    if (shadow) {
      yield shadow;
      yield* shadowRootsUnder(shadow, ignoreHost);
    }
  }
}

function isTransparentColor(color: string): boolean {
  const normalized = color.trim().toLowerCase();
  if (!normalized || normalized === 'transparent') return true;
  // Matches rgba(r, g, b, a), rgb(r g b / a), hsla(..., a), hsl(... / a)
  const slashMatch = normalized.match(/\/\s*([0-9.]+)(%?)\s*\)$/);
  if (slashMatch) {
    const val = Number.parseFloat(slashMatch[1]!);
    const alpha = slashMatch[2] === '%' ? val / 100 : val;
    return Number.isFinite(alpha) && alpha <= 0.05;
  }
  const commaMatch = normalized.match(/^(?:rgba|hsla)\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)(%?)\s*\)$/);
  if (commaMatch) {
    const val = Number.parseFloat(commaMatch[1]!);
    const alpha = commaMatch[2] === '%' ? val / 100 : val;
    return Number.isFinite(alpha) && alpha <= 0.05;
  }
  return false;
}

function hasBackdropFilter(style: CSSStyleDeclaration): boolean {
  for (const prop of ['backdrop-filter', '-webkit-backdrop-filter']) {
    const val = style.getPropertyValue(prop).trim().toLowerCase();
    if (val && val !== 'none') return true;
  }
  return false;
}

function hasMaskProperty(style: CSSStyleDeclaration): boolean {
  for (const prop of ['mask-image', '-webkit-mask-image', '-webkit-mask-box-image']) {
    const val = style.getPropertyValue(prop).trim().toLowerCase();
    if (val && val !== 'none') return true;
  }
  return false;
}

function hasOpaqueBorderAtPoint(
  style: CSSStyleDeclaration,
  rect: DOMRect,
  cx: number,
  cy: number,
): boolean {
  const sides: Array<{
    width: string;
    style: string;
    color: string;
    hits: (w: number) => boolean;
  }> = [
    {
      width: style.borderTopWidth,
      style: style.borderTopStyle,
      color: style.borderTopColor,
      hits: (w) => cy < rect.top + w,
    },
    {
      width: style.borderBottomWidth,
      style: style.borderBottomStyle,
      color: style.borderBottomColor,
      hits: (w) => cy > rect.bottom - w,
    },
    {
      width: style.borderLeftWidth,
      style: style.borderLeftStyle,
      color: style.borderLeftColor,
      hits: (w) => cx < rect.left + w,
    },
    {
      width: style.borderRightWidth,
      style: style.borderRightStyle,
      color: style.borderRightColor,
      hits: (w) => cx > rect.right - w,
    },
  ];
  for (const side of sides) {
    const w = Number.parseFloat(side.width);
    if (
      Number.isFinite(w) &&
      w > 0 &&
      side.style &&
      side.style !== 'none' &&
      side.style !== 'hidden' &&
      !isTransparentColor(side.color) &&
      side.hits(w)
    ) {
      return true;
    }
  }
  return false;
}

function hasOpaquePseudoPaint(el: Element): boolean {
  for (const pseudo of ['::before', '::after'] as const) {
    const ps = window.getComputedStyle(el, pseudo);
    const content = (ps.content || '').trim();
    if (!content || content === 'none' || content === 'normal') continue;
    if (ps.display === 'none' || ps.visibility === 'hidden' || ps.visibility === 'collapse') {
      continue;
    }
    const op = ps.opacity === '' ? 1 : Number(ps.opacity);
    if (Number.isFinite(op) && op <= 0.05) continue;
    if (!isTransparentColor(ps.backgroundColor || '')) return true;
    const bgImage = (ps.backgroundImage || '').trim().toLowerCase();
    if (bgImage && bgImage !== 'none') return true;
    const boxShadow = (ps.boxShadow || '').trim().toLowerCase();
    if (boxShadow && boxShadow !== 'none') return true;
    if (hasBackdropFilter(ps)) return true;
    if (content !== '""' && content !== "''") return true;
  }
  return false;
}

function hasOpaquePaint(
  style: CSSStyleDeclaration,
  el: Element,
  rect: DOMRect,
  cx: number,
  cy: number,
): boolean {
  if (!isTransparentColor(style.backgroundColor || '')) {
    return true;
  }
  const bgImage = (style.backgroundImage || '').trim().toLowerCase();
  if (bgImage && bgImage !== 'none') return true;
  if (hasBackdropFilter(style)) return true;
  const boxShadow = (style.boxShadow || '').trim().toLowerCase();
  if (boxShadow && boxShadow !== 'none') return true;
  if (hasOpaqueBorderAtPoint(style, rect, cx, cy)) return true;
  if (hasOpaquePseudoPaint(el)) return true;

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

/**
 * Compares document paint order of `cover` relative to `target`, lifting across Shadow DOM boundaries
 * until both nodes share the same root. Returns true when `cover` follows `target` (or sits in a
 * shadow tree on an enclosing host where it can paint over slotted light-DOM children).
 */
function isCoverFollowingInTree(target: Element, cover: Element): boolean {
  const targetChain: Array<{ root: Node; node: Element }> = [];
  let cur: Element | null = target;
  while (cur) {
    const r = cur.getRootNode();
    targetChain.push({ root: r, node: cur });
    cur = r instanceof ShadowRoot ? r.host : null;
  }

  let coverCur: Element | null = cover;
  while (coverCur) {
    const coverRoot = coverCur.getRootNode();
    const match = targetChain.find((item) => item.root === coverRoot);
    if (match) {
      if (match.node === coverCur) {
        return true;
      }
      return Boolean(match.node.compareDocumentPosition(coverCur) & Node.DOCUMENT_POSITION_FOLLOWING);
    }
    coverCur = coverRoot instanceof ShadowRoot ? coverRoot.host : null;
  }
  return true;
}

function createsStackingLayer(style: CSSStyleDeclaration): boolean {
  const pos = style.position;
  if (pos === 'fixed' || pos === 'sticky' || pos === 'absolute' || pos === 'relative') {
    return true;
  }
  if (style.transform && style.transform !== 'none') return true;
  if (style.filter && style.filter !== 'none') return true;
  if (style.mixBlendMode && style.mixBlendMode !== 'normal') return true;
  if (style.getPropertyValue('isolation').trim() === 'isolate') return true;
  if (style.opacity !== '') {
    const op = Number(style.opacity);
    if (Number.isFinite(op) && op < 1) return true;
  }
  return false;
}

function isOccludedByPointerEventsNoneCover(
  target: HTMLElement,
  cx: number,
  cy: number,
  ignoreHost?: HTMLElement | null,
): boolean {
  const doc = target.ownerDocument;
  const targetStyle = window.getComputedStyle(target);
  const targetZ = Number.parseInt(targetStyle.zIndex, 10);
  const targetHasZ = Number.isFinite(targetZ);
  const targetLayer = createsStackingLayer(targetStyle);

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

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (cx < rect.left || cx > rect.right || cy < rect.top || cy > rect.bottom) continue;

      const style = window.getComputedStyle(el);
      if (style.pointerEvents !== 'none') continue;
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
        continue;
      }

      if (!hasOpaquePaint(style, el, rect, cx, cy) || !hasEffectiveVisibility(el)) continue;

      const elZ = Number.parseInt(style.zIndex, 10);
      const elHasZ = Number.isFinite(elZ);
      const elLayer = createsStackingLayer(style);
      const isFollowing = isCoverFollowingInTree(target, el);

      // Respect explicit negative z-index (e.g. fixed z-index: -1 page backgrounds)
      if (elHasZ && elZ < 0 && (!targetHasZ || targetZ >= 0 || elZ < targetZ)) {
        continue;
      }

      if (elHasZ && targetHasZ) {
        if (elZ > targetZ || (elZ === targetZ && isFollowing)) return true;
        continue;
      }

      if (elHasZ) {
        // elZ >= 0 while target has z-index: auto
        if (elZ > 0 || !targetLayer || isFollowing) return true;
        continue;
      }

      if (elLayer) {
        // Positioned / stacking-context cover with z-index: auto paints above static targets
        if (!targetLayer) return true;
        if (targetHasZ && targetZ > 0) continue;
        if (isFollowing) return true;
        continue;
      }

      // Normal-flow cover paints above only when target isn't in a higher layer and cover follows in DOM
      if ((!targetLayer || (targetHasZ && targetZ < 0)) && isFollowing) {
        return true;
      }
    }
    return false;
  };

  const visitedRoots = new Set<Document | ShadowRoot>();
  const targetRoot = target.getRootNode();
  const roots: Array<Document | ShadowRoot> = [];
  if (targetRoot instanceof ShadowRoot) {
    roots.push(targetRoot);
  }
  roots.push(doc);
  for (const shadow of shadowRootsUnder(doc, ignoreHost)) {
    roots.push(shadow);
  }

  for (const r of roots) {
    if (visitedRoots.has(r)) continue;
    visitedRoots.add(r);
    if (checkRoot(r)) return true;
  }
  return false;
}

/**
 * Whether this element on its own is painted as is. Any filter, mask, blend mode, clip,
 * transform/zoom, displacement, or display/visibility alteration counts as altered.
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
  if (hasMaskProperty(style)) return false;
  if (style.clip && style.clip !== 'auto') return false;
  if (style.transform && style.transform !== 'none') return false;
  const translate = style.getPropertyValue('translate').trim();
  if (translate && translate !== 'none') return false;
  const rotate = style.getPropertyValue('rotate').trim();
  if (rotate && rotate !== 'none') return false;
  const scale = style.getPropertyValue('scale').trim();
  if (scale && scale !== 'none') return false;
  const offsetPath = style.getPropertyValue('offset-path').trim();
  if (offsetPath && offsetPath !== 'none') return false;
  const willChange = style.getPropertyValue('will-change').trim();
  if (willChange && willChange !== 'auto') return false;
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

    if (hasMaskProperty(style)) return false;

    const clip = (style.clip || '').trim().toLowerCase();
    if (clip && clip !== 'auto') return false;

    const contentVis = style.getPropertyValue('content-visibility').trim().toLowerCase();
    if (contentVis === 'hidden') return false;

    if (cur !== el && cur !== document.documentElement) {
      const clipsVal = (v: string): boolean =>
        v === 'hidden' || v === 'clip' || v === 'auto' || v === 'scroll';
      const clipsOverflow =
        clipsVal(style.overflow) || clipsVal(style.overflowX) || clipsVal(style.overflowY);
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

  if (typeof document.elementsFromPoint === 'function' || typeof document.elementFromPoint === 'function') {
    let target: HTMLElement = input;
    while (true) {
      const root = target.getRootNode();
      const queryRoot: Document | ShadowRoot = root instanceof ShadowRoot ? root : document;
      let hit: Element | null = null;

      if (typeof queryRoot.elementsFromPoint === 'function') {
        const stack = queryRoot.elementsFromPoint(cx, cy);
        hit = stack.find((el) => el !== ignoreHost) ?? null;
      } else if (typeof queryRoot.elementFromPoint === 'function') {
        hit = queryRoot.elementFromPoint(cx, cy);
      } else if (typeof document.elementsFromPoint === 'function') {
        const stack = document.elementsFromPoint(cx, cy);
        hit = stack.find((el) => el !== ignoreHost) ?? null;
      } else if (typeof document.elementFromPoint === 'function') {
        hit = document.elementFromPoint(cx, cy);
      }

      const isAllowedHit =
        hit === target ||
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

function collectVisibleInputs(
  root: Document | ShadowRoot,
  ignoreHost?: HTMLElement | null,
): HTMLInputElement[] {
  const results: HTMLInputElement[] = [];
  const stack: Array<Document | ShadowRoot | Element> = [root];

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (ignoreHost && node === ignoreHost) continue;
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

export function scanDocumentForFields(
  root: Document = document,
  ignoreHost?: HTMLElement | null,
): DetectedField[] {
  const allInputs = collectVisibleInputs(root, ignoreHost);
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
