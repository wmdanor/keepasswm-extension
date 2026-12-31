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
  'hidden', 'submit', 'button', 'reset', 'checkbox', 'radio', 'file',
  'image', 'range', 'color', 'date', 'datetime-local', 'month', 'week', 'time', 'search',
]);

const USERNAME_HINTS =
  /\b(user(name|id)?|login|email|e-mail|account|identifier|handle|member|sign[-_ ]?in)\b/i;
const NEW_PASSWORD_HINTS =
  /\b(new[-_ ]?pass|confirm[-_ ]?pass|repeat[-_ ]?pass|retype[-_ ]?pass|create[-_ ]?pass|register|sign[-_ ]?up)\b/i;
const TOTP_HINTS =
  /\b(otp|totp|2fa|mfa|two[-_ ]?factor|authenticator|verification[-_ ]?code|security[-_ ]?code|passcode|token)\b/i;
const ANTI_USERNAME_HINTS =
  /\b(search|query|filter|coupon|promo|voucher|newsletter|subscribe|card|cc-|cvv|cvc|iban|zip|postal|city|street|address|phone|captcha|comment|message|subject|title)\b/i;

/**
 * Minimum effective transmittance required for an input or overlay to be trusted.
 * Allows subtle translucent UI focus/hover tints up to 15% cumulative opacity while rejecting
 * opaque covers, heavier dimming veils, and stacked translucent layers.
 */
const MIN_EFFECTIVE_OPACITY = 0.85;

const NON_RENDERED_TAGS = new Set([
  'SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'HEAD', 'TEMPLATE', 'NOSCRIPT',
]);
const REPLACED_CONTENT_TAGS = new Set([
  'IMG', 'PICTURE', 'CANVAS', 'VIDEO', 'IFRAME', 'FRAME', 'OBJECT', 'EMBED',
]);
const SVG_SHAPE_TAGS = new Set([
  'RECT', 'CIRCLE', 'ELLIPSE', 'POLYGON', 'PATH', 'POLYLINE', 'LINE', 'IMAGE', 'USE',
]);
const CLIPPING_DISPLAYS = new Set([
  'block', 'inline-block', 'flow-root', 'flex', 'inline-flex',
  'grid', 'inline-grid', 'list-item', 'table-cell', 'table-caption',
]);
const WILL_CHANGE_STACKING_PROPS = new Set([
  'opacity', 'transform', 'translate', 'rotate', 'scale', 'filter',
  'backdrop-filter', '-webkit-backdrop-filter', 'perspective', 'clip-path',
  'mask', 'mask-image', '-webkit-mask-image', 'mix-blend-mode', 'isolation',
  'position', 'z-index', 'contain', 'offset-path', 'transform-style', 'view-transition-name',
]);

const CSS_IMAGE_VALUE_RE =
  /\b(?:url|image-set|cross-fade|element|paint|repeating-linear-gradient|repeating-radial-gradient|repeating-conic-gradient|linear-gradient|radial-gradient|conic-gradient)\s*\(/i;
const CSS_GRADIENT_ONLY_RE = /^(?:repeating-)?(?:linear|radial|conic)-gradient\s*\(/i;
const CSS_COLOR_FN_RE = /(?:rgba?|hsla?|color)\([^()]+\)/gi;

// ---- Prototype-Safe DOM Accessors (DOM-Clobbering Defense) ----

type Getter = (this: unknown) => unknown;

function protoGetter(ctor: { prototype: object } | undefined, prop: string): Getter | undefined {
  return ctor ? Object.getOwnPropertyDescriptor(ctor.prototype, prop)?.get : undefined;
}

const GET_SHADOW_ROOT = protoGetter(typeof Element !== 'undefined' ? Element : undefined, 'shadowRoot');
const GET_ASSIGNED_SLOT =
  protoGetter(typeof Element !== 'undefined' ? Element : undefined, 'assignedSlot') ??
  protoGetter(typeof Node !== 'undefined' ? Node : undefined, 'assignedSlot');
const GET_PARENT_ELEMENT =
  protoGetter(typeof Node !== 'undefined' ? Node : undefined, 'parentElement') ??
  protoGetter(typeof Element !== 'undefined' ? Element : undefined, 'parentElement');
const GET_TAG_NAME = protoGetter(typeof Element !== 'undefined' ? Element : undefined, 'tagName');
const GET_OWNER_DOCUMENT = protoGetter(typeof Node !== 'undefined' ? Node : undefined, 'ownerDocument');
const GET_CHILDREN = protoGetter(typeof Element !== 'undefined' ? Element : undefined, 'children');
const GET_DOC_STYLESHEETS = protoGetter(typeof Document !== 'undefined' ? Document : undefined, 'styleSheets');
const GET_DOC_ADOPTED_STYLESHEETS = protoGetter(typeof Document !== 'undefined' ? Document : undefined, 'adoptedStyleSheets');
const GET_SHADOW_STYLESHEETS = protoGetter(typeof ShadowRoot !== 'undefined' ? ShadowRoot : undefined, 'styleSheets');
const GET_SHADOW_ADOPTED_STYLESHEETS = protoGetter(typeof ShadowRoot !== 'undefined' ? ShadowRoot : undefined, 'adoptedStyleSheets');
const GET_INPUT_TYPE = protoGetter(typeof HTMLInputElement !== 'undefined' ? HTMLInputElement : undefined, 'type');
const GET_FORM_ACTION = protoGetter(typeof HTMLFormElement !== 'undefined' ? HTMLFormElement : undefined, 'action');

type OpenOrClosedShadowRootFn = (node: Element) => ShadowRoot | null;

function resolveOpenOrClosedShadowRootFn(): OpenOrClosedShadowRootFn | null {
  const domApi = (
    globalThis as typeof globalThis & {
      browser?: { dom?: { openOrClosedShadowRoot?: OpenOrClosedShadowRootFn } };
    }
  ).browser?.dom;
  return typeof domApi?.openOrClosedShadowRoot === 'function'
    ? domApi.openOrClosedShadowRoot.bind(domApi)
    : null;
}

/** The shadow root of an element, including a closed one, which only extensions can open. */
function shadowRootOf(el: Element, openOrClosedFn?: OpenOrClosedShadowRootFn | null): ShadowRoot | null {
  const firefoxShadow = (el as Element & { openOrClosedShadowRoot?: unknown }).openOrClosedShadowRoot;
  if (firefoxShadow instanceof ShadowRoot) return firefoxShadow;
  const fn = openOrClosedFn !== undefined ? openOrClosedFn : resolveOpenOrClosedShadowRootFn();
  if (fn) {
    try {
      const shadow = fn(el);
      return shadow instanceof ShadowRoot ? shadow : null;
    } catch {
      return null;
    }
  }
  try {
    const shadow = GET_SHADOW_ROOT ? GET_SHADOW_ROOT.call(el) : el.shadowRoot;
    return shadow instanceof ShadowRoot ? shadow : null;
  } catch {
    return null;
  }
}

export function* shadowRootsUnder(
  root: Document | ShadowRoot,
  ignoreHost?: HTMLElement | null,
): Generator<ShadowRoot> {
  const openOrClosedFn = resolveOpenOrClosedShadowRootFn();
  const visited = new Set<ShadowRoot>();

  const walkElement = function* (start: Element): Generator<ShadowRoot> {
    const stack: Element[] = [start];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (ignoreHost && cur === ignoreHost) continue;
      const shadow = shadowRootOf(cur, openOrClosedFn);
      if (shadow && !visited.has(shadow)) {
        visited.add(shadow);
        yield shadow;
        yield* walkRoot(shadow);
      }
      const children = safeChildren(cur);
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i];
        if (child) stack.push(child);
      }
    }
  };

  const walkRoot = function* (r: Document | ShadowRoot): Generator<ShadowRoot> {
    if (r instanceof Document) {
      const docEl = safeDocumentElement(r);
      if (docEl) {
        yield* walkElement(docEl);
        return;
      }
    } else if (r.children) {
      for (let i = 0, len = r.children.length; i < len; i++) {
        const child = r.children[i];
        if (child) yield* walkElement(child);
      }
      return;
    }
    for (const el of safeQuerySelectorAll(r, '*')) {
      if (ignoreHost && el === ignoreHost) continue;
      const shadow = shadowRootOf(el, openOrClosedFn);
      if (shadow && !visited.has(shadow)) {
        visited.add(shadow);
        yield shadow;
        yield* walkRoot(shadow);
      }
    }
  };

  yield* walkRoot(root);
}

function flatParentElement(el: Element): Element | null {
  try {
    const slot = GET_ASSIGNED_SLOT ? GET_ASSIGNED_SLOT.call(el) : el.assignedSlot;
    if (typeof HTMLSlotElement === 'function' && slot instanceof HTMLSlotElement) return slot;
  } catch {
    // Ignore DOM errors
  }
  try {
    const parent = GET_PARENT_ELEMENT ? GET_PARENT_ELEMENT.call(el) : el.parentElement;
    if (parent instanceof Element) return parent;
  } catch {
    // Ignore DOM errors
  }
  const root = safeGetRootNode(el);
  return root instanceof ShadowRoot && root.host instanceof Element ? root.host : null;
}

function safeGetRootNode(node: Node): Node {
  return typeof node.getRootNode === 'function'
    ? node.getRootNode()
    : Node.prototype.getRootNode.call(node);
}

export function safeContains(parent: Node, child: Node): boolean {
  try {
    if (typeof Node !== 'undefined' && typeof Node.prototype.contains === 'function') {
      return Node.prototype.contains.call(parent, child);
    }
    return typeof parent.contains === 'function' ? parent.contains(child) : false;
  } catch {
    return false;
  }
}

export function safeFormAction(el: Element): string {
  if (typeof HTMLFormElement === 'undefined' || !(el instanceof HTMLFormElement)) return '';
  try {
    const val = GET_FORM_ACTION ? GET_FORM_ACTION.call(el) : el.action;
    return typeof val === 'string' ? val : '';
  } catch {
    return '';
  }
}

function safeCompareDocumentPosition(a: Node, b: Node): number {
  return typeof a.compareDocumentPosition === 'function'
    ? a.compareDocumentPosition(b)
    : Node.prototype.compareDocumentPosition.call(a, b);
}

function safeGetAttribute(el: Element, name: string): string | null {
  return typeof el.getAttribute === 'function'
    ? el.getAttribute(name)
    : Element.prototype.getAttribute.call(el, name);
}

function safeHasAttribute(el: Element, name: string): boolean {
  return typeof el.hasAttribute === 'function'
    ? el.hasAttribute(name)
    : Element.prototype.hasAttribute.call(el, name);
}

function safeTagName(el: Element): string {
  try {
    const raw = GET_TAG_NAME ? GET_TAG_NAME.call(el) : el.tagName;
    return typeof raw === 'string' ? raw.toUpperCase() : '';
  } catch {
    return '';
  }
}

function safeOwnerDocument(node: Node): Document {
  try {
    const doc = GET_OWNER_DOCUMENT ? GET_OWNER_DOCUMENT.call(node) : node.ownerDocument;
    if (doc instanceof Document) return doc;
  } catch {
    // Fall back to global document
  }
  return document;
}

function safeChildren(el: Element): HTMLCollection {
  return GET_CHILDREN ? (GET_CHILDREN.call(el) as HTMLCollection) : el.children;
}

function safeBoundingClientRect(el: Element): DOMRect {
  return typeof el.getBoundingClientRect === 'function'
    ? el.getBoundingClientRect()
    : Element.prototype.getBoundingClientRect.call(el);
}

export function safeQuerySelectorAll(
  root: Document | ShadowRoot | Element,
  selector: string,
): NodeListOf<Element> {
  if (typeof root.querySelectorAll === 'function') return root.querySelectorAll(selector);
  if (root instanceof Document) return Document.prototype.querySelectorAll.call(root, selector);
  if (root instanceof ShadowRoot) return ShadowRoot.prototype.querySelectorAll.call(root, selector);
  return Element.prototype.querySelectorAll.call(root, selector);
}

export function safeMatches(el: Element, selector: string): boolean {
  try {
    if (typeof el.matches === 'function') return el.matches(selector);
    return typeof Element !== 'undefined' && typeof Element.prototype.matches === 'function'
      ? Element.prototype.matches.call(el, selector)
      : false;
  } catch {
    return false;
  }
}

export function safeFullscreenElement(doc: Document): Element | null {
  for (const prop of ['fullscreenElement', 'webkitFullscreenElement'] as const) {
    try {
      const getter = protoGetter(Document, prop);
      const val = getter ? getter.call(doc) : (doc as unknown as Record<string, unknown>)[prop];
      if (val instanceof Element) return val;
    } catch {
      // Ignore DOM errors
    }
  }
  return null;
}

export function safeDocumentElement(doc: Document): HTMLElement | null {
  try {
    const getter = protoGetter(Document, 'documentElement');
    const val = getter ? getter.call(doc) : doc.documentElement;
    return val instanceof HTMLElement ? val : null;
  } catch {
    return null;
  }
}

export function safeDocumentBody(doc: Document): HTMLElement | null {
  try {
    const getter =
      protoGetter(Document, 'body') ??
      protoGetter(typeof HTMLDocument !== 'undefined' ? HTMLDocument : undefined, 'body');
    const val = getter ? getter.call(doc) : doc.body;
    if (val instanceof HTMLElement) return val;
  } catch {
    // Fall back to documentElement child lookup
  }
  const docEl = safeDocumentElement(doc);
  if (docEl) {
    const children = safeChildren(docEl);
    for (let i = 0; i < children.length; i++) {
      const ch = children[i];
      if (ch instanceof HTMLElement) {
        const tag = safeTagName(ch);
        if (tag === 'BODY' || tag === 'FRAMESET') return ch;
      }
    }
  }
  return null;
}

export function hasActiveViewTransition(doc: Document): boolean {
  try {
    const getter = protoGetter(Document, 'activeViewTransition');
    const val = getter
      ? getter.call(doc)
      : (doc as Document & { activeViewTransition?: unknown }).activeViewTransition;
    if (val != null) return true;
  } catch {
    // Ignore DOM errors
  }
  try {
    const docEl = safeDocumentElement(doc);
    if (docEl && typeof docEl.getAnimations === 'function') {
      for (const anim of docEl.getAnimations({ subtree: false })) {
        const pseudo = (anim.effect as { pseudoElement?: string | null } | null)?.pseudoElement;
        if (typeof pseudo === 'string' && pseudo.startsWith('::view-transition')) return true;
      }
    }
  } catch {
    // Ignore DOM errors
  }
  return false;
}

function safeInputType(el: Element): string {
  if (el instanceof HTMLInputElement) {
    try {
      const val = GET_INPUT_TYPE ? GET_INPUT_TYPE.call(el) : el.type;
      if (typeof val === 'string') return val.toLowerCase();
    } catch {
      // Fall back to attribute
    }
  }
  return (safeGetAttribute(el, 'type') ?? 'text').toLowerCase();
}

function resolveHitTestFn<T extends (x: number, y: number) => unknown>(
  root: Document | ShadowRoot,
  method: 'elementsFromPoint' | 'elementFromPoint',
): { available: boolean; fn: T | null } {
  const proto = root instanceof Document ? Document.prototype : ShadowRoot.prototype;
  const protoFn = (proto as unknown as Record<string, unknown>)[method];
  const ownDesc = Object.getOwnPropertyDescriptor(root, method);
  if (ownDesc) {
    if (typeof ownDesc.value === 'function') {
      return { available: true, fn: (ownDesc.value as T).bind(root) as T };
    }
    if (ownDesc.value === undefined) return { available: false, fn: null };
    // Fail closed if the page shadowed a hit-test API with a non-callable value
    return { available: true, fn: null };
  }
  if (typeof protoFn === 'function') {
    return { available: true, fn: (protoFn as T).bind(root) as T };
  }
  return { available: false, fn: null };
}

function safeIsConnected(node: Node): boolean {
  try {
    const getter = protoGetter(typeof Node !== 'undefined' ? Node : undefined, 'isConnected');
    return Boolean(getter ? getter.call(node) : node.isConnected);
  } catch {
    return false;
  }
}

function isSameElement(a: Element, b: Element | null | undefined): boolean {
  return Boolean(b && (a === b || safeCompareDocumentPosition(b, a) === 0));
}

function isInsideFlatSubtree(el: Element, root: Element): boolean {
  const visited = new Set<Element>();
  let cur: Element | null = el;
  while (cur && !visited.has(cur)) {
    if (isSameElement(cur, root)) return true;
    visited.add(cur);
    cur = flatParentElement(cur);
  }
  return false;
}

// ---- Color, Filter & Simple Box Paint Helpers ----

function combineAlpha(existing: number, added: number): number {
  const a = Math.max(0, Math.min(1, existing));
  const b = Math.max(0, Math.min(1, added));
  return 1 - (1 - a) * (1 - b);
}

function parseOpacity(raw: string | undefined): number {
  if (!raw) return 1;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
}

export function getColorAlpha(color: string): number {
  const normalized = color.trim().toLowerCase();
  if (!normalized || normalized === 'transparent' || normalized === 'none') return 0;
  const slashMatch = normalized.match(/\/\s*([0-9.]+(?:e[+-]?[0-9]+)?)(%?)\s*\)$/);
  if (slashMatch) {
    const val = Number.parseFloat(slashMatch[1]!);
    const alpha = slashMatch[2] === '%' ? val / 100 : val;
    return Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
  }
  const commaMatch = normalized.match(
    /^(?:rgba|hsla)\([^,]+,[^,]+,[^,]+,\s*([0-9.]+(?:e[+-]?[0-9]+)?)(%?)\s*\)$/,
  );
  if (commaMatch) {
    const val = Number.parseFloat(commaMatch[1]!);
    const alpha = commaMatch[2] === '%' ? val / 100 : val;
    return Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
  }
  return 1;
}

function hasOpaqueBorderImage(style: CSSStyleDeclaration): boolean {
  const src = style.getPropertyValue('border-image-source').trim().toLowerCase();
  return Boolean(src && src !== 'none' && src !== 'initial' && src !== 'unset');
}

function isSafeElementFilter(rawFilter: string): boolean {
  const trimmed = rawFilter.trim().toLowerCase();
  if (!trimmed || trimmed === 'none') return true;
  // Strict linear-time allowlist (no nested quantifiers / ReDoS): only drop-shadow(...) is
  // permitted on an input or its flat-tree ancestors.
  return /^(?:\s*drop-shadow\([^()]*(?:\([^()]*\)[^()]*)*\))+\s*$/.test(trimmed);
}

function hasBackdropFilter(style: CSSStyleDeclaration): boolean {
  const s = style as CSSStyleDeclaration & { backdropFilter?: string; webkitBackdropFilter?: string };
  for (const val of [
    s.backdropFilter !== undefined ? s.backdropFilter : style.getPropertyValue('backdrop-filter'),
    s.webkitBackdropFilter !== undefined
      ? s.webkitBackdropFilter
      : style.getPropertyValue('-webkit-backdrop-filter'),
  ]) {
    if (val && val !== 'none' && val.trim().toLowerCase() !== 'none') return true;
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

function hasVisibleBorder(style: CSSStyleDeclaration, minWidthPx: number): boolean {
  for (const [w, s, c] of [
    [style.borderTopWidth, style.borderTopStyle, style.borderTopColor],
    [style.borderRightWidth, style.borderRightStyle, style.borderRightColor],
    [style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor],
    [style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor],
  ] as const) {
    if (
      (Number.parseFloat(w || '0') || 0) > minWidthPx &&
      s &&
      s !== 'none' &&
      s !== 'hidden' &&
      getColorAlpha(c || '') > 0
    ) {
      return true;
    }
  }
  return false;
}

function splitTopLevelCommas(raw: string, trackBrackets = false): string[] {
  const parts: string[] = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (trackBrackets && ch === '[') bracketDepth++;
    else if (trackBrackets && ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      const seg = raw.slice(start, i).trim();
      if (seg) parts.push(seg);
      start = i + 1;
    }
  }
  const tail = raw.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function getBackgroundImageAlpha(rawBgImage: string): number {
  const trimmed = rawBgImage.trim();
  if (!trimmed || trimmed.toLowerCase() === 'none') return 0;
  let alpha = 0;
  for (const layer of splitTopLevelCommas(trimmed)) {
    const lower = layer.toLowerCase();
    if (lower === 'none') continue;
    if (CSS_GRADIENT_ONLY_RE.test(lower)) {
      const colorMatches = layer.match(CSS_COLOR_FN_RE);
      if (colorMatches && colorMatches.length > 0) {
        let maxStopAlpha = 0;
        for (const c of colorMatches) {
          maxStopAlpha = Math.max(maxStopAlpha, getColorAlpha(c));
        }
        alpha = combineAlpha(alpha, maxStopAlpha);
        continue;
      }
    }
    return 1;
  }
  return alpha;
}

function parseCornerRadiusPair(raw: string | undefined, width: number, height: number): [number, number] {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed === '0' || trimmed === '0px') return [0, 0];
  const parts = trimmed.split(/\s+/);
  const parsePart = (tok: string | undefined, basis: number): number => {
    if (!tok) return 0;
    const v = Number.parseFloat(tok);
    if (!Number.isFinite(v) || v <= 0) return 0;
    return tok.endsWith('%') ? (v / 100) * basis : v;
  };
  return [
    Math.min(width / 2, parsePart(parts[0], width)),
    Math.min(height / 2, parsePart(parts[1] ?? parts[0], height)),
  ];
}

function isOutsideBorderRadius(
  style: CSSStyleDeclaration,
  rect: DOMRect,
  cx: number,
  cy: number,
): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  const corners: Array<[string, boolean, number, number]> = [];
  for (const [raw, test, xSign, ySign] of [
    [style.borderTopLeftRadius, true, 1, 1],
    [style.borderTopRightRadius, true, -1, 1],
    [style.borderBottomRightRadius, true, -1, -1],
    [style.borderBottomLeftRadius, true, 1, -1],
  ] as const) {
    if (!test) continue;
    const [rx, ry] = parseCornerRadiusPair(raw, rect.width, rect.height);
    if (rx <= 0 || ry <= 0) continue;
    const ccx = xSign > 0 ? rect.left + rx : rect.right - rx;
    const ccy = ySign > 0 ? rect.top + ry : rect.bottom - ry;
    const inQuad = (xSign > 0 ? cx < ccx : cx > ccx) && (ySign > 0 ? cy < ccy : cy > ccy);
    if (inQuad) corners.push([raw, true, (cx - ccx) / rx, (cy - ccy) / ry]);
  }
  return corners.some(([, , dx, dy]) => dx * dx + dy * dy > 1);
}

function getBorderAlphaAtPoint(
  style: CSSStyleDeclaration,
  rect: DOMRect,
  cx: number,
  cy: number,
): number {
  const side = (wRaw: string, sRaw: string, cRaw: string): [number, number] => {
    const s = (sRaw || '').trim().toLowerCase();
    const w = Number.parseFloat(wRaw || '0') || 0;
    if (!s || s === 'none' || s === 'hidden' || w <= 0) return [0, 0];
    return [w, getColorAlpha(cRaw || '')];
  };
  const [topW, topA] = side(style.borderTopWidth, style.borderTopStyle, style.borderTopColor);
  const [rightW, rightA] = side(style.borderRightWidth, style.borderRightStyle, style.borderRightColor);
  const [bottomW, bottomA] = side(style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor);
  const [leftW, leftA] = side(style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor);

  let alpha = 0;
  let onBand = false;
  if (topW > 0 && cy < rect.top + topW) { alpha = Math.max(alpha, topA); onBand = true; }
  if (bottomW > 0 && cy > rect.bottom - bottomW) { alpha = Math.max(alpha, bottomA); onBand = true; }
  if (leftW > 0 && cx < rect.left + leftW) { alpha = Math.max(alpha, leftA); onBand = true; }
  if (rightW > 0 && cx > rect.right - rightW) { alpha = Math.max(alpha, rightA); onBand = true; }

  if (alpha < 1 && hasOpaqueBorderImage(style)) {
    const slice = style.getPropertyValue('border-image-slice').trim().toLowerCase();
    if (onBand || /\bfill\b/.test(slice)) return 1;
  }
  return alpha;
}

function getOutlineAlphaAtPoint(
  style: CSSStyleDeclaration,
  rect: DOMRect,
  cx: number,
  cy: number,
): number {
  const oStyle = (style.outlineStyle || '').trim().toLowerCase();
  if (!oStyle || oStyle === 'none' || oStyle === 'hidden') return 0;
  const width = Number.parseFloat(style.outlineWidth || '0');
  if (!Number.isFinite(width) || width <= 0) return 0;
  const colorAlpha = getColorAlpha(style.outlineColor || '');
  if (colorAlpha <= 0) return 0;

  const rawOffset = Number.parseFloat(style.outlineOffset || '0');
  const offset = Number.isFinite(rawOffset) ? rawOffset : 0;
  const midX = rect.left + rect.width / 2;
  const midY = rect.top + rect.height / 2;
  const halfW = Math.max(0, rect.width / 2 + offset);
  const halfH = Math.max(0, rect.height / 2 + offset);

  if (
    cx < midX - halfW - width ||
    cx > midX + halfW + width ||
    cy < midY - halfH - width ||
    cy > midY + halfH + width
  ) {
    return 0;
  }

  // Always preserve the interior hole of an outline, including on rounded wrappers
  // (e.g. Tailwind v4 input groups): border-radius only curves outer corners while sample
  // points sit inside the input interior.
  if (
    halfW > 0 &&
    halfH > 0 &&
    cx > midX - halfW &&
    cx < midX + halfW &&
    cy > midY - halfH &&
    cy < midY + halfH
  ) {
    return 0;
  }
  return colorAlpha;
}

interface ParsedBoxShadowLayer {
  inset: boolean;
  offsetX: number;
  offsetY: number;
  blur: number;
  spread: number;
  alpha: number;
}

const boxShadowCache = new Map<string, ParsedBoxShadowLayer[]>();

function parseBoxShadowLayers(raw: string): ParsedBoxShadowLayer[] {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'none') return [];
  const cached = boxShadowCache.get(trimmed);
  if (cached) return cached;

  const layers: ParsedBoxShadowLayer[] = [];
  for (const layer of splitTopLevelCommas(trimmed)) {
    const inset = /\binset\b/i.test(layer);
    let alpha = 1;
    let stripped = layer.replace(/\binset\b/gi, ' ');
    const colorFnMatch = stripped.match(CSS_COLOR_FN_RE);
    if (colorFnMatch) {
      alpha = getColorAlpha(colorFnMatch[0]!);
      stripped = stripped.replace(CSS_COLOR_FN_RE, ' ');
    } else if (/\btransparent\b/i.test(stripped)) {
      alpha = 0;
    }
    if (alpha <= 0) continue;

    const lengths: number[] = [];
    for (const tok of stripped.trim().split(/\s+/)) {
      if (/^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?(?:px)?$/i.test(tok)) {
        const val = Number.parseFloat(tok);
        if (Number.isFinite(val)) lengths.push(val);
      }
    }
    if (lengths.length < 2) continue;

    layers.push({
      inset,
      offsetX: lengths[0]!,
      offsetY: lengths[1]!,
      blur: Math.max(0, lengths[2] ?? 0),
      spread: lengths[3] ?? 0,
      alpha,
    });
  }

  if (boxShadowCache.size > 512) boxShadowCache.clear();
  boxShadowCache.set(trimmed, layers);
  return layers;
}

function normalCdf(x: number): number {
  // Abramowitz & Stegun 7.1.26 rational approximation (max error < 1.5e-7).
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  const erf = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

function gaussianRectCoverage(
  left: number,
  right: number,
  top: number,
  bottom: number,
  cx: number,
  cy: number,
  blur: number,
): number {
  if (left >= right || top >= bottom) return 0;
  if (blur <= 0) {
    return cx >= left && cx <= right && cy >= top && cy <= bottom ? 1 : 0;
  }
  const sigma = blur / 2;
  const xCov = normalCdf((cx - left) / sigma) - normalCdf((cx - right) / sigma);
  const yCov = normalCdf((cy - top) / sigma) - normalCdf((cy - bottom) / sigma);
  return Math.max(0, Math.min(1, xCov * yCov));
}

function getBoxShadowAlphaAtPoint(
  style: CSSStyleDeclaration,
  rect: DOMRect,
  cx: number,
  cy: number,
  insideBox: boolean,
): number {
  const raw = style.boxShadow;
  if (!raw || raw === 'none') return 0;
  const layers = parseBoxShadowLayers(raw);
  if (layers.length === 0) return 0;

  let alpha = 0;
  for (const layer of layers) {
    let layerAlpha = 0;
    if (layer.inset) {
      if (!insideBox) continue;
      // Unshadowed interior hole rectangle inside the box.
      const holeLeft = rect.left + layer.offsetX + layer.spread;
      const holeRight = rect.right + layer.offsetX - layer.spread;
      const holeTop = rect.top + layer.offsetY + layer.spread;
      const holeBottom = rect.bottom + layer.offsetY - layer.spread;
      const holeCov = gaussianRectCoverage(holeLeft, holeRight, holeTop, holeBottom, cx, cy, layer.blur);
      layerAlpha = layer.alpha * (1 - holeCov);
    } else {
      // Outset shadows are clipped out of the element's own border box.
      if (insideBox) continue;
      const sLeft = rect.left + layer.offsetX - layer.spread;
      const sRight = rect.right + layer.offsetX + layer.spread;
      const sTop = rect.top + layer.offsetY - layer.spread;
      const sBottom = rect.bottom + layer.offsetY + layer.spread;
      const maxDist = Math.max(sLeft - cx, cx - sRight, sTop - cy, cy - sBottom);
      if (sLeft >= sRight || sTop >= sBottom || maxDist > 2.5 * Math.max(0, layer.blur)) {
        continue;
      }
      layerAlpha = layer.alpha * gaussianRectCoverage(sLeft, sRight, sTop, sBottom, cx, cy, layer.blur);
    }
    if (layerAlpha > 0) {
      alpha = combineAlpha(alpha, layerAlpha);
      if (alpha >= 1) return 1;
    }
  }
  return alpha;
}

function getSvgShapePaintAlphaAtPoint(
  el: Element,
  style: CSSStyleDeclaration,
  rect: DOMRect,
  tag: string,
  cx: number,
  cy: number,
): number {
  const insideRect =
    rect.width > 0 && rect.height > 0 &&
    cx >= rect.left && cx <= rect.right && cy >= rect.top && cy <= rect.bottom;
  if (tag === 'IMAGE' || tag === 'USE') return insideRect ? 1 : 0;

  let alpha = 0;
  if (insideRect) {
    const rawFill = (style.fill || safeGetAttribute(el, 'fill') || '').trim().toLowerCase();
    const fill = rawFill || (tag === 'LINE' || tag === 'POLYLINE' ? 'none' : 'rgb(0, 0, 0)');
    if (fill !== 'none' && fill !== 'transparent') {
      const fillAlpha = fill.startsWith('url(') ? 1 : getColorAlpha(fill);
      const fillOp = parseOpacity(style.fillOpacity || safeGetAttribute(el, 'fill-opacity') || undefined);
      alpha = Math.max(alpha, fillAlpha * fillOp);
    }
  }

  const stroke = (style.stroke || safeGetAttribute(el, 'stroke') || '').trim().toLowerCase();
  if (stroke && stroke !== 'none' && stroke !== 'transparent') {
    const sw = Number.parseFloat(style.strokeWidth || safeGetAttribute(el, 'stroke-width') || '1');
    if (Number.isFinite(sw) && sw > 0) {
      const pad = sw / 2;
      if (cx >= rect.left - pad && cx <= rect.right + pad && cy >= rect.top - pad && cy <= rect.bottom + pad) {
        const strokeAlpha = stroke.startsWith('url(') ? 1 : getColorAlpha(stroke);
        const strokeOp = parseOpacity(
          style.strokeOpacity || safeGetAttribute(el, 'stroke-opacity') || undefined,
        );
        alpha = Math.max(alpha, strokeAlpha * strokeOp);
      }
    }
  }
  return alpha;
}

function getBoxPaintAlphaAtPoint(
  style: CSSStyleDeclaration,
  rect: DOMRect,
  cx: number,
  cy: number,
  el?: Element,
  tag?: string,
): number {
  let alpha = 0;
  const insideBox =
    rect.width > 0 &&
    rect.height > 0 &&
    cx >= rect.left &&
    cx <= rect.right &&
    cy >= rect.top &&
    cy <= rect.bottom &&
    !isOutsideBorderRadius(style, rect, cx, cy);

  if (insideBox) {
    alpha = combineAlpha(alpha, getColorAlpha(style.backgroundColor || ''));
    if (alpha < 1) alpha = combineAlpha(alpha, getBackgroundImageAlpha(style.backgroundImage || ''));
    if (alpha < 1 && hasBackdropFilter(style)) alpha = 1;
    if (alpha < 1) alpha = combineAlpha(alpha, getBorderAlphaAtPoint(style, rect, cx, cy));
    if (alpha < 1) {
      if (
        (tag && REPLACED_CONTENT_TAGS.has(tag)) ||
        (tag === 'AUDIO' && el && safeHasAttribute(el, 'controls')) ||
        CSS_IMAGE_VALUE_RE.test(style.content || '')
      ) {
        alpha = 1;
      }
    }
  }

  if (alpha < 1 && el && tag && SVG_SHAPE_TAGS.has(tag)) {
    alpha = combineAlpha(alpha, getSvgShapePaintAlphaAtPoint(el, style, rect, tag, cx, cy));
  }
  if (alpha < 1) alpha = combineAlpha(alpha, getOutlineAlphaAtPoint(style, rect, cx, cy));
  if (alpha < 1) alpha = combineAlpha(alpha, getBoxShadowAlphaAtPoint(style, rect, cx, cy, insideBox));
  return alpha;
}

// ---- Stylesheet Candidate Discovery & Simple Pseudo Geometry ----

interface RootStylesheetCandidates {
  beforeHosts: Set<Element>;
  afterHosts: Set<Element>;
  outsetHosts: Set<Element>;
  fallbackScan: boolean;
}

const MAX_NESTED_SELECTORS = 64;

function isZeroScaleTransform(style: CSSStyleDeclaration): boolean {
  const scaleProp = style.getPropertyValue('scale').trim().toLowerCase();
  if (scaleProp && scaleProp !== 'none') {
    for (const tok of scaleProp.split(/\s+/).slice(0, 2)) {
      const val = Number.parseFloat(tok);
      if (Number.isFinite(val) && val === 0) return true;
    }
  }
  const t = (style.transform || '').trim();
  if (!t || t.toLowerCase() === 'none') return false;
  if (typeof DOMMatrixReadOnly === 'function') {
    try {
      const m = new DOMMatrixReadOnly(t);
      const xZero = m.m11 === 0 && m.m12 === 0 && m.m13 === 0 && m.m14 === 0;
      const yZero = m.m21 === 0 && m.m22 === 0 && m.m23 === 0 && m.m24 === 0;
      return xZero || yZero;
    } catch {
      return false;
    }
  }
  return false;
}

function resolveNestedSelector(parentSel: string, childSel: string): string | null {
  if (!parentSel) return childSel;
  const parentParts = splitTopLevelCommas(parentSel, true);
  const childParts = splitTopLevelCommas(childSel, true);
  if (parentParts.length * childParts.length > MAX_NESTED_SELECTORS) return null;
  const combined: string[] = [];
  for (const p of parentParts) {
    for (const c of childParts) {
      combined.push(c.includes('&') ? c.replace(/&/g, () => p) : `${p} ${c}`);
    }
  }
  return combined.join(', ');
}

function collectStylesheetCandidates(root: Document | ShadowRoot): RootStylesheetCandidates {
  const beforeHosts = new Set<Element>();
  const afterHosts = new Set<Element>();
  const outsetHosts = new Set<Element>();
  let fallbackScan = false;

  const sheets: CSSStyleSheet[] = [];
  const pushSheetList = (getter: Getter | undefined, fallback: unknown) => {
    try {
      const list = (getter ? getter.call(root) : fallback) as ArrayLike<CSSStyleSheet> | null | undefined;
      if (list) {
        for (let i = 0; i < list.length; i++) {
          const s = list[i];
          if (s) sheets.push(s);
        }
      }
    } catch {
      fallbackScan = true;
    }
  };
  if (root instanceof Document) {
    pushSheetList(GET_DOC_STYLESHEETS, root.styleSheets);
    pushSheetList(GET_DOC_ADOPTED_STYLESHEETS, root.adoptedStyleSheets);
  } else {
    pushSheetList(GET_SHADOW_STYLESHEETS, root.styleSheets);
    pushSheetList(GET_SHADOW_ADOPTED_STYLESHEETS, root.adoptedStyleSheets);
  }

  const visitedSheets = new Set<CSSStyleSheet>();

  const walkRules = (rules: CSSRuleList, parentSel = ''): void => {
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (!rule) continue;
      if ('styleSheet' in rule) {
        try {
          const imported = (rule as CSSImportRule).styleSheet;
          if (imported && !visitedSheets.has(imported)) {
            visitedSheets.add(imported);
            walkRules(imported.cssRules, '');
          }
        } catch {
          fallbackScan = true;
        }
      } else if ('selectorText' in rule && 'style' in rule) {
        const styleRule = rule as CSSStyleRule;
        const effectiveSel = resolveNestedSelector(parentSel, styleRule.selectorText || '');
        if (effectiveSel === null) {
          fallbackScan = true;
          continue;
        }
        const styleDecl = styleRule.style;

        if (/:(?:before|after)\b/i.test(effectiveSel)) {
          const contentVal = styleDecl?.getPropertyValue?.('content')?.trim().toLowerCase() ?? '';
          if (contentVal !== 'none' && contentVal !== 'normal') {
            for (const rawSel of splitTopLevelCommas(effectiveSel, true)) {
              const m = rawSel.match(/^(.*?)::?(before|after)$/i);
              if (!m) {
                if (/:(?:before|after)\b/i.test(rawSel)) fallbackScan = true;
                continue;
              }
              const rawPrefix = m[1] || '';
              const trimmedPrefix = rawPrefix.trim();
              const hostSel = !trimmedPrefix
                ? '*'
                : /[\s>+~]$/.test(rawPrefix)
                  ? `${trimmedPrefix} *`
                  : trimmedPrefix;
              const bucket = m[2]!.toLowerCase() === 'before' ? beforeHosts : afterHosts;
              try {
                for (const el of safeQuerySelectorAll(root, hostSel)) bucket.add(el);
              } catch {
                fallbackScan = true;
              }
            }
          }
        }

        const bs = styleDecl?.getPropertyValue?.('box-shadow')?.trim().toLowerCase() ?? '';
        const os = styleDecl?.getPropertyValue?.('outline-style')?.trim().toLowerCase() ?? '';
        const ow = styleDecl?.getPropertyValue?.('outline-width')?.trim().toLowerCase() ?? '';
        const ol = styleDecl?.getPropertyValue?.('outline')?.trim().toLowerCase() ?? '';
        const outlineHasVar = ol.includes('var(');
        const outlineTokens = outlineHasVar ? [] : ol.split(/\s+/).filter(Boolean);
        const outlineHasNoneToken =
          !outlineHasVar && outlineTokens.some((t) => t === 'none' || t === 'hidden');
        const outlineDisabled = os === 'none' || os === 'hidden' || outlineHasNoneToken;
        const hasOutlineShorthand =
          Boolean(ol) &&
          (outlineHasVar ||
            (ol !== 'none' &&
              ol !== 'initial' &&
              ol !== 'unset' &&
              ol !== '0' &&
              ol !== '0px' &&
              !outlineHasNoneToken));
        const hasOutsetPaint =
          (Boolean(bs) && bs !== 'none' && bs !== 'initial' && bs !== 'unset') ||
          (Boolean(os) && os !== 'none' && os !== 'hidden' && os !== 'initial' && os !== 'unset') ||
          (!outlineDisabled && Boolean(ow) && ow !== '0px' && ow !== '0') ||
          hasOutlineShorthand;
        if (hasOutsetPaint && effectiveSel) {
          for (const rawSel of splitTopLevelCommas(effectiveSel, true)) {
            if (/::/.test(rawSel) || /:(?:before|after)\b/i.test(rawSel)) continue;
            try {
              for (const el of safeQuerySelectorAll(root, rawSel)) outsetHosts.add(el);
            } catch {
              fallbackScan = true;
            }
          }
        }

        if ('cssRules' in styleRule) {
          try {
            const nested = (styleRule as unknown as { cssRules?: CSSRuleList }).cssRules;
            if (nested && nested.length > 0) walkRules(nested, effectiveSel);
          } catch {
            fallbackScan = true;
          }
        }
      } else if ('cssRules' in rule) {
        try {
          walkRules((rule as CSSGroupingRule).cssRules, parentSel);
        } catch {
          fallbackScan = true;
        }
      }
    }
  };

  for (const sheet of sheets) {
    if (visitedSheets.has(sheet)) continue;
    visitedSheets.add(sheet);
    try {
      walkRules(sheet.cssRules);
    } catch {
      fallbackScan = true;
    }
  }
  return { beforeHosts, afterHosts, outsetHosts, fallbackScan };
}

function createsFixedContainingBlock(style: CSSStyleDeclaration): boolean {
  if (style.transform && style.transform !== 'none') return true;
  if (style.filter && style.filter !== 'none') return true;
  if (hasBackdropFilter(style)) return true;
  for (const prop of ['translate', 'rotate', 'scale', 'perspective']) {
    const val = style.getPropertyValue(prop).trim().toLowerCase();
    if (val && val !== 'none') return true;
  }
  const contain = style.getPropertyValue('contain').trim().toLowerCase();
  if (contain && contain.split(/\s+/).some((t) => t === 'paint' || t === 'layout' || t === 'strict' || t === 'content')) {
    return true;
  }
  const willChange = style.getPropertyValue('will-change').trim().toLowerCase();
  return Boolean(
    willChange &&
      willChange
        .split(/[\s,]+/)
        .some((t) => t === 'transform' || t === 'filter' || t === 'perspective' || t === 'backdrop-filter'),
  );
}

function parseResolvedPx(raw: string | undefined, basis: number): number | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === 'auto') return null;
  const val = Number.parseFloat(trimmed);
  if (!Number.isFinite(val)) return null;
  if (trimmed.endsWith('%')) return (val / 100) * basis;
  if (trimmed.endsWith('vw')) return (val / 100) * window.innerWidth;
  if (trimmed.endsWith('vh')) return (val / 100) * window.innerHeight;
  return val;
}

function computeSimplePseudoRect(
  host: Element,
  hostStyle: CSSStyleDeclaration,
  hostRect: DOMRect,
  ps: CSSStyleDeclaration,
): DOMRect {
  const pos = (ps.position || 'static').trim().toLowerCase();
  if (pos !== 'fixed' && pos !== 'absolute') {
    const leftOff = pos === 'relative' ? (parseResolvedPx(ps.left, hostRect.width) ?? 0) : 0;
    const topOff = pos === 'relative' ? (parseResolvedPx(ps.top, hostRect.height) ?? 0) : 0;
    const w = parseResolvedPx(ps.width, hostRect.width) ?? hostRect.width;
    const h = parseResolvedPx(ps.height, hostRect.height) ?? hostRect.height;
    return new DOMRect(hostRect.left + leftOff, hostRect.top + topOff, Math.max(0, w), Math.max(0, h));
  }

  let cbRect = new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  const visited = new Set<Element>();
  let cur: Element | null = host;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const cs = cur === host ? hostStyle : window.getComputedStyle(cur);
    const matchesCb =
      pos === 'fixed'
        ? createsFixedContainingBlock(cs)
        : Boolean((cs.position && cs.position !== 'static') || createsFixedContainingBlock(cs));
    if (matchesCb) {
      cbRect = cur === host ? hostRect : safeBoundingClientRect(cur);
      break;
    }
    cur = flatParentElement(cur);
  }

  const resolveAxis = (
    startRaw: string,
    endRaw: string,
    sizeRaw: string,
    cbStart: number,
    cbEnd: number,
    cbSize: number,
    hostStart: number,
    hostSize: number,
  ): [number, number] => {
    const startPx = parseResolvedPx(startRaw, cbSize);
    const endPx = parseResolvedPx(endRaw, cbSize);
    const sizePx = parseResolvedPx(sizeRaw, cbSize);
    if (startPx !== null && endPx !== null && sizePx === null) {
      return [cbStart + startPx, Math.max(0, cbSize - startPx - endPx)];
    }
    if (startPx !== null) return [cbStart + startPx, Math.max(0, sizePx ?? cbSize - startPx)];
    if (endPx !== null) {
      const s = Math.max(0, sizePx ?? cbSize - endPx);
      return [cbEnd - endPx - s, s];
    }
    return [hostStart, Math.max(0, sizePx ?? hostSize)];
  };

  const [left, width] = resolveAxis(
    ps.left, ps.right, ps.width, cbRect.left, cbRect.right, cbRect.width, hostRect.left, hostRect.width,
  );
  const [top, height] = resolveAxis(
    ps.top, ps.bottom, ps.height, cbRect.top, cbRect.bottom, cbRect.height, hostRect.top, hostRect.height,
  );
  return new DOMRect(left, top, width, height);
}

// ---- Visibility, Subtree Opacity, Clipping & Stacking Order ----

function clipsOverflowAxes(style: CSSStyleDeclaration): { x: boolean; y: boolean } {
  const clipsVal = (v: string): boolean => v === 'hidden' || v === 'clip' || v === 'auto' || v === 'scroll';
  const contain = style.getPropertyValue('contain').trim().toLowerCase();
  const clipsPaint =
    Boolean(contain) &&
    contain.split(/\s+/).some((t) => t === 'paint' || t === 'strict' || t === 'content');
  return {
    x: clipsVal(style.overflow) || clipsVal(style.overflowX) || clipsPaint,
    y: clipsVal(style.overflow) || clipsVal(style.overflowY) || clipsPaint,
  };
}

function isContentsSuppressedInTree(el: Element | null, cache?: Map<Element, boolean>): boolean {
  if (!el) return false;
  const cached = cache?.get(el);
  if (cached !== undefined) return cached;

  let suppressed = false;
  const visited = new Set<Element>();
  let cur: Element | null = el;
  while (cur && !visited.has(cur)) {
    const curCached = cache?.get(cur);
    if (curCached !== undefined) {
      suppressed = curCached;
      break;
    }
    visited.add(cur);
    const style = window.getComputedStyle(cur);
    if (
      style.display === 'none' ||
      style.getPropertyValue('content-visibility').trim().toLowerCase() === 'hidden'
    ) {
      suppressed = true;
      break;
    }
    cur = flatParentElement(cur);
  }
  cache?.set(el, suppressed);
  return suppressed;
}

function isDisplayedInTree(el: Element | null, cache?: Map<Element, boolean>): boolean {
  if (!el) return true;
  if (window.getComputedStyle(el).display === 'none') return false;
  return !isContentsSuppressedInTree(flatParentElement(el), cache);
}

function getEffectiveSubtreeOpacity(
  el: Element,
  cache?: Map<Element, number>,
  isSelfInTopLayer?: (node: Element) => boolean,
  suppressedCache?: Map<Element, boolean>,
): number {
  const cached = cache?.get(el);
  if (cached !== undefined) return cached;

  let effectiveOpacity = 1;
  let selfCvHidden = false;
  const visited = new Set<Element>();
  let cur: Element | null = el;
  while (cur && !visited.has(cur)) {
    const isSelf = cur === el;
    if (!isSelf) {
      const curCached = cache?.get(cur);
      if (curCached !== undefined) {
        effectiveOpacity *= curCached;
        break;
      }
    }
    visited.add(cur);
    const style = window.getComputedStyle(cur);
    if (style.display === 'none') {
      effectiveOpacity = 0;
      break;
    }
    if (style.getPropertyValue('content-visibility').trim().toLowerCase() === 'hidden') {
      if (isSelf) {
        selfCvHidden = true;
      } else {
        effectiveOpacity = 0;
        break;
      }
    }
    if (style.display !== 'contents' && style.opacity !== '') {
      effectiveOpacity *= parseOpacity(style.opacity);
    }
    if (effectiveOpacity <= 0) {
      effectiveOpacity = 0;
      break;
    }
    if (isSelfInTopLayer && isSelfInTopLayer(cur)) {
      if (isContentsSuppressedInTree(flatParentElement(cur), suppressedCache)) {
        effectiveOpacity = 0;
      }
      break;
    }
    cur = flatParentElement(cur);
  }
  if (!selfCvHidden) cache?.set(el, effectiveOpacity);
  return effectiveOpacity;
}

function hasTransformOrZoom(style: CSSStyleDeclaration): boolean {
  const transform = (style.transform || '').trim().toLowerCase();
  if (transform && transform !== 'none') return true;
  for (const prop of ['rotate', 'scale', 'translate', 'perspective']) {
    const val = (style.getPropertyValue?.(prop) || '').trim().toLowerCase();
    if (val && val !== 'none') return true;
  }
  const zoom = (style.getPropertyValue?.('zoom') || '').trim().toLowerCase();
  if (zoom && zoom !== '1' && zoom !== 'normal' && zoom !== '100%') return true;
  return false;
}

function hasAnyTransformOrZoom(start: Element, startStyle: CSSStyleDeclaration): boolean {
  const visited = new Set<Element>();
  let cur: Element | null = start;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const cs = cur === start ? startStyle : window.getComputedStyle(cur);
    if (hasTransformOrZoom(cs)) return true;
    cur = flatParentElement(cur);
  }
  return false;
}

function isZeroPercentOrLength(raw: string | undefined): boolean {
  if (!raw) return false;
  return /^0+(?:\.0+)?(?:px|%|vw|vh)?$/.test(raw.trim().toLowerCase());
}

function parsePercentValue(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = raw.trim().toLowerCase().match(/^([+-]?(?:\d+\.?\d*|\.\d+))%$/);
  if (!m) return null;
  const val = Number.parseFloat(m[1]!);
  return Number.isFinite(val) ? val : null;
}

function isTransformInvariantZeroAreaClipPath(fn: string, body: string): boolean {
  if (fn === 'circle') {
    const radiusPart = body.split(/\s+at\s+/)[0]?.trim() ?? '';
    return isZeroPercentOrLength(radiusPart);
  }
  if (fn === 'ellipse') {
    const radiiPart = body.split(/\s+at\s+/)[0]?.trim() ?? '';
    const parts = radiiPart.split(/\s+/).filter(Boolean);
    if (parts.length < 1 || parts.length > 2) return false;
    return isZeroPercentOrLength(parts[0]) || (parts.length === 2 && isZeroPercentOrLength(parts[1]));
  }
  if (fn === 'inset') {
    const dims = body.replace(/\s+round\s+.*$/, '').trim();
    const parts = dims.split(/\s+/).filter(Boolean);
    if (parts.length < 1 || parts.length > 4) return false;
    const top = parsePercentValue(parts[0]);
    const right = parsePercentValue(parts[1] ?? parts[0]);
    const bottom = parsePercentValue(parts[2] ?? parts[0]);
    const left = parsePercentValue(parts[3] ?? parts[1] ?? parts[0]);
    return (
      (top !== null && bottom !== null && top + bottom >= 100) ||
      (left !== null && right !== null && left + right >= 100)
    );
  }
  if (fn === 'xywh') {
    const dims = body.replace(/\s+round\s+.*$/, '').trim();
    const parts = dims.split(/\s+/).filter(Boolean);
    return parts.length === 4 && (isZeroPercentOrLength(parts[2]) || isZeroPercentOrLength(parts[3]));
  }
  return false;
}

function parseClipLength(raw: string | undefined, basis: number): number | null {
  if (!raw) return null;
  const token = raw.trim().toLowerCase();
  if (token === '0') return 0;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:px|%|vw|vh)$/.test(token)) return null;
  return parseResolvedPx(token, basis);
}

/**
 * Conservatively checks whether `(cx, cy)` lies outside a CSS `clip-path` basic shape.
 * Returns `false` for unrecognized syntax, non-`border-box` geometry boxes, or non-invariant
 * shapes under CSS transforms/zoom so unclipped overlays are never falsely ignored.
 */
function isPointClippedByClipPath(
  el: Element,
  elStyle: CSSStyleDeclaration,
  cx: number,
  cy: number,
): boolean {
  const rawClipPath = elStyle.clipPath;
  if (!rawClipPath) return false;
  let cp = rawClipPath.trim().toLowerCase();
  if (!cp || cp === 'none') return false;
  cp = cp.replace(/^border-box\s+/, '').replace(/\s+border-box$/, '');
  const match = cp.match(/^([a-z]+)\((.*)\)$/);
  if (!match) return false;
  const fn = match[1]!;
  const body = match[2]!.trim();

  if (hasAnyTransformOrZoom(el, elStyle)) {
    return isTransformInvariantZeroAreaClipPath(fn, body);
  }

  const rect = safeBoundingClientRect(el);

  if (fn === 'inset') {
    const dims = body.replace(/\s+round\s+.*$/, '').trim();
    const parts = dims.split(/\s+/).filter(Boolean);
    if (parts.length < 1 || parts.length > 4) return false;
    const topRaw = parts[0]!;
    const rightRaw = parts[1] ?? topRaw;
    const bottomRaw = parts[2] ?? topRaw;
    const leftRaw = parts[3] ?? rightRaw;
    const top = parseClipLength(topRaw, rect.height);
    const right = parseClipLength(rightRaw, rect.width);
    const bottom = parseClipLength(bottomRaw, rect.height);
    const left = parseClipLength(leftRaw, rect.width);
    if (top === null || right === null || bottom === null || left === null) return false;
    const minX = rect.left + left;
    const maxX = rect.right - right;
    const minY = rect.top + top;
    const maxY = rect.bottom - bottom;
    return minX >= maxX || minY >= maxY || cx < minX || cx > maxX || cy < minY || cy > maxY;
  }

  if (fn === 'rect') {
    const dims = body.replace(/\s+round\s+.*$/, '').trim();
    const parts = dims.split(/[\s,]+/).filter(Boolean);
    if (parts.length !== 4) return false;
    const top = parts[0] === 'auto' ? 0 : parseClipLength(parts[0], rect.height);
    const right = parts[1] === 'auto' ? rect.width : parseClipLength(parts[1], rect.width);
    const bottom = parts[2] === 'auto' ? rect.height : parseClipLength(parts[2], rect.height);
    const left = parts[3] === 'auto' ? 0 : parseClipLength(parts[3], rect.width);
    if (top === null || right === null || bottom === null || left === null) return false;
    return (
      right <= left ||
      bottom <= top ||
      cx < rect.left + left ||
      cx > rect.left + right ||
      cy < rect.top + top ||
      cy > rect.top + bottom
    );
  }

  if (fn === 'xywh') {
    const dims = body.replace(/\s+round\s+.*$/, '').trim();
    const parts = dims.split(/\s+/).filter(Boolean);
    if (parts.length !== 4) return false;
    const x = parseClipLength(parts[0], rect.width);
    const y = parseClipLength(parts[1], rect.height);
    const w = parseClipLength(parts[2], rect.width);
    const h = parseClipLength(parts[3], rect.height);
    if (x === null || y === null || w === null || h === null) return false;
    return (
      w <= 0 ||
      h <= 0 ||
      cx < rect.left + x ||
      cx > rect.left + x + w ||
      cy < rect.top + y ||
      cy > rect.top + y + h
    );
  }

  if (fn === 'circle') {
    const radiusPart = body.split(/\s+at\s+/)[0]?.trim() ?? '';
    const r = parseClipLength(radiusPart, Math.hypot(rect.width, rect.height) / Math.SQRT2);
    return r !== null && r <= 0;
  }

  if (fn === 'ellipse') {
    const radiiPart = body.split(/\s+at\s+/)[0]?.trim() ?? '';
    const parts = radiiPart.split(/\s+/).filter(Boolean);
    if (parts.length < 1 || parts.length > 2) return false;
    const rx = parseClipLength(parts[0], rect.width);
    const ry = parts.length === 2 ? parseClipLength(parts[1], rect.height) : rx;
    return (rx !== null && rx <= 0) || (ry !== null && ry <= 0);
  }

  if (fn === 'polygon') {
    const withoutRule = body.replace(/^(?:nonzero|evenodd)\s*,\s*/, '');
    const rawPts = withoutRule.split(',').map((s) => s.trim()).filter(Boolean);
    if (rawPts.length === 0) return false;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of rawPts) {
      const coords = pt.split(/\s+/).filter(Boolean);
      if (coords.length !== 2) return false;
      const vx = parseClipLength(coords[0], rect.width);
      const vy = parseClipLength(coords[1], rect.height);
      if (vx === null || vy === null) return false;
      const px = rect.left + vx;
      const py = rect.top + vy;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    return rawPts.length < 3 || minX >= maxX || minY >= maxY || cx < minX || cx > maxX || cy < minY || cy > maxY;
  }

  return false;
}

function isClippedAwayFromPoint(
  el: Element,
  elStyle: CSSStyleDeclaration,
  cx: number,
  cy: number,
  docEl: HTMLElement | null,
  docBody: HTMLElement | null,
  isSelfInTopLayer: (node: Element) => boolean,
  isPseudo = false,
  hostStyle?: CSSStyleDeclaration,
): boolean {
  if (!isPseudo && isSelfInTopLayer(el)) return false;

  if (
    !isPseudo &&
    el !== docEl &&
    el !== docBody &&
    elStyle.display !== 'contents' &&
    isPointClippedByClipPath(el, elStyle, cx, cy)
  ) {
    return true;
  }

  let waitingForFixedCB = elStyle.position === 'fixed';
  let waitingForAbsCB = elStyle.position === 'absolute';
  const visited = new Set<Element>();
  if (!isPseudo) visited.add(el);
  let cur: Element | null = isPseudo ? el : flatParentElement(el);

  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const curStyle = isPseudo && cur === el && hostStyle ? hostStyle : window.getComputedStyle(cur);

    if (curStyle.display === 'contents') {
      if (isSelfInTopLayer(cur)) return false;
      cur = flatParentElement(cur);
      continue;
    }
    if (
      cur !== docEl &&
      cur !== docBody &&
      isPointClippedByClipPath(cur, curStyle, cx, cy)
    ) {
      return true;
    }
    if (waitingForFixedCB) {
      if (createsFixedContainingBlock(curStyle)) {
        waitingForFixedCB = false;
      } else {
        if (isSelfInTopLayer(cur)) return false;
        cur = flatParentElement(cur);
        continue;
      }
    } else if (waitingForAbsCB) {
      if ((curStyle.position && curStyle.position !== 'static') || createsFixedContainingBlock(curStyle)) {
        waitingForAbsCB = false;
      } else {
        if (isSelfInTopLayer(cur)) return false;
        cur = flatParentElement(cur);
        continue;
      }
    }

    const curDisplay = (curStyle.display || '').trim().toLowerCase();
    if (cur !== docEl && cur !== docBody && CLIPPING_DISPLAYS.has(curDisplay)) {
      const clips = clipsOverflowAxes(curStyle);
      if (clips.x || clips.y) {
        const aRect = safeBoundingClientRect(cur);
        const explicitZero =
          curStyle.width === '0px' || curStyle.height === '0px' ||
          curStyle.maxWidth === '0px' || curStyle.maxHeight === '0px';
        if (aRect.width > 0 || aRect.height > 0 || explicitZero) {
          if (clips.x && (cx < aRect.left || cx > aRect.right)) return true;
          if (clips.y && (cy < aRect.top || cy > aRect.bottom)) return true;
        }
      }
    }

    if (isSelfInTopLayer(cur)) return false;
    if (curStyle.position === 'fixed') waitingForFixedCB = true;
    else if (curStyle.position === 'absolute') waitingForAbsCB = true;
    cur = flatParentElement(cur);
  }
  return false;
}

function flatAncestorChain(el: Element): Element[] {
  const chain: Element[] = [];
  const visited = new Set<Element>();
  let cur: Element | null = el;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    chain.push(cur);
    cur = flatParentElement(cur);
  }
  chain.reverse();
  return chain;
}

function isCoverFollowingInTree(target: Element, cover: Element): boolean {
  const tChain = flatAncestorChain(target);
  const cChain = flatAncestorChain(cover);
  let i = 0;
  const maxLen = Math.min(tChain.length, cChain.length);
  while (i < maxLen && isSameElement(tChain[i]!, cChain[i]!)) i++;
  if (i >= tChain.length) return true;
  if (i >= cChain.length) return false;
  const tChild = tChain[i]!;
  const cChild = cChain[i]!;
  if (safeGetRootNode(tChild) === safeGetRootNode(cChild)) {
    return Boolean(safeCompareDocumentPosition(tChild, cChild) & Node.DOCUMENT_POSITION_FOLLOWING);
  }
  return true;
}

function establishesStackingContext(
  el: Element,
  style: CSSStyleDeclaration,
  isPseudo = false,
): boolean {
  if (!isPseudo && el === safeDocumentElement(safeOwnerDocument(el))) return true;
  const pos = style.position;
  if (pos === 'fixed' || pos === 'sticky') return true;
  if (Number.isFinite(Number.parseInt(style.zIndex, 10))) {
    if (pos === 'relative' || pos === 'absolute') return true;
    const parent = isPseudo ? el : flatParentElement(el);
    if (parent) {
      const pDisp = (window.getComputedStyle(parent).display || '').trim().toLowerCase();
      if (pDisp.includes('flex') || pDisp.includes('grid')) return true;
    }
  }
  if (style.opacity !== '' && parseOpacity(style.opacity) < 1) return true;
  if (style.transform && style.transform !== 'none') return true;
  for (const prop of ['translate', 'rotate', 'scale', 'perspective', 'clip-path', 'offset-path']) {
    const val = style.getPropertyValue(prop).trim().toLowerCase();
    if (val && val !== 'none') return true;
  }
  if (style.filter && style.filter !== 'none') return true;
  if (hasBackdropFilter(style) || hasMaskProperty(style)) return true;
  if (style.mixBlendMode && style.mixBlendMode !== 'normal') return true;
  if (style.getPropertyValue('isolation').trim() === 'isolate') return true;
  const contentVis = style.getPropertyValue('content-visibility').trim().toLowerCase();
  if (contentVis === 'auto' || contentVis === 'hidden') return true;
  const contain = style.getPropertyValue('contain').trim().toLowerCase();
  if (contain && contain.split(/\s+/).some((t) => t === 'layout' || t === 'paint' || t === 'strict' || t === 'content')) {
    return true;
  }
  const willChange = style.getPropertyValue('will-change').trim().toLowerCase();
  return Boolean(willChange && willChange.split(/[\s,]+/).some((t) => WILL_CHANGE_STACKING_PROPS.has(t)));
}

function createsStackingLayer(el: Element, style: CSSStyleDeclaration, isPseudo = false): boolean {
  const pos = style.position;
  return (
    pos === 'fixed' || pos === 'sticky' || pos === 'absolute' || pos === 'relative' ||
    establishesStackingContext(el, style, isPseudo)
  );
}

interface StackingNode {
  el: Element;
  style: CSSStyleDeclaration;
}

function stackingContextChain(el: Element, elStyle: CSSStyleDeclaration): StackingNode[] {
  const chain: StackingNode[] = [{ el, style: elStyle }];
  const visited = new Set<Element>([el]);
  let cur: Element | null = flatParentElement(el);
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const style = window.getComputedStyle(cur);
    if (establishesStackingContext(cur, style)) chain.push({ el: cur, style });
    cur = flatParentElement(cur);
  }
  chain.reverse();
  return chain;
}

function hasActiveZIndex(el: Element, style: CSSStyleDeclaration, isPseudo = false): boolean {
  if (!Number.isFinite(Number.parseInt(style.zIndex, 10))) return false;
  if (style.position && style.position !== 'static') return true;
  const parent = isPseudo ? el : flatParentElement(el);
  if (!parent) return false;
  const pDisp = (window.getComputedStyle(parent).display || '').trim().toLowerCase();
  return pDisp.includes('flex') || pDisp.includes('grid');
}

function liftToPositionedLayer(
  node: StackingNode,
  stopAt: Element,
  extraStopAt?: Element | null,
): StackingNode {
  if (createsStackingLayer(node.el, node.style)) return node;
  let lifted = node;
  const visited = new Set<Element>([node.el]);
  let cur: Element | null = flatParentElement(node.el);
  while (cur && !visited.has(cur) && !isSameElement(cur, stopAt) && !isSameElement(cur, extraStopAt)) {
    visited.add(cur);
    const style = window.getComputedStyle(cur);
    if (createsStackingLayer(cur, style)) lifted = { el: cur, style };
    cur = flatParentElement(cur);
  }
  return lifted;
}

function compareLayerOrder(
  cNode: StackingNode,
  tNode: StackingNode,
  isFollowing: boolean,
  coverStyleIsPseudo = false,
): boolean {
  const elHasZ = hasActiveZIndex(cNode.el, cNode.style, coverStyleIsPseudo);
  const elZ = elHasZ ? Number.parseInt(cNode.style.zIndex, 10) : Number.NaN;
  const targetHasZ = hasActiveZIndex(tNode.el, tNode.style);
  const targetZ = targetHasZ ? Number.parseInt(tNode.style.zIndex, 10) : Number.NaN;
  const elLayer = createsStackingLayer(cNode.el, cNode.style, coverStyleIsPseudo);
  const targetLayer = createsStackingLayer(tNode.el, tNode.style);

  if (elHasZ && elZ < 0 && (!targetHasZ || targetZ >= 0 || elZ < targetZ)) return false;
  if (targetHasZ && targetZ < 0 && (!elHasZ || elZ >= 0)) return true;
  if (elHasZ && targetHasZ) return elZ > targetZ || (elZ === targetZ && isFollowing);
  if (elHasZ) return elZ > 0 || !targetLayer || isFollowing;
  if (elLayer) {
    if (!targetLayer) return true;
    if (targetHasZ && targetZ > 0) return false;
    return isFollowing;
  }
  return !targetLayer && isFollowing;
}

function lowestCommonFlatAncestor(a: Element, b: Element): Element | null {
  const aChain = flatAncestorChain(a);
  const bChain = flatAncestorChain(b);
  let i = 0;
  const maxLen = Math.min(aChain.length, bChain.length);
  while (i < maxLen && isSameElement(aChain[i]!, bChain[i]!)) i++;
  return i > 0 ? aChain[i - 1]! : null;
}

function paintsAboveInSharedContext(
  targetChain: StackingNode[],
  cover: Element,
  coverStyle: CSSStyleDeclaration,
): boolean {
  const coverChain = stackingContextChain(cover, coverStyle);
  let shared = 0;
  const maxLen = Math.min(targetChain.length, coverChain.length);
  while (shared + 1 < maxLen && isSameElement(targetChain[shared + 1]!.el, coverChain[shared + 1]!.el)) {
    shared++;
  }
  const sharedEl = targetChain[shared]!.el;
  const tSub = targetChain[Math.min(shared + 1, targetChain.length - 1)]!;
  const cSub = coverChain[Math.min(shared + 1, coverChain.length - 1)]!;
  const lca = lowestCommonFlatAncestor(tSub.el, cSub.el);
  const tNode = liftToPositionedLayer(tSub, sharedEl, lca);
  const cNode = liftToPositionedLayer(cSub, sharedEl, lca);
  return compareLayerOrder(cNode, tNode, isCoverFollowingInTree(tNode.el, cNode.el), false);
}

function ancestorObscuresNegativeZTarget(
  targetChain: StackingNode[],
  ancestor: Element,
  ancestorStyle: CSSStyleDeclaration,
): boolean {
  if (targetChain.some((n) => isSameElement(n.el, ancestor))) return false;
  const coverChain = stackingContextChain(ancestor, ancestorStyle);
  let shared = 0;
  const maxLen = Math.min(targetChain.length, coverChain.length);
  while (shared + 1 < maxLen && isSameElement(targetChain[shared + 1]!.el, coverChain[shared + 1]!.el)) {
    shared++;
  }
  if (shared + 1 >= targetChain.length) return false;
  const targetNext = targetChain[shared + 1]!;
  return hasActiveZIndex(targetNext.el, targetNext.style) && Number.parseInt(targetNext.style.zIndex, 10) < 0;
}

function pseudoPaintsAboveTarget(
  targetChain: StackingNode[],
  host: Element,
  hostStyle: CSSStyleDeclaration,
  pseudo: '::before' | '::after',
  pseudoStyle: CSSStyleDeclaration,
  hostIsAncestor: boolean,
): boolean {
  const hostChain = stackingContextChain(host, hostStyle);
  const pseudoChain: StackingNode[] = establishesStackingContext(host, hostStyle)
    ? [...hostChain, { el: host, style: pseudoStyle }]
    : [...hostChain.slice(0, -1), { el: host, style: pseudoStyle }];

  let shared = 0;
  const maxLen = Math.min(targetChain.length, pseudoChain.length);
  while (
    shared + 1 < maxLen &&
    isSameElement(targetChain[shared + 1]!.el, pseudoChain[shared + 1]!.el) &&
    shared + 1 < pseudoChain.length - 1
  ) {
    shared++;
  }
  const sharedEl = targetChain[shared]!.el;
  const tSub = targetChain[Math.min(shared + 1, targetChain.length - 1)]!;
  const cIdx = Math.min(shared + 1, pseudoChain.length - 1);
  const cSub = pseudoChain[cIdx]!;
  const lca = hostIsAncestor ? host : lowestCommonFlatAncestor(tSub.el, cSub.el);
  const tNode = liftToPositionedLayer(tSub, sharedEl, lca);
  let cIsPseudoLeaf = cIdx === pseudoChain.length - 1;
  let cNode = cIsPseudoLeaf ? cSub : liftToPositionedLayer(cSub, sharedEl, lca);

  if (cIsPseudoLeaf && !hostIsAncestor && !createsStackingLayer(host, pseudoStyle, true)) {
    const liftedHost = liftToPositionedLayer({ el: host, style: hostStyle }, sharedEl, lca);
    if (createsStackingLayer(liftedHost.el, liftedHost.style)) {
      cNode = liftedHost;
      cIsPseudoLeaf = false;
    }
  }

  const isFollowing = hostIsAncestor
    ? pseudo === '::after'
    : isCoverFollowingInTree(tNode.el, cNode.el);
  return compareLayerOrder(cNode, tNode, isFollowing, cIsPseudoLeaf);
}

// ---- Overlay Host Tampering & Top-Layer Helpers ----

function hasAnyStylePaint(cs: CSSStyleDeclaration, minBorderPx = 0): boolean {
  if (getColorAlpha(cs.backgroundColor || '') > 0) return true;
  if (getBackgroundImageAlpha(cs.backgroundImage || '') > 0) return true;
  if (hasBackdropFilter(cs)) return true;
  if (cs.boxShadow && cs.boxShadow !== 'none') return true;
  if (
    cs.outlineStyle &&
    cs.outlineStyle !== 'none' &&
    cs.outlineStyle !== 'hidden' &&
    (Number.parseFloat(cs.outlineWidth || '0') || 0) > 0
  ) {
    return true;
  }
  if (hasOpaqueBorderImage(cs)) return true;
  if (minBorderPx === 0 && cs.filter && cs.filter !== 'none') return true;
  if (minBorderPx > 0 && CSS_IMAGE_VALUE_RE.test(cs.content || '')) return true;
  return hasVisibleBorder(cs, minBorderPx);
}

export function isHostPaintTampered(host: HTMLElement): boolean {
  const cs = window.getComputedStyle(host);
  if (hasAnyStylePaint(cs)) return true;
  for (const dim of [cs.width, cs.height, cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft]) {
    if ((Number.parseFloat(dim || '0') || 0) > 0) return true;
  }

  // Top-layer popover ::backdrop cannot be locked via inline style on host; fail closed if painted
  const bd = window.getComputedStyle(host, '::backdrop');
  if (bd && bd.display !== 'none' && bd.visibility !== 'hidden' && bd.visibility !== 'collapse' && hasAnyStylePaint(bd)) {
    return true;
  }

  for (const pseudo of ['::before', '::after'] as const) {
    const ps = window.getComputedStyle(host, pseudo);
    const content = (ps?.content || '').trim();
    if (!content || content === 'none' || content === 'normal') continue;
    if (ps.display === 'none' || ps.visibility === 'hidden' || ps.visibility === 'collapse') continue;
    if (hasAnyStylePaint(ps) || (content !== '""' && content !== "''")) return true;
  }
  return false;
}

function isElementInTopLayer(el: Element, doc: Document): boolean {
  if (el === safeFullscreenElement(doc)) return true;
  return safeMatches(el, ':popover-open') || safeMatches(el, ':modal') || safeMatches(el, ':fullscreen');
}

function collectTopLayerInRoot(root: Document | ShadowRoot, doc: Document): Set<Element> {
  const set = new Set<Element>();
  const fs = safeFullscreenElement(doc);
  if (fs && safeGetRootNode(fs) === root) set.add(fs);
  for (const selector of [':popover-open', ':modal', ':fullscreen']) {
    try {
      for (const el of safeQuerySelectorAll(root, selector)) set.add(el);
    } catch {
      // Ignore unsupported pseudo-classes in minimal DOM implementations
    }
  }
  return set;
}

// ---- Transparent Covering Labels & Non-Hit-Tested Cover Scan ----

function getCoveringLabelPath(el: Element, input: HTMLInputElement): Element[] | null {
  const path: Element[] = [];
  const visited = new Set<Element>();
  let cur: Element | null = el;
  let foundLabel: HTMLLabelElement | null = null;
  while (cur && cur !== input && !visited.has(cur)) {
    visited.add(cur);
    path.push(cur);
    if (cur instanceof HTMLLabelElement) {
      if (cur.control === input || safeContains(cur, input)) foundLabel = cur;
      break;
    }
    cur = flatParentElement(cur);
  }
  return foundLabel ? path : null;
}

function consumeTransparentCoveringLabel(
  el: Element,
  input: HTMLInputElement,
  cx: number,
  cy: number,
  doc: Document,
  countedNodes: Set<Element>,
  transmittanceState: { value: number },
  opacityCache?: Map<Element, number>,
  displayCache?: Map<Element, boolean>,
): boolean {
  const path = getCoveringLabelPath(el, input);
  if (!path) return false;
  let nextTransmittance = transmittanceState.value;
  const isSelfInTopLayer = (node: Element): boolean => isElementInTopLayer(node, doc);

  for (const node of path) {
    if (countedNodes.has(node) || !isDisplayedInTree(node, displayCache)) continue;
    const style = window.getComputedStyle(node);
    if (style.visibility === 'hidden' || style.visibility === 'collapse') continue;
    const rect = safeBoundingClientRect(node);
    const paintAlpha = getBoxPaintAlphaAtPoint(style, rect, cx, cy, node, safeTagName(node));
    if (paintAlpha <= 0) continue;
    const effOpacity = getEffectiveSubtreeOpacity(node, opacityCache, isSelfInTopLayer, displayCache);
    const effectiveAlpha = Math.min(1, paintAlpha * effOpacity);
    if (effectiveAlpha > 0) {
      nextTransmittance *= 1 - effectiveAlpha;
      if (nextTransmittance < MIN_EFFECTIVE_OPACITY) return false;
    }
  }
  for (const node of path) countedNodes.add(node);
  transmittanceState.value = nextTransmittance;
  return true;
}

interface PendingSamplePoint {
  cx: number;
  cy: number;
  remainingTransmittance: number;
  rootHitSets: Map<Document | ShadowRoot, Set<Element> | null>;
}

interface PendingInputTarget {
  input: HTMLInputElement;
  points: PendingSamplePoint[];
  targetStyle: CSSStyleDeclaration;
  targetChain: StackingNode[];
  ancestors: Set<Element>;
  topLayerRoot: Element | null;
  occluded: boolean;
}

function applyCoverAlpha(
  target: PendingInputTarget,
  p: PendingSamplePoint,
  paintAlpha: number,
  opacity: number,
): boolean {
  const effectiveAlpha = Math.min(1, paintAlpha * opacity);
  if (effectiveAlpha <= 0) return false;
  p.remainingTransmittance *= 1 - effectiveAlpha;
  if (p.remainingTransmittance < MIN_EFFECTIVE_OPACITY) {
    target.occluded = true;
    return true;
  }
  return false;
}

function isMissingFromHitTest(
  p: PendingSamplePoint,
  searchRoot: Document | ShadowRoot,
  el: Element,
  elStyle: CSSStyleDeclaration,
): boolean {
  let hitSet: Set<Element> | null;
  if (p.rootHitSets.has(searchRoot)) {
    hitSet = p.rootHitSets.get(searchRoot) ?? null;
  } else {
    const efps = resolveHitTestFn<(x: number, y: number) => Element[]>(searchRoot, 'elementsFromPoint');
    const stack = efps.available && efps.fn ? efps.fn(p.cx, p.cy) : null;
    hitSet = stack ? new Set(stack) : null;
    p.rootHitSets.set(searchRoot, hitSet);
  }
  if (hitSet) return !hitSet.has(el);
  // Fallback only for minimal test DOMs that lack elementsFromPoint
  return elStyle.pointerEvents === 'none';
}

function scanNonHitTestedCovers(
  targets: PendingInputTarget[],
  doc: Document,
  ignoreHost?: HTMLElement | null,
): void {
  if (targets.length === 0) return;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const t of targets) {
    for (const p of t.points) {
      if (p.cx < minX) minX = p.cx;
      if (p.cx > maxX) maxX = p.cx;
      if (p.cy < minY) minY = p.cy;
      if (p.cy > maxY) maxY = p.cy;
    }
  }
  if (!Number.isFinite(minX)) return;

  const docEl = safeDocumentElement(doc);
  const docBody = safeDocumentBody(doc);
  const roots: Array<Document | ShadowRoot> = [doc, ...shadowRootsUnder(doc, ignoreHost)];
  const topLayerElements = new Set<Element>();
  for (const r of roots) {
    for (const tl of collectTopLayerInRoot(r, doc)) topLayerElements.add(tl);
  }
  const topLayerSelfCache = new Map<Element, boolean>();
  const isSelfInTopLayer = (node: Element): boolean => {
    if (topLayerElements.has(node)) return true;
    const cached = topLayerSelfCache.get(node);
    if (cached !== undefined) return cached;
    const res = isElementInTopLayer(node, doc);
    topLayerSelfCache.set(node, res);
    return res;
  };

  const opacityCache = new Map<Element, number>();
  const displayCache = new Map<Element, boolean>();
  const topLayerAncCache = new Map<Element, boolean>();

  const isInTopLayerSubtree = (el: Element): boolean => {
    const cached = topLayerAncCache.get(el);
    if (cached !== undefined) return cached;
    const visited = new Set<Element>();
    let cur: Element | null = el;
    let found = false;
    while (cur && !visited.has(cur)) {
      if (isSelfInTopLayer(cur)) { found = true; break; }
      const c = topLayerAncCache.get(cur);
      if (c !== undefined) { found = c; break; }
      visited.add(cur);
      cur = flatParentElement(cur);
    }
    topLayerAncCache.set(el, found);
    return found;
  };

  for (const searchRoot of roots) {
    const { beforeHosts, afterHosts, outsetHosts, fallbackScan } = collectStylesheetCandidates(searchRoot);
    let fallbackZeroPseudoBudget = 200;
    let fallbackOutsetBudget = 200;

    const stack: Element[] = [];
    if (searchRoot instanceof Document) {
      if (docEl) stack.push(docEl);
    } else if (searchRoot.children) {
      for (let i = searchRoot.children.length - 1; i >= 0; i--) {
        const ch = searchRoot.children[i];
        if (ch) stack.push(ch);
      }
    }

    while (stack.length > 0) {
      const el = stack.pop()!;
      if (ignoreHost && (el === ignoreHost || safeContains(ignoreHost, el))) continue;

      const children = safeChildren(el);
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i];
        if (child) stack.push(child);
      }

      const tag = safeTagName(el);
      if (NON_RENDERED_TAGS.has(tag)) continue;

      const rect = safeBoundingClientRect(el);
      const overlapsTargets =
        rect.right >= minX - 4 && rect.left <= maxX + 4 &&
        rect.bottom >= minY - 4 && rect.top <= maxY + 4;
      const isTinyOrZeroBox = rect.width <= 4 || rect.height <= 4;
      const isSvgShape = SVG_SHAPE_TAGS.has(tag);
      const rawInlineStyle = safeGetAttribute(el, 'style');
      let checkOutset =
        outsetHosts.has(el) ||
        (rawInlineStyle !== null && /box-shadow|outline/i.test(rawInlineStyle));
      if (fallbackScan && !overlapsTargets && !checkOutset && fallbackOutsetBudget > 0) {
        fallbackOutsetBudget--;
        checkOutset = true;
      }

      let checkBefore = overlapsTargets || beforeHosts.has(el);
      let checkAfter = overlapsTargets || afterHosts.has(el);
      if (fallbackScan && (!checkBefore || !checkAfter) && isTinyOrZeroBox && fallbackZeroPseudoBudget > 0) {
        fallbackZeroPseudoBudget--;
        checkBefore = true;
        checkAfter = true;
      }

      if (!overlapsTargets && !isTinyOrZeroBox && !isSvgShape && !checkOutset && !checkBefore && !checkAfter) {
        continue;
      }

      const elStyle = window.getComputedStyle(el);
      if (elStyle.display === 'none' || !isDisplayedInTree(el, displayCache)) continue;

      const elOpacity = getEffectiveSubtreeOpacity(el, opacityCache, isSelfInTopLayer, displayCache);
      if (elOpacity <= 0) continue;

      const elInTopLayer = isInTopLayerSubtree(el);
      let anyTargetRemaining = false;

      // 1. Check element's own box paint
      if (
        (overlapsTargets || isTinyOrZeroBox || isSvgShape || checkOutset) &&
        elStyle.display !== 'contents' &&
        elStyle.visibility !== 'hidden' &&
        elStyle.visibility !== 'collapse'
      ) {
        for (const target of targets) {
          if (target.occluded) continue;
          anyTargetRemaining = true;
          if (el === target.input || safeContains(target.input, el)) continue;
          if (target.topLayerRoot !== null && !elInTopLayer && !isInsideFlatSubtree(el, target.topLayerRoot)) {
            continue;
          }

          if (target.ancestors.has(el)) {
            const obscuresNegZ = ancestorObscuresNegativeZTarget(target.targetChain, el, elStyle);
            for (const p of target.points) {
              let alpha = getOutlineAlphaAtPoint(elStyle, rect, p.cx, p.cy);
              if (obscuresNegZ && isMissingFromHitTest(p, searchRoot, el, elStyle)) {
                alpha = combineAlpha(alpha, getBoxPaintAlphaAtPoint(elStyle, rect, p.cx, p.cy, el, tag));
              }
              if (alpha <= 0) continue;
              if (isClippedAwayFromPoint(el, elStyle, p.cx, p.cy, docEl, docBody, isSelfInTopLayer)) continue;
              if (applyCoverAlpha(target, p, alpha, elOpacity)) break;
            }
            continue;
          }

          let paintsAbove: boolean | null = null;
          for (const p of target.points) {
            if (!isMissingFromHitTest(p, searchRoot, el, elStyle)) continue;
            const paintAlpha = getBoxPaintAlphaAtPoint(elStyle, rect, p.cx, p.cy, el, tag);
            if (paintAlpha <= 0) continue;
            if (isClippedAwayFromPoint(el, elStyle, p.cx, p.cy, docEl, docBody, isSelfInTopLayer)) continue;
            if (paintsAbove === null) {
              paintsAbove =
                (elInTopLayer && target.topLayerRoot === null) ||
                paintsAboveInSharedContext(target.targetChain, el, elStyle);
            }
            if (!paintsAbove) break;
            if (applyCoverAlpha(target, p, paintAlpha, elOpacity)) break;
          }
        }
      } else {
        anyTargetRemaining = targets.some((t) => !t.occluded);
      }

      if (!anyTargetRemaining) return;

      // 2. Check ::before / ::after pseudo-element covers
      if (checkBefore || checkAfter) {
        const pseudos: Array<'::before' | '::after'> = [];
        if (checkBefore) pseudos.push('::before');
        if (checkAfter) pseudos.push('::after');

        for (const pseudo of pseudos) {
          const ps = window.getComputedStyle(el, pseudo);
          const content = (ps?.content || '').trim();
          if (!content || content === 'none' || content === 'normal') continue;
          if (ps.display === 'none' || ps.visibility === 'hidden' || ps.visibility === 'collapse') continue;
          if (isZeroScaleTransform(ps)) continue;
          const psOpacity = elOpacity * parseOpacity(ps.opacity);
          if (psOpacity <= 0 || !hasAnyStylePaint(ps, 2)) continue;

          const pRect = computeSimplePseudoRect(el, elStyle, rect, ps);
          const pseudoPointerNone = ps.pointerEvents === 'none';

          for (const target of targets) {
            if (target.occluded) continue;
            if (el === target.input || safeContains(target.input, el)) continue;
            if (target.topLayerRoot !== null && !elInTopLayer && !isInsideFlatSubtree(el, target.topLayerRoot)) {
              continue;
            }

            const hostIsAncestor = target.ancestors.has(el);
            let paintsAbove: boolean | null = null;
            for (const p of target.points) {
              if (!pseudoPointerNone && !isMissingFromHitTest(p, searchRoot, el, elStyle)) continue;
              const paintAlpha = getBoxPaintAlphaAtPoint(ps, pRect, p.cx, p.cy);
              if (paintAlpha <= 0) continue;
              if (isClippedAwayFromPoint(el, ps, p.cx, p.cy, docEl, docBody, isSelfInTopLayer, true, elStyle)) {
                continue;
              }
              if (paintsAbove === null) {
                paintsAbove =
                  (elInTopLayer && target.topLayerRoot === null) ||
                  pseudoPaintsAboveTarget(target.targetChain, el, elStyle, pseudo, ps, hostIsAncestor);
              }
              if (!paintsAbove) break;
              if (applyCoverAlpha(target, p, paintAlpha, psOpacity)) break;
            }
          }
        }
      }
    }
  }
}

// ---- Element Unaltered, Visibility & Accessibility APIs ----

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
  for (const prop of ['translate', 'rotate', 'scale', 'offset-path']) {
    const val = style.getPropertyValue(prop).trim();
    if (val && val !== 'none') return false;
  }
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
  if (!safeIsConnected(el)) return false;
  const checkVis =
    typeof el.checkVisibility === 'function'
      ? el.checkVisibility.bind(el)
      : typeof Element.prototype.checkVisibility === 'function'
        ? Element.prototype.checkVisibility.bind(el)
        : null;
  if (checkVis && !checkVis({ visibilityProperty: true })) return false;
  if (safeGetAttribute(el, 'aria-hidden') === 'true') return false;

  const rect = safeBoundingClientRect(el);
  if (rect.width < 20 || rect.height < 14) return false;

  // Reject fields shifted completely off the negative edge of the document (e.g. left: -9999px),
  // while still discovering legitimate below-the-fold fields so scrolling reveals badges & autofill.
  if (rect.right + window.scrollX <= 0 || rect.bottom + window.scrollY <= 0) return false;

  let visLeft = rect.left;
  let visTop = rect.top;
  let visRight = rect.right;
  let visBottom = rect.bottom;

  const doc = safeOwnerDocument(el);
  const docEl = safeDocumentElement(doc);
  const docBody = safeDocumentBody(doc);

  let effectiveOpacity = 1;
  let crossedFixed = false;
  let crossedTopLayer = false;
  const visited = new Set<Element>();
  let cur: Element | null = el;

  while (cur && !visited.has(cur)) {
    visited.add(cur);
    if (safeGetAttribute(cur, 'aria-hidden') === 'true') return false;

    const style = window.getComputedStyle(cur);
    if (style.display === 'none') return false;
    if (style.getPropertyValue('content-visibility').trim().toLowerCase() === 'hidden') return false;

    if (!crossedTopLayer) {
      if (style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      if (style.display !== 'contents' && style.opacity !== '') {
        effectiveOpacity *= parseOpacity(style.opacity);
      }
      if (!isSafeElementFilter(style.filter || '')) return false;
      if (effectiveOpacity < MIN_EFFECTIVE_OPACITY) return false;
      if (style.mixBlendMode && style.mixBlendMode !== 'normal') return false;

      const clipPath = (style.clipPath || '').trim().toLowerCase();
      if (clipPath && clipPath !== 'none') return false;
      if (hasMaskProperty(style)) return false;

      const clip = (style.clip || '').trim().toLowerCase();
      if (clip && clip !== 'auto') return false;

      if (crossedFixed && createsFixedContainingBlock(style)) crossedFixed = false;

      if (cur !== el && cur !== docEl && cur !== docBody && !crossedFixed) {
        const clips = clipsOverflowAxes(style);
        if (clips.x || clips.y) {
          if (
            style.width === '0px' || style.height === '0px' ||
            style.maxWidth === '0px' || style.maxHeight === '0px'
          ) {
            return false;
          }
          const aRect = safeBoundingClientRect(cur);
          if (aRect.width > 0 || aRect.height > 0) {
            if (aRect.width < 20 || aRect.height < 14) return false;
            visLeft = Math.max(visLeft, aRect.left);
            visTop = Math.max(visTop, aRect.top);
            visRight = Math.min(visRight, aRect.right);
            visBottom = Math.min(visBottom, aRect.bottom);
            if (visRight - visLeft < 20 || visBottom - visTop < 14) return false;
          }
        }
      }

      if (style.position === 'fixed') crossedFixed = true;
      if (isElementInTopLayer(cur, doc)) crossedTopLayer = true;
    }

    cur = flatParentElement(cur);
  }

  return true;
}

function getInputSamplePoints(
  rect: DOMRect,
  visLeft: number,
  visTop: number,
  visRight: number,
  visBottom: number,
): Array<{ cx: number; cy: number }> {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const visW = visRight - visLeft;
  const visH = visBottom - visTop;
  // Sample center plus 4 inset interior points avoiding leading left icons (~36px) and
  // trailing right password-visibility / inline-autofill icons (~60px) on typical inputs.
  const xLeft = Math.max(visLeft + 4, cx - Math.min(visW * 0.22, 40));
  const xRight = Math.min(visRight - 4, cx + Math.min(visW * 0.16, 28));
  const yTop = Math.max(visTop + 3, cy - Math.min(visH * 0.22, 8));
  const yBot = Math.min(visBottom - 3, cy + Math.min(visH * 0.22, 8));

  const points: Array<{ cx: number; cy: number }> = [];
  for (const pt of [
    { cx, cy },
    { cx: xLeft, cy: yTop },
    { cx: xRight, cy: yTop },
    { cx: xLeft, cy: yBot },
    { cx: xRight, cy: yBot },
  ]) {
    if (pt.cx < visLeft || pt.cx > visRight || pt.cy < visTop || pt.cy > visBottom) continue;
    if (points.some((e) => Math.abs(e.cx - pt.cx) < 1 && Math.abs(e.cy - pt.cy) < 1)) continue;
    points.push(pt);
  }
  return points;
}

/**
 * Checks multiple inputs for visibility, viewport bounds, hit-test access, and non-hit-tested
 * visual covers in a single shared DOM pass, returning the set of accessible inputs.
 */
export function checkInputsAccessible(
  inputs: ReadonlyArray<HTMLInputElement>,
  ignoreHost?: HTMLElement | null,
): Set<HTMLInputElement> {
  const accessible = new Set<HTMLInputElement>();
  if (inputs.length === 0) return accessible;
  if (ignoreHost && safeIsConnected(ignoreHost) && isHostPaintTampered(ignoreHost)) {
    return accessible;
  }

  const byDoc = new Map<Document, PendingInputTarget[]>();
  const activeViewTransitionByDoc = new Map<Document, boolean>();
  const seen = new Set<HTMLInputElement>();

  for (const input of inputs) {
    if (seen.has(input)) continue;
    seen.add(input);
    if (!isElementVisible(input)) continue;

    const rect = safeBoundingClientRect(input);
    const visLeft = Math.max(rect.left, 0);
    const visTop = Math.max(rect.top, 0);
    const visRight = Math.min(rect.right, window.innerWidth);
    const visBottom = Math.min(rect.bottom, window.innerHeight);
    if (visRight - visLeft < 20 || visBottom - visTop < 14) continue;

    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    if (centerX < 0 || centerY < 0 || centerX > window.innerWidth || centerY > window.innerHeight) {
      continue;
    }

    const doc = safeOwnerDocument(input);
    let hasViewTransition = activeViewTransitionByDoc.get(doc);
    if (hasViewTransition === undefined) {
      hasViewTransition = hasActiveViewTransition(doc);
      activeViewTransitionByDoc.set(doc, hasViewTransition);
    }
    if (hasViewTransition) continue;

    const docEfps = resolveHitTestFn<(x: number, y: number) => Element[]>(doc, 'elementsFromPoint');
    const docEfp = resolveHitTestFn<(x: number, y: number) => Element | null>(doc, 'elementFromPoint');
    const sampleCoords = getInputSamplePoints(rect, visLeft, visTop, visRight, visBottom);
    const samplePoints: PendingSamplePoint[] = [];
    const labelOpacityCache = new Map<Element, number>();
    const labelDisplayCache = new Map<Element, boolean>();

    let hitTestOk = true;
    for (const { cx, cy } of sampleCoords) {
      const rootHitSets = new Map<Document | ShadowRoot, Set<Element> | null>();
      const labelTransmittance = { value: 1 };
      const countedLabelNodes = new Set<Element>();

      if (docEfps.available || docEfp.available) {
        let target: HTMLElement = input;
        const findTopNonIgnored = (stack: Element[]): Element | null => {
          for (const el of stack) {
            if (ignoreHost && (el === ignoreHost || safeContains(ignoreHost, el))) continue;
            if (
              target === input &&
              consumeTransparentCoveringLabel(
                el, input, cx, cy, doc, countedLabelNodes, labelTransmittance,
                labelOpacityCache, labelDisplayCache,
              )
            ) {
              continue;
            }
            return el;
          }
          return null;
        };

        const visitedTargets = new Set<HTMLElement>();
        while (!visitedTargets.has(target)) {
          visitedTargets.add(target);
          const root = safeGetRootNode(target);
          const queryRoot: Document | ShadowRoot = root instanceof ShadowRoot ? root : doc;
          const rootEfps =
            queryRoot === doc
              ? docEfps
              : resolveHitTestFn<(x: number, y: number) => Element[]>(queryRoot, 'elementsFromPoint');
          const rootEfp =
            queryRoot === doc
              ? docEfp
              : resolveHitTestFn<(x: number, y: number) => Element | null>(queryRoot, 'elementFromPoint');

          let hit: Element | null = null;
          let usedStack = false;
          if (rootEfps.available) {
            const stack = rootEfps.fn ? rootEfps.fn(cx, cy) : null;
            rootHitSets.set(queryRoot, stack ? new Set(stack) : null);
            hit = stack ? findTopNonIgnored(stack) : null;
            usedStack = true;
          } else if (rootEfp.available) {
            hit = rootEfp.fn ? rootEfp.fn(cx, cy) : null;
          } else if (docEfps.available) {
            const stack = docEfps.fn ? docEfps.fn(cx, cy) : null;
            rootHitSets.set(doc, stack ? new Set(stack) : null);
            hit = stack ? findTopNonIgnored(stack) : null;
            usedStack = true;
          } else if (docEfp.available) {
            hit = docEfp.fn ? docEfp.fn(cx, cy) : null;
          }

          const isAllowedHit =
            hit === target ||
            (hit !== null && safeContains(target, hit)) ||
            (!usedStack &&
              target === input &&
              hit !== null &&
              consumeTransparentCoveringLabel(
                hit, input, cx, cy, doc, countedLabelNodes, labelTransmittance,
                labelOpacityCache, labelDisplayCache,
              ));

          if (!isAllowedHit) {
            hitTestOk = false;
            break;
          }
          if (root instanceof ShadowRoot && root.host instanceof HTMLElement) {
            target = root.host;
          } else {
            break;
          }
        }
      }

      if (!hitTestOk) break;
      samplePoints.push({
        cx,
        cy,
        remainingTransmittance: labelTransmittance.value,
        rootHitSets,
      });
    }

    if (!hitTestOk || samplePoints.length === 0) continue;

    const targetStyle = window.getComputedStyle(input);
    const targetChain = stackingContextChain(input, targetStyle);
    const ancestors = new Set<Element>();
    let topLayerRoot: Element | null = null;
    let anc: Element | null = input;
    while (anc && !ancestors.has(anc)) {
      ancestors.add(anc);
      if (topLayerRoot === null && isElementInTopLayer(anc, doc)) topLayerRoot = anc;
      anc = flatParentElement(anc);
    }

    const list = byDoc.get(doc) ?? [];
    list.push({
      input,
      points: samplePoints,
      targetStyle,
      targetChain,
      ancestors,
      topLayerRoot,
      occluded: false,
    });
    byDoc.set(doc, list);
  }

  for (const [doc, targets] of byDoc.entries()) {
    scanNonHitTestedCovers(targets, doc, ignoreHost);
    for (const t of targets) {
      if (!t.occluded) accessible.add(t.input);
    }
  }

  return accessible;
}

/**
 * Verifies the input is visible, within the active viewport, and not obscured by a clickjacking
 * overlay, walking through any enclosing shadow hosts up to the document and checking
 * non-hit-tested covers.
 */
export function isInputAccessibleAtPoint(
  input: HTMLInputElement,
  ignoreHost?: HTMLElement | null,
): boolean {
  return checkInputsAccessible([input], ignoreHost).has(input);
}

// ---- Login Form Field Discovery & Filling ----

function getFieldTextSignals(input: HTMLInputElement): string {
  const parts: string[] = [
    input.name,
    input.id,
    input.placeholder,
    input.getAttribute('autocomplete') ?? '',
    input.getAttribute('aria-label') ?? '',
  ];

  const labels = input.labels;
  if (labels) {
    for (const lbl of Array.from(labels)) {
      parts.push(lbl.textContent ?? '');
    }
  }

  return parts.join(' ').trim();
}

function isTotpInput(input: HTMLInputElement, signals: string): boolean {
  const ac = (input.getAttribute('autocomplete') ?? '').toLowerCase();
  if (ac === 'one-time-code') return true;
  if (input.type === 'password') return false;
  if (TOTP_HINTS.test(signals)) {
    const maxLen = input.maxLength;
    const inputMode = (input.getAttribute('inputmode') ?? '').toLowerCase();
    if ((maxLen > 0 && maxLen <= 10) || inputMode === 'numeric' || /\b(otp|totp|2fa|mfa)\b/i.test(signals)) {
      return true;
    }
  }
  return false;
}

function isUsernameCandidate(input: HTMLInputElement, signals: string, hasSiblingPassword: boolean): boolean {
  const type = safeInputType(input);
  if (type === 'password' || EXCLUDED_INPUT_TYPES.has(type)) return false;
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
  const openOrClosedFn = resolveOpenOrClosedShadowRootFn();
  const stack: Array<Document | ShadowRoot | Element> = [root];

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (ignoreHost && node === ignoreHost) continue;
    if (node instanceof HTMLInputElement) {
      if (!EXCLUDED_INPUT_TYPES.has(safeInputType(node)) && isElementVisible(node)) {
        results.push(node);
      }
      continue;
    }

    const shadow = node instanceof Element ? shadowRootOf(node, openOrClosedFn) : null;
    if (shadow) stack.push(shadow);

    const children =
      node instanceof Element
        ? safeChildren(node)
        : node instanceof Document
          ? (() => {
              const docEl = safeDocumentElement(node);
              return docEl ? [docEl] : [];
            })()
          : node.children;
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
  let best: HTMLElement = safeDocumentBody(document) || safeDocumentElement(document)!;
  for (let depth = 0; depth < 6 && cur && cur !== safeDocumentBody(document); depth++) {
    const role = cur.getAttribute('role');
    const tag = safeTagName(cur).toLowerCase();
    if (
      role === 'dialog' ||
      role === 'form' ||
      tag === 'section' ||
      tag === 'main' ||
      tag === 'article'
    ) {
      return cur;
    }
    if (safeQuerySelectorAll(cur, 'input').length >= 2) {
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
      (i) => safeInputType(i) === 'password' && !i.readOnly && !i.disabled,
    );

    const hasPassword = passwordInputs.length > 0;
    let usernameField: HTMLInputElement | null = null;
    let passwordField: HTMLInputElement | null = null;
    let confirmPasswordField: HTMLInputElement | null = null;
    let totpField: HTMLInputElement | null = null;
    let isNewPasswordFlow = false;

    if (passwordInputs.length >= 2) {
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
        if (
          !passwordField ||
          Boolean(
            safeCompareDocumentPosition(input, passwordField) & Node.DOCUMENT_POSITION_FOLLOWING,
          )
        ) {
          usernameField = input;
        }
      }
    }

    if (!usernameField && !passwordField && !totpField) continue;

    const group: DetectedCredentialGroup = {
      container,
      usernameField,
      passwordField,
      confirmPasswordField,
      totpField,
      isNewPasswordFlow,
    };

    if (usernameField) detected.push({ input: usernameField, kind: 'username', group });
    if (passwordField) {
      detected.push({
        input: passwordField,
        kind: isNewPasswordFlow ? 'new-password' : 'password',
        group,
      });
    }
    if (confirmPasswordField) {
      detected.push({ input: confirmPasswordField, kind: 'new-password', group });
    }
    if (totpField) detected.push({ input: totpField, kind: 'totp', group });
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
  if (!safeIsConnected(input) || input.disabled || input.readOnly) return;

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
