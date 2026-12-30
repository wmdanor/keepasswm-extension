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

const GET_SHADOW_ROOT =
  typeof Element !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Element.prototype, 'shadowRoot')?.get
    : undefined;
const GET_ASSIGNED_SLOT =
  typeof Element !== 'undefined' && typeof Node !== 'undefined'
    ? (Object.getOwnPropertyDescriptor(Element.prototype, 'assignedSlot') ??
        Object.getOwnPropertyDescriptor(Node.prototype, 'assignedSlot'))?.get
    : undefined;
const GET_PARENT_ELEMENT =
  typeof Element !== 'undefined' && typeof Node !== 'undefined'
    ? (Object.getOwnPropertyDescriptor(Node.prototype, 'parentElement') ??
        Object.getOwnPropertyDescriptor(Element.prototype, 'parentElement'))?.get
    : undefined;
const GET_TAG_NAME =
  typeof Element !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Element.prototype, 'tagName')?.get
    : undefined;
const GET_OWNER_DOCUMENT =
  typeof Node !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Node.prototype, 'ownerDocument')?.get
    : undefined;
const GET_CHILD_NODES =
  typeof Node !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Node.prototype, 'childNodes')?.get
    : undefined;
const GET_CHILDREN =
  typeof Element !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Element.prototype, 'children')?.get
    : undefined;
const GET_DOC_STYLESHEETS =
  typeof Document !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Document.prototype, 'styleSheets')?.get
    : undefined;
const GET_DOC_ADOPTED_STYLESHEETS =
  typeof Document !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Document.prototype, 'adoptedStyleSheets')?.get
    : undefined;
const GET_SHADOW_STYLESHEETS =
  typeof ShadowRoot !== 'undefined'
    ? Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'styleSheets')?.get
    : undefined;
const GET_SHADOW_ADOPTED_STYLESHEETS =
  typeof ShadowRoot !== 'undefined'
    ? Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'adoptedStyleSheets')?.get
    : undefined;
const GET_INPUT_TYPE =
  typeof HTMLInputElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'type')?.get
    : undefined;
const GET_TEXT_CONTENT =
  typeof Node !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')?.get
    : undefined;
const GET_ELEMENT_TEXT_CONTENT =
  typeof Element !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Element.prototype, 'textContent')?.get
    : undefined;
const GET_CHAR_TEXT_CONTENT =
  typeof CharacterData !== 'undefined'
    ? Object.getOwnPropertyDescriptor(CharacterData.prototype, 'textContent')?.get
    : undefined;
const GET_FORM_ACTION =
  typeof HTMLFormElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'action')?.get
    : undefined;
const GET_INPUT_VALUE =
  typeof HTMLInputElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.get
    : undefined;
const GET_TEXTAREA_VALUE =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.get
    : undefined;
const GET_SELECT_SELECTED_INDEX =
  typeof HTMLSelectElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex')?.get
    : undefined;
const GET_SELECT_OPTIONS =
  typeof HTMLSelectElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'options')?.get
    : undefined;
const GET_OPTION_TEXT =
  typeof HTMLOptionElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLOptionElement.prototype, 'text')?.get
    : undefined;
const GET_SCROLL_WIDTH =
  typeof Element !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth')?.get
    : undefined;
const GET_SCROLL_HEIGHT =
  typeof Element !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')?.get
    : undefined;
const GET_CLIENT_WIDTH =
  typeof Element !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')?.get
    : undefined;
const GET_CLIENT_HEIGHT =
  typeof Element !== 'undefined'
    ? Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')?.get
    : undefined;

const CSS_PX_NUMBER_RE = /(-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?)px\b/gi;
const CSS_IMAGE_VALUE_RE =
  /\b(?:url|image-set|cross-fade|element|paint|repeating-linear-gradient|repeating-radial-gradient|repeating-conic-gradient|linear-gradient|radial-gradient|conic-gradient)\s*\(/i;
// Block Elements (U+2580-U+259F), solid geometric squares/bars (■ ▬ ▮ ⬛ ⬜), and solid colored squares
const SOLID_BLOCK_GLYPH_RE = /[\u2580-\u259F\u25A0\u25AC\u25AE\u2B1B\u2B1C]|\uD83D[\uDFE5-\uDFEB]/;
const MIN_OPAQUE_TEXT_COVER_FONT_PX = 36;
const NATIVE_PAINTED_INPUT_TYPES = new Set([
  'image',
  'color',
  'checkbox',
  'radio',
  'range',
  'file',
  'button',
  'submit',
  'reset',
]);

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

function safeShadowRoot(el: Element): ShadowRoot | null {
  try {
    const shadow = GET_SHADOW_ROOT ? GET_SHADOW_ROOT.call(el) : el.shadowRoot;
    return shadow instanceof ShadowRoot ? shadow : null;
  } catch {
    return null;
  }
}

/** The shadow root of an element, including a closed one, which only extensions can open. */
function shadowRootOf(
  el: Element,
  openOrClosedFn?: OpenOrClosedShadowRootFn | null,
): ShadowRoot | null {
  const firefoxShadow = (el as Element & { openOrClosedShadowRoot?: unknown })
    .openOrClosedShadowRoot;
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
  return safeShadowRoot(el);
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
      const children = GET_CHILDREN ? (GET_CHILDREN.call(cur) as HTMLCollection) : cur.children;
      if (children) {
        for (let i = children.length - 1; i >= 0; i--) {
          const child = children[i];
          if (child) stack.push(child);
        }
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

function safeAssignedSlot(el: Element): HTMLSlotElement | null {
  try {
    const slot = GET_ASSIGNED_SLOT ? GET_ASSIGNED_SLOT.call(el) : el.assignedSlot;
    return typeof HTMLSlotElement === 'function' && slot instanceof HTMLSlotElement ? slot : null;
  } catch {
    return null;
  }
}

function safeParentElement(el: Element): Element | null {
  try {
    const parent = GET_PARENT_ELEMENT ? GET_PARENT_ELEMENT.call(el) : el.parentElement;
    return parent instanceof Element ? parent : null;
  } catch {
    return null;
  }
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

function safeTextContent(node: Node | null | undefined): string {
  if (!node) return '';
  try {
    const getter =
      typeof Element !== 'undefined' && node instanceof Element
        ? (GET_ELEMENT_TEXT_CONTENT ?? GET_TEXT_CONTENT)
        : typeof CharacterData !== 'undefined' && node instanceof CharacterData
          ? (GET_CHAR_TEXT_CONTENT ?? GET_TEXT_CONTENT)
          : GET_TEXT_CONTENT;
    const val = getter ? getter.call(node) : node.textContent;
    return typeof val === 'string' ? val : '';
  } catch {
    return '';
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

function safeSelectDisplayText(el: Element): string {
  try {
    if (typeof HTMLSelectElement !== 'undefined' && el instanceof HTMLSelectElement) {
      const options = GET_SELECT_OPTIONS ? GET_SELECT_OPTIONS.call(el) : el.options;
      if (!options || options.length === 0) return '';
      const rawIdx = GET_SELECT_SELECTED_INDEX ? GET_SELECT_SELECTED_INDEX.call(el) : el.selectedIndex;
      const idx = typeof rawIdx === 'number' && rawIdx >= 0 && rawIdx < options.length ? rawIdx : 0;
      const opt = options[idx];
      if (!opt) return '';
      const txt =
        typeof HTMLOptionElement !== 'undefined' && opt instanceof HTMLOptionElement && GET_OPTION_TEXT
          ? GET_OPTION_TEXT.call(opt)
          : safeTextContent(opt);
      return typeof txt === 'string' ? txt : '';
    }
  } catch {
    // Ignore DOM errors
  }
  return '';
}

function safeControlValue(el: Element): string {
  try {
    if (typeof HTMLInputElement !== 'undefined' && el instanceof HTMLInputElement) {
      const val = GET_INPUT_VALUE ? GET_INPUT_VALUE.call(el) : el.value;
      return typeof val === 'string' ? val : '';
    }
    if (typeof HTMLTextAreaElement !== 'undefined' && el instanceof HTMLTextAreaElement) {
      const val = GET_TEXTAREA_VALUE ? GET_TEXTAREA_VALUE.call(el) : el.value;
      return typeof val === 'string' ? val : '';
    }
    if (typeof HTMLSelectElement !== 'undefined' && el instanceof HTMLSelectElement) {
      return safeSelectDisplayText(el);
    }
  } catch {
    // Ignore DOM errors
  }
  return '';
}

function safeScrollMetrics(el: Element): {
  scrollWidth: number;
  scrollHeight: number;
  clientWidth: number;
  clientHeight: number;
} {
  try {
    const sw = GET_SCROLL_WIDTH ? GET_SCROLL_WIDTH.call(el) : el.scrollWidth;
    const sh = GET_SCROLL_HEIGHT ? GET_SCROLL_HEIGHT.call(el) : el.scrollHeight;
    const cw = GET_CLIENT_WIDTH ? GET_CLIENT_WIDTH.call(el) : el.clientWidth;
    const ch = GET_CLIENT_HEIGHT ? GET_CLIENT_HEIGHT.call(el) : el.clientHeight;
    return {
      scrollWidth: typeof sw === 'number' && Number.isFinite(sw) ? sw : 0,
      scrollHeight: typeof sh === 'number' && Number.isFinite(sh) ? sh : 0,
      clientWidth: typeof cw === 'number' && Number.isFinite(cw) ? cw : 0,
      clientHeight: typeof ch === 'number' && Number.isFinite(ch) ? ch : 0,
    };
  } catch {
    return { scrollWidth: 0, scrollHeight: 0, clientWidth: 0, clientHeight: 0 };
  }
}

function safeDirectText(el: Element): string {
  const nodes = safeChildNodes(el);
  let out = '';
  for (let i = 0, len = nodes.length; i < len; i++) {
    const ch = nodes[i];
    if (ch && ch.nodeType === Node.TEXT_NODE) {
      const txt = safeTextContent(ch);
      if (txt) out += txt;
    }
  }
  return out;
}

/**
 * Returns concatenated direct Text node content of `ancEl` that appears strictly AFTER the child
 * subtree containing `target` in tree order, or `''` if `target` is lifted above normal-flow inline
 * paint (top layer, positioned, or a stacking context strictly below `ancEl`).
 */
function getAncestorFollowingDirectText(
  ancEl: Element,
  target: Element,
  targetStyle: CSSStyleDeclaration,
  isSelfInTopLayer: (node: Element) => boolean,
): string {
  let directChildBranch: Element | null = null;
  const visited = new Set<Element>();
  let cur: Element | null = target;
  while (cur && cur !== ancEl && !visited.has(cur)) {
    visited.add(cur);
    if (isSelfInTopLayer(cur)) return '';
    const cs = cur === target ? targetStyle : window.getComputedStyle(cur);
    const pos = (cs.position || '').trim().toLowerCase();
    if (pos && pos !== 'static') return '';
    if (establishesStackingContext(cur, cs)) return '';
    const parent = flatParentElement(cur);
    if (parent === ancEl) {
      directChildBranch = cur;
      break;
    }
    cur = parent;
  }
  if (!directChildBranch) return '';

  const nodes = safeChildNodes(ancEl);
  let seenBranch = false;
  let out = '';
  for (let i = 0, len = nodes.length; i < len; i++) {
    const ch = nodes[i];
    if (!ch) continue;
    if (ch === directChildBranch) {
      seenBranch = true;
      continue;
    }
    if (seenBranch && ch.nodeType === Node.TEXT_NODE) {
      const txt = safeTextContent(ch);
      if (txt) out += txt;
    }
  }
  return out;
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

const NATIVE_MATCHES = typeof Element !== 'undefined' ? Element.prototype.matches : undefined;
const NATIVE_GET_COMPUTED_STYLE =
  typeof window !== 'undefined' ? window.getComputedStyle : undefined;

function hasMatchesOverride(el: Element): boolean {
  return (
    Object.prototype.hasOwnProperty.call(el, 'matches') ||
    (NATIVE_MATCHES !== undefined && Element.prototype.matches !== NATIVE_MATCHES)
  );
}

function safeTagName(el: Element): string {
  try {
    const val = GET_TAG_NAME ? GET_TAG_NAME.call(el) : el.tagName;
    return typeof val === 'string' ? val : '';
  } catch {
    return '';
  }
}

function safeOwnerDocument(node: Node): Document {
  try {
    const doc = GET_OWNER_DOCUMENT ? GET_OWNER_DOCUMENT.call(node) : node.ownerDocument;
    return doc instanceof Document ? doc : document;
  } catch {
    return document;
  }
}

function safeChildNodes(node: Node): NodeListOf<ChildNode> {
  return (GET_CHILD_NODES ? GET_CHILD_NODES.call(node) : node.childNodes) as NodeListOf<ChildNode>;
}

function safeChildren(el: Element): HTMLCollection {
  return (GET_CHILDREN ? GET_CHILDREN.call(el) : el.children) as HTMLCollection;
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
  if (typeof root.querySelectorAll === 'function') {
    return root.querySelectorAll(selector);
  }
  if (root instanceof Document) {
    return Document.prototype.querySelectorAll.call(root, selector);
  }
  if (root instanceof ShadowRoot) {
    const protoFn =
      ShadowRoot.prototype.querySelectorAll ?? DocumentFragment.prototype.querySelectorAll;
    return protoFn.call(root, selector);
  }
  return Element.prototype.querySelectorAll.call(root, selector);
}

function safeMatches(el: Element, selector: string): boolean {
  try {
    return typeof el.matches === 'function'
      ? el.matches(selector)
      : Element.prototype.matches.call(el, selector);
  } catch {
    return false;
  }
}

export function safeFullscreenElement(doc: Document): Element | null {
  try {
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement');
    if (desc?.get) {
      const protoVal = desc.get.call(doc);
      return protoVal instanceof Element ? protoVal : null;
    }
    const direct = doc.fullscreenElement;
    if (
      direct instanceof Element &&
      safeGetAttribute(direct, 'name') !== 'fullscreenElement' &&
      safeGetAttribute(direct, 'id') !== 'fullscreenElement' &&
      safeMatches(direct, ':fullscreen')
    ) {
      return direct;
    }
    return null;
  } catch {
    return null;
  }
}

export function safeDocumentElement(doc: Document): HTMLElement | null {
  try {
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'documentElement');
    const el = desc?.get ? desc.get.call(doc) : doc.documentElement;
    return el instanceof HTMLElement ? el : null;
  } catch {
    return doc.documentElement;
  }
}

export function safeDocumentBody(doc: Document): HTMLElement | null {
  try {
    const desc =
      Object.getOwnPropertyDescriptor(Document.prototype, 'body') ??
      (typeof HTMLDocument !== 'undefined'
        ? Object.getOwnPropertyDescriptor(HTMLDocument.prototype, 'body')
        : undefined);
    const el = desc?.get ? desc.get.call(doc) : doc.body;
    return el instanceof HTMLElement ? el : null;
  } catch {
    return doc.body;
  }
}

/**
 * Returns true if the document has an active CSS View Transition (`::view-transition`),
 * which paints in the browser top layer above `popover="manual"` overlays and page inputs.
 */
export function hasActiveViewTransition(doc: Document): boolean {
  try {
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'activeViewTransition');
    if (desc?.get) {
      if (desc.get.call(doc) != null) return true;
    } else {
      const direct = (doc as Document & { activeViewTransition?: unknown }).activeViewTransition;
      if (direct && typeof direct === 'object' && !(direct instanceof Element)) {
        return true;
      }
      const getAnims = Document.prototype.getAnimations;
      if (typeof getAnims === 'function') {
        for (const anim of getAnims.call(doc)) {
          const pseudo = (anim.effect as { pseudoElement?: string | null } | null)?.pseudoElement;
          if (typeof pseudo === 'string' && pseudo.startsWith('::view-transition')) {
            return true;
          }
        }
      }
    }
    return false;
  } catch {
    return true;
  }
}

function safeInputType(el: Element): string {
  try {
    if (GET_INPUT_TYPE && el instanceof HTMLInputElement) {
      return String(GET_INPUT_TYPE.call(el) ?? '').trim().toLowerCase();
    }
  } catch {
    // Fall through to attribute read
  }
  return (safeGetAttribute(el, 'type') ?? '').trim().toLowerCase();
}

function resolveHitTestFn<T extends (x: number, y: number) => unknown>(
  root: Document | ShadowRoot,
  prop: 'elementsFromPoint' | 'elementFromPoint',
): { available: boolean; fn: T | null } {
  const raw = (root as unknown as Record<string, unknown>)[prop];
  if (typeof raw === 'function') {
    return { available: true, fn: raw.bind(root) as T };
  }
  if (raw === undefined) {
    return { available: false, fn: null };
  }
  // Clobbered non-undefined, non-function property (e.g. <img name="elementsFromPoint">):
  // recover the native prototype method, or fail closed if unavailable.
  const proto = root instanceof ShadowRoot ? ShadowRoot.prototype : Document.prototype;
  const protoFn = (proto as unknown as Record<string, unknown>)[prop];
  if (typeof protoFn === 'function') {
    return { available: true, fn: protoFn.bind(root) as T };
  }
  return { available: true, fn: null };
}

function safeIsConnected(node: Node): boolean {
  try {
    const desc = Object.getOwnPropertyDescriptor(Node.prototype, 'isConnected');
    return Boolean(desc?.get ? desc.get.call(node) : node.isConnected);
  } catch {
    return false;
  }
}

function combineAlpha(existing: number, added: number): number {
  const clamped = Math.max(0, Math.min(1, added));
  if (clamped <= 0) return existing;
  if (clamped >= 1 || existing >= 1) return 1;
  return 1 - (1 - existing) * (1 - clamped);
}

/**
 * Returns the parent element of `el` in the CSS flat tree, traversing open and closed Shadow DOM
 * `<slot>` assignments as well as shadow root hosts, immune to HTMLFormElement named-property clobbering.
 */
function flatParentElement(el: Element): Element | null {
  const assigned = safeAssignedSlot(el);
  if (assigned) return assigned;
  const parent = safeParentElement(el);
  if (parent) {
    const parentShadow = shadowRootOf(parent);
    if (parentShadow) {
      for (const slot of Array.from(parentShadow.querySelectorAll('slot'))) {
        if (typeof slot.assignedElements === 'function' && slot.assignedElements({ flatten: false }).includes(el)) {
          return slot;
        }
      }
    }
    return parent;
  }
  const root = safeGetRootNode(el);
  return root instanceof ShadowRoot ? root.host : null;
}

function hasOpaqueBorderImage(style: CSSStyleDeclaration): boolean {
  const src = style.getPropertyValue('border-image-source').trim().toLowerCase();
  return Boolean(src && src !== 'none' && src !== 'initial' && src !== 'unset');
}

function isSafeElementFilter(rawFilter: string): boolean {
  const trimmed = rawFilter.trim().toLowerCase();
  if (!trimmed || trimmed === 'none') return true;
  // Strict linear-time allowlist (no nested quantifiers / ReDoS): only drop-shadow(...) is
  // permitted on an input or its flat-tree ancestors; luminance/color/opacity/blur/SVG filters
  // (e.g. invert(0.5), contrast(0), brightness(0), opacity(0), blur(), url()) are rejected.
  return /^(?:\s*drop-shadow\([^()]*(?:\([^()]*\)[^()]*)*\))+\s*$/.test(trimmed);
}

export function getColorAlpha(color: string): number {
  const normalized = color.trim().toLowerCase();
  if (!normalized || normalized === 'transparent' || normalized === 'none') return 0;
  // Matches rgba(r, g, b, a), rgb(r g b / a), hsla(..., a), hsl(... / a), color(... / a)
  const slashMatch = normalized.match(/\/\s*([0-9.]+)(%?)\s*\)$/);
  if (slashMatch) {
    const val = Number.parseFloat(slashMatch[1]!);
    const alpha = slashMatch[2] === '%' ? val / 100 : val;
    return Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
  }
  const commaMatch = normalized.match(/^(?:rgba|hsla)\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)(%?)\s*\)$/);
  if (commaMatch) {
    const val = Number.parseFloat(commaMatch[1]!);
    const alpha = commaMatch[2] === '%' ? val / 100 : val;
    return Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
  }
  return 1;
}

function hasBackdropFilter(style: CSSStyleDeclaration): boolean {
  const s = style as CSSStyleDeclaration & {
    backdropFilter?: string;
    webkitBackdropFilter?: string;
  };
  const bf = s.backdropFilter !== undefined ? s.backdropFilter : style.getPropertyValue('backdrop-filter');
  if (bf && bf !== 'none' && bf.trim().toLowerCase() !== 'none') return true;
  const wbf =
    s.webkitBackdropFilter !== undefined
      ? s.webkitBackdropFilter
      : style.getPropertyValue('-webkit-backdrop-filter');
  if (wbf && wbf !== 'none' && wbf.trim().toLowerCase() !== 'none') return true;
  return false;
}

function hasMaskProperty(style: CSSStyleDeclaration): boolean {
  for (const prop of ['mask-image', '-webkit-mask-image', '-webkit-mask-box-image']) {
    const val = style.getPropertyValue(prop).trim().toLowerCase();
    if (val && val !== 'none') return true;
  }
  return false;
}

interface TransformExpansionMetrics {
  scaleX: number;
  scaleY: number;
  maxScale: number;
  rotated: boolean;
  failClosed: boolean;
}

/** Exact largest singular value (spectral / operator 2-norm) of a 2x2 linear matrix [[a, c], [b, d]]. */
function matrix2dSpectralNorm(a: number, b: number, c: number, d: number): number {
  const f2 = a * a + b * b + c * c + d * d;
  const det = a * d - b * c;
  const disc = Math.max(0, f2 * f2 - 4 * det * det);
  return Math.sqrt(0.5 * (f2 + Math.sqrt(disc)));
}

function accumulateStyleTransform(
  cs: CSSStyleDeclaration,
  metrics: TransformExpansionMetrics,
): void {
  const offsetPathRaw = cs.getPropertyValue('offset-path').trim().toLowerCase();
  if (offsetPathRaw && offsetPathRaw !== 'none') {
    metrics.failClosed = true;
    metrics.rotated = true;
    return;
  }

  const perspectiveRaw = cs.getPropertyValue('perspective').trim().toLowerCase();
  if (perspectiveRaw && perspectiveRaw !== 'none') {
    metrics.failClosed = true;
    metrics.rotated = true;
    return;
  }

  const transformStyleRaw = cs.getPropertyValue('transform-style').trim().toLowerCase();
  if (transformStyleRaw === 'preserve-3d') {
    metrics.failClosed = true;
    metrics.rotated = true;
    return;
  }

  const translateRaw = cs.getPropertyValue('translate').trim().toLowerCase();
  if (translateRaw && translateRaw !== 'none') {
    const tParts = translateRaw.split(/\s+/);
    if (tParts.length >= 3) {
      const tz = Number.parseFloat(tParts[2]!);
      if (!Number.isFinite(tz) || tz !== 0) {
        metrics.failClosed = true;
        metrics.rotated = true;
        return;
      }
    }
  }

  const zoomRaw = cs.getPropertyValue('zoom').trim().toLowerCase();
  if (zoomRaw && zoomRaw !== 'normal' && zoomRaw !== '1') {
    const zVal = Number.parseFloat(zoomRaw);
    const z = zoomRaw.endsWith('%') ? zVal / 100 : zVal;
    if (Number.isFinite(z) && z > 0) {
      metrics.scaleX *= z;
      metrics.scaleY *= z;
      metrics.maxScale *= z;
    }
  }

  const scaleRaw = cs.getPropertyValue('scale').trim().toLowerCase();
  if (scaleRaw && scaleRaw !== 'none') {
    const parts = scaleRaw.split(/\s+/);
    const parseScale = (s: string | undefined, fallback: number): number => {
      if (!s) return fallback;
      const v = Number.parseFloat(s);
      if (!Number.isFinite(v)) return fallback;
      return s.endsWith('%') ? v / 100 : v;
    };
    const sx = parseScale(parts[0], 1);
    const sy = parseScale(parts[1], sx);
    const sz = parts[2] ? parseScale(parts[2], 1) : 1;
    if (parts[2] && sz !== 1) {
      metrics.failClosed = true;
      metrics.rotated = true;
      return;
    }
    const absSx = Math.abs(sx);
    const absSy = Math.abs(sy);
    metrics.scaleX *= absSx;
    metrics.scaleY *= absSy;
    metrics.maxScale *= Math.max(absSx, absSy);
    if (sx < 0 || sy < 0) {
      metrics.rotated = true;
    }
  }

  const rotateRaw = cs.getPropertyValue('rotate').trim().toLowerCase();
  if (rotateRaw && rotateRaw !== 'none') {
    const rParts = rotateRaw.split(/\s+/);
    const is3dRotate =
      rParts[0] === 'x' ||
      rParts[0] === 'y' ||
      (rParts.length >= 4 &&
        ((Number.parseFloat(rParts[0]!) || 0) !== 0 || (Number.parseFloat(rParts[1]!) || 0) !== 0));
    if (is3dRotate) {
      metrics.failClosed = true;
      metrics.rotated = true;
      return;
    }
    metrics.rotated = true;
  }

  const transformRaw = (cs.transform || '').trim();
  if (transformRaw && transformRaw !== 'none') {
    const MatrixCtor = typeof DOMMatrix === 'function' ? DOMMatrix : window.DOMMatrix;
    if (typeof MatrixCtor === 'function') {
      try {
        const m = new MatrixCtor(transformRaw);
        if (!m.is2D) {
          metrics.failClosed = true;
          metrics.rotated = true;
          return;
        }
        const col1 = Math.hypot(m.a, m.b);
        const col2 = Math.hypot(m.c, m.d);
        const norm = matrix2dSpectralNorm(m.a, m.b, m.c, m.d);
        if (Number.isFinite(col1) && col1 >= 0) {
          metrics.scaleX *= col1;
        }
        if (Number.isFinite(col2) && col2 >= 0) {
          metrics.scaleY *= col2;
        }
        if (Number.isFinite(norm) && norm >= 0) {
          metrics.maxScale *= norm;
        }
        if (Math.abs(m.b) > 1e-4 || Math.abs(m.c) > 1e-4 || m.a < 0 || m.d < 0) {
          metrics.rotated = true;
        }
      } catch {
        metrics.failClosed = true;
        metrics.rotated = true;
      }
    } else {
      const m2d = transformRaw.match(
        /^matrix\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^)]+)\)$/,
      );
      const scaleMatch = transformRaw.match(/^scale(X|Y)?\(\s*([^,)]+)(?:,\s*([^)]+))?\)$/i);
      if (m2d) {
        const a = Number.parseFloat(m2d[1]!);
        const b = Number.parseFloat(m2d[2]!);
        const c = Number.parseFloat(m2d[3]!);
        const d = Number.parseFloat(m2d[4]!);
        if ([a, b, c, d].every(Number.isFinite)) {
          metrics.scaleX *= Math.hypot(a, b);
          metrics.scaleY *= Math.hypot(c, d);
          metrics.maxScale *= matrix2dSpectralNorm(a, b, c, d);
          if (Math.abs(b) > 1e-4 || Math.abs(c) > 1e-4 || a < 0 || d < 0) {
            metrics.rotated = true;
          }
        } else {
          metrics.failClosed = true;
        }
      } else if (scaleMatch) {
        const axis = (scaleMatch[1] || '').toUpperCase();
        const first = Number.parseFloat(scaleMatch[2]!);
        const second = scaleMatch[3] ? Number.parseFloat(scaleMatch[3]) : first;
        const sx = axis === 'Y' ? 1 : first;
        const sy = axis === 'X' ? 1 : axis === 'Y' ? first : second;
        if (Number.isFinite(sx) && Number.isFinite(sy)) {
          const absSx = Math.abs(sx);
          const absSy = Math.abs(sy);
          metrics.scaleX *= absSx;
          metrics.scaleY *= absSy;
          metrics.maxScale *= Math.max(absSx, absSy);
          if (sx < 0 || sy < 0) metrics.rotated = true;
        } else {
          metrics.failClosed = true;
        }
      } else if (!/^translate(?:X|Y)?\(/i.test(transformRaw)) {
        metrics.failClosed = true;
        metrics.rotated = true;
      }
    }
  }
}

function getTransformExpansionMetrics(
  ownStyle: CSSStyleDeclaration,
  el: Element | null,
  isPseudo = false,
): TransformExpansionMetrics {
  const metrics: TransformExpansionMetrics = {
    scaleX: 1,
    scaleY: 1,
    maxScale: 1,
    rotated: false,
    failClosed: false,
  };
  accumulateStyleTransform(ownStyle, metrics);
  if (metrics.failClosed) return metrics;

  if (el) {
    const visited = new Set<Element>();
    let cur: Element | null = isPseudo ? el : flatParentElement(el);
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      accumulateStyleTransform(window.getComputedStyle(cur), metrics);
      if (metrics.failClosed) return metrics;
      cur = flatParentElement(cur);
    }
  }
  return metrics;
}

const IDENTITY_METRICS: Readonly<TransformExpansionMetrics> = Object.freeze({
  scaleX: 1,
  scaleY: 1,
  maxScale: 1,
  rotated: false,
  failClosed: false,
});

function styleMayHaveTransform(cs: CSSStyleDeclaration): boolean {
  if (cs.transform && cs.transform !== 'none') return true;
  const ext = cs as CSSStyleDeclaration & {
    zoom?: string;
    scale?: string;
    rotate?: string;
    translate?: string;
    offsetPath?: string;
  };
  const zoom = ext.zoom || cs.getPropertyValue('zoom');
  if (zoom && zoom !== '1' && zoom !== 'normal') return true;
  const scale = ext.scale || cs.getPropertyValue('scale');
  if (scale && scale !== 'none') return true;
  const rotate = ext.rotate || cs.getPropertyValue('rotate');
  if (rotate && rotate !== 'none') return true;
  const translate = ext.translate || cs.getPropertyValue('translate');
  if (translate && translate !== 'none') return true;
  const perspective = cs.perspective || cs.getPropertyValue('perspective');
  if (perspective && perspective !== 'none') return true;
  const offsetPath = ext.offsetPath || cs.getPropertyValue('offset-path');
  if (offsetPath && offsetPath !== 'none') return true;
  const ts = cs.transformStyle || cs.getPropertyValue('transform-style');
  if (ts === 'preserve-3d') return true;
  return false;
}

function extendTransformMetrics(
  parentMetrics: Readonly<TransformExpansionMetrics>,
  cs: CSSStyleDeclaration,
): Readonly<TransformExpansionMetrics> {
  if (parentMetrics.failClosed || !styleMayHaveTransform(cs)) {
    return parentMetrics;
  }
  const next: TransformExpansionMetrics = {
    scaleX: parentMetrics.scaleX,
    scaleY: parentMetrics.scaleY,
    maxScale: parentMetrics.maxScale,
    rotated: parentMetrics.rotated,
    failClosed: parentMetrics.failClosed,
  };
  accumulateStyleTransform(cs, next);
  return next;
}

function parseCornerRadiusPair(
  raw: string | undefined,
  width: number,
  height: number,
  scaleX: number,
  scaleY: number,
): [number, number] {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed === '0' || trimmed === '0px') return [0, 0];
  const parts = trimmed.split(/\s+/);
  const parsePart = (tok: string | undefined, basis: number, axisScale: number): number => {
    if (!tok) return 0;
    const v = Number.parseFloat(tok);
    if (!Number.isFinite(v) || v <= 0) return 0;
    return tok.endsWith('%') ? (v / 100) * basis : v * axisScale;
  };
  const rx = Math.min(width / 2, parsePart(parts[0], width, scaleX));
  const ry = Math.min(height / 2, parsePart(parts[1] ?? parts[0], height, scaleY));
  return [rx, ry];
}

function isOutsideBorderRadius(
  style: CSSStyleDeclaration,
  rect: DOMRect,
  cx: number,
  cy: number,
  metrics: Readonly<TransformExpansionMetrics>,
): boolean {
  if (metrics.rotated || metrics.failClosed || rect.width <= 0 || rect.height <= 0) return false;
  const corners: Array<{
    raw: string;
    inQuadrant: (rx: number, ry: number) => boolean;
    center: (rx: number, ry: number) => [number, number];
  }> = [
    {
      raw: style.borderTopLeftRadius,
      inQuadrant: (rx, ry) => cx < rect.left + rx && cy < rect.top + ry,
      center: (rx, ry) => [rect.left + rx, rect.top + ry],
    },
    {
      raw: style.borderTopRightRadius,
      inQuadrant: (rx, ry) => cx > rect.right - rx && cy < rect.top + ry,
      center: (rx, ry) => [rect.right - rx, rect.top + ry],
    },
    {
      raw: style.borderBottomRightRadius,
      inQuadrant: (rx, ry) => cx > rect.right - rx && cy > rect.bottom - ry,
      center: (rx, ry) => [rect.right - rx, rect.bottom - ry],
    },
    {
      raw: style.borderBottomLeftRadius,
      inQuadrant: (rx, ry) => cx < rect.left + rx && cy > rect.bottom - ry,
      center: (rx, ry) => [rect.left + rx, rect.bottom - ry],
    },
  ];
  for (const corner of corners) {
    const [rx, ry] = parseCornerRadiusPair(
      corner.raw,
      rect.width,
      rect.height,
      metrics.scaleX,
      metrics.scaleY,
    );
    if (rx <= 0 || ry <= 0 || !corner.inQuadrant(rx, ry)) continue;
    const [ccx, ccy] = corner.center(rx, ry);
    const dx = cx - ccx;
    const dy = cy - ccy;
    if ((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) > 1) {
      return true;
    }
  }
  return false;
}

function getBorderAlphaAtPoint(
  style: CSSStyleDeclaration,
  el: Element | null,
  rect: DOMRect,
  cx: number,
  cy: number,
  isPseudo = false,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  const hasAnyBorderStyle =
    (Boolean(style.borderTopStyle) && style.borderTopStyle !== 'none' && style.borderTopStyle !== 'hidden') ||
    (Boolean(style.borderBottomStyle) && style.borderBottomStyle !== 'none' && style.borderBottomStyle !== 'hidden') ||
    (Boolean(style.borderLeftStyle) && style.borderLeftStyle !== 'none' && style.borderLeftStyle !== 'hidden') ||
    (Boolean(style.borderRightStyle) && style.borderRightStyle !== 'none' && style.borderRightStyle !== 'hidden');
  if (!hasAnyBorderStyle) return 0;

  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, isPseudo);

  const parseSide = (wStr: string, sStr: string, cStr: string, axisScale: number) => {
    const rawW = Number.parseFloat(wStr);
    const visible =
      Number.isFinite(rawW) && rawW > 0 && Boolean(sStr) && sStr !== 'none' && sStr !== 'hidden';
    const alpha = visible ? getColorAlpha(cStr || '') : 0;
    return { w: visible ? rawW * axisScale : 0, alpha };
  };

  const top = parseSide(style.borderTopWidth, style.borderTopStyle, style.borderTopColor, metrics.scaleY);
  const bottom = parseSide(
    style.borderBottomWidth,
    style.borderBottomStyle,
    style.borderBottomColor,
    metrics.scaleY,
  );
  const left = parseSide(
    style.borderLeftWidth,
    style.borderLeftStyle,
    style.borderLeftColor,
    metrics.scaleX,
  );
  const right = parseSide(
    style.borderRightWidth,
    style.borderRightStyle,
    style.borderRightColor,
    metrics.scaleX,
  );
  const maxVisibleAlpha = Math.max(top.alpha, bottom.alpha, left.alpha, right.alpha);
  if (maxVisibleAlpha <= 0) return 0;

  if (metrics.rotated || metrics.failClosed) {
    return maxVisibleAlpha;
  }

  let maxAlpha = 0;
  if (top.alpha > 0 && cy < rect.top + top.w) maxAlpha = Math.max(maxAlpha, top.alpha);
  if (bottom.alpha > 0 && cy > rect.bottom - bottom.w) maxAlpha = Math.max(maxAlpha, bottom.alpha);
  if (left.alpha > 0 && cx < rect.left + left.w) maxAlpha = Math.max(maxAlpha, left.alpha);
  if (right.alpha > 0 && cx > rect.right - right.w) maxAlpha = Math.max(maxAlpha, right.alpha);

  // Also check curved border-radius corner rings where thick rounded borders intrude inward
  // past the axis-aligned edge strips (e.g. border-radius: 50% with thick opaque border).
  const corners: Array<{
    raw: string;
    hW: number;
    vW: number;
    alpha: number;
    inQuadrant: (rx: number, ry: number) => boolean;
    center: (rx: number, ry: number) => [number, number];
  }> = [
    {
      raw: style.borderTopLeftRadius,
      hW: left.w,
      vW: top.w,
      alpha: Math.max(top.alpha, left.alpha),
      inQuadrant: (rx, ry) => cx < rect.left + rx && cy < rect.top + ry,
      center: (rx, ry) => [rect.left + rx, rect.top + ry],
    },
    {
      raw: style.borderTopRightRadius,
      hW: right.w,
      vW: top.w,
      alpha: Math.max(top.alpha, right.alpha),
      inQuadrant: (rx, ry) => cx > rect.right - rx && cy < rect.top + ry,
      center: (rx, ry) => [rect.right - rx, rect.top + ry],
    },
    {
      raw: style.borderBottomRightRadius,
      hW: right.w,
      vW: bottom.w,
      alpha: Math.max(bottom.alpha, right.alpha),
      inQuadrant: (rx, ry) => cx > rect.right - rx && cy > rect.bottom - ry,
      center: (rx, ry) => [rect.right - rx, rect.bottom - ry],
    },
    {
      raw: style.borderBottomLeftRadius,
      hW: left.w,
      vW: bottom.w,
      alpha: Math.max(bottom.alpha, left.alpha),
      inQuadrant: (rx, ry) => cx < rect.left + rx && cy > rect.bottom - ry,
      center: (rx, ry) => [rect.left + rx, rect.bottom - ry],
    },
  ];

  for (const corner of corners) {
    if (corner.alpha <= maxAlpha) continue;
    const [rx, ry] = parseCornerRadiusPair(
      corner.raw,
      rect.width,
      rect.height,
      metrics.scaleX,
      metrics.scaleY,
    );
    if (rx <= 0 || ry <= 0 || !corner.inQuadrant(rx, ry)) continue;
    const [ccx, ccy] = corner.center(rx, ry);
    const dx = cx - ccx;
    const dy = cy - ccy;
    const outerNorm = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
    if (outerNorm > 1) continue;
    const irx = Math.max(0, rx - corner.hW);
    const iry = Math.max(0, ry - corner.vW);
    if (irx <= 0 || iry <= 0 || (dx * dx) / (irx * irx) + (dy * dy) / (iry * iry) >= 1) {
      maxAlpha = Math.max(maxAlpha, corner.alpha);
    }
  }

  return maxAlpha;
}

function hasRoundedOrTransformedBorderBox(
  style: CSSStyleDeclaration,
  el: Element | null = null,
  isPseudo = false,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): boolean {
  for (const radius of [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ]) {
    if (radius && Number.parseFloat(radius) > 0) return true;
  }
  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, isPseudo);
  return metrics.rotated || metrics.failClosed;
}

function getOutlineAlphaAtPoint(
  style: CSSStyleDeclaration,
  el: Element | null,
  rect: DOMRect,
  cx: number,
  cy: number,
  isPseudo = false,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  const outlineStyle = (style.outlineStyle || '').trim().toLowerCase();
  if (!outlineStyle || outlineStyle === 'none' || outlineStyle === 'hidden') return 0;
  const alpha = getColorAlpha(style.outlineColor || '');
  if (alpha <= 0) return 0;
  const rawWidth = Number.parseFloat(style.outlineWidth || '0');
  if (!Number.isFinite(rawWidth) || rawWidth <= 0) return 0;

  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, isPseudo);
  if (metrics.failClosed) return alpha;

  const parsedOffset = Number.parseFloat(style.outlineOffset || '0');
  const rawOffset = Number.isFinite(parsedOffset) ? parsedOffset : 0;
  if (metrics.rotated) {
    const reach = Math.SQRT2 * (Math.max(0, rawOffset) + rawWidth) * metrics.maxScale;
    const inOuter =
      cx >= rect.left - reach &&
      cx <= rect.right + reach &&
      cy >= rect.top - reach &&
      cy <= rect.bottom + reach;
    return inOuter ? alpha : 0;
  }

  const widthX = rawWidth * metrics.scaleX;
  const widthY = rawWidth * metrics.scaleY;
  const offsetX = rawOffset * metrics.scaleX;
  const offsetY = rawOffset * metrics.scaleY;
  const midX = (rect.left + rect.right) / 2;
  const midY = (rect.top + rect.bottom) / 2;
  const innerLeft = Math.min(rect.left - offsetX, midX);
  const innerRight = Math.max(rect.right + offsetX, midX);
  const innerTop = Math.min(rect.top - offsetY, midY);
  const innerBottom = Math.max(rect.bottom + offsetY, midY);
  const outerLeft = innerLeft - widthX;
  const outerRight = innerRight + widthX;
  const outerTop = innerTop - widthY;
  const outerBottom = innerBottom + widthY;
  const inOuter = cx >= outerLeft && cx <= outerRight && cy >= outerTop && cy <= outerBottom;
  if (!inOuter) return 0;
  const inInner =
    !hasRoundedOrTransformedBorderBox(style, el, isPseudo, metrics) &&
    cx > innerLeft &&
    cx < innerRight &&
    cy > innerTop &&
    cy < innerBottom;
  return inInner ? 0 : alpha;
}

function splitCssLayers(raw: string): string[] {
  const layers: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      layers.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  layers.push(raw.slice(start).trim());
  return layers;
}

function extractCssLayerAlpha(layer: string): number {
  if (/\btransparent\b/.test(layer)) return 0;
  const colorMatch = layer.match(/(?:rgba?|hsla?|color)\([^)]+\)/);
  if (colorMatch) return getColorAlpha(colorMatch[0]);
  return 1;
}

function getInsetBoxShadowAlpha(rawShadow: string): number {
  const raw = rawShadow.trim().toLowerCase();
  if (!raw || raw === 'none') return 0;
  let remaining = 1;
  for (const layer of splitCssLayers(raw)) {
    if (!layer || !/\binset\b/.test(layer)) continue;
    const alpha = extractCssLayerAlpha(layer);
    if (alpha <= 0) continue;
    const withoutColor = layer.replace(/(?:rgba?|hsla?|color)\([^)]+\)/g, ' ');
    const pxValues = Array.from(withoutColor.matchAll(CSS_PX_NUMBER_RE)).map((m) =>
      Number.parseFloat(m[1]!),
    );
    if (pxValues.length === 0 || pxValues.some((v) => v !== 0)) {
      remaining *= 1 - alpha;
      if (remaining <= 0.001) return 1;
    }
  }
  return 1 - remaining;
}

interface ParsedOutsetShadowLayer {
  alpha: number;
  rawOx: number;
  rawOy: number;
  rawExpand: number;
}

const outsetBoxShadowCache = new Map<string, ParsedOutsetShadowLayer[]>();

function parseOutsetBoxShadowLayers(raw: string): ParsedOutsetShadowLayer[] {
  const cached = outsetBoxShadowCache.get(raw);
  if (cached !== undefined) return cached;
  const layers: ParsedOutsetShadowLayer[] = [];
  for (const layer of splitCssLayers(raw)) {
    if (!layer || /\binset\b/.test(layer)) continue;
    const alpha = extractCssLayerAlpha(layer);
    if (alpha <= 0) continue;
    const withoutColor = layer.replace(/(?:rgba?|hsla?|color)\([^)]+\)/g, ' ');
    const pxMatches = Array.from(withoutColor.matchAll(CSS_PX_NUMBER_RE)).map((m) =>
      Number.parseFloat(m[1]!),
    );
    const rawOx = pxMatches[0] ?? 0;
    const rawOy = pxMatches[1] ?? 0;
    const rawBlur = Math.max(0, pxMatches[2] ?? 0);
    const rawSpread = pxMatches[3] ?? 0;
    const rawExpand = Math.max(0, rawSpread + rawBlur);
    if (rawExpand <= 0 && rawOx === 0 && rawOy === 0) continue;
    layers.push({ alpha, rawOx, rawOy, rawExpand });
  }
  if (outsetBoxShadowCache.size >= 256) {
    outsetBoxShadowCache.clear();
  }
  outsetBoxShadowCache.set(raw, layers);
  return layers;
}

function getOutsetBoxShadowAlphaAtPoint(
  style: CSSStyleDeclaration,
  el: Element | null,
  rect: DOMRect,
  cx: number,
  cy: number,
  isPseudo = false,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  const raw = (style.boxShadow || '').trim().toLowerCase();
  if (!raw || raw === 'none') return 0;

  const layers = parseOutsetBoxShadowLayers(raw);
  if (layers.length === 0) return 0;

  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, isPseudo);

  // CSS clips outset box-shadows outside the element's border box. Only skip when the border
  // box is a large (> 8px), unrounded, unrotated rectangle matching the axis-aligned DOMRect;
  // rounded corners (border-radius) or transforms leave exposed corner area inside the AABB.
  const insideLargeAxisAlignedRect =
    rect.width > 8 &&
    rect.height > 8 &&
    cx > rect.left &&
    cx < rect.right &&
    cy > rect.top &&
    cy < rect.bottom &&
    !hasRoundedOrTransformedBorderBox(style, el, isPseudo, metrics);
  if (insideLargeAxisAlignedRect) return 0;

  let remaining = 1;
  for (const { alpha, rawOx, rawOy, rawExpand } of layers) {
    let hits = false;
    if (metrics.failClosed) {
      hits = true;
    } else if (metrics.rotated) {
      const reach = (Math.hypot(rawOx, rawOy) + Math.SQRT2 * rawExpand) * metrics.maxScale;
      hits =
        cx >= rect.left - reach &&
        cx <= rect.right + reach &&
        cy >= rect.top - reach &&
        cy <= rect.bottom + reach;
    } else {
      const ox = rawOx * metrics.scaleX;
      const oy = rawOy * metrics.scaleY;
      const expandX = rawExpand * metrics.scaleX;
      const expandY = rawExpand * metrics.scaleY;
      hits =
        cx >= rect.left + ox - expandX &&
        cx <= rect.right + ox + expandX &&
        cy >= rect.top + oy - expandY &&
        cy <= rect.bottom + oy + expandY;
    }
    if (hits) {
      remaining *= 1 - alpha;
      if (remaining <= 0.001) return 1;
    }
  }
  return 1 - remaining;
}

function getFilterCoverAlphaAtPoint(
  style: CSSStyleDeclaration,
  el: Element | null,
  rect: DOMRect,
  cx: number,
  cy: number,
  isPseudo = false,
  elOwnVisible = true,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  const raw = (style.filter || '').trim().toLowerCase();
  if (!raw || raw === 'none') return 0;

  // SVG url(#...) filters (e.g. feFlood) can paint arbitrary opaque pixels across their filter
  // region even on transparent elements; fail closed when an SVG filter is applied to a cover.
  if (raw.includes('url(')) {
    return 1;
  }

  if (!raw.includes('drop-shadow(') && !raw.includes('blur(')) return 0;

  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, isPseudo);
  const boxes: Array<{ left: number; right: number; top: number; bottom: number }> = [];
  let hasVisibleSource = false;

  const styleHasVisiblePaint = (cs: CSSStyleDeclaration, node: Element | null): boolean => {
    if (getColorAlpha(cs.backgroundColor || '') > 0) return true;
    const bgImg = (cs.backgroundImage || '').trim().toLowerCase();
    if (bgImg && bgImg !== 'none') return true;
    if (hasOpaqueBorderImage(cs)) return true;
    for (const [w, s, c] of [
      [cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor],
      [cs.borderRightWidth, cs.borderRightStyle, cs.borderRightColor],
      [cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor],
      [cs.borderLeftWidth, cs.borderLeftStyle, cs.borderLeftColor],
    ]) {
      if ((Number.parseFloat(w || '0') || 0) > 0 && s && s !== 'none' && s !== 'hidden' && getColorAlpha(c || '') > 0) {
        return true;
      }
    }
    if (getInsetBoxShadowAlpha(cs.boxShadow || '') > 0) return true;
    if (hasReplacedImageContent(cs) || hasMultiColumnRuleStyle(cs)) return true;
    if (node) {
      const tag = safeTagName(node).toUpperCase();
      if (
        tag === 'IMG' ||
        tag === 'SVG' ||
        tag === 'CANVAS' ||
        tag === 'IFRAME' ||
        tag === 'VIDEO' ||
        tag === 'OBJECT' ||
        tag === 'EMBED' ||
        SVG_PAINTABLE_TAGS.has(tag) ||
        isNativePaintedControl(node, tag, cs) ||
        (tag === 'SELECT' && safeSelectDisplayText(node).trim().length > 0) ||
        hasListItemMarkerImage(cs, node)
      ) {
        return true;
      }
      for (const ch of Array.from(safeChildNodes(node))) {
        if (ch.nodeType === Node.TEXT_NODE && safeTextContent(ch).trim().length > 0) {
          return true;
        }
      }
    }
    return false;
  };

  const pushBox = (left: number, right: number, top: number, bottom: number, visible = false): void => {
    if (right > left && bottom > top) {
      boxes.push({ left, right, top, bottom });
      if (visible) hasVisibleSource = true;
    }
  };
  const pushRect = (r: DOMRect, visible = false): void => {
    pushBox(r.left, r.right, r.top, r.bottom, visible);
  };
  const pushOverflowStyleBoxes = (
    nodeStyle: CSSStyleDeclaration,
    nodeRect: DOMRect,
    nodeMetrics: TransformExpansionMetrics,
  ): void => {
    // Seed filter SourceGraphic from visible outset box-shadow and outline even on 0x0 elements.
    const rawShadow = (nodeStyle.boxShadow || '').trim().toLowerCase();
    if (rawShadow && rawShadow !== 'none') {
      for (const layer of splitCssLayers(rawShadow)) {
        if (!layer || /\binset\b/.test(layer)) continue;
        if (extractCssLayerAlpha(layer) <= 0) continue;
        const withoutColor = layer.replace(/(?:rgba?|hsla?|color)\([^)]+\)/g, ' ');
        const px = Array.from(withoutColor.matchAll(CSS_PX_NUMBER_RE)).map((m) =>
          Number.parseFloat(m[1]!),
        );
        const rawOx = px[0] ?? 0;
        const rawOy = px[1] ?? 0;
        const rawBlur = Math.max(0, px[2] ?? 0);
        const rawSpread = px[3] ?? 0;
        const rawExpand = Math.max(0, rawSpread + rawBlur);
        if (rawExpand <= 0 && nodeRect.width <= 0 && nodeRect.height <= 0) continue;
        if (nodeMetrics.failClosed) {
          pushBox(0, window.innerWidth, 0, window.innerHeight, true);
        } else if (nodeMetrics.rotated) {
          const reach = (Math.hypot(rawOx, rawOy) + Math.SQRT2 * rawExpand) * nodeMetrics.maxScale;
          pushBox(
            nodeRect.left - reach,
            nodeRect.right + reach,
            nodeRect.top - reach,
            nodeRect.bottom + reach,
            true,
          );
        } else {
          const ox = rawOx * nodeMetrics.scaleX;
          const oy = rawOy * nodeMetrics.scaleY;
          const exX = rawExpand * nodeMetrics.scaleX;
          const exY = rawExpand * nodeMetrics.scaleY;
          pushBox(
            nodeRect.left + ox - exX,
            nodeRect.right + ox + exX,
            nodeRect.top + oy - exY,
            nodeRect.bottom + oy + exY,
            true,
          );
        }
      }
    }
    const outlineStyle = (nodeStyle.outlineStyle || '').trim().toLowerCase();
    const rawOutlineW = Number.parseFloat(nodeStyle.outlineWidth || '0');
    if (
      outlineStyle &&
      outlineStyle !== 'none' &&
      outlineStyle !== 'hidden' &&
      Number.isFinite(rawOutlineW) &&
      rawOutlineW > 0 &&
      getColorAlpha(nodeStyle.outlineColor || '') > 0
    ) {
      const parsedOff = Number.parseFloat(nodeStyle.outlineOffset || '0');
      const rawOff = Number.isFinite(parsedOff) ? Math.max(0, parsedOff) : 0;
      if (nodeMetrics.failClosed) {
        pushBox(0, window.innerWidth, 0, window.innerHeight, true);
      } else if (nodeMetrics.rotated) {
        const reach = Math.SQRT2 * (rawOff + rawOutlineW) * nodeMetrics.maxScale;
        pushBox(
          nodeRect.left - reach,
          nodeRect.right + reach,
          nodeRect.top - reach,
          nodeRect.bottom + reach,
          true,
        );
      } else {
        const exX = (rawOff + rawOutlineW) * nodeMetrics.scaleX;
        const exY = (rawOff + rawOutlineW) * nodeMetrics.scaleY;
        pushBox(
          nodeRect.left - exX,
          nodeRect.right + exX,
          nodeRect.top - exY,
          nodeRect.bottom + exY,
          true,
        );
      }
    }
  };
  const resolveLayoutBaseRect = (
    node: Element | null,
    nodeStyle: CSSStyleDeclaration,
    nodeRect: DOMRect,
  ): DOMRect | null => {
    if (nodeStyle.display !== 'contents' || nodeRect.width > 0 || nodeRect.height > 0) {
      return nodeRect;
    }
    if (!node) return null;
    const visited = new Set<Element>([node]);
    let cur: Element | null = flatParentElement(node);
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const curStyle = window.getComputedStyle(cur);
      if (curStyle.display !== 'contents') {
        return safeBoundingClientRect(cur);
      }
      cur = flatParentElement(cur);
    }
    return null;
  };
  const pushOverflowTextEstimate = (node: Element, nodeStyle: CSSStyleDeclaration, nodeRect: DOMRect): void => {
    if (nodeStyle.display !== 'contents' && nodeRect.width > 0 && nodeRect.height > 0) return;
    let textLen = 0;
    for (const ch of Array.from(safeChildNodes(node))) {
      if (ch.nodeType === Node.TEXT_NODE) {
        const len = (ch.textContent ?? '').trim().length;
        if (len > textLen) textLen = len;
      }
    }
    if (textLen > 0) {
      const baseRect = resolveLayoutBaseRect(node, nodeStyle, nodeRect);
      if (!baseRect) {
        pushBox(0, window.innerWidth, 0, window.innerHeight, true);
        return;
      }
      const fontSize = Number.parseFloat(nodeStyle.fontSize || '16') || 16;
      const m = getTransformExpansionMetrics(nodeStyle, node, false);
      if (m.failClosed) {
        pushBox(0, window.innerWidth, 0, window.innerHeight, true);
        return;
      }
      const sx = m.rotated ? m.maxScale : m.scaleX;
      const sy = m.rotated ? m.maxScale : m.scaleY;
      pushBox(
        baseRect.left,
        Math.max(baseRect.right, baseRect.left + textLen * fontSize * sx),
        baseRect.top,
        Math.max(baseRect.bottom, baseRect.top + fontSize * 1.4 * sy),
        true,
      );
    }
  };

  if (elOwnVisible) {
    pushRect(rect, styleHasVisiblePaint(style, el));
    pushOverflowStyleBoxes(style, rect, metrics);
  }
  const elCvHidden = style.getPropertyValue('content-visibility').trim().toLowerCase() === 'hidden';
  if (el && !isPseudo && !elCvHidden) {
    for (const pRect of getRenderedPseudoRects(el, rect)) {
      pushRect(pRect, true);
    }
    const selfDisplay = (style.display || '').trim().toLowerCase();
    const canClipSelf = CLIPPING_CONTAINER_DISPLAYS.has(selfDisplay);
    const nonZeroClipMargin = hasNonZeroOverflowClipMargin(style);
    const clipsAxis = (v: string): boolean =>
      v === 'hidden' || v === 'auto' || v === 'scroll' || (!nonZeroClipMargin && v === 'clip');
    const clipsBothAxes =
      canClipSelf &&
      (clipsAxis(style.overflow) || (clipsAxis(style.overflowX) && clipsAxis(style.overflowY)));
    if (!clipsBothAxes) {
      if (elOwnVisible) {
        pushOverflowTextEstimate(el, style, rect);
      }
      // Collect overflowing rendered descendants, slotted light-DOM projections, pseudo-elements,
      // and shadow subtrees when at least one axis permits overflow.
      const visitedCollect = new Set<Element>();
      const collectElement = (child: Element): void => {
        if (visitedCollect.has(child)) return;
        visitedCollect.add(child);
        const cStyle = window.getComputedStyle(child);
        if (cStyle.display === 'none') {
          return;
        }
        const cCvHidden =
          cStyle.getPropertyValue('content-visibility').trim().toLowerCase() === 'hidden';
        const cRect = safeBoundingClientRect(child);
        const cOwnVisible = cStyle.visibility !== 'hidden' && cStyle.visibility !== 'collapse';
        if (cOwnVisible) {
          pushRect(cRect, styleHasVisiblePaint(cStyle, child));
          pushOverflowStyleBoxes(cStyle, cRect, getTransformExpansionMetrics(cStyle, child, false));
          if (!cCvHidden && (cStyle.display === 'contents' || cRect.width === 0 || cRect.height === 0)) {
            pushOverflowTextEstimate(child, cStyle, cRect);
          }
        }
        if (cCvHidden) {
          return;
        }
        for (const pRect of getRenderedPseudoRects(child, cRect)) {
          pushRect(pRect, true);
        }
        if (typeof HTMLSlotElement === 'function' && child instanceof HTMLSlotElement) {
          if (typeof child.assignedElements === 'function') {
            for (const assigned of child.assignedElements({ flatten: true })) {
              collectElement(assigned);
              collectFromRoot(assigned);
            }
          }
          if (typeof child.assignedNodes === 'function') {
            let slotTextLen = 0;
            for (const node of child.assignedNodes({ flatten: true })) {
              if (node.nodeType === Node.TEXT_NODE) {
                const len = (node.textContent ?? '').trim().length;
                if (len > slotTextLen) slotTextLen = len;
              }
            }
            if (slotTextLen > 0) {
              const fontSize = Number.parseFloat(cStyle.fontSize || '16') || 16;
              const baseRect = cRect.width > 0 || cRect.height > 0 ? cRect : rect;
              const sx = metrics.rotated ? metrics.maxScale : metrics.scaleX;
              const sy = metrics.rotated ? metrics.maxScale : metrics.scaleY;
              pushBox(
                baseRect.left,
                baseRect.left + slotTextLen * fontSize * sx,
                baseRect.top,
                baseRect.top + fontSize * 1.4 * sy,
                true,
              );
            }
          }
        }
        const childShadow = shadowRootOf(child);
        if (childShadow) collectFromRoot(childShadow);
      };
      const collectFromRoot = (root: Element | ShadowRoot): void => {
        for (const child of Array.from(safeQuerySelectorAll(root, '*'))) {
          collectElement(child);
        }
      };
      if (typeof HTMLSlotElement === 'function' && el instanceof HTMLSlotElement) {
        collectElement(el);
      }
      const ownShadow = shadowRootOf(el);
      if (ownShadow) collectFromRoot(ownShadow);
      collectFromRoot(el);
    } else if (rect.width > 0 && rect.height > 0 && (!hasVisibleSource || !elOwnVisible)) {
      // overflow:hidden clips contents BEFORE filter runs, so a visible descendant (or slotted
      // node) inside a transparent or visibility:hidden clipped container still feeds SourceGraphic.
      const visitedHasVis = new Set<Element>();
      const checkElementVisible = (child: Element): boolean => {
        if (visitedHasVis.has(child)) return false;
        visitedHasVis.add(child);
        const cStyle = window.getComputedStyle(child);
        if (cStyle.display === 'none') {
          return false;
        }
        const cCvHidden =
          cStyle.getPropertyValue('content-visibility').trim().toLowerCase() === 'hidden';
        const cOwnVisible = cStyle.visibility !== 'hidden' && cStyle.visibility !== 'collapse';
        if (cOwnVisible) {
          if (
            styleHasVisiblePaint(cStyle, child) ||
            (cStyle.boxShadow && cStyle.boxShadow !== 'none') ||
            (cStyle.outlineStyle && cStyle.outlineStyle !== 'none' && cStyle.outlineStyle !== 'hidden')
          ) {
            return true;
          }
        }
        if (cCvHidden) {
          return false;
        }
        if (getRenderedPseudoRects(child, safeBoundingClientRect(child)).length > 0) {
          return true;
        }
        if (typeof HTMLSlotElement === 'function' && child instanceof HTMLSlotElement) {
          if (typeof child.assignedElements === 'function') {
            for (const assigned of child.assignedElements({ flatten: true })) {
              if (checkElementVisible(assigned) || hasVisibleDescendantInRoot(assigned)) {
                return true;
              }
            }
          }
          if (typeof child.assignedNodes === 'function') {
            for (const node of child.assignedNodes({ flatten: true })) {
              if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim().length > 0) {
                return true;
              }
            }
          }
        }
        const childShadow = shadowRootOf(child);
        return Boolean(childShadow && hasVisibleDescendantInRoot(childShadow));
      };
      const hasVisibleDescendantInRoot = (root: Element | ShadowRoot): boolean => {
        for (const child of Array.from(safeQuerySelectorAll(root, '*'))) {
          if (checkElementVisible(child)) return true;
        }
        return false;
      };
      const ownShadow = shadowRootOf(el);
      const isSelfSlotVisible =
        typeof HTMLSlotElement === 'function' &&
        el instanceof HTMLSlotElement &&
        checkElementVisible(el);
      if (
        isSelfSlotVisible ||
        hasVisibleDescendantInRoot(el) ||
        (ownShadow && hasVisibleDescendantInRoot(ownShadow))
      ) {
        hasVisibleSource = true;
        if (!elOwnVisible) {
          pushRect(rect, true);
        }
      }
    }
  }
  if (boxes.length === 0) return 0;

  let remaining = 1;
  const matches = raw.matchAll(/(drop-shadow|blur)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g);
  for (const match of matches) {
    const fnName = match[1];
    const body = match[2] ?? '';

    if (fnName === 'blur') {
      const rawRadius = Number.parseFloat(body);
      if (!Number.isFinite(rawRadius) || rawRadius <= 0) continue;
      if (metrics.failClosed) {
        if (hasVisibleSource) return 1;
        continue;
      }
      const bleedX = 3 * rawRadius * (metrics.rotated ? Math.SQRT2 * metrics.maxScale : metrics.scaleX);
      const bleedY = 3 * rawRadius * (metrics.rotated ? Math.SQRT2 * metrics.maxScale : metrics.scaleY);
      let hitsBlur = false;
      for (const b of boxes) {
        b.left -= bleedX;
        b.right += bleedX;
        b.top -= bleedY;
        b.bottom += bleedY;
        if (hasVisibleSource && cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom) {
          hitsBlur = true;
        }
      }
      if (hitsBlur) {
        return 1;
      }
      continue;
    }

    const alpha = extractCssLayerAlpha(body);
    if (alpha <= 0) continue;
    const withoutColor = body.replace(/(?:rgba?|hsla?|color)\([^)]+\)/g, ' ');
    const pxMatches = Array.from(withoutColor.matchAll(CSS_PX_NUMBER_RE)).map((m) =>
      Number.parseFloat(m[1]!),
    );
    const rawOx = pxMatches[0] ?? 0;
    const rawOy = pxMatches[1] ?? 0;
    const rawBlur = Math.max(0, pxMatches[2] ?? 0);

    let hitsAny = false;
    if (metrics.failClosed) {
      hitsAny = true;
    } else if (metrics.rotated) {
      const reach = (Math.hypot(rawOx, rawOy) + Math.SQRT2 * rawBlur) * metrics.maxScale;
      for (const b of boxes) {
        const sLeft = b.left - reach;
        const sRight = b.right + reach;
        const sTop = b.top - reach;
        const sBottom = b.bottom + reach;
        if (cx >= sLeft && cx <= sRight && cy >= sTop && cy <= sBottom) {
          hitsAny = true;
        }
        // Sequential CSS filters operate on the output of prior stages (source + shadow).
        b.left = Math.min(b.left, sLeft);
        b.right = Math.max(b.right, sRight);
        b.top = Math.min(b.top, sTop);
        b.bottom = Math.max(b.bottom, sBottom);
      }
    } else {
      const ox = rawOx * metrics.scaleX;
      const oy = rawOy * metrics.scaleY;
      const blurX = rawBlur * metrics.scaleX;
      const blurY = rawBlur * metrics.scaleY;
      for (const b of boxes) {
        const sLeft = b.left + ox - blurX;
        const sRight = b.right + ox + blurX;
        const sTop = b.top + oy - blurY;
        const sBottom = b.bottom + oy + blurY;
        if (cx >= sLeft && cx <= sRight && cy >= sTop && cy <= sBottom) {
          hitsAny = true;
        }
        b.left = Math.min(b.left, sLeft);
        b.right = Math.max(b.right, sRight);
        b.top = Math.min(b.top, sTop);
        b.bottom = Math.max(b.bottom, sBottom);
      }
    }

    if (hitsAny) {
      remaining *= 1 - alpha;
      if (remaining <= 0.001) return 1;
    }
  }
  return 1 - remaining;
}

const SVG_PAINTABLE_TAGS = new Set([
  'RECT',
  'PATH',
  'CIRCLE',
  'ELLIPSE',
  'POLYGON',
  'POLYLINE',
  'LINE',
  'TEXT',
  'TSPAN',
  'IMAGE',
  'USE',
  'FOREIGNOBJECT',
]);

const WILL_CHANGE_STACKING_PROPS = new Set([
  'opacity',
  'transform',
  'translate',
  'rotate',
  'scale',
  'perspective',
  'clip-path',
  'offset-path',
  'filter',
  'backdrop-filter',
  '-webkit-backdrop-filter',
  'mask',
  'mask-image',
  '-webkit-mask-image',
  'mix-blend-mode',
  'isolation',
  'contain',
  'position',
  'z-index',
  'view-transition-name',
]);

const WILL_CHANGE_CONTAINING_BLOCK_PROPS = new Set([
  'transform',
  'translate',
  'rotate',
  'scale',
  'perspective',
  'filter',
  'backdrop-filter',
  'contain',
]);

interface PseudoHit {
  pseudo: '::before' | '::after';
  style: CSSStyleDeclaration;
  paintAlpha: number;
}

function createsTransformContainingBlock(cs: CSSStyleDeclaration): boolean {
  if (cs.transform && cs.transform !== 'none') return true;
  if (cs.filter && cs.filter !== 'none') return true;
  if (hasBackdropFilter(cs)) return true;
  for (const prop of ['translate', 'rotate', 'scale', 'perspective']) {
    const val = cs.getPropertyValue(prop).trim().toLowerCase();
    if (val && val !== 'none') return true;
  }
  const contentVis = cs.getPropertyValue('content-visibility').trim().toLowerCase();
  if (contentVis === 'auto') return true;
  const contain = cs.getPropertyValue('contain').trim().toLowerCase();
  if (
    contain &&
    contain
      .split(/\s+/)
      .some((tok) => tok === 'layout' || tok === 'paint' || tok === 'strict' || tok === 'content')
  ) {
    return true;
  }
  const willChange = cs.getPropertyValue('will-change').trim().toLowerCase();
  if (
    willChange &&
    willChange.split(/[\s,]+/).some((tok) => WILL_CHANGE_CONTAINING_BLOCK_PROPS.has(tok))
  ) {
    return true;
  }
  return false;
}

function createsGuaranteedFixedContainingBlock(cs: CSSStyleDeclaration): boolean {
  if (cs.transform && cs.transform !== 'none') return true;
  if (cs.filter && cs.filter !== 'none') return true;
  if (hasBackdropFilter(cs)) return true;
  const perspective = cs.getPropertyValue('perspective').trim().toLowerCase();
  if (perspective && perspective !== 'none') return true;
  const contentVis = cs.getPropertyValue('content-visibility').trim().toLowerCase();
  if (contentVis === 'auto') return true;
  const contain = cs.getPropertyValue('contain').trim().toLowerCase();
  if (
    contain &&
    contain
      .split(/\s+/)
      .some((tok) => tok === 'layout' || tok === 'paint' || tok === 'strict' || tok === 'content')
  ) {
    return true;
  }
  const willChange = cs.getPropertyValue('will-change').trim().toLowerCase();
  if (willChange && willChange.split(/[\s,]+/).some((tok) => tok === 'transform')) {
    return true;
  }
  return false;
}

function findContainingRect(el: Element, hostRect: DOMRect, isFixed: boolean): DOMRect {
  const visited = new Set<Element>();
  let cur: Element | null = el;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const cs = window.getComputedStyle(cur);
    if (
      (!isFixed && cs.position && cs.position !== 'static') ||
      createsTransformContainingBlock(cs)
    ) {
      return cur === el ? hostRect : safeBoundingClientRect(cur);
    }
    cur = flatParentElement(cur);
  }
  return isFixed
    ? new DOMRect(0, 0, window.innerWidth, window.innerHeight)
    : new DOMRect(-window.scrollX, -window.scrollY, window.innerWidth, window.innerHeight);
}

function parseLengthPx(raw: string | undefined, basis: number): number {
  if (!raw) return 0;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === 'none' || trimmed === 'auto') return 0;
  if (trimmed.endsWith('%')) {
    const pct = Number.parseFloat(trimmed);
    return Number.isFinite(pct) ? (pct / 100) * basis : 0;
  }
  const val = Number.parseFloat(trimmed);
  return Number.isFinite(val) ? val : 0;
}

function parseAngleDeg(raw: string): number {
  const trimmed = raw.trim().toLowerCase();
  const val = Number.parseFloat(trimmed);
  if (!Number.isFinite(val)) return 0;
  if (trimmed.endsWith('rad')) return (val * 180) / Math.PI;
  if (trimmed.endsWith('grad')) return val * 0.9;
  if (trimmed.endsWith('turn')) return val * 360;
  return val;
}

function applyPseudoTransformToRect(ps: CSSStyleDeclaration, rect: DOMRect): DOMRect {
  const psMetrics: TransformExpansionMetrics = {
    scaleX: 1,
    scaleY: 1,
    maxScale: 1,
    rotated: false,
    failClosed: false,
  };
  accumulateStyleTransform(ps, psMetrics);
  if (psMetrics.failClosed) {
    return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  }

  const transformRaw = (ps.transform || '').trim();
  const translateRaw = ps.getPropertyValue('translate').trim().toLowerCase();
  const rotateRaw = ps.getPropertyValue('rotate').trim().toLowerCase();
  const scaleRaw = ps.getPropertyValue('scale').trim().toLowerCase();

  const hasTransform = Boolean(transformRaw && transformRaw !== 'none');
  const hasTranslate = Boolean(translateRaw && translateRaw !== 'none');
  const hasRotate = Boolean(rotateRaw && rotateRaw !== 'none');
  const hasScale = Boolean(scaleRaw && scaleRaw !== 'none');
  if (!hasTransform && !hasTranslate && !hasRotate && !hasScale) {
    return rect;
  }

  let originX = rect.left + rect.width / 2;
  let originY = rect.top + rect.height / 2;
  const originParts = (ps.transformOrigin || '').trim().split(/\s+/);
  if (originParts.length >= 2) {
    const ox = parseLengthPx(originParts[0], rect.width);
    const oy = parseLengthPx(originParts[1], rect.height);
    if (Number.isFinite(ox) && Number.isFinite(oy)) {
      originX = rect.left + ox;
      originY = rect.top + oy;
    }
  }

  const MatrixCtor = typeof DOMMatrix === 'function' ? DOMMatrix : window.DOMMatrix;
  if (typeof MatrixCtor === 'function') {
    try {
      let matrix = new MatrixCtor().translate(originX, originY);
      if (hasTranslate) {
        const parts = translateRaw.split(/\s+/);
        const tx = parseLengthPx(parts[0], rect.width);
        const ty = parts[1] ? parseLengthPx(parts[1], rect.height) : 0;
        matrix = matrix.translate(tx, ty);
      }
      if (hasRotate) {
        const parts = rotateRaw.split(/\s+/);
        const deg = parseAngleDeg(parts[parts.length - 1] ?? '0deg');
        if (parts.length === 1 || parts[0] === 'z') {
          matrix = matrix.rotate(deg);
        } else {
          return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
        }
      }
      if (hasScale) {
        const parts = scaleRaw.split(/\s+/);
        const parseScaleVal = (s: string | undefined, fallback: number): number => {
          if (!s) return fallback;
          const v = Number.parseFloat(s);
          if (!Number.isFinite(v)) return fallback;
          return s.endsWith('%') ? v / 100 : v;
        };
        const sx = parseScaleVal(parts[0], 1);
        const sy = parseScaleVal(parts[1], sx);
        matrix = matrix.scale(sx, sy);
      }
      if (hasTransform) {
        matrix = matrix.multiply(new MatrixCtor(transformRaw));
      }
      matrix = matrix.translate(-originX, -originY);

      if (!matrix.is2D) {
        return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
      }

      const corners = [
        matrix.transformPoint({ x: rect.left, y: rect.top }),
        matrix.transformPoint({ x: rect.right, y: rect.top }),
        matrix.transformPoint({ x: rect.left, y: rect.bottom }),
        matrix.transformPoint({ x: rect.right, y: rect.bottom }),
      ];
      const xs = corners.map((p) => p.x);
      const ys = corners.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      if (
        Number.isFinite(minX) &&
        Number.isFinite(maxX) &&
        Number.isFinite(minY) &&
        Number.isFinite(maxY)
      ) {
        return new DOMRect(minX, minY, Math.max(0, maxX - minX), Math.max(0, maxY - minY));
      }
    } catch {
      // Fail closed if the transform string cannot be parsed by DOMMatrix
      return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  // Fallback for test environments without DOMMatrix (e.g. jsdom): handle common translations,
  // otherwise fail closed to the viewport.
  let dx = 0;
  let dy = 0;
  let handled = true;
  if (hasTranslate) {
    const parts = translateRaw.split(/\s+/);
    dx += parseLengthPx(parts[0], rect.width);
    dy += parts[1] ? parseLengthPx(parts[1], rect.height) : 0;
  }
  if (hasTransform) {
    const m2d = transformRaw.match(
      /^matrix\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^)]+)\)$/,
    );
    const t2d = transformRaw.match(/^translate\(\s*([^,)]+)(?:,\s*([^)]+))?\)$/);
    const txOnly = transformRaw.match(/^translateX\(\s*([^)]+)\)$/);
    const tyOnly = transformRaw.match(/^translateY\(\s*([^)]+)\)$/);
    if (m2d && Number(m2d[1]) === 1 && Number(m2d[2]) === 0 && Number(m2d[3]) === 0 && Number(m2d[4]) === 1) {
      dx += Number.parseFloat(m2d[5]!) || 0;
      dy += Number.parseFloat(m2d[6]!) || 0;
    } else if (t2d) {
      dx += parseLengthPx(t2d[1], rect.width);
      dy += parseLengthPx(t2d[2], rect.height);
    } else if (txOnly) {
      dx += parseLengthPx(txOnly[1], rect.width);
    } else if (tyOnly) {
      dy += parseLengthPx(tyOnly[1], rect.height);
    } else {
      handled = false;
    }
  }
  if (hasRotate || hasScale) {
    handled = false;
  }
  return handled
    ? new DOMRect(rect.left + dx, rect.top + dy, rect.width, rect.height)
    : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
}

function hasOpaqueBorderImageAtPoint(
  style: CSSStyleDeclaration,
  el: Element | null,
  rect: DOMRect,
  cx: number,
  cy: number,
  requireOutset = false,
  isPseudo = false,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): boolean {
  if (!hasOpaqueBorderImage(style)) return false;
  const maxBorderW = Math.max(
    Number.parseFloat(style.borderTopWidth || '0') || 0,
    Number.parseFloat(style.borderRightWidth || '0') || 0,
    Number.parseFloat(style.borderBottomWidth || '0') || 0,
    Number.parseFloat(style.borderLeftWidth || '0') || 0,
  );
  const rawOutset = style.getPropertyValue('border-image-outset').trim().toLowerCase();
  let outset = 0;
  if (rawOutset && rawOutset !== '0' && rawOutset !== '0px') {
    for (const tok of rawOutset.split(/\s+/)) {
      const v = Number.parseFloat(tok);
      if (!Number.isFinite(v) || v <= 0) continue;
      outset = Math.max(outset, tok.endsWith('px') ? v : v * Math.max(1, maxBorderW));
    }
  }
  if (requireOutset && outset <= 0) return false;
  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, isPseudo);
  if (metrics.failClosed) return true;
  const outsetX = metrics.rotated ? Math.SQRT2 * outset * metrics.maxScale : outset * metrics.scaleX;
  const outsetY = metrics.rotated ? Math.SQRT2 * outset * metrics.maxScale : outset * metrics.scaleY;
  return (
    (rect.width > 0 || rect.height > 0 || outsetX > 0 || outsetY > 0) &&
    cx >= rect.left - outsetX &&
    cx <= rect.right + outsetX &&
    cy >= rect.top - outsetY &&
    cy <= rect.bottom + outsetY
  );
}

function hasDirectNonEmptyText(el: Element): boolean {
  for (const child of Array.from(safeChildNodes(el))) {
    if (
      child.nodeType === Node.TEXT_NODE &&
      safeTextContent(child).replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, '').length > 0
    ) {
      return true;
    }
  }
  return false;
}

function isPseudoImageContent(content: string): boolean {
  return CSS_IMAGE_VALUE_RE.test(content);
}

function unescapeCssString(raw: string): string {
  return raw.replace(
    /\\([0-9a-fA-F]{1,6})\s?|\\(.)/g,
    (_m, hex: string | undefined, ch: string | undefined) => {
      if (hex !== undefined) {
        const cp = Number.parseInt(hex, 16);
        if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
          return String.fromCodePoint(cp);
        }
        return '';
      }
      return ch ?? '';
    },
  );
}

function extractPseudoVisibleText(content: string): string {
  let text = '';
  let matchedQuote = false;
  for (const m of content.matchAll(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g)) {
    matchedQuote = true;
    text += unescapeCssString(m[1] ?? m[2] ?? '');
  }
  if (!matchedQuote) {
    return isPseudoImageContent(content) ? '' : ' ';
  }
  return text.replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, '');
}

function getPseudoVisibleTextLength(content: string): number {
  const extracted = extractPseudoVisibleText(content);
  if (extracted === ' ') return 1;
  return extracted.length;
}

function getForegroundTextAlpha(style: CSSStyleDeclaration): number {
  const fillColor =
    (style as CSSStyleDeclaration & { webkitTextFillColor?: string }).webkitTextFillColor ||
    style.getPropertyValue('-webkit-text-fill-color') ||
    style.color ||
    '';
  return getColorAlpha(fillColor);
}

function resolveLayoutRectForContents(
  el: Element | null,
  style: CSSStyleDeclaration,
  rect: DOMRect,
): DOMRect {
  if (!el || style.display !== 'contents' || rect.width > 0 || rect.height > 0) {
    return rect;
  }
  const visited = new Set<Element>([el]);
  let cur: Element | null = flatParentElement(el);
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    if (window.getComputedStyle(cur).display !== 'contents') {
      return safeBoundingClientRect(cur);
    }
    cur = flatParentElement(cur);
  }
  return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
}

function getTextShadowAlphaAtPoint(
  style: CSSStyleDeclaration,
  el: Element | null,
  rect: DOMRect,
  cx: number,
  cy: number,
  isPseudo = false,
  hasText = false,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  const raw = (style.textShadow || '').trim().toLowerCase();
  if (!raw || raw === 'none') return 0;
  const rendersText = hasText || (!isPseudo && el !== null && hasDirectNonEmptyText(el));
  if (!rendersText) return 0;

  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, isPseudo);
  let baseRect: DOMRect | null = rect;
  if (!isPseudo && el && style.display === 'contents' && rect.width <= 0 && rect.height <= 0) {
    baseRect = null;
    const visited = new Set<Element>([el]);
    let cur: Element | null = flatParentElement(el);
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const curStyle = window.getComputedStyle(cur);
      if (curStyle.display !== 'contents') {
        baseRect = safeBoundingClientRect(cur);
        break;
      }
      cur = flatParentElement(cur);
    }
    if (!baseRect) {
      baseRect = new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }
  let baseLeft = baseRect.left;
  let baseRight = baseRect.right;
  let baseTop = baseRect.top;
  let baseBottom = baseRect.bottom;
  if (baseRect.width <= 0 || baseRect.height <= 0) {
    const fontSize = Number.parseFloat(style.fontSize || '16') || 16;
    const sx = metrics.rotated ? metrics.maxScale : metrics.scaleX;
    const sy = metrics.rotated ? metrics.maxScale : metrics.scaleY;
    let textLen = 1;
    if (el && !isPseudo) {
      for (const ch of Array.from(safeChildNodes(el))) {
        if (ch.nodeType === Node.TEXT_NODE) {
          const len = (ch.textContent ?? '').trim().length;
          if (len > textLen) textLen = len;
        }
      }
    }
    baseRight = Math.max(baseRight, baseLeft + textLen * fontSize * sx);
    baseBottom = Math.max(baseBottom, baseTop + fontSize * 1.4 * sy);
  }

  let remaining = 1;
  for (const layer of splitCssLayers(raw)) {
    if (!layer || layer === 'none') continue;
    const alpha = extractCssLayerAlpha(layer);
    if (alpha <= 0) continue;
    const withoutColor = layer.replace(/(?:rgba?|hsla?|color)\([^)]+\)/g, ' ');
    const px = Array.from(withoutColor.matchAll(CSS_PX_NUMBER_RE)).map((m) =>
      Number.parseFloat(m[1]!),
    );
    const rawOx = px[0] ?? 0;
    const rawOy = px[1] ?? 0;
    const rawBlur = Math.max(0, px[2] ?? 0);

    let hits = false;
    if (metrics.failClosed) {
      hits = true;
    } else if (metrics.rotated) {
      const reach = (Math.hypot(rawOx, rawOy) + Math.SQRT2 * rawBlur) * metrics.maxScale;
      hits =
        cx >= baseLeft - reach &&
        cx <= baseRight + reach &&
        cy >= baseTop - reach &&
        cy <= baseBottom + reach;
    } else {
      const ox = rawOx * metrics.scaleX;
      const oy = rawOy * metrics.scaleY;
      const blurX = rawBlur * metrics.scaleX;
      const blurY = rawBlur * metrics.scaleY;
      hits =
        cx >= baseLeft + ox - blurX &&
        cx <= baseRight + ox + blurX &&
        cy >= baseTop + oy - blurY &&
        cy <= baseBottom + oy + blurY;
    }
    if (hits) {
      remaining *= 1 - alpha;
      if (remaining <= 0.001) return 1;
    }
  }
  return 1 - remaining;
}

function hasReplacedImageContent(style: CSSStyleDeclaration): boolean {
  const raw = style.content;
  if (!raw || raw === 'normal' || raw === 'none') return false;
  return CSS_IMAGE_VALUE_RE.test(raw);
}

function isNativePaintedControl(
  el: Element,
  tag: string,
  style?: CSSStyleDeclaration,
): boolean {
  if (tag === 'PROGRESS' || tag === 'METER') return true;
  if (tag === 'AUDIO') return safeHasAttribute(el, 'controls');
  if (tag === 'SELECT') {
    const app = (
      style?.appearance ||
      style?.getPropertyValue('-webkit-appearance') ||
      ''
    )
      .trim()
      .toLowerCase();
    return app !== 'none';
  }
  if (tag === 'INPUT') {
    return NATIVE_PAINTED_INPUT_TYPES.has(safeInputType(el));
  }
  return false;
}

function hasListItemMarkerImage(style: CSSStyleDeclaration, el: Element): boolean {
  const disp = style.display;
  if (!disp || (disp !== 'list-item' && !disp.includes('list-item'))) return false;
  const lsi = style.listStyleImage || style.getPropertyValue('list-style-image');
  if (lsi && lsi !== 'none') return true;
  try {
    const marker = window.getComputedStyle(el, '::marker');
    if (marker) {
      if (hasReplacedImageContent(marker)) return true;
      const mContent = (marker.content || '').trim();
      const markerAlpha = getForegroundTextAlpha(marker);
      const markerFontSize = Number.parseFloat(marker.fontSize || style.fontSize || '16') || 16;
      if (mContent && mContent !== 'normal' && mContent !== 'none') {
        const mText = extractPseudoVisibleText(mContent);
        if (
          mText.length > 0 &&
          markerAlpha > 0 &&
          (SOLID_BLOCK_GLYPH_RE.test(mText) || markerFontSize >= MIN_OPAQUE_TEXT_COVER_FONT_PX)
        ) {
          return true;
        }
      } else {
        const lst = (style.listStyleType || style.getPropertyValue('list-style-type') || '')
          .trim()
          .toLowerCase();
        if (
          lst !== 'none' &&
          markerAlpha > 0 &&
          markerFontSize >= MIN_OPAQUE_TEXT_COVER_FONT_PX
        ) {
          return true;
        }
      }
    }
  } catch {
    // Ignore unsupported ::marker pseudo-element queries
  }
  return false;
}

function hasSvgStrokeStyle(style: CSSStyleDeclaration, el: Element): boolean {
  const strokeRaw = (
    (style as CSSStyleDeclaration & { stroke?: string }).stroke ||
    style.getPropertyValue('stroke') ||
    safeGetAttribute(el, 'stroke') ||
    ''
  )
    .trim()
    .toLowerCase();
  if (!strokeRaw || strokeRaw === 'none' || strokeRaw === 'transparent') return false;
  const swRaw =
    (style as CSSStyleDeclaration & { strokeWidth?: string }).strokeWidth ||
    style.getPropertyValue('stroke-width') ||
    safeGetAttribute(el, 'stroke-width') ||
    '1';
  const sw = Number.parseFloat(swRaw);
  return !Number.isFinite(sw) || sw > 0;
}

function getSvgStrokeCoverAlphaAtPoint(
  style: CSSStyleDeclaration,
  el: Element,
  tag: string,
  rect: DOMRect,
  cx: number,
  cy: number,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  if (!SVG_PAINTABLE_TAGS.has(tag)) return 0;
  const strokeRaw = (
    (style as CSSStyleDeclaration & { stroke?: string }).stroke ||
    style.getPropertyValue('stroke') ||
    safeGetAttribute(el, 'stroke') ||
    ''
  )
    .trim()
    .toLowerCase();
  if (!strokeRaw || strokeRaw === 'none' || strokeRaw === 'transparent') return 0;
  const swParsed = Number.parseFloat(
    (style as CSSStyleDeclaration & { strokeWidth?: string }).strokeWidth ||
      style.getPropertyValue('stroke-width') ||
      safeGetAttribute(el, 'stroke-width') ||
      '1',
  );
  if (Number.isFinite(swParsed) && swParsed <= 0) return 0;
  const strokeW = Number.isFinite(swParsed) ? swParsed : 1;

  const strokeOpParsed = Number.parseFloat(
    (
      (style as CSSStyleDeclaration & { strokeOpacity?: string }).strokeOpacity ||
      style.getPropertyValue('stroke-opacity') ||
      safeGetAttribute(el, 'stroke-opacity') ||
      '1'
    ).trim(),
  );
  const strokeOpacity = Number.isFinite(strokeOpParsed)
    ? Math.max(0, Math.min(1, strokeOpParsed))
    : 1;
  const strokeBase = strokeRaw.startsWith('url(') ? 1 : getColorAlpha(strokeRaw);
  const strokeAlpha = strokeBase * strokeOpacity;
  if (strokeAlpha <= 0) return 0;

  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, false);
  if (metrics.failClosed) return strokeAlpha;

  const vectorEffect = (
    (style as CSSStyleDeclaration & { vectorEffect?: string }).vectorEffect ||
    style.getPropertyValue('vector-effect') ||
    safeGetAttribute(el, 'vector-effect') ||
    ''
  )
    .trim()
    .toLowerCase();
  const nonScalingStroke = vectorEffect.includes('non-scaling-stroke');

  let scale = 1;
  if (nonScalingStroke) {
    // non-scaling-stroke paints at unshrunk CSS pixel width under downscaled viewBox/transforms,
    // while still expanding under zoom; keep scale >= 1 conservatively.
    scale = Math.max(1, metrics.maxScale);
  } else {
    let usedCtm = false;
    try {
      const svgEl = el as Element & { getScreenCTM?: () => DOMMatrix | null };
      if (typeof svgEl.getScreenCTM === 'function') {
        const ctm = svgEl.getScreenCTM();
        if (ctm) {
          const s = matrix2dSpectralNorm(ctm.a, ctm.b, ctm.c, ctm.d);
          if (Number.isFinite(s) && s > 0) {
            scale = s;
            usedCtm = true;
          } else {
            return strokeAlpha;
          }
        }
      }
    } catch {
      // Fall back to CSS transform metrics
    }
    if (!usedCtm) {
      scale = metrics.maxScale;
    }
  }

  const join = (
    (style as CSSStyleDeclaration & { strokeLinejoin?: string }).strokeLinejoin ||
    style.getPropertyValue('stroke-linejoin') ||
    safeGetAttribute(el, 'stroke-linejoin') ||
    'miter'
  )
    .trim()
    .toLowerCase();
  const miterRaw = Number.parseFloat(
    (style as CSSStyleDeclaration & { strokeMiterlimit?: string }).strokeMiterlimit ||
      style.getPropertyValue('stroke-miterlimit') ||
      safeGetAttribute(el, 'stroke-miterlimit') ||
      '4',
  );
  const miter = Number.isFinite(miterRaw) && miterRaw > 1 ? Math.min(miterRaw, 10) : 1;
  const factor = join === 'miter' ? miter : Math.SQRT2;
  const halfExtent = (strokeW * scale * factor) / 2;

  if (
    cx >= rect.left - halfExtent &&
    cx <= rect.right + halfExtent &&
    cy >= rect.top - halfExtent &&
    cy <= rect.bottom + halfExtent
  ) {
    return strokeAlpha;
  }
  return 0;
}

function getForegroundTextCoverAlphaAtPoint(
  style: CSSStyleDeclaration,
  el: Element | null,
  rect: DOMRect,
  cx: number,
  cy: number,
  isPseudo = false,
  explicitText?: string,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  const textAlpha = getForegroundTextAlpha(style);
  if (textAlpha <= 0) return 0;

  let text: string;
  if (explicitText !== undefined) {
    text = explicitText;
  } else if (!el || isPseudo) {
    return 0;
  } else {
    const tag = safeTagName(el).toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      text = safeControlValue(el);
    } else {
      text = safeDirectText(el);
    }
  }
  const nonWs = text.replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, '');
  if (nonWs.length === 0) return 0;

  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, isPseudo);
  const fontSize = Number.parseFloat(style.fontSize || '16') || 16;
  const effScale = metrics.rotated ? metrics.maxScale : Math.max(metrics.scaleX, metrics.scaleY);
  const effFontPx = fontSize * effScale;
  const hasBlockGlyph = SOLID_BLOCK_GLYPH_RE.test(nonWs);

  if (
    !hasBlockGlyph &&
    !metrics.failClosed &&
    (!Number.isFinite(effFontPx) || effFontPx < MIN_OPAQUE_TEXT_COVER_FONT_PX)
  ) {
    return 0;
  }
  if (metrics.failClosed) return textAlpha;

  const baseRect = isPseudo ? rect : resolveLayoutRectForContents(el, style, rect);
  const sx = metrics.rotated ? metrics.maxScale : metrics.scaleX;
  const sy = metrics.rotated ? metrics.maxScale : metrics.scaleY;
  const estW = Math.min(200, nonWs.length) * fontSize * sx;
  const estH = fontSize * 1.4 * sy;

  const ovX = (style.overflowX || style.overflow || 'visible').trim().toLowerCase();
  const ovY = (style.overflowY || style.overflow || 'visible').trim().toLowerCase();
  const clipsX = ovX === 'hidden' || ovX === 'clip' || ovX === 'scroll' || ovX === 'auto';
  const clipsY = ovY === 'hidden' || ovY === 'clip' || ovY === 'scroll' || ovY === 'auto';
  const ws = (style.whiteSpace || '').trim().toLowerCase();
  const ta = (style.textAlign || '').trim().toLowerCase();
  const dir = (style.direction || '').trim().toLowerCase();
  const alignsLeftward = ta === 'right' || ta === 'end' || ta === 'center' || dir === 'rtl';

  const scroll =
    !isPseudo && el && style.display !== 'contents' && (!clipsX || !clipsY)
      ? safeScrollMetrics(el)
      : null;

  let left = baseRect.left;
  let right = baseRect.right;
  if (!clipsX) {
    const tiRaw = Number.parseFloat(style.textIndent || '0');
    const textIndent = Number.isFinite(tiRaw) ? tiRaw * sx : 0;
    if (scroll && scroll.clientWidth > 0 && scroll.scrollWidth > scroll.clientWidth + 1) {
      const scaledScrollW = scroll.scrollWidth * sx;
      right = Math.max(right, baseRect.left + scaledScrollW);
      if (alignsLeftward) {
        left = Math.min(left, baseRect.right - scaledScrollW);
      }
    }
    let maxTokenLen = 0;
    let curRun = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      if (ch <= 32 || ch === 0xa0) {
        if (curRun > maxTokenLen) maxTokenLen = curRun;
        curRun = 0;
      } else {
        curRun++;
      }
    }
    if (curRun > maxTokenLen) maxTokenLen = curRun;
    const ow = (style.overflowWrap || style.wordWrap || '').trim().toLowerCase();
    const wb = (style.wordBreak || '').trim().toLowerCase();
    const breaksWords = ow === 'anywhere' || wb === 'break-all';
    const hasTokenOverflowX =
      !breaksWords && Math.min(200, maxTokenLen) * fontSize * 0.6 * sx > baseRect.width + 1;

    const allowOverflowX =
      baseRect.width < fontSize * sx ||
      hasBlockGlyph ||
      hasTokenOverflowX ||
      ws.includes('nowrap') ||
      ws === 'pre' ||
      textIndent !== 0;
    if (allowOverflowX) {
      const overflowW = hasTokenOverflowX
        ? Math.max(estW, Math.min(200, maxTokenLen) * fontSize * sx)
        : estW;
      if (alignsLeftward) {
        left = Math.min(left, baseRect.right - overflowW);
      }
      if (textIndent < 0) {
        left = Math.min(left, baseRect.left + textIndent);
      }
      right = Math.max(right, baseRect.left + Math.max(0, textIndent) + overflowW);
    }
  }

  let top = baseRect.top;
  let bottom = baseRect.bottom;
  if (!clipsY) {
    if (scroll && scroll.clientHeight > 0 && scroll.scrollHeight > scroll.clientHeight + 1) {
      bottom = Math.max(bottom, baseRect.top + scroll.scrollHeight * sy);
    }
    const preservesNewlines =
      ws === 'pre' || ws === 'pre-wrap' || ws === 'pre-line' || ws === 'break-spaces';
    if (preservesNewlines && text.includes('\n')) {
      const explicitLines = Math.min(200, text.split('\n').length);
      if (explicitLines > 1) {
        bottom = Math.max(bottom, baseRect.top + explicitLines * fontSize * 1.2 * sy);
      }
    }
    if (
      (scroll === null || scroll.clientHeight === 0) &&
      baseRect.width > 0 &&
      !ws.includes('nowrap') &&
      ws !== 'pre'
    ) {
      const estTextW = Math.min(200, nonWs.length) * fontSize * 0.55 * sx;
      if (estTextW > baseRect.width * 1.5) {
        const estLines = Math.ceil(estTextW / Math.max(1, baseRect.width));
        if (estLines >= 2 && estLines * fontSize * 1.15 * sy > baseRect.height + 1) {
          bottom = Math.max(bottom, baseRect.top + estLines * fontSize * 1.2 * sy);
        }
      }
    }
    if (baseRect.height < fontSize * 0.9 * sy) {
      bottom = Math.max(bottom, baseRect.top + estH);
      const lhRaw = Number.parseFloat(style.lineHeight || '');
      if (baseRect.height <= 2 || (Number.isFinite(lhRaw) && lhRaw < fontSize * 0.8)) {
        top = Math.min(top, baseRect.top - estH * 0.5);
      }
    }
  }

  if (cx >= left && cx <= right && cy >= top && cy <= bottom) {
    return textAlpha;
  }
  return 0;
}

function getPlaceholderPseudoAlphaAtPoint(
  el: Element,
  hostStyle: CSSStyleDeclaration,
  rect: DOMRect,
  cx: number,
  cy: number,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  const placeholder = safeGetAttribute(el, 'placeholder');
  if (!placeholder) return 0;
  let ph: CSSStyleDeclaration;
  try {
    ph = window.getComputedStyle(el, '::placeholder');
  } catch {
    return 0;
  }
  if (!ph || ph.display === 'none' || ph.visibility === 'hidden' || ph.visibility === 'collapse') {
    return 0;
  }
  const rawOp = ph.opacity === '' ? 1 : Number(ph.opacity);
  const op = Number.isFinite(rawOp) ? Math.max(0, Math.min(1, rawOp)) : 1;
  if (op <= 0) return 0;

  let alpha = 0;
  const insideBox =
    rect.width > 0 &&
    rect.height > 0 &&
    cx >= rect.left &&
    cx <= rect.right &&
    cy >= rect.top &&
    cy <= rect.bottom;
  if (insideBox) {
    alpha = combineAlpha(alpha, getColorAlpha(ph.backgroundColor || ''));
    const bgImg = (ph.backgroundImage || '').trim().toLowerCase();
    if (bgImg && bgImg !== 'none') alpha = 1;
    if (hasBackdropFilter(ph)) alpha = 1;
    alpha = combineAlpha(alpha, getInsetBoxShadowAlpha(ph.boxShadow || ''));
    alpha = combineAlpha(
      alpha,
      getBorderAlphaAtPoint(ph, el, rect, cx, cy, true, precomputedMetrics),
    );
  }
  alpha = combineAlpha(
    alpha,
    getForegroundTextCoverAlphaAtPoint(ph, el, rect, cx, cy, true, placeholder, precomputedMetrics),
  );
  alpha = combineAlpha(
    alpha,
    getNonHitTestedOverflowPaintAlpha(
      ph,
      el,
      rect,
      cx,
      cy,
      true,
      placeholder.trim().length > 0,
      precomputedMetrics,
    ),
  );
  // Ignore mirrored host styles in minimal DOM mocks when hostStyle already matches ph identically
  if (ph === hostStyle && alpha > 0 && !hasAnyStylePaint(hostStyle)) {
    return 0;
  }
  return op * alpha;
}

function getDetailsContentPseudoHit(
  el: Element,
  hostStyle: CSSStyleDeclaration,
  hostRect: DOMRect,
  cx: number,
  cy: number,
  onlyNonHitTested = false,
  hostSkippedByHitTest = false,
  precomputedHostMetrics?: Readonly<TransformExpansionMetrics>,
): { style: CSSStyleDeclaration; paintAlpha: number } | null {
  let dc: CSSStyleDeclaration;
  try {
    dc = window.getComputedStyle(el, '::details-content');
  } catch {
    return null;
  }
  if (!dc || dc === hostStyle || dc.display === 'none' || dc.visibility === 'hidden' || dc.visibility === 'collapse') {
    return null;
  }
  const rawOp = dc.opacity === '' ? 1 : Number(dc.opacity);
  const op = Number.isFinite(rawOp) ? Math.max(0, Math.min(1, rawOp)) : 1;
  if (op <= 0) return null;

  const dcPe = (dc.pointerEvents || hostStyle.pointerEvents).trim().toLowerCase();
  const overflowOnly = onlyNonHitTested && dcPe !== 'none' && !hostSkippedByHitTest;

  const hostMetrics = precomputedHostMetrics ?? getTransformExpansionMetrics(hostStyle, el, false);
  const dcRect = computePseudoRect(el, hostRect, dc, '""', hostMetrics);
  const dcMetrics = extendTransformMetrics(hostMetrics, dc);

  let paintAlpha = 0;
  if (!overflowOnly) {
    const inside =
      dcRect.width > 0 &&
      dcRect.height > 0 &&
      cx >= dcRect.left &&
      cx <= dcRect.right &&
      cy >= dcRect.top &&
      cy <= dcRect.bottom;
    if (inside && !isOutsideBorderRadius(dc, dcRect, cx, cy, dcMetrics)) {
      paintAlpha = combineAlpha(paintAlpha, getColorAlpha(dc.backgroundColor || ''));
      const bgImg = (dc.backgroundImage || '').trim().toLowerCase();
      if (bgImg && bgImg !== 'none') paintAlpha = 1;
      if (hasBackdropFilter(dc)) paintAlpha = 1;
      paintAlpha = combineAlpha(paintAlpha, getInsetBoxShadowAlpha(dc.boxShadow || ''));
      paintAlpha = combineAlpha(paintAlpha, getBorderAlphaAtPoint(dc, el, dcRect, cx, cy, true, dcMetrics));
    }
    if (hasOpaqueBorderImageAtPoint(dc, el, dcRect, cx, cy, false, true, dcMetrics)) {
      paintAlpha = 1;
    }
  }
  paintAlpha = combineAlpha(
    paintAlpha,
    getNonHitTestedOverflowPaintAlpha(dc, el, dcRect, cx, cy, true, false, dcMetrics),
  );
  if (paintAlpha <= 0) return null;
  return { style: dc, paintAlpha: op * paintAlpha };
}

function isInsideDetailsSummary(detailsEl: Element, target: Element): boolean {
  let summaryEl: Element | null = null;
  const children = safeChildren(detailsEl);
  for (let i = 0, len = children.length; i < len; i++) {
    const child = children[i];
    if (child && safeTagName(child).toUpperCase() === 'SUMMARY') {
      summaryEl = child;
      break;
    }
  }
  if (!summaryEl) return false;
  let cur: Element | null = target;
  const visited = new Set<Element>();
  while (cur && cur !== detailsEl && !visited.has(cur)) {
    if (cur === summaryEl) return true;
    visited.add(cur);
    cur = flatParentElement(cur);
  }
  return false;
}

function hasMultiColumnRuleStyle(style: CSSStyleDeclaration): boolean {
  const ruleStyle = (style.columnRuleStyle || style.getPropertyValue('column-rule-style'))
    .trim()
    .toLowerCase();
  if (!ruleStyle || ruleStyle === 'none' || ruleStyle === 'hidden') return false;
  const ruleWidth = Number.parseFloat(
    style.columnRuleWidth || style.getPropertyValue('column-rule-width') || '0',
  );
  if (!Number.isFinite(ruleWidth) || ruleWidth <= 0) return false;
  const colCount = Number.parseInt(
    style.columnCount || style.getPropertyValue('column-count') || '',
    10,
  );
  const colWidth = (style.columnWidth || style.getPropertyValue('column-width') || '')
    .trim()
    .toLowerCase();
  return (
    (Number.isFinite(colCount) && colCount >= 2) ||
    (colWidth !== '' && colWidth !== 'auto' && colWidth !== '0px')
  );
}

function getColumnRuleAlphaAtPoint(
  style: CSSStyleDeclaration,
  el: Element | null,
  rect: DOMRect,
  cx: number,
  cy: number,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  if (!hasMultiColumnRuleStyle(style)) return 0;
  const ruleAlpha = getColorAlpha(style.getPropertyValue('column-rule-color') || style.color || '');
  if (ruleAlpha <= 0) return 0;
  const ruleWidth = Number.parseFloat(style.getPropertyValue('column-rule-width') || '0');
  if (!Number.isFinite(ruleWidth) || ruleWidth <= 0) return 0;
  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, false);
  if (metrics.failClosed) return ruleAlpha;
  const scale = metrics.rotated ? metrics.maxScale : Math.max(metrics.scaleX, metrics.scaleY);
  const halfW = (ruleWidth * scale) / 2;
  if (
    cx >= rect.left - halfW &&
    cx <= rect.right + halfW &&
    cy >= rect.top - halfW &&
    cy <= rect.bottom + halfW
  ) {
    return ruleAlpha;
  }
  return 0;
}

function getTextDecorationCoverAlphaAtPoint(
  style: CSSStyleDeclaration,
  el: Element | null,
  rect: DOMRect,
  cx: number,
  cy: number,
  isPseudo = false,
  hasText = false,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  const line = (
    style.textDecorationLine ||
    style.getPropertyValue('text-decoration-line') ||
    ''
  )
    .trim()
    .toLowerCase();
  if (!line || line === 'none') return 0;

  const colorAlpha = getColorAlpha(
    style.textDecorationColor || style.getPropertyValue('text-decoration-color') || style.color || '',
  );
  if (colorAlpha <= 0) return 0;

  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, isPseudo);
  const fontSize = Number.parseFloat(style.fontSize || '16') || 16;
  const wm = (style.writingMode || style.getPropertyValue('writing-mode') || '').trim().toLowerCase();
  const isVertical = wm.startsWith('vertical') || wm.startsWith('sideways');
  const scale = metrics.rotated
    ? metrics.maxScale
    : isVertical
      ? metrics.scaleX
      : metrics.scaleY;

  const thickRaw = (
    style.textDecorationThickness ||
    style.getPropertyValue('text-decoration-thickness') ||
    ''
  )
    .trim()
    .toLowerCase();
  let thicknessPx: number;
  if (thickRaw.endsWith('px')) {
    thicknessPx = Number.parseFloat(thickRaw) * scale;
  } else if (thickRaw.endsWith('%')) {
    thicknessPx = (Number.parseFloat(thickRaw) / 100) * fontSize * scale;
  } else {
    // 'auto' / 'from-font' scales proportionally with font-size (~10% of font-size),
    // so ordinary 12-24px links/labels stay well below 6px while giant font-size covers are caught.
    thicknessPx = fontSize * 0.1 * scale;
  }
  if (!Number.isFinite(thicknessPx) || thicknessPx < 6) return 0;

  const rendersText = isPseudo
    ? hasText
    : Boolean(el && safeTextContent(el).replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, '').length > 0);
  if (!rendersText) return 0;

  if (metrics.failClosed) return colorAlpha;

  const offRaw = (
    style.textUnderlineOffset ||
    style.getPropertyValue('text-underline-offset') ||
    ''
  )
    .trim()
    .toLowerCase();
  let offsetPx = 0;
  if (offRaw.endsWith('px')) {
    offsetPx = Math.abs(Number.parseFloat(offRaw) || 0) * scale;
  } else if (offRaw.endsWith('%')) {
    offsetPx = Math.abs(((Number.parseFloat(offRaw) || 0) / 100) * fontSize) * scale;
  }

  let baseRect: DOMRect | null = rect;
  if (!isPseudo && el && style.display === 'contents' && rect.width <= 0 && rect.height <= 0) {
    baseRect = null;
    const visited = new Set<Element>([el]);
    let cur: Element | null = flatParentElement(el);
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      if (window.getComputedStyle(cur).display !== 'contents') {
        baseRect = safeBoundingClientRect(cur);
        break;
      }
      cur = flatParentElement(cur);
    }
    if (!baseRect) {
      baseRect = new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  let baseLeft = baseRect.left;
  let baseRight = baseRect.right;
  let baseTop = baseRect.top;
  let baseBottom = baseRect.bottom;
  if (baseRect.width <= 0 || baseRect.height <= 0) {
    const sx = metrics.rotated ? metrics.maxScale : metrics.scaleX;
    const sy = metrics.rotated ? metrics.maxScale : metrics.scaleY;
    const textLen = Math.min(200, Math.max(1, safeTextContent(el).trim().length));
    baseRight = Math.max(baseRight, baseLeft + textLen * fontSize * sx);
    baseBottom = Math.max(baseBottom, baseTop + fontSize * 1.4 * sy);
  }

  const expand = thicknessPx + offsetPx;
  const padX = isVertical || metrics.rotated ? expand : 0;
  const padY = !isVertical || metrics.rotated ? expand : 0;
  if (
    cx >= baseLeft - padX &&
    cx <= baseRight + padX &&
    cy >= baseTop - padY &&
    cy <= baseBottom + padY
  ) {
    return colorAlpha;
  }
  return 0;
}

function hasNonZeroTextStrokeStyle(style: CSSStyleDeclaration): boolean {
  const swDirect = (style as CSSStyleDeclaration & { webkitTextStrokeWidth?: string })
    .webkitTextStrokeWidth;
  if (swDirect !== undefined) {
    return Boolean(swDirect && swDirect !== '0px' && swDirect !== '0');
  }
  const raw = style.getPropertyValue('-webkit-text-stroke-width').trim();
  return raw !== '' && raw !== '0px' && raw !== '0';
}

function getTextStrokeCoverAlphaAtPoint(
  style: CSSStyleDeclaration,
  el: Element | null,
  rect: DOMRect,
  cx: number,
  cy: number,
  isPseudo = false,
  hasText = false,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  if (!hasNonZeroTextStrokeStyle(style)) return 0;

  const swRaw = (
    (style as CSSStyleDeclaration & { webkitTextStrokeWidth?: string }).webkitTextStrokeWidth ||
    style.getPropertyValue('-webkit-text-stroke-width') ||
    ''
  )
    .trim()
    .toLowerCase();
  const baseStrokePx = Number.parseFloat(swRaw);
  if (!Number.isFinite(baseStrokePx) || baseStrokePx <= 0) return 0;

  const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, isPseudo);
  const scale = metrics.rotated ? metrics.maxScale : Math.max(metrics.scaleX, metrics.scaleY);
  const strokePx = baseStrokePx * scale;
  if (!Number.isFinite(strokePx) || strokePx < 6) return 0;

  const strokeColor =
    (style as CSSStyleDeclaration & { webkitTextStrokeColor?: string }).webkitTextStrokeColor ||
    style.getPropertyValue('-webkit-text-stroke-color') ||
    style.color ||
    '';
  const colorAlpha = getColorAlpha(strokeColor);
  if (colorAlpha <= 0) return 0;

  const rendersText = isPseudo
    ? hasText
    : Boolean(el && safeTextContent(el).replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, '').length > 0);
  if (!rendersText) return 0;

  if (metrics.failClosed) return colorAlpha;

  let baseRect: DOMRect | null = rect;
  if (!isPseudo && el && style.display === 'contents' && rect.width <= 0 && rect.height <= 0) {
    baseRect = null;
    const visited = new Set<Element>([el]);
    let cur: Element | null = flatParentElement(el);
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      if (window.getComputedStyle(cur).display !== 'contents') {
        baseRect = safeBoundingClientRect(cur);
        break;
      }
      cur = flatParentElement(cur);
    }
    if (!baseRect) {
      baseRect = new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  let baseLeft = baseRect.left;
  let baseRight = baseRect.right;
  let baseTop = baseRect.top;
  let baseBottom = baseRect.bottom;
  if (baseRect.width <= 0 || baseRect.height <= 0) {
    const fontSize = Number.parseFloat(style.fontSize || '16') || 16;
    const sx = metrics.rotated ? metrics.maxScale : metrics.scaleX;
    const sy = metrics.rotated ? metrics.maxScale : metrics.scaleY;
    const textLen = Math.min(200, Math.max(1, safeTextContent(el).trim().length));
    baseRight = Math.max(baseRight, baseLeft + textLen * fontSize * sx);
    baseBottom = Math.max(baseBottom, baseTop + fontSize * 1.4 * sy);
  }

  if (
    cx >= baseLeft - strokePx &&
    cx <= baseRight + strokePx &&
    cy >= baseTop - strokePx &&
    cy <= baseBottom + strokePx
  ) {
    return colorAlpha;
  }
  return 0;
}

/**
 * Paint effects that never participate in CSS hit-testing (elementsFromPoint) even when
 * pointer-events is `auto`: outset box-shadow, outline, border-image-outset, text-shadow,
 * multi-column column-rule, thick text-decoration, thick -webkit-text-stroke, and CSS/SVG filters.
 */
function getNonHitTestedOverflowPaintAlpha(
  style: CSSStyleDeclaration,
  el: Element | null,
  rect: DOMRect,
  cx: number,
  cy: number,
  isPseudo = false,
  hasText = false,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  let alpha = 0;
  alpha = combineAlpha(
    alpha,
    getOutsetBoxShadowAlphaAtPoint(style, el, rect, cx, cy, isPseudo, precomputedMetrics),
  );
  alpha = combineAlpha(
    alpha,
    getOutlineAlphaAtPoint(style, el, rect, cx, cy, isPseudo, precomputedMetrics),
  );
  if (hasOpaqueBorderImageAtPoint(style, el, rect, cx, cy, true, isPseudo, precomputedMetrics)) {
    alpha = 1;
  }
  alpha = combineAlpha(
    alpha,
    getTextShadowAlphaAtPoint(style, el, rect, cx, cy, isPseudo, hasText, precomputedMetrics),
  );
  if (!isPseudo) {
    alpha = combineAlpha(
      alpha,
      getColumnRuleAlphaAtPoint(style, el, rect, cx, cy, precomputedMetrics),
    );
  }
  alpha = combineAlpha(
    alpha,
    getTextDecorationCoverAlphaAtPoint(style, el, rect, cx, cy, isPseudo, hasText, precomputedMetrics),
  );
  alpha = combineAlpha(
    alpha,
    getTextStrokeCoverAlphaAtPoint(style, el, rect, cx, cy, isPseudo, hasText, precomputedMetrics),
  );
  alpha = combineAlpha(
    alpha,
    getFilterCoverAlphaAtPoint(style, el, rect, cx, cy, isPseudo, true, precomputedMetrics),
  );
  return alpha;
}

function extractPseudoTranslatePx(
  ps: CSSStyleDeclaration,
  basisW: number,
  basisH: number,
): { tx: number; ty: number } | null {
  let tx = 0;
  let ty = 0;
  const translateRaw = ps.getPropertyValue('translate').trim().toLowerCase();
  if (translateRaw && translateRaw !== 'none') {
    const parts = translateRaw.split(/\s+/);
    tx += parseLengthPx(parts[0], basisW);
    ty += parts[1] ? parseLengthPx(parts[1], basisH) : 0;
  }
  const transformRaw = (ps.transform || '').trim();
  if (transformRaw && transformRaw !== 'none') {
    const MatrixCtor = typeof DOMMatrix === 'function' ? DOMMatrix : window.DOMMatrix;
    if (typeof MatrixCtor === 'function') {
      try {
        const m = new MatrixCtor(transformRaw);
        if (!m.is2D) return null;
        if (Number.isFinite(m.e)) tx += m.e;
        if (Number.isFinite(m.f)) ty += m.f;
      } catch {
        return null;
      }
    } else {
      const m2d = transformRaw.match(
        /^matrix\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^)]+)\)$/,
      );
      const t2d = transformRaw.match(/^translate\(\s*([^,)]+)(?:,\s*([^)]+))?\)$/);
      const txOnly = transformRaw.match(/^translateX\(\s*([^)]+)\)$/);
      const tyOnly = transformRaw.match(/^translateY\(\s*([^)]+)\)$/);
      if (m2d) {
        tx += Number.parseFloat(m2d[5]!) || 0;
        ty += Number.parseFloat(m2d[6]!) || 0;
      } else if (t2d) {
        tx += parseLengthPx(t2d[1], basisW);
        ty += parseLengthPx(t2d[2], basisH);
      } else if (txOnly) {
        tx += parseLengthPx(txOnly[1], basisW);
      } else if (tyOnly) {
        ty += parseLengthPx(tyOnly[1], basisH);
      } else if (!/^(?:rotate|scale|skew)/i.test(transformRaw)) {
        return null;
      }
    }
  }
  return { tx, ty };
}

function computePseudoRect(
  el: Element,
  hostRect: DOMRect,
  ps: CSSStyleDeclaration,
  content: string,
  hostMetrics: Readonly<TransformExpansionMetrics>,
): DOMRect {
  if (hostMetrics.failClosed) {
    return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  }
  let psZoom = 1;
  const psZoomRaw = ps.getPropertyValue('zoom').trim().toLowerCase();
  if (psZoomRaw && psZoomRaw !== 'normal' && psZoomRaw !== '1') {
    const zVal = Number.parseFloat(psZoomRaw);
    const z = psZoomRaw.endsWith('%') ? zVal / 100 : zVal;
    if (Number.isFinite(z) && z > 0) psZoom = z;
  }

  const pos = ps.position;
  const cb =
    pos === 'fixed' || pos === 'absolute'
      ? findContainingRect(el, hostRect, pos === 'fixed')
      : hostRect;

  const parseOptScaled = (raw: string | undefined, basis: number, axisScale: number): number => {
    const t = (raw || '').trim();
    if (!t || t === 'auto' || t === 'none') return Number.NaN;
    const v = Number.parseFloat(t);
    if (!Number.isFinite(v)) return Number.NaN;
    return t.endsWith('%') ? (v / 100) * basis : v * axisScale;
  };
  const parseScaled = (raw: string | undefined, basis: number, axisScale: number): number => {
    const v = parseOptScaled(raw, basis, axisScale);
    return Number.isFinite(v) ? v : 0;
  };

  const psHasOwnTransform =
    Boolean(ps.transform && ps.transform !== 'none') ||
    Boolean(ps.getPropertyValue('translate').trim() && ps.getPropertyValue('translate').trim() !== 'none') ||
    Boolean(ps.getPropertyValue('rotate').trim() && ps.getPropertyValue('rotate').trim() !== 'none') ||
    Boolean(ps.getPropertyValue('scale').trim() && ps.getPropertyValue('scale').trim() !== 'none') ||
    Boolean(ps.getPropertyValue('offset-path').trim() && ps.getPropertyValue('offset-path').trim() !== 'none');

  const sx = hostMetrics.scaleX * psZoom;
  const sy = hostMetrics.scaleY * psZoom;
  const visibleTextLen = getPseudoVisibleTextLength(content);
  const hasVisibleContent = visibleTextLen > 0 || isPseudoImageContent(content);

  // Bounded outer box for 2D rotated hosts or scaled hosts whose pseudo-element also transforms,
  // avoiding viewport-wide false positives from small rotated icons elsewhere on the page.
  if (hostMetrics.rotated || (psHasOwnTransform && (sx !== 1 || sy !== 1))) {
    const psMetrics: TransformExpansionMetrics = {
      scaleX: 1,
      scaleY: 1,
      maxScale: 1,
      rotated: false,
      failClosed: false,
    };
    accumulateStyleTransform(ps, psMetrics);
    if (psMetrics.failClosed) {
      return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    }
    const s = hostMetrics.maxScale * psZoom;
    const pw = parseOptScaled(ps.width, cb.width, s);
    const ph = parseOptScaled(ps.height, cb.height, s);
    const pt = parseOptScaled(ps.top, cb.height, s);
    const pl = parseOptScaled(ps.left, cb.width, s);
    const pr = parseOptScaled(ps.right, cb.width, s);
    const pb = parseOptScaled(ps.bottom, cb.height, s);
    const ml = parseScaled(ps.marginLeft, cb.width, s);
    const mr = parseScaled(ps.marginRight, cb.width, s);
    const mt = parseScaled(ps.marginTop, cb.height, s);
    const mb = parseScaled(ps.marginBottom, cb.height, s);
    const bLeft = (Number.parseFloat(ps.borderLeftWidth || '0') || 0) * s;
    const bRight = (Number.parseFloat(ps.borderRightWidth || '0') || 0) * s;
    const bTop = (Number.parseFloat(ps.borderTopWidth || '0') || 0) * s;
    const bBottom = (Number.parseFloat(ps.borderBottomWidth || '0') || 0) * s;
    const padLeft = parseScaled(ps.paddingLeft, cb.width, s);
    const padRight = parseScaled(ps.paddingRight, cb.width, s);
    const padTop = parseScaled(ps.paddingTop, cb.width, s);
    const padBottom = parseScaled(ps.paddingBottom, cb.width, s);
    const hExtra = bLeft + bRight + padLeft + padRight;
    const vExtra = bTop + bBottom + padTop + padBottom;
    const bw = Number.isFinite(pw) ? (ps.boxSizing === 'border-box' ? pw : pw + hExtra) : Number.NaN;
    const bh = Number.isFinite(ph) ? (ps.boxSizing === 'border-box' ? ph : ph + vExtra) : Number.NaN;
    const fontSize = Number.parseFloat(ps.fontSize || '16') || 16;
    const autoW = hExtra + (hasVisibleContent ? Math.max(1, visibleTextLen) * fontSize * s : 0);
    const autoH = vExtra + (hasVisibleContent ? fontSize * 1.4 * s : 0);
    const effW = Number.isFinite(bw) ? bw : Math.max(cb.width, autoW);
    const effH = Number.isFinite(bh) ? bh : Math.max(cb.height, autoH);
    const psTrans = extractPseudoTranslatePx(ps, effW, effH);
    if (!psTrans) {
      return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    }
    let originOffset = 0;
    if (psHasOwnTransform && ps.transformOrigin) {
      const originParts = ps.transformOrigin.trim().split(/\s+/);
      if (originParts.length >= 2) {
        const ox = parseOptScaled(originParts[0], effW, s);
        const oy = parseOptScaled(originParts[1], effH, s);
        if (Number.isFinite(ox) && Number.isFinite(oy)) {
          originOffset = Math.hypot(ox - effW / 2, oy - effH / 2) * (psMetrics.maxScale + 1);
        }
      }
    }
    const offX =
      Math.max(Number.isFinite(pl) ? Math.abs(pl) : 0, Number.isFinite(pr) ? Math.abs(pr) : 0) +
      Math.abs(ml) +
      Math.abs(mr);
    const offY =
      Math.max(Number.isFinite(pt) ? Math.abs(pt) : 0, Number.isFinite(pb) ? Math.abs(pb) : 0) +
      Math.abs(mt) +
      Math.abs(mb);
    const reach =
      Math.hypot(offX, offY) +
      Math.hypot(psTrans.tx, psTrans.ty) * s +
      Math.hypot(effW, effH) * psMetrics.maxScale +
      originOffset;
    return new DOMRect(cb.left - reach, cb.top - reach, cb.width + 2 * reach, cb.height + 2 * reach);
  }

  const pw = parseOptScaled(ps.width, cb.width, sx);
  const ph = parseOptScaled(ps.height, cb.height, sy);
  const pt = parseOptScaled(ps.top, cb.height, sy);
  const pl = parseOptScaled(ps.left, cb.width, sx);
  const pr = parseOptScaled(ps.right, cb.width, sx);
  const pb = parseOptScaled(ps.bottom, cb.height, sy);
  const ml = parseScaled(ps.marginLeft, cb.width, sx);
  const mr = parseScaled(ps.marginRight, cb.width, sx);
  const mt = parseScaled(ps.marginTop, cb.height, sy);
  const mb = parseScaled(ps.marginBottom, cb.height, sy);

  const bLeft = (Number.parseFloat(ps.borderLeftWidth || '0') || 0) * sx;
  const bRight = (Number.parseFloat(ps.borderRightWidth || '0') || 0) * sx;
  const bTop = (Number.parseFloat(ps.borderTopWidth || '0') || 0) * sy;
  const bBottom = (Number.parseFloat(ps.borderBottomWidth || '0') || 0) * sy;
  const padLeft = parseScaled(ps.paddingLeft, cb.width, sx);
  const padRight = parseScaled(ps.paddingRight, cb.width, sx);
  const padTop = parseScaled(ps.paddingTop, cb.width, sy);
  const padBottom = parseScaled(ps.paddingBottom, cb.width, sy);
  const hExtra = bLeft + bRight + padLeft + padRight;
  const vExtra = bTop + bBottom + padTop + padBottom;
  const bw = Number.isFinite(pw) ? (ps.boxSizing === 'border-box' ? pw : pw + hExtra) : Number.NaN;
  const bh = Number.isFinite(ph) ? (ps.boxSizing === 'border-box' ? ph : ph + vExtra) : Number.NaN;

  let pseudoRect: DOMRect;
  if (pos === 'fixed' || pos === 'absolute') {
    const left = Number.isFinite(pl)
      ? cb.left + pl + ml
      : Number.isFinite(pr) && Number.isFinite(bw)
        ? cb.right - pr - mr - bw
        : (pos === 'fixed' ? cb.left : hostRect.left) + ml;
    const top = Number.isFinite(pt)
      ? cb.top + pt + mt
      : Number.isFinite(pb) && Number.isFinite(bh)
        ? cb.bottom - pb - mb - bh
        : (pos === 'fixed' ? cb.top : hostRect.top) + mt;
    const right = Number.isFinite(bw)
      ? left + bw
      : Number.isFinite(pr)
        ? cb.right - pr - mr
        : (pos === 'fixed' ? cb.right : hostRect.right) - mr;
    const bottom = Number.isFinite(bh)
      ? top + bh
      : Number.isFinite(pb)
        ? cb.bottom - pb - mb
        : (pos === 'fixed' ? cb.bottom : hostRect.bottom) - mb;
    pseudoRect = new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
  } else {
    const baseHost = resolveLayoutRectForContents(el, window.getComputedStyle(el), hostRect);
    const dx =
      pos === 'relative' || pos === 'sticky'
        ? Number.isFinite(pl)
          ? pl
          : Number.isFinite(pr)
            ? -pr
            : 0
        : 0;
    const dy =
      pos === 'relative' || pos === 'sticky'
        ? Number.isFinite(pt)
          ? pt
          : Number.isFinite(pb)
            ? -pb
            : 0
        : 0;
    const fontSize = Number.parseFloat(ps.fontSize || '16') || 16;
    const autoW = hExtra + (hasVisibleContent ? Math.max(1, visibleTextLen) * fontSize * sx : 0);
    const autoH = vExtra + (hasVisibleContent ? fontSize * 1.4 * sy : 0);
    const isInline = (ps.display || '').trim().toLowerCase() === 'inline';
    const inlineTopOffset = isInline ? padTop + bTop : 0;
    const effW = Number.isFinite(bw) ? bw : autoW;
    const effH = Number.isFinite(bh) ? bh : autoH;
    const width = Math.max(baseHost.width, effW);
    const height = Math.max(baseHost.height, effH);
    const startLeft = baseHost.left + dx + ml;
    const startTop = baseHost.top + dy + mt - inlineTopOffset;
    let minLeft = startLeft;
    let maxRight = startLeft + width;
    let minTop = startTop;
    let maxBottom = startTop + height;
    // When an in-flow ::before/::after has margins or relative offsets, its CSS flow origin may
    // sit at the host's far edge (e.g. ::after following children with margin-top: -40px or
    // margin-left: -200px in flex, or relative top: -40px). Cover the union of start-edge,
    // end-aligned, and far-edge origins.
    if (dx !== 0 || dy !== 0 || ml !== 0 || mr !== 0 || mt !== 0 || mb !== 0) {
      const endAnchorLeft = baseHost.right - effW + dx + ml - Math.max(0, -mr);
      const farLeft = baseHost.right + dx + ml;
      minLeft = Math.min(minLeft, endAnchorLeft, farLeft);
      maxRight = Math.max(maxRight, endAnchorLeft + effW, farLeft + effW, baseHost.right + dx - mr);

      const endAnchorTop = baseHost.bottom - effH + dy + mt - inlineTopOffset - Math.max(0, -mb);
      const farTop = baseHost.bottom + dy + mt - inlineTopOffset;
      minTop = Math.min(minTop, endAnchorTop, farTop);
      maxBottom = Math.max(
        maxBottom,
        endAnchorTop + effH,
        farTop + effH,
        baseHost.bottom + dy - mb,
      );
    }
    pseudoRect = new DOMRect(
      minLeft,
      minTop,
      Math.max(0, maxRight - minLeft),
      Math.max(0, maxBottom - minTop),
    );
  }

  return applyPseudoTransformToRect(ps, pseudoRect);
}

function getRenderedPseudoRects(el: Element, hostRect: DOMRect): DOMRect[] {
  const result: DOMRect[] = [];
  let hostMetrics: Readonly<TransformExpansionMetrics> | null = null;
  for (const pseudo of ['::before', '::after'] as const) {
    const ps = window.getComputedStyle(el, pseudo);
    const content = (ps.content || '').trim();
    if (!content || content === 'none' || content === 'normal') continue;
    if (ps.display === 'none' || ps.visibility === 'hidden' || ps.visibility === 'collapse') {
      continue;
    }
    const rawOp = ps.opacity === '' ? 1 : Number(ps.opacity);
    if (Number.isFinite(rawOp) && rawOp <= 0) continue;
    if (!hostMetrics) {
      hostMetrics = getTransformExpansionMetrics(window.getComputedStyle(el), el, false);
    }
    const r = computePseudoRect(el, hostRect, ps, content, hostMetrics);
    if (r.width > 0 && r.height > 0) {
      result.push(r);
    }
  }
  return result;
}

function getOpaquePseudosAtPoint(
  el: Element,
  hostRect: DOMRect,
  cx: number,
  cy: number,
  onlyNonHitTested: boolean,
  hostPointerEvents = '',
  allowLowOpacity = false,
  precomputedHostMetrics?: Readonly<TransformExpansionMetrics>,
  hostSkippedByHitTest = false,
): PseudoHit[] {
  const hits: PseudoHit[] = [];
  let hostMetrics: Readonly<TransformExpansionMetrics> | null = precomputedHostMetrics ?? null;

  for (const pseudo of ['::before', '::after'] as const) {
    const ps = window.getComputedStyle(el, pseudo);
    const content = (ps.content || '').trim();
    if (!content || content === 'none' || content === 'normal') continue;
    if (ps.display === 'none' || ps.visibility === 'hidden' || ps.visibility === 'collapse') {
      continue;
    }
    const effectivePointerEvents = (ps.pointerEvents || hostPointerEvents).trim().toLowerCase();
    const isPointerEventsNone = effectivePointerEvents === 'none';
    const overflowOnly = onlyNonHitTested && !isPointerEventsNone && !hostSkippedByHitTest;
    const rawOp = ps.opacity === '' ? 1 : Number(ps.opacity);
    const op = Number.isFinite(rawOp) ? Math.max(0, Math.min(1, rawOp)) : 1;
    if (op <= 0 || (!allowLowOpacity && op <= 0.05)) continue;

    const hasPseudoImage = isPseudoImageContent(content);
    const pseudoVisibleText = extractPseudoVisibleText(content);
    const hasPseudoVisibleText = pseudoVisibleText.length > 0;

    // Fast path for hit-tested pseudo-elements when scanning only non-hit-tested covers
    if (overflowOnly) {
      const tdLine = ps.textDecorationLine;
      const hasTd = Boolean(
        tdLine !== undefined
          ? tdLine && tdLine !== 'none'
          : ps.getPropertyValue('text-decoration-line').trim().toLowerCase() !== 'none',
      );
      const hasPotentialOverflow =
        Boolean(ps.boxShadow && ps.boxShadow !== 'none') ||
        Boolean(ps.outlineStyle && ps.outlineStyle !== 'none' && ps.outlineStyle !== 'hidden') ||
        hasOpaqueBorderImage(ps) ||
        (hasPseudoVisibleText &&
          (Boolean(ps.textShadow && ps.textShadow !== 'none') ||
            hasTd ||
            hasNonZeroTextStrokeStyle(ps))) ||
        Boolean(ps.filter && ps.filter !== 'none');
      if (!hasPotentialOverflow) continue;
    }

    if (!hostMetrics) {
      hostMetrics = getTransformExpansionMetrics(window.getComputedStyle(el), el, false);
    }

    const pseudoRect = computePseudoRect(el, hostRect, ps, content, hostMetrics);
    const pseudoMetrics = extendTransformMetrics(hostMetrics, ps);

    let paintAlpha = 0;
    if (!overflowOnly) {
      const insidePseudo =
        pseudoRect.width > 0 &&
        pseudoRect.height > 0 &&
        cx >= pseudoRect.left &&
        cx <= pseudoRect.right &&
        cy >= pseudoRect.top &&
        cy <= pseudoRect.bottom;

      if (insidePseudo && !isOutsideBorderRadius(ps, pseudoRect, cx, cy, pseudoMetrics)) {
        paintAlpha = combineAlpha(paintAlpha, getColorAlpha(ps.backgroundColor || ''));
        const bgImage = (ps.backgroundImage || '').trim().toLowerCase();
        if (bgImage !== '' && bgImage !== 'none') paintAlpha = 1;
        if (hasBackdropFilter(ps)) paintAlpha = 1;
        if (hasPseudoImage) paintAlpha = 1;
        paintAlpha = combineAlpha(paintAlpha, getInsetBoxShadowAlpha(ps.boxShadow || ''));
        paintAlpha = combineAlpha(
          paintAlpha,
          getBorderAlphaAtPoint(ps, el, pseudoRect, cx, cy, true, pseudoMetrics),
        );
      }
      if (hasOpaqueBorderImageAtPoint(ps, el, pseudoRect, cx, cy, false, true, pseudoMetrics)) {
        paintAlpha = 1;
      }
      if (hasPseudoVisibleText && pseudoVisibleText !== ' ') {
        paintAlpha = combineAlpha(
          paintAlpha,
          getForegroundTextCoverAlphaAtPoint(
            ps,
            el,
            pseudoRect,
            cx,
            cy,
            true,
            pseudoVisibleText,
            pseudoMetrics,
          ),
        );
      }
    }

    paintAlpha = combineAlpha(
      paintAlpha,
      getNonHitTestedOverflowPaintAlpha(
        ps,
        el,
        pseudoRect,
        cx,
        cy,
        true,
        hasPseudoVisibleText,
        pseudoMetrics,
      ),
    );

    if (paintAlpha > 0 && (allowLowOpacity || op * paintAlpha > 0.05)) {
      hits.push({ pseudo, style: ps, paintAlpha });
    }
  }
  return hits;
}

function getTypographicPseudoAlphaAtPoint(
  el: Element,
  hostStyle: CSSStyleDeclaration,
  hostRect: DOMRect,
  cx: number,
  cy: number,
  onlyNonHitTested: boolean,
  hostSkippedByHitTest = false,
  precomputedHostMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  let effText = safeTextContent(el).replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, '');
  if (effText.length === 0) {
    const beforeStyle = window.getComputedStyle(el, '::before');
    effText = extractPseudoVisibleText(beforeStyle?.content ?? '');
    if (effText.length === 0) return 0;
  }

  let totalAlpha = 0;
  let hostMetrics: Readonly<TransformExpansionMetrics> | null = precomputedHostMetrics ?? null;

  for (const pseudo of ['::first-letter', '::first-line'] as const) {
    const ps = window.getComputedStyle(el, pseudo);
    if (!ps || ps.display === 'none' || ps.visibility === 'hidden' || ps.visibility === 'collapse') {
      continue;
    }

    const bgAlpha = getColorAlpha(ps.backgroundColor || '');
    const bgImg = (ps.backgroundImage || '').trim().toLowerCase();
    const hasBgImg = bgImg !== '' && bgImg !== 'none';
    const hasBf = hasBackdropFilter(ps);
    const hasBs = Boolean(ps.boxShadow && ps.boxShadow !== 'none');
    const hasBorder =
      (Boolean(ps.borderTopStyle) && ps.borderTopStyle !== 'none' && ps.borderTopStyle !== 'hidden') ||
      (Boolean(ps.borderRightStyle) && ps.borderRightStyle !== 'none' && ps.borderRightStyle !== 'hidden') ||
      (Boolean(ps.borderBottomStyle) && ps.borderBottomStyle !== 'none' && ps.borderBottomStyle !== 'hidden') ||
      (Boolean(ps.borderLeftStyle) && ps.borderLeftStyle !== 'none' && ps.borderLeftStyle !== 'hidden');
    const hasBImg = hasOpaqueBorderImage(ps);
    const hasOwnTs = Boolean(
      ps.textShadow &&
        ps.textShadow !== 'none' &&
        (ps.textShadow !== hostStyle.textShadow || ps.fontSize !== hostStyle.fontSize),
    );
    const hasOwnStroke = hasNonZeroTextStrokeStyle(ps);
    const psFontSize = Number.parseFloat(ps.fontSize || hostStyle.fontSize || '16') || 16;
    const psTextAlpha = getForegroundTextAlpha(ps);
    const hasQuickPaint =
      bgAlpha > 0 ||
      hasBgImg ||
      hasBf ||
      hasBs ||
      hasBorder ||
      hasBImg ||
      hasOwnTs ||
      hasOwnStroke;
    let hasOpaqueTextCover = false;
    if (psTextAlpha > 0) {
      if (SOLID_BLOCK_GLYPH_RE.test(effText)) {
        hasOpaqueTextCover = true;
      } else {
        if (!hostMetrics) {
          hostMetrics = getTransformExpansionMetrics(hostStyle, el, false);
        }
        const effScale = hostMetrics.rotated
          ? hostMetrics.maxScale
          : Math.max(hostMetrics.scaleX, hostMetrics.scaleY);
        const effPsFontPx = psFontSize * effScale;
        hasOpaqueTextCover =
          hostMetrics.failClosed ||
          (Number.isFinite(effPsFontPx) && effPsFontPx >= MIN_OPAQUE_TEXT_COVER_FONT_PX);
      }
    }
    if (!hasQuickPaint && !hasOpaqueTextCover) {
      continue;
    }

    const effectivePe = (ps.pointerEvents || hostStyle.pointerEvents).trim().toLowerCase();
    const overflowOnly = onlyNonHitTested && effectivePe !== 'none' && !hostSkippedByHitTest;

    const rawOp = ps.opacity === '' ? 1 : Number(ps.opacity);
    const op = Number.isFinite(rawOp) ? Math.max(0, Math.min(1, rawOp)) : 1;
    if (op <= 0) continue;

    if (!hostMetrics) {
      hostMetrics = getTransformExpansionMetrics(hostStyle, el, false);
    }
    const sx = hostMetrics.rotated ? hostMetrics.maxScale : hostMetrics.scaleX;
    const sy = hostMetrics.rotated ? hostMetrics.maxScale : hostMetrics.scaleY;
    const fontSize = psFontSize;
    const padL = (Number.parseFloat(ps.paddingLeft || '0') || 0) * sx;
    const padR = (Number.parseFloat(ps.paddingRight || '0') || 0) * sx;
    const padT = (Number.parseFloat(ps.paddingTop || '0') || 0) * sy;
    const padB = (Number.parseFloat(ps.paddingBottom || '0') || 0) * sy;
    const bL = (Number.parseFloat(ps.borderLeftWidth || '0') || 0) * sx;
    const bR = (Number.parseFloat(ps.borderRightWidth || '0') || 0) * sx;
    const bT = (Number.parseFloat(ps.borderTopWidth || '0') || 0) * sy;
    const bB = (Number.parseFloat(ps.borderBottomWidth || '0') || 0) * sy;
    const mL = (Number.parseFloat(ps.marginLeft || '0') || 0) * sx;
    const mR = (Number.parseFloat(ps.marginRight || '0') || 0) * sx;
    const mT = (Number.parseFloat(ps.marginTop || '0') || 0) * sy;
    const mB = (Number.parseFloat(ps.marginBottom || '0') || 0) * sy;

    const extraW = Math.max(0, fontSize * 2 * sx - hostRect.width);
    const boxLeft = hostRect.left - extraW + Math.min(0, mL) - padL - bL;
    const boxTop = hostRect.top + Math.min(0, mT) - padT - bT;
    const estW =
      hostRect.width + extraW * 2 + Math.abs(mL) + Math.abs(mR) + padL + padR + bL + bR;
    const estH =
      Math.max(hostRect.height, fontSize * 1.6 * sy) +
      Math.abs(mT) +
      Math.abs(mB) +
      padT +
      padB +
      bT +
      bB;
    const pseudoRect = new DOMRect(boxLeft, boxTop, estW, estH);

    let paintAlpha = 0;
    if (!overflowOnly) {
      const inside =
        hostMetrics.failClosed ||
        (pseudoRect.width > 0 &&
          pseudoRect.height > 0 &&
          cx >= pseudoRect.left &&
          cx <= pseudoRect.right &&
          cy >= pseudoRect.top &&
          cy <= pseudoRect.bottom);
      if (inside) {
        paintAlpha = combineAlpha(paintAlpha, bgAlpha);
        if (hasBgImg || hasBf) paintAlpha = 1;
        if (hasBs) paintAlpha = combineAlpha(paintAlpha, getInsetBoxShadowAlpha(ps.boxShadow || ''));
        if (hasBorder) {
          paintAlpha = combineAlpha(
            paintAlpha,
            getBorderAlphaAtPoint(ps, el, pseudoRect, cx, cy, true, hostMetrics),
          );
        }
        if (hasOpaqueTextCover) {
          paintAlpha = combineAlpha(paintAlpha, psTextAlpha);
        }
      }
      if (hasBImg && hasOpaqueBorderImageAtPoint(ps, el, pseudoRect, cx, cy, false, true, hostMetrics)) {
        paintAlpha = 1;
      }
    }
    if (hasBs) {
      paintAlpha = combineAlpha(
        paintAlpha,
        getOutsetBoxShadowAlphaAtPoint(ps, el, pseudoRect, cx, cy, true, hostMetrics),
      );
    }
    if (hasOwnTs) {
      paintAlpha = combineAlpha(
        paintAlpha,
        getTextShadowAlphaAtPoint(ps, el, pseudoRect, cx, cy, true, true, hostMetrics),
      );
    }
    if (hasOwnStroke) {
      paintAlpha = combineAlpha(
        paintAlpha,
        getTextStrokeCoverAlphaAtPoint(ps, el, pseudoRect, cx, cy, true, true, hostMetrics),
      );
    }
    if (paintAlpha > 0) {
      totalAlpha = combineAlpha(totalAlpha, op * paintAlpha);
    }
  }
  return totalAlpha;
}

function getSvgElementPaintAlpha(style: CSSStyleDeclaration, el: Element, tag: string): number {
  if (tag === 'IMAGE' || tag === 'USE' || tag === 'FOREIGNOBJECT') {
    return 1;
  }

  let alpha = 0;
  const fillRaw = (style.getPropertyValue('fill') || safeGetAttribute(el, 'fill') || '')
    .trim()
    .toLowerCase();
  const fillOpRaw = (
    style.getPropertyValue('fill-opacity') ||
    safeGetAttribute(el, 'fill-opacity') ||
    '1'
  ).trim();
  const fillOpParsed = Number.parseFloat(fillOpRaw);
  const fillOpacity = Number.isFinite(fillOpParsed) ? Math.max(0, Math.min(1, fillOpParsed)) : 1;

  if (fillRaw === '') {
    // SVG default fill is solid black for closed/text primitives (lines only paint stroke)
    if (tag !== 'LINE') {
      alpha = combineAlpha(alpha, fillOpacity);
    }
  } else if (fillRaw !== 'none' && fillRaw !== 'transparent') {
    const fillBase = fillRaw.startsWith('url(') ? 1 : getColorAlpha(fillRaw);
    alpha = combineAlpha(alpha, fillBase * fillOpacity);
  }

  const strokeRaw = (style.getPropertyValue('stroke') || safeGetAttribute(el, 'stroke') || '')
    .trim()
    .toLowerCase();
  if (strokeRaw && strokeRaw !== 'none' && strokeRaw !== 'transparent') {
    const strokeW = Number.parseFloat(
      style.getPropertyValue('stroke-width') || safeGetAttribute(el, 'stroke-width') || '1',
    );
    if (!Number.isFinite(strokeW) || strokeW > 0) {
      const strokeOpRaw = (
        style.getPropertyValue('stroke-opacity') ||
        safeGetAttribute(el, 'stroke-opacity') ||
        '1'
      ).trim();
      const strokeOpParsed = Number.parseFloat(strokeOpRaw);
      const strokeOpacity = Number.isFinite(strokeOpParsed)
        ? Math.max(0, Math.min(1, strokeOpParsed))
        : 1;
      const strokeBase = strokeRaw.startsWith('url(') ? 1 : getColorAlpha(strokeRaw);
      alpha = combineAlpha(alpha, strokeBase * strokeOpacity);
    }
  }

  return alpha;
}

function getOwnPaintAlphaAtPoint(
  style: CSSStyleDeclaration,
  el: Element,
  rect: DOMRect,
  cx: number,
  cy: number,
  precomputedMetrics?: Readonly<TransformExpansionMetrics>,
): number {
  let paintAlpha = 0;
  const tag = safeTagName(el).toUpperCase();

  const insideBox =
    rect.width > 0 &&
    rect.height > 0 &&
    cx >= rect.left &&
    cx <= rect.right &&
    cy >= rect.top &&
    cy <= rect.bottom;

  if (insideBox) {
    const metrics = precomputedMetrics ?? getTransformExpansionMetrics(style, el, false);
    if (!isOutsideBorderRadius(style, rect, cx, cy, metrics)) {
      paintAlpha = combineAlpha(paintAlpha, getColorAlpha(style.backgroundColor || ''));
      const bgImage = (style.backgroundImage || '').trim().toLowerCase();
      if (bgImage && bgImage !== 'none') paintAlpha = 1;
      if (hasBackdropFilter(style)) paintAlpha = 1;
      paintAlpha = combineAlpha(paintAlpha, getInsetBoxShadowAlpha(style.boxShadow || ''));
      paintAlpha = combineAlpha(
        paintAlpha,
        getBorderAlphaAtPoint(style, el, rect, cx, cy, false, metrics),
      );

      if (
        tag === 'IMG' ||
        tag === 'CANVAS' ||
        tag === 'IFRAME' ||
        tag === 'VIDEO' ||
        tag === 'OBJECT' ||
        tag === 'EMBED' ||
        hasReplacedImageContent(style) ||
        isNativePaintedControl(el, tag, style) ||
        hasListItemMarkerImage(style, el)
      ) {
        paintAlpha = 1;
      } else if (SVG_PAINTABLE_TAGS.has(tag)) {
        paintAlpha = combineAlpha(paintAlpha, getSvgElementPaintAlpha(style, el, tag));
      }
    }
  }

  if (SVG_PAINTABLE_TAGS.has(tag)) {
    paintAlpha = combineAlpha(
      paintAlpha,
      getSvgStrokeCoverAlphaAtPoint(style, el, tag, rect, cx, cy, precomputedMetrics),
    );
  }
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    paintAlpha = combineAlpha(
      paintAlpha,
      getPlaceholderPseudoAlphaAtPoint(el, style, rect, cx, cy, precomputedMetrics),
    );
  }
  paintAlpha = combineAlpha(
    paintAlpha,
    getForegroundTextCoverAlphaAtPoint(style, el, rect, cx, cy, false, undefined, precomputedMetrics),
  );

  if (hasOpaqueBorderImageAtPoint(style, el, rect, cx, cy, false, false, precomputedMetrics)) {
    paintAlpha = 1;
  }
  paintAlpha = combineAlpha(
    paintAlpha,
    getNonHitTestedOverflowPaintAlpha(style, el, rect, cx, cy, false, false, precomputedMetrics),
  );
  return paintAlpha;
}

function getElementCoveringPaintAlpha(
  el: Element,
  cx: number,
  cy: number,
  doc: Document,
  opacityCache?: Map<Element, number>,
  displayCache?: Map<Element, boolean>,
): number {
  const isSelfInTopLayer = (n: Element) => isElementInTopLayer(n, doc);
  if (isSelfInTopLayer(el)) {
    const bd = window.getComputedStyle(el, '::backdrop');
    const bdRawOp = bd?.opacity === '' || bd?.opacity === undefined ? 1 : Number(bd.opacity);
    const bdOp = Number.isFinite(bdRawOp) ? Math.max(0, Math.min(1, bdRawOp)) : 1;
    if (
      bd &&
      bdOp > 0 &&
      bd.display !== 'none' &&
      bd.visibility !== 'hidden' &&
      bd.visibility !== 'collapse' &&
      hasAnyStylePaint(bd)
    ) {
      return 1;
    }
  }
  const subtreeOpacity = getEffectiveSubtreeOpacity(el, opacityCache, isSelfInTopLayer, displayCache);
  if (subtreeOpacity <= 0) return 0;
  const style = window.getComputedStyle(el);
  const rect = safeBoundingClientRect(el);
  let alpha = getOwnPaintAlphaAtPoint(style, el, rect, cx, cy);
  const ownCvHidden =
    style.getPropertyValue('content-visibility').trim().toLowerCase() === 'hidden';
  if (!ownCvHidden) {
    for (const hit of getOpaquePseudosAtPoint(el, rect, cx, cy, false, style.pointerEvents, true)) {
      const psOp = hit.style.opacity === '' ? 1 : Number(hit.style.opacity);
      const clampedPsOp = Number.isFinite(psOp) ? Math.max(0, Math.min(1, psOp)) : 1;
      alpha = combineAlpha(alpha, clampedPsOp * hit.paintAlpha);
    }
    alpha = combineAlpha(
      alpha,
      getTypographicPseudoAlphaAtPoint(el, style, rect, cx, cy, false, false),
    );
    if (safeTagName(el).toUpperCase() === 'DETAILS') {
      const dcHit = getDetailsContentPseudoHit(el, style, rect, cx, cy);
      if (dcHit) {
        alpha = combineAlpha(alpha, dcHit.paintAlpha);
      }
    }
  }
  return subtreeOpacity * alpha;
}

function getCoveringLabelPath(el: Element, input: HTMLInputElement): Element[] | null {
  const path: Element[] = [];
  const visited = new Set<Element>();
  let cur: Element | null = el;
  let foundLabel: HTMLLabelElement | null = null;
  while (cur && cur !== input && !visited.has(cur)) {
    visited.add(cur);
    path.push(cur);
    if (cur instanceof HTMLLabelElement) {
      if (cur.control === input || safeContains(cur, input)) {
        foundLabel = cur;
      }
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
  for (const node of path) {
    if (countedNodes.has(node)) continue;
    const alpha = getElementCoveringPaintAlpha(node, cx, cy, doc, opacityCache, displayCache);
    if (alpha > 0.05) {
      return false;
    }
    if (alpha > 0) {
      nextTransmittance *= 1 - alpha;
      if (nextTransmittance < MIN_EFFECTIVE_OPACITY) {
        return false;
      }
    }
  }
  for (const node of path) {
    countedNodes.add(node);
  }
  transmittanceState.value = nextTransmittance;
  return true;
}

/**
 * True if `el` or any flat-tree ancestor hides its descendants via `display: none` or
 * `content-visibility: hidden` (note: an element's own box still paints under `content-visibility: hidden`,
 * while its descendants, shadow tree, and pseudo-elements are suppressed).
 */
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

function isDisplayedInTree(el: Element | null, ancestorSuppressedCache?: Map<Element, boolean>): boolean {
  if (!el) return true;
  if (window.getComputedStyle(el).display === 'none') return false;
  return !isContentsSuppressedInTree(flatParentElement(el), ancestorSuppressedCache);
}

/**
 * Returns the cumulative subtree opacity of `el` across its flat-tree ancestors, returning `0`
 * when `el` has `display: none` or any strict ancestor suppresses descendants via `display: none`
 * or `content-visibility: hidden`. Stops multiplying ancestor `opacity` once traversal crosses a
 * top-layer element, while still honoring ancestor suppression above it.
 */
function getEffectiveSubtreeOpacity(
  el: Element,
  cache?: Map<Element, number>,
  isSelfInTopLayer?: (node: Element) => boolean,
  ancestorSuppressedCache?: Map<Element, boolean>,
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
    const cvHidden = style.getPropertyValue('content-visibility').trim().toLowerCase() === 'hidden';
    if (cvHidden) {
      if (isSelf) {
        selfCvHidden = true;
      } else {
        effectiveOpacity = 0;
        break;
      }
    }
    if (style.opacity !== '') {
      const op = Number(style.opacity);
      if (Number.isFinite(op)) {
        effectiveOpacity *= Math.max(0, Math.min(1, op));
      }
    }
    if (effectiveOpacity <= 0) {
      effectiveOpacity = 0;
      break;
    }
    if (isSelfInTopLayer && isSelfInTopLayer(cur)) {
      if (isContentsSuppressedInTree(flatParentElement(cur), ancestorSuppressedCache)) {
        effectiveOpacity = 0;
      }
      break;
    }
    cur = flatParentElement(cur);
  }
  if (!selfCvHidden) {
    cache?.set(el, effectiveOpacity);
  }
  return effectiveOpacity;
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

/**
 * Compares flat-tree paint order of `cover` relative to `target` via their lowest common
 * ancestor in the flat tree (traversing open and closed Shadow DOM `<slot>` assignments)
 * and honoring CSS Flexbox §5.4 / CSS Grid §6.4 `order`-modified painting order.
 */
function isCoverFollowingInTree(target: Element, cover: Element): boolean {
  const tChain = flatAncestorChain(target);
  const cChain = flatAncestorChain(cover);
  let i = 0;
  const maxLen = Math.min(tChain.length, cChain.length);
  while (i < maxLen && isSameElement(tChain[i]!, cChain[i]!)) {
    i++;
  }
  if (i >= tChain.length) return true;
  if (i >= cChain.length) return false;
  const tChild = tChain[i]!;
  const cChild = cChain[i]!;

  if (i > 0) {
    let lcaIdx = i - 1;
    let lcaDisp = '';
    while (lcaIdx >= 0) {
      lcaDisp = (window.getComputedStyle(tChain[lcaIdx]!).display || '').trim().toLowerCase();
      if (lcaDisp !== 'contents') break;
      lcaIdx--;
    }
    if (
      lcaDisp === 'flex' ||
      lcaDisp === 'inline-flex' ||
      lcaDisp === 'grid' ||
      lcaDisp === 'inline-grid'
    ) {
      const findLayoutItem = (chain: Element[], startIdx: number): CSSStyleDeclaration => {
        for (let k = startIdx; k < chain.length; k++) {
          const st = window.getComputedStyle(chain[k]!);
          if ((st.display || '').trim().toLowerCase() !== 'contents') {
            return st;
          }
        }
        return window.getComputedStyle(chain[startIdx]!);
      };
      const tItemStyle = findLayoutItem(tChain, i);
      const cItemStyle = findLayoutItem(cChain, i);
      const tPos = (tItemStyle.position || '').trim().toLowerCase();
      const cPos = (cItemStyle.position || '').trim().toLowerCase();
      // Out-of-flow absolute/fixed children do not participate in flex/grid `order` paint order.
      if (tPos !== 'absolute' && tPos !== 'fixed' && cPos !== 'absolute' && cPos !== 'fixed') {
        const tOrder = Number.parseInt(tItemStyle.order, 10);
        const cOrder = Number.parseInt(cItemStyle.order, 10);
        const normT = Number.isFinite(tOrder) ? tOrder : 0;
        const normC = Number.isFinite(cOrder) ? cOrder : 0;
        if (normT !== normC) {
          return normC > normT;
        }
      }
    }
  }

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
  const z = Number.parseInt(style.zIndex, 10);
  if (Number.isFinite(z)) {
    if (pos === 'relative' || pos === 'absolute') return true;
    let parent = isPseudo ? el : flatParentElement(el);
    const visitedParents = new Set<Element>();
    while (parent && !visitedParents.has(parent)) {
      visitedParents.add(parent);
      const pDisp = (window.getComputedStyle(parent).display || '').trim().toLowerCase();
      if (pDisp === 'contents') {
        parent = flatParentElement(parent);
        continue;
      }
      if (pDisp.includes('flex') || pDisp.includes('grid')) return true;
      break;
    }
  }
  if (style.opacity !== '') {
    const op = Number(style.opacity);
    if (Number.isFinite(op) && op < 1) return true;
  }
  if (style.transform && style.transform !== 'none') return true;
  for (const prop of [
    'translate',
    'rotate',
    'scale',
    'perspective',
    'clip-path',
    'offset-path',
    'view-transition-name',
  ]) {
    const val = style.getPropertyValue(prop).trim().toLowerCase();
    if (val && val !== 'none') return true;
  }
  if (style.getPropertyValue('transform-style').trim().toLowerCase() === 'preserve-3d') return true;
  if (style.filter && style.filter !== 'none') return true;
  if (hasBackdropFilter(style)) return true;
  if (hasMaskProperty(style)) return true;
  if (style.mixBlendMode && style.mixBlendMode !== 'normal') return true;
  if (style.getPropertyValue('isolation').trim() === 'isolate') return true;
  const contentVis = style.getPropertyValue('content-visibility').trim().toLowerCase();
  if (contentVis === 'auto' || contentVis === 'hidden') return true;
  const contain = style.getPropertyValue('contain').trim().toLowerCase();
  if (
    contain &&
    contain
      .split(/\s+/)
      .some((tok) => tok === 'layout' || tok === 'paint' || tok === 'strict' || tok === 'content')
  ) {
    return true;
  }
  const willChange = style.getPropertyValue('will-change').trim().toLowerCase();
  if (
    willChange &&
    willChange.split(/[\s,]+/).some((tok) => WILL_CHANGE_STACKING_PROPS.has(tok))
  ) {
    return true;
  }
  return false;
}

function createsStackingLayer(
  el: Element,
  style: CSSStyleDeclaration,
  isPseudo = false,
): boolean {
  const pos = style.position;
  if (pos === 'fixed' || pos === 'sticky' || pos === 'absolute' || pos === 'relative') {
    return true;
  }
  return establishesStackingContext(el, style, isPseudo);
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
    if (establishesStackingContext(cur, style)) {
      chain.push({ el: cur, style });
    }
    cur = flatParentElement(cur);
  }
  chain.reverse();
  return chain;
}

function hasActiveZIndex(el: Element, style: CSSStyleDeclaration): boolean {
  if (!Number.isFinite(Number.parseInt(style.zIndex, 10))) return false;
  if (style.position && style.position !== 'static') return true;
  let parent = flatParentElement(el);
  const visited = new Set<Element>();
  while (parent && !visited.has(parent)) {
    visited.add(parent);
    const pDisp = (window.getComputedStyle(parent).display || '').trim().toLowerCase();
    if (pDisp === 'contents') {
      parent = flatParentElement(parent);
      continue;
    }
    if (pDisp.includes('flex') || pDisp.includes('grid')) return true;
    break;
  }
  return false;
}

function isSameElement(a: Element, b: Element | null | undefined): boolean {
  return Boolean(b && (a === b || safeCompareDocumentPosition(b, a) === 0));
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
    if (createsStackingLayer(cur, style)) {
      lifted = { el: cur, style };
    }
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
  const elHasZ = coverStyleIsPseudo
    ? Number.isFinite(Number.parseInt(cNode.style.zIndex, 10)) &&
      ((Boolean(cNode.style.position) && cNode.style.position !== 'static') ||
        (() => {
          const disp = window.getComputedStyle(cNode.el).display;
          return disp.includes('flex') || disp.includes('grid');
        })())
    : hasActiveZIndex(cNode.el, cNode.style);
  const elZ = elHasZ ? Number.parseInt(cNode.style.zIndex, 10) : Number.NaN;
  const targetHasZ = hasActiveZIndex(tNode.el, tNode.style);
  const targetZ = targetHasZ ? Number.parseInt(tNode.style.zIndex, 10) : Number.NaN;
  const elLayer = createsStackingLayer(cNode.el, cNode.style, coverStyleIsPseudo);
  const targetLayer = createsStackingLayer(tNode.el, tNode.style);

  // Respect explicit negative z-index (e.g. fixed z-index: -1 page backgrounds)
  if (elHasZ && elZ < 0 && (!targetHasZ || targetZ >= 0 || elZ < targetZ)) {
    return false;
  }

  // Negative z-index target (CSS 2.1 Appendix E step 3) paints behind normal-flow (steps 4-7),
  // positioned z-index: auto (step 8), and z-index >= 0 (step 9), regardless of DOM order.
  if (targetHasZ && targetZ < 0 && (!elHasZ || elZ >= 0)) {
    return true;
  }

  if (elHasZ && targetHasZ) {
    return elZ > targetZ || (elZ === targetZ && isFollowing);
  }

  if (elHasZ) {
    // elZ >= 0 while target has z-index: auto (or inactive z-index on static target)
    return elZ > 0 || !targetLayer || isFollowing;
  }

  if (elLayer) {
    // Positioned / stacking-context cover with z-index: auto paints above static targets
    if (!targetLayer) return true;
    if (targetHasZ && targetZ > 0) return false;
    return isFollowing;
  }

  // Normal-flow cover paints above only when target isn't in a higher layer and cover follows in DOM
  return !targetLayer && isFollowing;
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
  const tNode = liftToPositionedLayer(
    targetChain[Math.min(shared + 1, targetChain.length - 1)]!,
    sharedEl,
  );
  const cNode = liftToPositionedLayer(
    coverChain[Math.min(shared + 1, coverChain.length - 1)]!,
    sharedEl,
  );

  return compareLayerOrder(cNode, tNode, isCoverFollowingInTree(tNode.el, cNode.el), false);
}

/**
 * Under CSS 2.1 Appendix E, an ancestor that does NOT establish a stacking context paints its own
 * background/borders in steps 4-8 of its parent stacking context — AFTER step 3 (descendants with
 * negative z-index). Thus a non-stacking-context ancestor with pointer-events: none obscures a
 * target inside it whose layer in that shared stacking context has an active negative z-index.
 */
function ancestorObscuresNegativeZTarget(
  targetChain: StackingNode[],
  ancestor: Element,
  ancestorStyle: CSSStyleDeclaration,
): boolean {
  if (targetChain.some((n) => isSameElement(n.el, ancestor))) {
    return false;
  }
  const coverChain = stackingContextChain(ancestor, ancestorStyle);
  let shared = 0;
  const maxLen = Math.min(targetChain.length, coverChain.length);
  while (shared + 1 < maxLen && isSameElement(targetChain[shared + 1]!.el, coverChain[shared + 1]!.el)) {
    shared++;
  }
  if (shared + 1 >= targetChain.length) return false;
  const targetNext = targetChain[shared + 1]!;
  return (
    hasActiveZIndex(targetNext.el, targetNext.style) &&
    Number.parseInt(targetNext.style.zIndex, 10) < 0
  );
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
  // A pseudo-element lives as a child of `host` (first child for ::before, last child for ::after).
  // If `host` itself establishes a stacking context, `host` is the pseudo's parent stacking context;
  // otherwise the pseudo participates in `host`'s parent stacking context.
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
  // When `host` is an ancestor of `target`, never lift `target` up to `host` itself: `host`'s
  // positioned ::before/::after paints above non-positioned descendants inside `host`.
  const tNode = liftToPositionedLayer(
    targetChain[Math.min(shared + 1, targetChain.length - 1)]!,
    sharedEl,
    hostIsAncestor ? host : null,
  );
  const cIdx = Math.min(shared + 1, pseudoChain.length - 1);
  let cIsPseudoLeaf = cIdx === pseudoChain.length - 1;
  let cNode = cIsPseudoLeaf
    ? pseudoChain[cIdx]!
    : liftToPositionedLayer(pseudoChain[cIdx]!, sharedEl);

  // If the pseudo-element itself is normal-flow on a non-ancestor host inside a positioned
  // z-index: auto host/ancestor, lift to that positioned layer so CSS step-8 ordering is preserved.
  if (cIsPseudoLeaf && !hostIsAncestor && !createsStackingLayer(host, pseudoStyle, true)) {
    const liftedHost = liftToPositionedLayer({ el: host, style: hostStyle }, sharedEl);
    if (createsStackingLayer(liftedHost.el, liftedHost.style)) {
      cNode = liftedHost;
      cIsPseudoLeaf = false;
    }
  }

  let isFollowing: boolean;
  if (hostIsAncestor) {
    isFollowing = pseudo === '::after';
    if (cIsPseudoLeaf) {
      let containerEl: Element | null = host;
      let containerDisp = (hostStyle.display || '').trim().toLowerCase();
      const visitedContainers = new Set<Element>();
      while (containerEl && containerDisp === 'contents' && !visitedContainers.has(containerEl)) {
        visitedContainers.add(containerEl);
        containerEl = flatParentElement(containerEl);
        containerDisp = containerEl
          ? (window.getComputedStyle(containerEl).display || '').trim().toLowerCase()
          : '';
      }
      if (
        containerDisp === 'flex' ||
        containerDisp === 'inline-flex' ||
        containerDisp === 'grid' ||
        containerDisp === 'inline-grid'
      ) {
        const pPos = (pseudoStyle.position || '').trim().toLowerCase();
        if (pPos !== 'absolute' && pPos !== 'fixed') {
          const targetEl = targetChain[targetChain.length - 1]!.el;
          const tFlat = flatAncestorChain(targetEl);
          const hostIdx = tFlat.findIndex((node) => isSameElement(node, host));
          if (hostIdx >= 0 && hostIdx + 1 < tFlat.length) {
            let tItemStyle = window.getComputedStyle(tFlat[hostIdx + 1]!);
            for (let k = hostIdx + 1; k < tFlat.length; k++) {
              const st = window.getComputedStyle(tFlat[k]!);
              if ((st.display || '').trim().toLowerCase() !== 'contents') {
                tItemStyle = st;
                break;
              }
            }
            const tPos = (tItemStyle.position || '').trim().toLowerCase();
            if (tPos !== 'absolute' && tPos !== 'fixed') {
              const pOrder = Number.parseInt(pseudoStyle.order, 10);
              const tOrder = Number.parseInt(tItemStyle.order, 10);
              const normP = Number.isFinite(pOrder) ? pOrder : 0;
              const normT = Number.isFinite(tOrder) ? tOrder : 0;
              if (normP !== normT) {
                isFollowing = normP > normT;
              }
            }
          }
        }
      }
    }
  } else {
    isFollowing = isCoverFollowingInTree(tNode.el, cNode.el);
  }
  return compareLayerOrder(cNode, tNode, isFollowing, cIsPseudoLeaf);
}

function hasAnyStylePaint(cs: CSSStyleDeclaration): boolean {
  if (getColorAlpha(cs.backgroundColor || '') > 0) return true;
  if (cs.backgroundImage && cs.backgroundImage !== 'none') return true;
  if (hasBackdropFilter(cs)) return true;
  if (cs.boxShadow && cs.boxShadow !== 'none') return true;
  if (
    cs.outlineStyle &&
    cs.outlineStyle !== 'none' &&
    cs.outlineStyle !== 'hidden' &&
    cs.outlineWidth !== '0px'
  ) {
    return true;
  }
  if (hasOpaqueBorderImage(cs)) return true;
  if (cs.filter && cs.filter !== 'none') return true;
  for (const [w, s, c] of [
    [cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor],
    [cs.borderRightWidth, cs.borderRightStyle, cs.borderRightColor],
    [cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor],
    [cs.borderLeftWidth, cs.borderLeftStyle, cs.borderLeftColor],
  ] as const) {
    if (
      (Number.parseFloat(w || '0') || 0) > 0 &&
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

export function isHostPaintTampered(host: HTMLElement): boolean {
  const cs = window.getComputedStyle(host);
  if (hasAnyStylePaint(cs)) return true;
  for (const dim of [
    cs.width,
    cs.height,
    cs.paddingTop,
    cs.paddingRight,
    cs.paddingBottom,
    cs.paddingLeft,
  ]) {
    if ((Number.parseFloat(dim || '0') || 0) > 0) return true;
  }

  // Top-layer popover ::backdrop cannot be locked via inline style on host; fail closed if painted
  const bd = window.getComputedStyle(host, '::backdrop');
  if (
    bd &&
    bd.display !== 'none' &&
    bd.visibility !== 'hidden' &&
    bd.visibility !== 'collapse' &&
    hasAnyStylePaint(bd)
  ) {
    return true;
  }

  for (const pseudo of ['::before', '::after'] as const) {
    const ps = window.getComputedStyle(host, pseudo);
    const content = (ps?.content || '').trim();
    if (!content || content === 'none' || content === 'normal') continue;
    if (ps.display === 'none' || ps.visibility === 'hidden' || ps.visibility === 'collapse') {
      continue;
    }
    if (hasAnyStylePaint(ps) || (content !== '""' && content !== "''")) {
      return true;
    }
  }

  return false;
}

function isElementInTopLayer(el: Element, doc: Document): boolean {
  if (el === safeFullscreenElement(doc)) return true;
  for (const selector of [':popover-open', ':modal', ':fullscreen']) {
    if (safeMatches(el, selector)) return true;
  }
  return false;
}

function collectTopLayerInRoot(root: Document | ShadowRoot, doc: Document): Set<Element> {
  const result = new Set<Element>();
  const fs = safeFullscreenElement(doc);
  if (fs && safeGetRootNode(fs) === root) {
    result.add(fs);
  }
  for (const selector of [':popover-open', ':modal', ':fullscreen']) {
    try {
      for (const el of Array.from(safeQuerySelectorAll(root, selector))) {
        result.add(el);
      }
    } catch {
      // Ignore unsupported pseudo-classes
    }
  }
  return result;
}

function splitSelectorList(selectorText: string): string[] {
  const parts: string[] = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: '"' | "'" | null = null;
  let start = 0;
  for (let i = 0; i < selectorText.length; i++) {
    const ch = selectorText[i];
    if (quote) {
      if (ch === '\\') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(selectorText.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(selectorText.slice(start).trim());
  return parts;
}

interface RootPseudoCandidates {
  beforeAfter: Set<Element> | null;
  typographic: Set<Element> | null;
}

/**
 * Collects elements in `root` that match stylesheet rules targeting `::before`/`::after` or
 * typographic pseudo-elements (`::first-letter`/`::first-line`). Returns `null` sets (fail-open
 * to full scan) if any stylesheet is unreadable, wildcard-scoped, or `getComputedStyle` is mocked.
 */
function collectPseudoCandidatesInRoot(root: Document | ShadowRoot): RootPseudoCandidates {
  if (NATIVE_GET_COMPUTED_STYLE !== undefined && window.getComputedStyle !== NATIVE_GET_COMPUTED_STYLE) {
    return { beforeAfter: null, typographic: null };
  }
  const sheets: CSSStyleSheet[] = [];
  const isCssSheet = (s: unknown): s is CSSStyleSheet =>
    Boolean(s) && (typeof CSSStyleSheet !== 'function' || s instanceof CSSStyleSheet);
  try {
    const isDoc = root instanceof Document;
    let rawSheets: unknown;
    if (isDoc) {
      if (!GET_DOC_STYLESHEETS) return { beforeAfter: null, typographic: null };
      rawSheets = GET_DOC_STYLESHEETS.call(root);
    } else if (GET_SHADOW_STYLESHEETS) {
      rawSheets = GET_SHADOW_STYLESHEETS.call(root);
    } else {
      rawSheets = root.styleSheets;
    }
    if (rawSheets != null) {
      if (typeof StyleSheetList === 'function' && isDoc && !(rawSheets instanceof StyleSheetList)) {
        return { beforeAfter: null, typographic: null };
      }
      const list = rawSheets as ArrayLike<unknown>;
      if (typeof list.length !== 'number') return { beforeAfter: null, typographic: null };
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!isCssSheet(s)) return { beforeAfter: null, typographic: null };
        sheets.push(s);
      }
    }

    let rawAdopted: unknown;
    if (isDoc) {
      rawAdopted = GET_DOC_ADOPTED_STYLESHEETS ? GET_DOC_ADOPTED_STYLESHEETS.call(root) : undefined;
    } else if (GET_SHADOW_ADOPTED_STYLESHEETS) {
      rawAdopted = GET_SHADOW_ADOPTED_STYLESHEETS.call(root);
    } else {
      rawAdopted = (root as ShadowRoot & { adoptedStyleSheets?: unknown }).adoptedStyleSheets;
    }
    if (rawAdopted != null) {
      if (!Array.isArray(rawAdopted)) return { beforeAfter: null, typographic: null };
      for (const s of rawAdopted) {
        if (!isCssSheet(s)) return { beforeAfter: null, typographic: null };
        sheets.push(s);
      }
    }
  } catch {
    return { beforeAfter: null, typographic: null };
  }

  const beforeAfter = new Set<Element>();
  const typographic = new Set<Element>();
  const visitedSheets = new Set<CSSStyleSheet>();
  const beforeAfterRe = /::?(?:before|after)(?:::[a-z-]+)?/gi;
  const typographicRe = /::?(?:first-letter|first-line)(?:::[a-z-]+)?/gi;

  const collectMatching = (
    resolvedParts: string[],
    re: RegExp,
    targetSet: Set<Element>,
  ): boolean => {
    for (const part of resolvedParts) {
      if (!re.test(part)) continue;
      re.lastIndex = 0;
      if (part.includes('"') || part.includes("'") || /:scope\b/i.test(part)) return false;
      const stripped = part.replace(re, '');
      const trimmed = stripped.trim();
      if (!trimmed || trimmed === '*') return false;
      let hostSel = trimmed;
      if (/[\s>+~]$/.test(stripped)) {
        hostSel = `${trimmed} *`;
      }
      try {
        for (const match of Array.from(safeQuerySelectorAll(root, hostSel))) {
          targetSet.add(match);
        }
      } catch {
        return false;
      }
    }
    return true;
  };

  const inspectRules = (rules: CSSRuleList, parentSelector: string | null): boolean => {
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (!rule) continue;
      if (
        (typeof CSSScopeRule === 'function' && rule instanceof CSSScopeRule) ||
        'start' in rule
      ) {
        return false;
      }
      if ('styleSheet' in rule) {
        const imported = (rule as CSSImportRule).styleSheet;
        if (!imported) return false;
        if (!inspectSheet(imported)) return false;
        continue;
      }
      if ('selectorText' in rule && typeof (rule as CSSStyleRule).selectorText === 'string') {
        const styleRule = rule as CSSStyleRule;
        const rawSel = styleRule.selectorText;
        const resolvedParts: string[] = [];
        for (const rawPart of splitSelectorList(rawSel)) {
          let part = rawPart;
          if (part.includes('&')) {
            if (!parentSelector) return false;
            part = part.replace(/&/g, `:is(${parentSelector})`);
          } else if (parentSelector) {
            part = `:is(${parentSelector}) ${part}`;
          }
          resolvedParts.push(part);
        }
        const resolvedSel = resolvedParts.join(', ');
        if (beforeAfterRe.test(resolvedSel)) {
          beforeAfterRe.lastIndex = 0;
          if (!collectMatching(resolvedParts, beforeAfterRe, beforeAfter)) return false;
        }
        if (typographicRe.test(resolvedSel)) {
          typographicRe.lastIndex = 0;
          if (!collectMatching(resolvedParts, typographicRe, typographic)) return false;
        }
        const nested = (styleRule as CSSStyleRule & { cssRules?: CSSRuleList }).cssRules;
        if (nested && nested.length > 0 && !inspectRules(nested, resolvedSel)) {
          return false;
        }
        continue;
      }
      const groupRules = (rule as CSSGroupingRule).cssRules;
      if (groupRules && groupRules.length > 0) {
        if (!inspectRules(groupRules, parentSelector)) return false;
      }
    }
    return true;
  };

  const inspectSheet = (sheet: CSSStyleSheet): boolean => {
    if (visitedSheets.has(sheet)) return true;
    visitedSheets.add(sheet);
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      return false;
    }
    return inspectRules(rules, null);
  };

  for (const sheet of sheets) {
    if (!inspectSheet(sheet)) return { beforeAfter: null, typographic: null };
  }
  return { beforeAfter, typographic };
}

function hasQuickOwnBoxPaint(style: CSSStyleDeclaration, tag: string, el: Element): boolean {
  const bg = style.backgroundColor;
  if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent' && getColorAlpha(bg) > 0) {
    return true;
  }
  const bgImg = style.backgroundImage;
  if (bgImg && bgImg !== 'none') return true;
  if (hasBackdropFilter(style)) return true;
  if (style.boxShadow && style.boxShadow !== 'none' && style.boxShadow.includes('inset')) {
    return true;
  }
  const bt = style.borderTopStyle;
  if (bt && bt !== 'none' && bt !== 'hidden') return true;
  const br = style.borderRightStyle;
  if (br && br !== 'none' && br !== 'hidden') return true;
  const bb = style.borderBottomStyle;
  if (bb && bb !== 'none' && bb !== 'hidden') return true;
  const bl = style.borderLeftStyle;
  if (bl && bl !== 'none' && bl !== 'hidden') return true;
  if (
    tag === 'IMG' ||
    tag === 'CANVAS' ||
    tag === 'IFRAME' ||
    tag === 'VIDEO' ||
    tag === 'OBJECT' ||
    tag === 'EMBED'
  ) {
    return true;
  }
  if (SVG_PAINTABLE_TAGS.has(tag)) return true;
  if (hasReplacedImageContent(style)) return true;
  if (isNativePaintedControl(el, tag, style)) return true;
  if (
    (tag === 'INPUT' || tag === 'TEXTAREA') &&
    (safeHasAttribute(el, 'placeholder') || safeControlValue(el).trim().length > 0)
  ) {
    return true;
  }
  if (tag === 'SELECT' && safeSelectDisplayText(el).trim().length > 0) {
    return true;
  }
  return false;
}

const CLIPPING_CONTAINER_DISPLAYS = new Set([
  'block',
  'inline-block',
  'flow-root',
  'flex',
  'inline-flex',
  'grid',
  'inline-grid',
  'list-item',
  'table-cell',
  'table-caption',
]);

function hasNonZeroOverflowClipMargin(style: CSSStyleDeclaration): boolean {
  const raw = style.getPropertyValue('overflow-clip-margin').trim().toLowerCase();
  if (!raw || raw === '0px' || raw === '0' || raw === 'padding-box' || raw === 'content-box' || raw === 'border-box') {
    return false;
  }
  if (/^(?:padding-box|content-box|border-box)\s+0(?:px)?$/.test(raw)) {
    return false;
  }
  return true;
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

  const clipsNonClipVal = (v: string): boolean => v === 'hidden' || v === 'auto' || v === 'scroll';

  let waitingForFixedCB = elStyle.position === 'fixed';
  let waitingForAbsCB = elStyle.position === 'absolute';
  const visited = new Set<Element>();
  if (!isPseudo) {
    visited.add(el);
  }
  let cur: Element | null = isPseudo ? el : flatParentElement(el);

  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const curStyle = isPseudo && cur === el && hostStyle ? hostStyle : window.getComputedStyle(cur);

    if (curStyle.display === 'contents') {
      if (isSelfInTopLayer(cur)) return false;
      cur = flatParentElement(cur);
      continue;
    }

    if (waitingForFixedCB) {
      if (createsGuaranteedFixedContainingBlock(curStyle)) {
        waitingForFixedCB = false;
      } else {
        if (isSelfInTopLayer(cur)) return false;
        cur = flatParentElement(cur);
        continue;
      }
    } else if (waitingForAbsCB) {
      if (
        (curStyle.position && curStyle.position !== 'static') ||
        createsGuaranteedFixedContainingBlock(curStyle)
      ) {
        waitingForAbsCB = false;
      } else {
        if (isSelfInTopLayer(cur)) return false;
        cur = flatParentElement(cur);
        continue;
      }
    }

    const curDisplay = (curStyle.display || '').trim().toLowerCase();
    if (cur !== docEl && cur !== docBody && CLIPPING_CONTAINER_DISPLAYS.has(curDisplay)) {
      const contain = curStyle.getPropertyValue('contain').trim().toLowerCase();
      const clipsPaintContain =
        Boolean(contain) &&
        contain.split(/\s+/).some((tok) => tok === 'paint' || tok === 'strict' || tok === 'content');
      const nonZeroClipMargin = hasNonZeroOverflowClipMargin(curStyle);
      const clipsX =
        clipsNonClipVal(curStyle.overflow) ||
        clipsNonClipVal(curStyle.overflowX) ||
        (!nonZeroClipMargin &&
          (clipsPaintContain || curStyle.overflow === 'clip' || curStyle.overflowX === 'clip'));
      const clipsY =
        clipsNonClipVal(curStyle.overflow) ||
        clipsNonClipVal(curStyle.overflowY) ||
        (!nonZeroClipMargin &&
          (clipsPaintContain || curStyle.overflow === 'clip' || curStyle.overflowY === 'clip'));

      if (clipsX || clipsY) {
        const aRect = safeBoundingClientRect(cur);
        const explicitZero =
          curStyle.width === '0px' ||
          curStyle.height === '0px' ||
          curStyle.maxWidth === '0px' ||
          curStyle.maxHeight === '0px';
        if (aRect.width > 0 || aRect.height > 0 || explicitZero) {
          if (clipsX && (cx < aRect.left || cx > aRect.right)) return true;
          if (clipsY && (cy < aRect.top || cy > aRect.bottom)) return true;
        }
      }
    }

    if (isSelfInTopLayer(cur)) return false;
    if (curStyle.position === 'fixed') {
      waitingForFixedCB = true;
    } else if (curStyle.position === 'absolute') {
      waitingForAbsCB = true;
    }

    cur = flatParentElement(cur);
  }
  return false;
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

function scanNonHitTestedCovers(
  targets: PendingInputTarget[],
  doc: Document,
  ignoreHost?: HTMLElement | null,
): void {
  let activeCount = targets.length;
  if (activeCount === 0) return;

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const t of targets) {
    for (const p of t.points) {
      if (p.cx < minX) minX = p.cx;
      if (p.cx > maxX) maxX = p.cx;
      if (p.cy < minY) minY = p.cy;
      if (p.cy > maxY) maxY = p.cy;
    }
  }

  const docEl = safeDocumentElement(doc);
  const docBody = safeDocumentBody(doc);
  const openOrClosedFn = resolveOpenOrClosedShadowRootFn();
  const topLayerSelfCache = new Map<Element, boolean>();
  const displayCache = new Map<Element, boolean>();
  const opacityCache = new Map<Element, number>();
  const transformCache = new Map<Element, Readonly<TransformExpansionMetrics>>();
  const visitedRoots = new Set<Document | ShadowRoot>();

  const getCachedTransform = (
    node: Element,
    nodeStyle: CSSStyleDeclaration,
  ): Readonly<TransformExpansionMetrics> => {
    const cached = transformCache.get(node);
    if (cached !== undefined) return cached;
    const parentMetrics = isSelfInTopLayer(node)
      ? IDENTITY_METRICS
      : (() => {
          const parent = flatParentElement(node);
          return parent
            ? getCachedTransform(parent, window.getComputedStyle(parent))
            : IDENTITY_METRICS;
        })();
    const metrics = extendTransformMetrics(parentMetrics, nodeStyle);
    transformCache.set(node, metrics);
    return metrics;
  };

  const isSelfInTopLayer = (node: Element, rootTopLayerEls?: Set<Element>): boolean => {
    const cached = topLayerSelfCache.get(node);
    if (cached !== undefined) return cached;
    let val: boolean;
    if (rootTopLayerEls && !hasMatchesOverride(node)) {
      val = rootTopLayerEls.has(node);
    } else {
      val = isElementInTopLayer(node, doc);
    }
    topLayerSelfCache.set(node, val);
    return val;
  };

  const isInNonAncestorTopLayerFlat = (
    node: Element,
    ancestors: Set<Element>,
  ): boolean => {
    const visited = new Set<Element>();
    let cur: Element | null = node;
    while (cur && !visited.has(cur) && !ancestors.has(cur)) {
      visited.add(cur);
      if (isSelfInTopLayer(cur)) return true;
      cur = flatParentElement(cur);
    }
    return false;
  };

  const isMissingFromVerifiedHitTest = (
    p: PendingSamplePoint,
    root: Document | ShadowRoot,
    el: Element,
  ): boolean => {
    if (p.rootHitSets.has(root)) {
      const hitSet = p.rootHitSets.get(root) ?? null;
      return hitSet !== null && !hitSet.has(el);
    }
    // Shadow roots never walked by checkInputsAccessible (e.g. a shadow host skipped as a
    // transparent covering label or an unrelated web component) were NOT hit-tested, so never
    // treat their internal elements as verified by hit-testing.
    return root instanceof ShadowRoot;
  };

  const isOutsideListMarkerNonHitTested = (
    el: Element,
    rect: DOMRect,
    root: Document | ShadowRoot,
    intrinsicNonHitTested: boolean,
  ): boolean => {
    if (intrinsicNonHitTested) return true;
    if (rect.width <= 0 || rect.height <= 0) return true;
    const ownCx = rect.left + rect.width / 2;
    const ownCy = rect.top + rect.height / 2;
    if (ownCx < 0 || ownCy < 0 || ownCx > window.innerWidth || ownCy > window.innerHeight) {
      return false;
    }
    const efps = resolveHitTestFn<(x: number, y: number) => Element[]>(root, 'elementsFromPoint');
    if (efps.available && efps.fn) {
      const stack = efps.fn(ownCx, ownCy);
      return !stack.some((n) => n === el || safeContains(el, n));
    }
    return false;
  };

  const checkRoot = (searchRoot: Document | ShadowRoot): void => {
    if (activeCount === 0 || visitedRoots.has(searchRoot)) return;
    visitedRoots.add(searchRoot);

    const rootTopLayerEls = collectTopLayerInRoot(searchRoot, doc);
    const { beforeAfter: pseudoCandidates, typographic: typoCandidates } =
      collectPseudoCandidatesInRoot(searchRoot);
    const nestedShadows: ShadowRoot[] = [];
    const inShadowRoot = searchRoot instanceof ShadowRoot;

    const walkElement = (
      el: Element,
      parentOpacity: number,
      parentTopLayerMask: number,
      parentHasShadow: boolean,
      parentTransformed: boolean,
    ): void => {
      if (activeCount === 0) return;
      if (el === ignoreHost) return;

      const style = window.getComputedStyle(el);
      if (style.display === 'none') {
        return;
      }
      const cvProp = (style as CSSStyleDeclaration & { contentVisibility?: string }).contentVisibility;
      const contentVis =
        cvProp !== undefined ? cvProp : style.getPropertyValue('content-visibility').trim().toLowerCase();
      // Under CSS Containment Level 2, content-visibility: hidden skips descendants, shadow trees,
      // and ::before/::after/typographic pseudos, while the element's own box and ::backdrop STILL paint.
      const ownCvHidden = contentVis === 'hidden';

      const slotted =
        parentHasShadow &&
        (safeAssignedSlot(el) !== null ||
          (typeof HTMLSlotElement === 'function' && flatParentElement(el) instanceof HTMLSlotElement));
      if (slotted && !isDisplayedInTree(el, displayCache)) {
        return;
      }

      const elShadow = ownCvHidden ? null : shadowRootOf(el, openOrClosedFn);
      if (elShadow && !visitedRoots.has(elShadow)) {
        nestedShadows.push(elShadow);
      }

      const elInTopLayer =
        rootTopLayerEls.size > 0 || hasMatchesOverride(el)
          ? isSelfInTopLayer(el, rootTopLayerEls)
          : false;
      const opStr = style.opacity;
      const ownOp =
        opStr === '' || opStr === '1'
          ? 1
          : (() => {
              const parsed = Number(opStr);
              return Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 1;
            })();

      // Page-owned top-layer elements paint their ::backdrop independently of their own
      // opacity and DOM ancestor opacity, so evaluate ::backdrop before opacity exits.
      if (elInTopLayer) {
        const bd = window.getComputedStyle(el, '::backdrop');
        const bdRawOp = bd?.opacity === '' || bd?.opacity === undefined ? 1 : Number(bd.opacity);
        const bdOp = Number.isFinite(bdRawOp) ? Math.max(0, Math.min(1, bdRawOp)) : 1;
        const backdropPainted =
          Boolean(bd) &&
          bdOp > 0 &&
          bd.display !== 'none' &&
          bd.visibility !== 'hidden' &&
          bd.visibility !== 'collapse' &&
          hasAnyStylePaint(bd);
        if (backdropPainted) {
          for (const t of targets) {
            if (t.occluded || el === t.input || safeContains(t.input, el)) continue;
            if (!t.ancestors.has(el) && !safeContains(el, t.input)) {
              t.occluded = true;
              activeCount--;
            }
          }
          if (activeCount === 0) return;
        }
      }

      let curTopLayerMask = parentTopLayerMask;
      if (elInTopLayer) {
        const maskLimit = Math.min(targets.length, 30);
        for (let ti = 0; ti < maskLimit; ti++) {
          const t = targets[ti]!;
          if (!t.occluded && !t.ancestors.has(el) && !safeContains(el, t.input)) {
            curTopLayerMask |= 1 << ti;
          }
        }
      } else if (slotted) {
        const maskLimit = Math.min(targets.length, 30);
        for (let ti = 0; ti < maskLimit; ti++) {
          const t = targets[ti]!;
          if (
            !t.occluded &&
            !t.ancestors.has(el) &&
            !safeContains(el, t.input) &&
            isInNonAncestorTopLayerFlat(el, t.ancestors)
          ) {
            curTopLayerMask |= 1 << ti;
          }
        }
      }

      const subtreeOpacity = slotted
        ? getEffectiveSubtreeOpacity(el, opacityCache, (n) => isSelfInTopLayer(n), displayCache)
        : elInTopLayer
          ? ownOp
          : parentOpacity * ownOp;

      const curTransformed = elInTopLayer
        ? styleMayHaveTransform(style)
        : parentTransformed || styleMayHaveTransform(style);

      if (subtreeOpacity > 0) {
        const vis = style.visibility;
        const elOwnVisible = vis !== 'hidden' && vis !== 'collapse';
        const bs = style.boxShadow;
        const hasBoxShadow = Boolean(bs && bs !== 'none');
        const os = style.outlineStyle;
        const hasOutline = Boolean(os && os !== 'none' && os !== 'hidden');
        const flt = style.filter;
        const hasFilter = Boolean(flt && flt !== 'none');
        const biDirect = style.borderImageSource;
        const biSrc =
          biDirect !== undefined ? biDirect : style.getPropertyValue('border-image-source').trim().toLowerCase();
        const hasBorderImg = Boolean(
          biSrc && biSrc !== 'none' && biSrc !== 'initial' && biSrc !== 'unset',
        );
        const ts = style.textShadow;
        const hasTextShadow = Boolean(ts && ts !== 'none');
        const hasColumnRule = elOwnVisible && hasMultiColumnRuleStyle(style);
        const tdDirect = elOwnVisible ? style.textDecorationLine : '';
        const hasTextDecoration = Boolean(
          elOwnVisible &&
            (tdDirect !== undefined
              ? tdDirect && tdDirect !== 'none'
              : style.getPropertyValue('text-decoration-line').trim().toLowerCase() !== 'none'),
        );
        const hasTextStroke = elOwnVisible && hasNonZeroTextStrokeStyle(style);
        const hasListMarkerImg = elOwnVisible && hasListItemMarkerImage(style, el);
        const hasOutsideListMarker =
          hasListMarkerImg &&
          (style.listStylePosition || style.getPropertyValue('list-style-position') || '') !==
            'inside';

        const tag = elOwnVisible ? safeTagName(el).toUpperCase() : '';
        const hasSvgStroke =
          elOwnVisible && SVG_PAINTABLE_TAGS.has(tag) && hasSvgStrokeStyle(style, el);
        const hasDetailsContent = tag === 'DETAILS';

        const elFontSize = elOwnVisible ? Number.parseFloat(style.fontSize || '16') || 16 : 0;
        let hasCoverText = false;
        if (elOwnVisible) {
          if (tag === 'SELECT') {
            const st = safeSelectDisplayText(el);
            if (
              st.trim().length > 0 &&
              (elFontSize >= MIN_OPAQUE_TEXT_COVER_FONT_PX ||
                curTransformed ||
                SOLID_BLOCK_GLYPH_RE.test(st))
            ) {
              hasCoverText = true;
            }
          } else if (elFontSize >= MIN_OPAQUE_TEXT_COVER_FONT_PX || curTransformed) {
            hasCoverText = hasDirectNonEmptyText(el);
          } else {
            const dt = safeDirectText(el);
            if (dt.length > 0 && SOLID_BLOCK_GLYPH_RE.test(dt)) {
              hasCoverText = true;
            }
          }
        }

        const hasOverflowProps =
          hasBoxShadow ||
          hasOutline ||
          hasFilter ||
          hasBorderImg ||
          hasTextShadow ||
          hasColumnRule ||
          hasTextDecoration ||
          hasTextStroke ||
          hasOutsideListMarker ||
          hasSvgStroke ||
          hasCoverText;
        const checkPseudos =
          !ownCvHidden &&
          (pseudoCandidates === null ||
            pseudoCandidates.has(el) ||
            elShadow !== null ||
            slotted ||
            (inShadowRoot && safeHasAttribute(el, 'part')));
        const checkTypoPseudos =
          !ownCvHidden &&
          elOwnVisible &&
          (typoCandidates === null ||
            typoCandidates.has(el) ||
            elShadow !== null ||
            slotted ||
            (inShadowRoot && safeHasAttribute(el, 'part')));

        const hasOwnBoxPaint =
          elOwnVisible &&
          (hasBorderImg ||
            hasListMarkerImg ||
            hasSvgStroke ||
            hasCoverText ||
            hasQuickOwnBoxPaint(style, tag, el));

        if (
          hasOwnBoxPaint ||
          hasOverflowProps ||
          checkPseudos ||
          checkTypoPseudos ||
          hasDetailsContent
        ) {
          let cachedRect: DOMRect | null = null;
          const getRect = (): DOMRect => {
            if (!cachedRect) cachedRect = safeBoundingClientRect(el);
            return cachedRect;
          };

          let shouldInspect =
            hasOutline ||
            hasFilter ||
            hasBorderImg ||
            hasTextShadow ||
            hasColumnRule ||
            hasTextDecoration ||
            hasTextStroke ||
            hasOutsideListMarker ||
            hasSvgStroke ||
            hasCoverText ||
            hasDetailsContent ||
            checkPseudos ||
            checkTypoPseudos;
          let cachedTransform: Readonly<TransformExpansionMetrics> | null = null;
          const getTransform = (): Readonly<TransformExpansionMetrics> => {
            if (!cachedTransform) {
              cachedTransform = elInTopLayer
                ? extendTransformMetrics(IDENTITY_METRICS, style)
                : getCachedTransform(el, style);
            }
            return cachedTransform;
          };

          if (!shouldInspect && (hasOwnBoxPaint || hasBoxShadow)) {
            const r = getRect();
            if (
              hasOwnBoxPaint &&
              r.width > 0 &&
              r.height > 0 &&
              r.right >= minX &&
              r.left <= maxX &&
              r.bottom >= minY &&
              r.top <= maxY
            ) {
              shouldInspect = true;
            } else if (hasBoxShadow) {
              const layers = parseOutsetBoxShadowLayers(bs.trim().toLowerCase());
              if (layers.length > 0) {
                const m = getTransform();
                if (m.failClosed) {
                  shouldInspect = true;
                } else {
                  let maxReach = 0;
                  for (const l of layers) {
                    const reach =
                      (Math.hypot(l.rawOx, l.rawOy) + Math.SQRT2 * l.rawExpand) * m.maxScale;
                    if (reach > maxReach) maxReach = reach;
                  }
                  if (
                    r.right + maxReach >= minX &&
                    r.left - maxReach <= maxX &&
                    r.bottom + maxReach >= minY &&
                    r.top - maxReach <= maxY
                  ) {
                    shouldInspect = true;
                  }
                }
              }
            }
          }

          if (shouldInspect) {
            const pe = (style.pointerEvents || '').trim().toLowerCase();
            const isPartialSvgPe =
              SVG_PAINTABLE_TAGS.has(tag) &&
              pe !== '' &&
              pe !== 'auto' &&
              pe !== 'all' &&
              pe !== 'bounding-box';
            const intrinsicNonHitTested = pe === 'none' || isPartialSvgPe;

            let cachedOutsideListMarkerActive: boolean | null = null;
            const isOutsideListMarkerCoverActive = (): boolean => {
              if (!hasOutsideListMarker) return false;
              if (cachedOutsideListMarkerActive === null) {
                cachedOutsideListMarkerActive = isOutsideListMarkerNonHitTested(
                  el,
                  getRect(),
                  searchRoot,
                  intrinsicNonHitTested,
                );
              }
              return cachedOutsideListMarkerActive;
            };

            for (let ti = 0; ti < targets.length; ti++) {
              const t = targets[ti]!;
              if (t.occluded || el === t.input || safeContains(t.input, el)) continue;

              const isAnc = t.ancestors.has(el) || safeContains(el, t.input);
              const topLayerAboveTarget =
                !isAnc &&
                (slotted || ti >= 30
                  ? isInNonAncestorTopLayerFlat(el, t.ancestors)
                  : Boolean(curTopLayerMask & (1 << ti)));

              // Elements strictly outside the target's top-layer root (and not in their own
              // non-ancestor top-layer subtree) paint behind the target's top layer.
              if (
                t.topLayerRoot !== null &&
                !topLayerAboveTarget &&
                !isInsideFlatSubtree(el, t.topLayerRoot)
              ) {
                continue;
              }

              let cachedOwnBoxCanOcclude: boolean | null = null;
              let cachedAncestorLiftedAboveOutline: boolean | null = null;
              let cachedAncestorFollowingText: string | null = null;
              const hasAncTextPaint =
                elOwnVisible &&
                (hasCoverText || hasTextShadow || hasTextDecoration || hasTextStroke);

              // Fast-skip benign ancestors (e.g. a form card with filter: drop-shadow()) before
              // running per-point filter/paint evaluations when neither outline, pseudos, details-content,
              // nor ancestor text-cover properties apply.
              if (
                isAnc &&
                !hasOutline &&
                !checkPseudos &&
                !hasDetailsContent &&
                !hasAncTextPaint
              ) {
                cachedOwnBoxCanOcclude = ancestorObscuresNegativeZTarget(t.targetChain, el, style);
                if (!cachedOwnBoxCanOcclude) {
                  continue;
                }
              }

              for (let pi = 0; pi < t.points.length && !t.occluded; pi++) {
                const p = t.points[pi]!;
                const missingFromHitTest = isMissingFromVerifiedHitTest(p, searchRoot, el);
                const isNonHitTestedBox = intrinsicNonHitTested || missingFromHitTest;

                let paintAlpha = 0;
                let ancestorOutlineAlpha = 0;
                let ancestorTextAlpha = 0;
                if (elOwnVisible) {
                  if (isNonHitTestedBox && hasOwnBoxPaint) {
                    const rect = getRect();
                    const insideBox =
                      rect.width > 0 &&
                      rect.height > 0 &&
                      p.cx >= rect.left &&
                      p.cx <= rect.right &&
                      p.cy >= rect.top &&
                      p.cy <= rect.bottom;
                    if (insideBox || hasOverflowProps) {
                      paintAlpha = getOwnPaintAlphaAtPoint(
                        style,
                        el,
                        rect,
                        p.cx,
                        p.cy,
                        getTransform(),
                      );
                    }
                  } else if (hasOverflowProps) {
                    paintAlpha = getNonHitTestedOverflowPaintAlpha(
                      style,
                      el,
                      getRect(),
                      p.cx,
                      p.cy,
                      false,
                      false,
                      getTransform(),
                    );
                  }
                  if (hasOutsideListMarker && paintAlpha < 1 && isOutsideListMarkerCoverActive()) {
                    paintAlpha = 1;
                  }
                  if (checkTypoPseudos) {
                    paintAlpha = combineAlpha(
                      paintAlpha,
                      getTypographicPseudoAlphaAtPoint(
                        el,
                        style,
                        getRect(),
                        p.cx,
                        p.cy,
                        true,
                        missingFromHitTest,
                        getTransform(),
                      ),
                    );
                  }
                  if (isAnc && hasOutline) {
                    ancestorOutlineAlpha = getOutlineAlphaAtPoint(
                      style,
                      el,
                      getRect(),
                      p.cx,
                      p.cy,
                      false,
                      getTransform(),
                    );
                  }
                  if (isAnc && hasAncTextPaint) {
                    if (cachedAncestorFollowingText === null) {
                      cachedAncestorFollowingText = getAncestorFollowingDirectText(
                        el,
                        t.input,
                        t.targetStyle,
                        (n) => isSelfInTopLayer(n),
                      );
                    }
                    if (cachedAncestorFollowingText.trim().length > 0) {
                      const ancRect = getRect();
                      const ancTransform = getTransform();
                      if (hasCoverText) {
                        ancestorTextAlpha = combineAlpha(
                          ancestorTextAlpha,
                          getForegroundTextCoverAlphaAtPoint(
                            style,
                            el,
                            ancRect,
                            p.cx,
                            p.cy,
                            false,
                            cachedAncestorFollowingText,
                            ancTransform,
                          ),
                        );
                      }
                      if (hasTextShadow) {
                        ancestorTextAlpha = combineAlpha(
                          ancestorTextAlpha,
                          getTextShadowAlphaAtPoint(
                            style,
                            el,
                            ancRect,
                            p.cx,
                            p.cy,
                            false,
                            true,
                            ancTransform,
                          ),
                        );
                      }
                      if (hasTextDecoration) {
                        ancestorTextAlpha = combineAlpha(
                          ancestorTextAlpha,
                          getTextDecorationCoverAlphaAtPoint(
                            style,
                            el,
                            ancRect,
                            p.cx,
                            p.cy,
                            false,
                            true,
                            ancTransform,
                          ),
                        );
                      }
                      if (hasTextStroke) {
                        ancestorTextAlpha = combineAlpha(
                          ancestorTextAlpha,
                          getTextStrokeCoverAlphaAtPoint(
                            style,
                            el,
                            ancRect,
                            p.cx,
                            p.cy,
                            false,
                            true,
                            ancTransform,
                          ),
                        );
                      }
                    }
                  }
                } else if (hasFilter) {
                  paintAlpha = getFilterCoverAlphaAtPoint(
                    style,
                    el,
                    getRect(),
                    p.cx,
                    p.cy,
                    false,
                    false,
                    getTransform(),
                  );
                }

                if (
                  (paintAlpha > 0 || ancestorOutlineAlpha > 0 || ancestorTextAlpha > 0) &&
                  !isClippedAwayFromPoint(el, style, p.cx, p.cy, docEl, docBody, (n) =>
                    isSelfInTopLayer(n),
                  )
                ) {
                  if (cachedOwnBoxCanOcclude === null) {
                    cachedOwnBoxCanOcclude = topLayerAboveTarget
                      ? true
                      : isAnc
                        ? ancestorObscuresNegativeZTarget(t.targetChain, el, style)
                        : paintsAboveInSharedContext(t.targetChain, el, style);
                  }
                  let ownBoxCanOcclude = cachedOwnBoxCanOcclude;
                  let occludingAlpha = ownBoxCanOcclude ? paintAlpha : 0;

                  // Under CSS 2.1 Appendix E Step 7, an ancestor's direct text nodes following a
                  // normal-flow target in tree order paint above the target.
                  if (!ownBoxCanOcclude && isAnc && ancestorTextAlpha > 0) {
                    ownBoxCanOcclude = true;
                    occludingAlpha = combineAlpha(occludingAlpha, ancestorTextAlpha);
                  }

                  // Under CSS 2.1 Appendix E Step 10, an ancestor's inward outline (outline-offset < 0)
                  // paints above normal-flow descendants unless target is in top layer or its outermost
                  // stacking context strictly inside `el` has an active positive z-index.
                  if (isAnc && ancestorOutlineAlpha > 0) {
                    if (cachedAncestorLiftedAboveOutline === null) {
                      let liftedAboveOutline = false;
                      let outerCtxInsideEl: { el: Element; style: CSSStyleDeclaration } | null = null;
                      const visitedUp = new Set<Element>();
                      let curUp: Element | null = t.input;
                      while (curUp && curUp !== el && !visitedUp.has(curUp)) {
                        visitedUp.add(curUp);
                        if (isSelfInTopLayer(curUp)) {
                          liftedAboveOutline = true;
                          break;
                        }
                        const curUpStyle =
                          curUp === t.input ? t.targetStyle : window.getComputedStyle(curUp);
                        if (establishesStackingContext(curUp, curUpStyle)) {
                          outerCtxInsideEl = { el: curUp, style: curUpStyle };
                        }
                        curUp = flatParentElement(curUp);
                      }
                      if (!liftedAboveOutline && outerCtxInsideEl) {
                        const zUp = Number.parseInt(outerCtxInsideEl.style.zIndex, 10);
                        if (
                          Number.isFinite(zUp) &&
                          zUp > 0 &&
                          hasActiveZIndex(outerCtxInsideEl.el, outerCtxInsideEl.style)
                        ) {
                          liftedAboveOutline = true;
                        }
                      }
                      cachedAncestorLiftedAboveOutline = liftedAboveOutline;
                    }
                    if (!cachedAncestorLiftedAboveOutline) {
                      ownBoxCanOcclude = true;
                      occludingAlpha = combineAlpha(occludingAlpha, ancestorOutlineAlpha);
                    }
                  }

                  if (ownBoxCanOcclude && occludingAlpha > 0) {
                    const effectiveAlpha = subtreeOpacity * occludingAlpha;
                    if (effectiveAlpha > 0.05) {
                      t.occluded = true;
                      activeCount--;
                      break;
                    }
                    p.remainingTransmittance *= 1 - effectiveAlpha;
                    if (p.remainingTransmittance < MIN_EFFECTIVE_OPACITY) {
                      t.occluded = true;
                      activeCount--;
                      break;
                    }
                  }
                }

                if (checkPseudos && !t.occluded) {
                  const pseudoHits = getOpaquePseudosAtPoint(
                    el,
                    getRect(),
                    p.cx,
                    p.cy,
                    true,
                    style.pointerEvents,
                    true,
                    getTransform(),
                    missingFromHitTest,
                  );
                  if (pseudoHits.length > 0) {
                    for (const hit of pseudoHits) {
                      const psOp = hit.style.opacity === '' ? 1 : Number(hit.style.opacity);
                      const clampedPsOp = Number.isFinite(psOp) ? Math.max(0, Math.min(1, psOp)) : 1;
                      const effectivePseudoAlpha = subtreeOpacity * clampedPsOp * hit.paintAlpha;
                      if (effectivePseudoAlpha <= 0) continue;
                      if (
                        isClippedAwayFromPoint(
                          el,
                          hit.style,
                          p.cx,
                          p.cy,
                          docEl,
                          docBody,
                          (n) => isSelfInTopLayer(n),
                          true,
                          style,
                        )
                      ) {
                        continue;
                      }
                      if (
                        topLayerAboveTarget ||
                        pseudoPaintsAboveTarget(t.targetChain, el, style, hit.pseudo, hit.style, isAnc)
                      ) {
                        if (effectivePseudoAlpha > 0.05) {
                          t.occluded = true;
                          activeCount--;
                          break;
                        }
                        p.remainingTransmittance *= 1 - effectivePseudoAlpha;
                        if (p.remainingTransmittance < MIN_EFFECTIVE_OPACITY) {
                          t.occluded = true;
                          activeCount--;
                          break;
                        }
                      }
                    }
                  }
                }

                if (hasDetailsContent && !t.occluded) {
                  const dcHit = getDetailsContentPseudoHit(
                    el,
                    style,
                    getRect(),
                    p.cx,
                    p.cy,
                    true,
                    missingFromHitTest,
                    getTransform(),
                  );
                  if (dcHit) {
                    const effectiveDcAlpha = subtreeOpacity * dcHit.paintAlpha;
                    if (
                      effectiveDcAlpha > 0 &&
                      !isClippedAwayFromPoint(
                        el,
                        dcHit.style,
                        p.cx,
                        p.cy,
                        docEl,
                        docBody,
                        (n) => isSelfInTopLayer(n),
                        true,
                        style,
                      ) &&
                      (topLayerAboveTarget ||
                        (isAnc
                          ? isInsideDetailsSummary(el, t.input)
                            ? pseudoPaintsAboveTarget(
                                t.targetChain,
                                el,
                                style,
                                '::after',
                                dcHit.style,
                                true,
                              )
                            : ancestorObscuresNegativeZTarget(t.targetChain, el, dcHit.style)
                          : pseudoPaintsAboveTarget(
                              t.targetChain,
                              el,
                              style,
                              '::after',
                              dcHit.style,
                              false,
                            )))
                    ) {
                      if (effectiveDcAlpha > 0.05) {
                        t.occluded = true;
                        activeCount--;
                        break;
                      }
                      p.remainingTransmittance *= 1 - effectiveDcAlpha;
                      if (p.remainingTransmittance < MIN_EFFECTIVE_OPACITY) {
                        t.occluded = true;
                        activeCount--;
                        break;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }

      if (activeCount === 0 || ownCvHidden) return;

      const children = GET_CHILDREN ? (GET_CHILDREN.call(el) as HTMLCollection) : el.children;
      const elHasShadow = Boolean(elShadow);
      if (children) {
        for (let ci = 0, len = children.length; ci < len; ci++) {
          const child = children[ci];
          if (child) {
            walkElement(child, subtreeOpacity, curTopLayerMask, elHasShadow, curTransformed);
            if (activeCount === 0) return;
          }
        }
      }
    };

    let rootOpacity = 1;
    let rootTopLayerMask = 0;
    let rootTransformed = false;
    if (searchRoot instanceof ShadowRoot) {
      const host = searchRoot.host;
      if (isContentsSuppressedInTree(host, displayCache)) return;
      rootOpacity = getEffectiveSubtreeOpacity(
        host,
        opacityCache,
        (n) => isSelfInTopLayer(n),
        displayCache,
      );
      const hostTransform = getCachedTransform(host, window.getComputedStyle(host));
      rootTransformed = hostTransform.failClosed || hostTransform.rotated || hostTransform.maxScale > 1;
      const maskLimit = Math.min(targets.length, 30);
      for (let ti = 0; ti < maskLimit; ti++) {
        const t = targets[ti]!;
        if (
          !t.occluded &&
          !t.ancestors.has(host) &&
          !safeContains(host, t.input) &&
          isInNonAncestorTopLayerFlat(host, t.ancestors)
        ) {
          rootTopLayerMask |= 1 << ti;
        }
      }
    }

    const rootChildren =
      searchRoot instanceof Document
        ? docEl
          ? [docEl]
          : Array.from(searchRoot.children)
        : Array.from(searchRoot.children);
    for (const child of rootChildren) {
      if (child) {
        walkElement(child, rootOpacity, rootTopLayerMask, false, rootTransformed);
        if (activeCount === 0) return;
      }
    }

    for (const shadow of nestedShadows) {
      checkRoot(shadow);
      if (activeCount === 0) return;
    }
  };

  for (const t of targets) {
    const targetRoot = safeGetRootNode(t.input);
    if (targetRoot instanceof ShadowRoot) {
      checkRoot(targetRoot);
      if (activeCount === 0) return;
    }
  }
  checkRoot(doc);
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
    if (style.display === 'none') {
      return false;
    }
    const contentVis = style.getPropertyValue('content-visibility').trim().toLowerCase();
    if (contentVis === 'hidden') return false;

    if (!crossedTopLayer) {
      if (style.visibility === 'hidden' || style.visibility === 'collapse') {
        return false;
      }
      if (style.opacity !== '') {
        const op = Number(style.opacity);
        if (Number.isFinite(op)) {
          effectiveOpacity *= op;
        }
      }
      if (!isSafeElementFilter(style.filter || '')) {
        return false;
      }
      if (effectiveOpacity < MIN_EFFECTIVE_OPACITY) return false;

      if (style.mixBlendMode && style.mixBlendMode !== 'normal') return false;

      const clipPath = (style.clipPath || '').trim().toLowerCase();
      if (clipPath && clipPath !== 'none') return false;

      if (hasMaskProperty(style)) return false;

      const clip = (style.clip || '').trim().toLowerCase();
      if (clip && clip !== 'auto') return false;

      if (crossedFixed && createsTransformContainingBlock(style)) {
        crossedFixed = false;
      }

      if (cur !== el && cur !== docEl && cur !== docBody && !crossedFixed) {
        const clipsVal = (v: string): boolean =>
          v === 'hidden' || v === 'clip' || v === 'auto' || v === 'scroll';
        const contain = style.getPropertyValue('contain').trim().toLowerCase();
        const clipsPaintContain =
          Boolean(contain) &&
          contain.split(/\s+/).some((tok) => tok === 'paint' || tok === 'strict' || tok === 'content');
        const clipsOverflow =
          clipsVal(style.overflow) ||
          clipsVal(style.overflowX) ||
          clipsVal(style.overflowY) ||
          clipsPaintContain;
        if (clipsOverflow) {
          if (
            style.width === '0px' ||
            style.height === '0px' ||
            style.maxWidth === '0px' ||
            style.maxHeight === '0px'
          ) {
            return false;
          }
          const aRect = safeBoundingClientRect(cur);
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

      if (style.position === 'fixed') {
        crossedFixed = true;
      }
      if (isElementInTopLayer(cur, doc)) {
        crossedTopLayer = true;
      }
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

  const candidates: Array<{ cx: number; cy: number }> = [
    { cx, cy },
    { cx: xLeft, cy: yTop },
    { cx: xRight, cy: yTop },
    { cx: xLeft, cy: yBot },
    { cx: xRight, cy: yBot },
  ];
  const points: Array<{ cx: number; cy: number }> = [];
  for (const pt of candidates) {
    if (
      pt.cx < visLeft ||
      pt.cx > visRight ||
      pt.cy < visTop ||
      pt.cy > visBottom
    ) {
      continue;
    }
    if (points.some((existing) => Math.abs(existing.cx - pt.cx) < 1 && Math.abs(existing.cy - pt.cy) < 1)) {
      continue;
    }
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
            if (ignoreHost && (el === ignoreHost || safeContains(ignoreHost, el))) {
              continue;
            }
            if (
              target === input &&
              consumeTransparentCoveringLabel(
                el,
                input,
                cx,
                cy,
                doc,
                countedLabelNodes,
                labelTransmittance,
                labelOpacityCache,
                labelDisplayCache,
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
                hit,
                input,
                cx,
                cy,
                doc,
                countedLabelNodes,
                labelTransmittance,
                labelOpacityCache,
                labelDisplayCache,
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
      if (topLayerRoot === null && isElementInTopLayer(anc, doc)) {
        topLayerRoot = anc;
      }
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
      if (!t.occluded) {
        accessible.add(t.input);
      }
    }
  }

  return accessible;
}

/**
 * Verifies the input is visible, within the active viewport, and not obscured by a clickjacking
 * overlay at its center, walking through any enclosing shadow hosts up to the document and
 * checking non-hit-tested covers.
 */
export function isInputAccessibleAtPoint(
  input: HTMLInputElement,
  ignoreHost?: HTMLElement | null,
): boolean {
  return checkInputsAccessible([input], ignoreHost).has(input);
}

function getFieldTextSignals(input: HTMLInputElement): string {
  const parts: string[] = [
    input.name,
    input.id,
    input.placeholder,
    safeGetAttribute(input, 'aria-label') ?? '',
    safeGetAttribute(input, 'autocomplete') ?? '',
    safeGetAttribute(input, 'data-testid') ?? '',
  ];

  // Check associated <label>
  for (const label of input.labels ?? []) {
    parts.push(safeTextContent(label));
  }

  return parts.join(' ').trim();
}

function isTotpInput(input: HTMLInputElement, signals: string): boolean {
  const ac = (safeGetAttribute(input, 'autocomplete') ?? '').toLowerCase();
  if (ac.includes('one-time-code')) return true;
  if (input.type === 'password') return false;

  const inputMode = (safeGetAttribute(input, 'inputmode') ?? '').toLowerCase();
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
  if (safeGetAttribute(input, 'role') === 'searchbox' || safeGetAttribute(input, 'role') === 'combobox') {
    return false;
  }

  const ac = (safeGetAttribute(input, 'autocomplete') ?? '').toLowerCase();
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

    if (node instanceof Document) {
      const rootEl = safeDocumentElement(node);
      if (rootEl) {
        stack.push(rootEl);
        continue;
      }
    }

    const children = node instanceof Element ? safeChildren(node) : node.children;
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
  const doc = safeOwnerDocument(input);
  const body = safeDocumentBody(doc);
  const parent = safeParentElement(input);
  let cur: HTMLElement | null = parent instanceof HTMLElement ? parent : null;
  let best: HTMLElement = body ?? safeDocumentElement(doc) ?? input;
  const visited = new Set<HTMLElement>();
  for (let depth = 0; depth < 6 && cur && cur !== body && !visited.has(cur); depth++) {
    visited.add(cur);
    const role = safeGetAttribute(cur, 'role');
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
    const next = safeParentElement(cur);
    cur = next instanceof HTMLElement ? next : null;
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
