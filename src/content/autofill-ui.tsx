import { h, render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { evaluatePasswordStrength, generateLocalPassword } from '@shared/password';
import type {
  ConnectionStatus,
  ExtensionSettings,
  LoginEntry,
  PendingSaveCredential,
} from '@shared/types';
import type { DetectedField } from './form-detector';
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
  pendingSave: PendingSaveCredential | null;
  savingPending: boolean;
  saveError: string | null;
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
  onSavePending: (login: string, password: string) => void;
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

function computePopoverRect(input: HTMLInputElement): { top: number; left: number; width: number } {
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
  const [suggestedPw, setSuggestedPw] = useState<string>(() =>
    generateLocalPassword({
      length: state.settings.defaultPasswordLength,
      uppercase: state.settings.includeUppercase,
      lowercase: state.settings.includeLowercase,
      digits: state.settings.includeDigits,
      symbols: state.settings.includeSymbols,
      excludeAmbiguous: state.settings.excludeAmbiguous,
    }),
  );

  const [editLogin, setEditLogin] = useState(state.pendingSave?.login ?? '');
  const [editPassword, setEditPassword] = useState(state.pendingSave?.password ?? '');
  const [showPw, setShowPw] = useState(false);

  useEffect(() => {
    if (state.pendingSave) {
      setEditLogin(state.pendingSave.login);
      setEditPassword(state.pendingSave.password);
      setShowPw(false);
    }
  }, [state.pendingSave?.detectedAt]);

  const strength = useMemo(() => evaluatePasswordStrength(suggestedPw), [suggestedPw]);

  const regenerate = () => {
    setSuggestedPw(
      generateLocalPassword({
        length: state.settings.defaultPasswordLength,
        uppercase: state.settings.includeUppercase,
        lowercase: state.settings.includeLowercase,
        digits: state.settings.includeDigits,
        symbols: state.settings.includeSymbols,
        excludeAmbiguous: state.settings.excludeAmbiguous,
      }),
    );
  };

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
              title="KeePassXC Modern — Click to autofill"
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
              <span>KeePassXC</span>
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

          {phase === 'locked' && (
            <div class="kp-cta-row">
              <div class="kp-item-sub">Your KeePassXC vault is locked.</div>
              <button
                type="button"
                class="kp-btn kp-btn-primary"
                onClick={(e) => {
                  if (!e.isTrusted) return;
                  callbacks.onUnlockClick();
                }}
              >
                Unlock KeePassXC
              </button>
            </div>
          )}

          {phase === 'unassociated' && (
            <div class="kp-cta-row">
              <div class="kp-item-sub">Pair this browser with your open KeePassXC database.</div>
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
                {state.status?.lastError || 'KeePassXC is not reachable.'}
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
            <div class="kp-empty">Connecting to KeePassXC…</div>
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
        <div class="kp-save-card" role="dialog" aria-label="Save login to KeePassXC">
          <div class="kp-pop-header">
            <span class="kp-brand">
              <ShieldKeyIcon size={14} />
              <span>
                {state.pendingSave.isUpdate ? 'Update login in KeePassXC?' : 'Save login in KeePassXC?'}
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
            </label>

            {state.saveError && (
              <div style={{ color: 'var(--kp-danger)', fontSize: '12px' }}>{state.saveError}</div>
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

export class ShadowOverlayHost {
  private hostEl: HTMLDivElement | null = null;
  private mountEl: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;

  ensureMounted(theme: string): void {
    if (!this.hostEl || !this.hostEl.isConnected) {
      const host = document.createElement('div');
      host.setAttribute('data-theme', theme);
      host.style.position = 'fixed';
      host.style.top = '0';
      host.style.left = '0';
      host.style.width = '0';
      host.style.height = '0';
      host.style.zIndex = '2147483647';

      // Closed shadow root prevents page scripts from reading saved titles/usernames
      // or dispatching synthetic clicks inside the autofill UI.
      const shadow = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = OVERLAY_CSS;
      const mount = document.createElement('div');
      shadow.appendChild(style);
      shadow.appendChild(mount);

      (document.documentElement || document.body).appendChild(host);
      this.hostEl = host;
      this.shadow = shadow;
      this.mountEl = mount;
    } else {
      this.hostEl.setAttribute('data-theme', theme);
    }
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

  getHostElement(): HTMLElement | null {
    return this.hostEl;
  }

  containsTarget(target: EventTarget | null): boolean {
    if (!target || !this.hostEl) return false;
    return target === this.hostEl || (this.shadow ? this.shadow.contains(target as Node) : false);
  }
}
