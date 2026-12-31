import { h, render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { generateLocalPassword, passwordEntropyBits, rateEntropy } from '@shared/password';
import type {
  ConnectionStatus,
  ExtensionSettings,
  LoginEntry,
  PendingSavePrompt,
} from '@shared/types';
import {
  getColorAlpha,
  hasActiveViewTransition,
  isElementUnaltered,
  isHostPaintTampered,
  safeDocumentBody,
  safeDocumentElement,
  safeFullscreenElement,
  safeMatches,
  safeQuerySelectorAll,
  shadowRootsUnder,
  type DetectedField,
} from './form-detector';
import { OVERLAY_CSS } from './overlay-styles';

export interface OverlayState {
  fields: DetectedField[];
  activeField: DetectedField | null;
  popoverOpen: boolean;
  showGeneratorInPopover: boolean;
  loadingEntries: boolean;
  entries: LoginEntry[];
  status: ConnectionStatus | null;
  settings: ExtensionSettings;
  pendingSave: PendingSavePrompt | null;
  savingPending: boolean;
  saveError: string | null;
  popoverNotice?: string | null;
  activeIndex: number;
}

export interface OverlayCallbacks {
  onIconClick: (field: DetectedField) => void;
  onSelectEntry: (entry: LoginEntry, field: DetectedField) => void;
  onUseGeneratedPassword: (password: string, field: DetectedField) => void;
  onUnlockClick: () => void;
  onReconnectClick: () => void;
  onAssociateClick: () => void;
  onClosePopover: () => void;
  onSavePending: (login: string, password: string | null) => void;
  onDismissPending: () => void;
}

function ShieldKeyIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2.5L4.5 5.8v5.6c0 4.9 3.2 9.3 7.5 10.6 4.3-1.3 7.5-5.7 7.5-10.6V5.8L12 2.5z"
        stroke="currentColor"
        stroke-width="2"
        stroke-linejoin="round"
      />
      <circle cx="12" cy="10.5" r="2.2" stroke="currentColor" stroke-width="1.8" />
      <path d="M12 12.7v3.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
    </svg>
  );
}

export function computePopoverRect(input: HTMLInputElement): {
  top: number;
  left: number;
  width: number;
} {
  const rect = input.getBoundingClientRect();
  const width = Math.max(296, Math.min(340, rect.width));
  const estimatedHeight = 290;
  const spaceBelow = window.innerHeight - rect.bottom;
  const top =
    spaceBelow >= estimatedHeight || spaceBelow >= rect.top
      ? Math.min(window.innerHeight - 16, rect.bottom + 6)
      : Math.max(8, rect.top - estimatedHeight - 6);
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left));
  return { top, left, width };
}

function OverlayApp({
  state,
  callbacks,
}: {
  state: OverlayState;
  callbacks: OverlayCallbacks;
}) {
  const generatorOptions = {
    length: state.settings.defaultPasswordLength,
    uppercase: state.settings.includeUppercase,
    lowercase: state.settings.includeLowercase,
    digits: state.settings.includeDigits,
    symbols: state.settings.includeSymbols,
    excludeAmbiguous: state.settings.excludeAmbiguous,
  };
  const [suggestedPw, setSuggestedPw] = useState<string>(() =>
    generateLocalPassword(generatorOptions),
  );

  const [editLogin, setEditLogin] = useState(state.pendingSave?.login ?? '');
  const [editPassword, setEditPassword] = useState(state.pendingSave?.password ?? null);
  const [showPw, setShowPw] = useState(false);

  useEffect(() => {
    if (state.pendingSave) {
      setEditLogin(state.pendingSave.login);
      setEditPassword(state.pendingSave.password);
      setShowPw(false);
    } else {
      setEditLogin('');
      setEditPassword(null);
      setShowPw(false);
    }
  }, [
    state.pendingSave?.id,
    state.pendingSave?.detectedAt,
    state.pendingSave?.password,
    state.pendingSave === null,
  ]);

  const strength = rateEntropy(passwordEntropyBits(generatorOptions));

  const regenerate = () => setSuggestedPw(generateLocalPassword(generatorOptions));

  const phase = state.status?.phase ?? 'disconnected';
  const badgeState =
    phase === 'ready' ? 'ready' : phase === 'locked' ? 'locked' : 'offline';

  const popoverPos =
    state.popoverOpen && state.activeField && state.activeField.input.isConnected
      ? computePopoverRect(state.activeField.input)
      : null;

  const showGenerator =
    Boolean(state.activeField) &&
    (state.showGeneratorInPopover || state.activeField?.kind === 'new-password');

  return (
    <div>
      {/* Positioned field icons */}
      {state.settings.showInlineIcon &&
        state.fields.map((field, idx) => {
          if (!field.input.isConnected) return null;
          const rect = field.input.getBoundingClientRect();
          if (
            rect.width < 40 ||
            rect.height < 18 ||
            rect.bottom < 0 ||
            rect.top > window.innerHeight ||
            rect.right < 0 ||
            rect.left > window.innerWidth
          ) {
            return null;
          }
          const top = rect.top + (rect.height - 24) / 2;
          const left = rect.right - 30;
          return (
            <button
              key={idx}
              type="button"
              class="kp-badge-btn"
              data-state={badgeState}
              style={{ top: `${top}px`, left: `${left}px` }}
              title="KeePassWM — Click to autofill"
              onMouseDown={(e) => {
                if (!e.isTrusted) return;
                // Keep focus on the target input so blur doesn't immediately close popover
                e.preventDefault();
                e.stopPropagation();
                callbacks.onIconClick(field);
              }}
            >
              <ShieldKeyIcon size={15} />
            </button>
          );
        })}

      {/* 1Password-style Inline Autofill Popover */}
      {popoverPos && state.activeField && (
        <div
          class="kp-popover"
          style={{
            top: `${popoverPos.top}px`,
            left: `${popoverPos.left}px`,
            width: `${popoverPos.width}px`,
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <div class="kp-pop-header">
            <span class="kp-brand">
              <span class="kp-dot" data-phase={phase} />
              <span>KeePassWM</span>
            </span>
            <button
              type="button"
              class="kp-icon-btn"
              title="Close (Esc)"
              onClick={(e) => {
                if (!e.isTrusted) return;
                callbacks.onClosePopover();
              }}
            >
              ✕
            </button>
          </div>

          {state.popoverNotice && (
            <div class="kp-pop-notice" role="status">
              {state.popoverNotice}
            </div>
          )}

          {phase === 'locked' && (
            <div class="kp-cta-row">
              <div class="kp-item-sub">Your KeePassWM vault is locked.</div>
              <button
                type="button"
                class="kp-btn kp-btn-primary"
                onClick={(e) => {
                  if (!e.isTrusted) return;
                  callbacks.onUnlockClick();
                }}
              >
                Unlock KeePassWM
              </button>
            </div>
          )}

          {phase === 'unassociated' && (
            <div class="kp-cta-row">
              <div class="kp-item-sub">Pair this browser with your open KeePassWM database.</div>
              <button
                type="button"
                class="kp-btn kp-btn-primary"
                onClick={(e) => {
                  if (!e.isTrusted) return;
                  callbacks.onAssociateClick();
                }}
              >
                Connect Database
              </button>
            </div>
          )}

          {(phase === 'disconnected' || phase === 'error') && (
            <div class="kp-cta-row">
              <div class="kp-item-sub">
                {state.status?.lastError || 'KeePassWM is not reachable.'}
              </div>
              <button
                type="button"
                class="kp-btn kp-btn-primary"
                onClick={(e) => {
                  if (!e.isTrusted) return;
                  callbacks.onReconnectClick();
                }}
              >
                Wake &amp; Reconnect
              </button>
            </div>
          )}

          {(phase === 'connecting' || phase === 'handshaking') && (
            <div class="kp-empty">Connecting to KeePassWM…</div>
          )}

          {phase === 'ready' && (
            <div class="kp-pop-list">
              {state.loadingEntries && state.entries.length === 0 ? (
                <div class="kp-empty">Loading logins…</div>
              ) : state.entries.length === 0 ? (
                <div class="kp-empty">No saved logins for this site.</div>
              ) : (
                state.entries.map((entry, idx) => {
                  const initial = (entry.name || entry.login || '?')[0]!.toUpperCase();
                  const isActive = idx === state.activeIndex;
                  return (
                    <button
                      key={entry.uuid || idx}
                      type="button"
                      class="kp-item"
                      data-active={isActive ? 'true' : 'false'}
                      onClick={(e) => {
                        if (!e.isTrusted) return;
                        callbacks.onSelectEntry(entry, state.activeField!);
                      }}
                    >
                      <span class="kp-avatar">{initial}</span>
                      <span class="kp-item-text">
                        <div class="kp-item-title">{entry.name || 'Untitled'}</div>
                        <div class="kp-item-sub">{entry.login || 'No username'}</div>
                      </span>
                      {entry.totp && <span class="kp-pill">2FA</span>}
                    </button>
                  );
                })
              )}
            </div>
          )}

          {showGenerator && (
            <div class="kp-gen-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 600, fontSize: '11.5px' }}>Suggested Password</span>
                <span class="kp-pill">{strength.label}</span>
              </div>
              <div class="kp-gen-preview">
                <span>{suggestedPw}</span>
                <button
                  type="button"
                  class="kp-icon-btn"
                  title="Generate new password"
                  onClick={(e) => {
                    if (!e.isTrusted) return;
                    regenerate();
                  }}
                >
                  ↻
                </button>
              </div>
              <button
                type="button"
                class="kp-btn kp-btn-primary"
                onClick={(e) => {
                  if (!e.isTrusted) return;
                  callbacks.onUseGeneratedPassword(suggestedPw, state.activeField!);
                }}
              >
                Fill Suggested Password
              </button>
            </div>
          )}
        </div>
      )}

      {/* Non-intrusive 1Password-style Save / Update Card */}
      {state.pendingSave && (
        <div class="kp-save-card" role="dialog" aria-label="Save login to KeePassWM">
          <div class="kp-pop-header">
            <span class="kp-brand">
              <ShieldKeyIcon size={14} />
              <span>
                {state.pendingSave.isUpdate ? 'Update login in KeePassWM?' : 'Save login in KeePassWM?'}
              </span>
            </span>
            <button
              type="button"
              class="kp-icon-btn"
              title="Dismiss"
              onClick={callbacks.onDismissPending}
            >
              ✕
            </button>
          </div>

          <div class="kp-save-body">
            <div class="kp-item-sub">{state.pendingSave.origin}</div>

            <label class="kp-field-label">
              Username
              <input
                type="text"
                class="kp-input"
                value={editLogin}
                onInput={(e) => setEditLogin((e.target as HTMLInputElement).value)}
              />
            </label>

            <label class="kp-field-label">
              Password
              {editPassword === null ? (
                <div class="kp-item-sub">Hidden, because it was typed on another page address.</div>
              ) : (
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <input
                    type={showPw ? 'text' : 'password'}
                    class="kp-input"
                    value={editPassword}
                    onInput={(e) => setEditPassword((e.target as HTMLInputElement).value)}
                  />
                  <button
                    type="button"
                    class="kp-btn"
                    style={{ padding: '0 8px' }}
                    onClick={() => setShowPw((v) => !v)}
                  >
                    {showPw ? 'Hide' : 'Show'}
                  </button>
                </div>
              )}
            </label>

            {state.saveError && (
              <div class="kp-save-error">{state.saveError}</div>
            )}

            <div class="kp-save-actions">
              <button
                type="button"
                class="kp-btn"
                disabled={state.savingPending}
                onClick={callbacks.onDismissPending}
              >
                Not Now
              </button>
              <button
                type="button"
                class="kp-btn kp-btn-primary"
                disabled={state.savingPending}
                onClick={(e) => {
                  if (!e.isTrusted) return;
                  callbacks.onSavePending(editLogin, editPassword);
                }}
              >
                {state.savingPending
                  ? 'Saving…'
                  : state.pendingSave.isUpdate
                    ? 'Update Password'
                    : 'Save Login'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Inline !important declarations, which page stylesheets cannot override. */
const HOST_STYLE: Readonly<Record<string, string>> = {
  display: 'block',
  position: 'fixed',
  top: '0px',
  left: '0px',
  right: 'auto',
  bottom: 'auto',
  width: '0px',
  height: '0px',
  'margin-top': '0px',
  'margin-right': '0px',
  'margin-bottom': '0px',
  'margin-left': '0px',
  'padding-top': '0px',
  'padding-right': '0px',
  'padding-bottom': '0px',
  'padding-left': '0px',
  'border-top-width': '0px',
  'border-right-width': '0px',
  'border-bottom-width': '0px',
  'border-left-width': '0px',
  'border-top-style': 'none',
  'border-right-style': 'none',
  'border-bottom-style': 'none',
  'border-left-style': 'none',
  'border-image-source': 'none',
  'overflow-x': 'visible',
  'overflow-y': 'visible',
  'background-color': 'transparent',
  'background-image': 'none',
  'box-shadow': 'none',
  'outline-style': 'none',
  'outline-width': '0px',
  'z-index': '2147483647',
  opacity: '1',
  visibility: 'visible',
  'pointer-events': 'auto',
  filter: 'none',
  'backdrop-filter': 'none',
  '-webkit-backdrop-filter': 'none',
  'mix-blend-mode': 'normal',
  'clip-path': 'none',
  clip: 'auto',
  mask: 'none',
  'mask-image': 'none',
  '-webkit-mask-image': 'none',
  '-webkit-mask-box-image': 'none',
  transform: 'none',
  translate: 'none',
  rotate: 'none',
  scale: 'none',
  perspective: 'none',
  'offset-path': 'none',
  'will-change': 'auto',
  contain: 'none',
  'content-visibility': 'visible',
  zoom: '1',
  'animation-name': 'none',
  'transition-property': 'none',
  'transition-duration': '0s',
};

/** Longhand inline !important properties verified directly on the host before trusting user actions. */
const VERIFIED_HOST_PROPERTIES: ReadonlyArray<readonly [string, string]> = [
  ['display', 'block'],
  ['position', 'fixed'],
  ['top', '0px'],
  ['left', '0px'],
  ['right', 'auto'],
  ['bottom', 'auto'],
  ['width', '0px'],
  ['height', '0px'],
  ['margin-top', '0px'],
  ['margin-right', '0px'],
  ['margin-bottom', '0px'],
  ['margin-left', '0px'],
  ['padding-top', '0px'],
  ['padding-right', '0px'],
  ['padding-bottom', '0px'],
  ['padding-left', '0px'],
  ['border-top-width', '0px'],
  ['border-right-width', '0px'],
  ['border-bottom-width', '0px'],
  ['border-left-width', '0px'],
  ['border-top-style', 'none'],
  ['border-right-style', 'none'],
  ['border-bottom-style', 'none'],
  ['border-left-style', 'none'],
  ['border-image-source', 'none'],
  ['overflow-x', 'visible'],
  ['overflow-y', 'visible'],
  ['background-color', 'transparent'],
  ['background-image', 'none'],
  ['box-shadow', 'none'],
  ['outline-style', 'none'],
  ['outline-width', '0px'],
  ['z-index', '2147483647'],
  ['opacity', '1'],
  ['visibility', 'visible'],
  ['pointer-events', 'auto'],
  ['filter', 'none'],
  ['backdrop-filter', 'none'],
  ['mix-blend-mode', 'normal'],
  ['clip-path', 'none'],
  ['clip', 'auto'],
  ['mask-image', 'none'],
  ['transform', 'none'],
  ['translate', 'none'],
  ['rotate', 'none'],
  ['scale', 'none'],
  ['perspective', 'none'],
  ['offset-path', 'none'],
  ['will-change', 'auto'],
  ['contain', 'none'],
  ['content-visibility', 'visible'],
  ['zoom', '1'],
  ['animation-name', 'none'],
  ['transition-property', 'none'],
  ['transition-duration', '0s'],
];

function hasOtherTopLayerElement(root: Document | ShadowRoot, host: HTMLElement): boolean {
  for (const selector of [':modal', ':popover-open', ':fullscreen']) {
    try {
      if (Array.from(safeQuerySelectorAll(root, selector)).some((el) => el !== host)) {
        return true;
      }
    } catch {
      // Ignore unsupported pseudo-classes in minimal DOM implementations
    }
  }
  return false;
}

/**
 * Whether the page has something of its own in the top layer, where it may be painted over ours
 * while letting clicks through. The browser does not say what is on top, so any of it counts.
 */
function pageUsesTopLayer(host: HTMLElement): boolean {
  if (safeFullscreenElement(document) || hasActiveViewTransition(document)) {
    return true;
  }
  if (hasOtherTopLayerElement(document, host)) return true;
  for (const shadow of shadowRootsUnder(document, host)) {
    if (hasOtherTopLayerElement(shadow, host)) return true;
  }
  return false;
}

function applyHostStyle(host: HTMLElement): void {
  host.removeAttribute('style');
  for (const [name, value] of Object.entries(HOST_STYLE)) {
    host.style.setProperty(name, value, 'important');
  }
}

export class ShadowOverlayHost {
  private hostEl: HTMLDivElement | null = null;
  private mountEl: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;

  ensureMounted(theme: string): void {
    if (!this.hostEl || !this.hostEl.isConnected) {
      const host = document.createElement('div');
      host.setAttribute('data-theme', theme);
      host.setAttribute('popover', 'manual');
      applyHostStyle(host);

      // Closed shadow root prevents page scripts from reading saved titles/usernames
      // or dispatching synthetic clicks inside the autofill UI. Randomize custom property
      // names per mount so document-global @property / CSS.registerProperty cannot poison them.
      const shadow = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      const tokenId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
          : Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) =>
              b.toString(16).padStart(2, '0'),
            ).join('');
      style.textContent = OVERLAY_CSS.replace(/--kp-/g, `--kp-${tokenId}-`);
      const mount = document.createElement('div');
      mount.className = 'kp-root';
      mount.setAttribute('data-theme', theme);
      shadow.appendChild(style);
      shadow.appendChild(mount);

      (safeDocumentElement(document) || safeDocumentBody(document))?.appendChild(host);
      this.hostEl = host;
      this.shadow = shadow;
      this.mountEl = mount;
    } else {
      this.hostEl.setAttribute('data-theme', theme);
      this.mountEl?.setAttribute('data-theme', theme);
      applyHostStyle(this.hostEl);
    }
    this.raise(false);
  }

  renderState(state: OverlayState, callbacks: OverlayCallbacks): void {
    const needsDom =
      (state.settings.showInlineIcon && state.fields.length > 0) ||
      state.popoverOpen ||
      Boolean(state.pendingSave);

    if (!needsDom) {
      if (this.mountEl) {
        render(null, this.mountEl);
      }
      if (this.hostEl) {
        this.hostEl.remove();
        this.hostEl = null;
        this.shadow = null;
        this.mountEl = null;
      }
      return;
    }

    this.ensureMounted(state.settings.theme);
    if (this.mountEl) {
      render(h(OverlayApp, { state, callbacks }), this.mountEl);
    }
  }

  /** Shows the overlay in the browser's top layer, above anything the page can stack over it. */
  raise(toFront: boolean): void {
    const host = this.hostEl;
    if (!host || typeof host.showPopover !== 'function') return;
    try {
      const open = safeMatches(host, ':popover-open');
      if (open && toFront) host.hidePopover();
      if (!open || toFront) host.showPopover();
    } catch {
      // The host left the document in the meantime; the next render mounts it again
    }
  }

  /** Whether the user can really see the overlay they are clicking on. */
  isPresentedToUser(): boolean {
    const host = this.hostEl;
    const rootEl = safeDocumentElement(document);
    if (!host || !rootEl || host.parentElement !== rootEl) return false;
    if (typeof host.showPopover === 'function' && !safeMatches(host, ':popover-open')) return false;
    // Reject active CSS transitions/animations, which outrank !important inline styles in the CSS cascade
    if (typeof host.getAnimations === 'function' && host.getAnimations().length > 0) return false;
    if (typeof rootEl.getAnimations === 'function' && rootEl.getAnimations().length > 0) {
      return false;
    }
    for (const [name, value] of VERIFIED_HOST_PROPERTIES) {
      if (
        host.style.getPropertyValue(name) !== value ||
        host.style.getPropertyPriority(name) !== 'important'
      ) {
        return false;
      }
    }
    const cs = window.getComputedStyle(host);
    if (
      cs.position !== 'fixed' ||
      cs.top !== '0px' ||
      cs.left !== '0px' ||
      cs.width !== '0px' ||
      cs.height !== '0px' ||
      cs.marginTop !== '0px' ||
      cs.marginRight !== '0px' ||
      cs.marginBottom !== '0px' ||
      cs.marginLeft !== '0px' ||
      cs.paddingTop !== '0px' ||
      cs.paddingRight !== '0px' ||
      cs.paddingBottom !== '0px' ||
      cs.paddingLeft !== '0px' ||
      cs.borderTopWidth !== '0px' ||
      cs.borderRightWidth !== '0px' ||
      cs.borderBottomWidth !== '0px' ||
      cs.borderLeftWidth !== '0px' ||
      cs.overflowX !== 'visible' ||
      cs.overflowY !== 'visible' ||
      cs.pointerEvents !== 'auto' ||
      cs.zIndex !== '2147483647'
    ) {
      return false;
    }
    if (getColorAlpha(cs.backgroundColor || '') > 0) return false;
    if (cs.backgroundImage && cs.backgroundImage !== 'none') return false;
    if (cs.boxShadow && cs.boxShadow !== 'none') return false;
    if (cs.outlineStyle && cs.outlineStyle !== 'none') return false;
    if (cs.outlineWidth && cs.outlineWidth !== '0px') return false;
    for (const prop of [
      'border-image-source',
      'backdrop-filter',
      '-webkit-backdrop-filter',
      'perspective',
      'contain',
    ]) {
      const val = cs.getPropertyValue(prop).trim().toLowerCase();
      if (val && val !== 'none') return false;
    }
    if (isHostPaintTampered(host)) return false;
    if (!isElementUnaltered(host) || !isElementUnaltered(rootEl)) return false;
    if (this.mountEl) {
      for (const panel of Array.from(this.mountEl.querySelectorAll('.kp-popover, .kp-save-card'))) {
        const panelStyle = window.getComputedStyle(panel);
        if (
          panelStyle.display === 'none' ||
          panelStyle.visibility === 'hidden' ||
          panelStyle.visibility === 'collapse'
        ) {
          return false;
        }
        const bg = (panelStyle.backgroundColor || '').trim();
        if (bg && getColorAlpha(bg) < 0.85) {
          return false;
        }
      }
    }
    return !pageUsesTopLayer(host);
  }

  getHostElement(): HTMLElement | null {
    return this.hostEl;
  }

  containsTarget(target: EventTarget | null): boolean {
    if (!target || !this.hostEl) return false;
    return target === this.hostEl || (this.shadow ? this.shadow.contains(target as Node) : false);
  }
}
