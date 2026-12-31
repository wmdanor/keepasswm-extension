/**
 * Self-contained Shadow DOM stylesheet aligned with wmdanor/keepasswm-desktop ModernTheme
 * (10px container, 8px sub-container, 6px controls, 5px items, emerald KeePassXC flavor).
 */
export const OVERLAY_CSS = `
:host {
  all: initial;
}

.kp-root {
  all: initial;
  display: block;
  font-family: system-ui, "Segoe UI", Inter, Roboto, Ubuntu, sans-serif;
  color-scheme: light;
  scrollbar-width: thin;
  scrollbar-color: var(--kp-text-subtle) transparent;
  --kp-bg: #ffffff;
  --kp-bg-elevated: #f6f8fa;
  --kp-border: rgba(15, 23, 42, 0.14);
  --kp-divider: rgba(15, 23, 42, 0.08);
  --kp-text: #111827;
  --kp-text-muted: #52606d;
  --kp-text-subtle: #7b8794;
  --kp-accent: #277e4b;
  --kp-accent-hover: #1f6a3e;
  --kp-accent-soft: rgba(39, 126, 75, 0.12);
  --kp-hover: rgba(39, 126, 75, 0.10);
  --kp-warn: #b86614;
  --kp-warn-soft: rgba(184, 102, 20, 0.12);
  --kp-danger: #c93737;
  --kp-danger-soft: rgba(201, 55, 55, 0.12);
  --kp-shadow: 0 12px 32px rgba(15, 23, 42, 0.18), 0 2px 6px rgba(15, 23, 42, 0.08);
  --kp-radius-container: 10px;
  --kp-radius-sub: 8px;
  --kp-radius-control: 6px;
  --kp-radius-item: 5px;
}

@media (prefers-color-scheme: dark) {
  .kp-root[data-theme="system"],
  .kp-root:not([data-theme]) {
    color-scheme: dark;
    --kp-bg: #1e2228;
    --kp-bg-elevated: #262b33;
    --kp-border: rgba(255, 255, 255, 0.14);
    --kp-divider: rgba(255, 255, 255, 0.09);
    --kp-text: #f3f4f6;
    --kp-text-muted: #b0b8c4;
    --kp-text-subtle: #8590a0;
    --kp-accent: #56c27f;
    --kp-accent-hover: #6ad191;
    --kp-accent-soft: rgba(86, 194, 127, 0.16);
    --kp-hover: rgba(86, 194, 127, 0.16);
    --kp-warn: #f0a44b;
    --kp-warn-soft: rgba(240, 164, 75, 0.16);
    --kp-danger: #ff8a8a;
    --kp-danger-soft: rgba(255, 138, 138, 0.16);
    --kp-shadow: 0 14px 36px rgba(0, 0, 0, 0.50), 0 2px 8px rgba(0, 0, 0, 0.30);
  }
}

.kp-root[data-theme="dark"] {
  color-scheme: dark;
  --kp-bg: #1e2228;
  --kp-bg-elevated: #262b33;
  --kp-border: rgba(255, 255, 255, 0.14);
  --kp-divider: rgba(255, 255, 255, 0.09);
  --kp-text: #f3f4f6;
  --kp-text-muted: #b0b8c4;
  --kp-text-subtle: #8590a0;
  --kp-accent: #56c27f;
  --kp-accent-hover: #6ad191;
  --kp-accent-soft: rgba(86, 194, 127, 0.16);
  --kp-hover: rgba(86, 194, 127, 0.16);
  --kp-warn: #f0a44b;
  --kp-warn-soft: rgba(240, 164, 75, 0.16);
  --kp-danger: #ff8a8a;
  --kp-danger-soft: rgba(255, 138, 138, 0.16);
  --kp-shadow: 0 14px 36px rgba(0, 0, 0, 0.50), 0 2px 8px rgba(0, 0, 0, 0.30);
}

* {
  box-sizing: border-box;
}

/* Browsers give form controls a font of their own, in Chromium one that may not be installed */
button,
input {
  font-family: inherit;
}

.kp-badge-btn {
  position: fixed;
  z-index: 2147483645;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--kp-radius-control);
  background: transparent;
  color: var(--kp-accent);
  cursor: pointer;
  transition: background 120ms ease, transform 120ms ease, border-color 120ms ease;
}

.kp-badge-btn:hover {
  background: var(--kp-accent-soft);
  border-color: var(--kp-border);
}

.kp-badge-btn:active {
  transform: scale(0.94);
}

.kp-badge-btn[data-state="locked"] {
  color: var(--kp-warn);
}

.kp-badge-btn[data-state="offline"] {
  color: var(--kp-text-subtle);
}

.kp-popover {
  position: fixed;
  z-index: 2147483646;
  width: 320px;
  max-width: calc(100vw - 16px);
  background: var(--kp-bg);
  color: var(--kp-text);
  border: 1px solid var(--kp-border);
  border-radius: var(--kp-radius-container);
  box-shadow: var(--kp-shadow);
  overflow: hidden;
  font-size: 13px;
  line-height: 1.4;
  animation: kp-fade-in 110ms ease-out;
}

@keyframes kp-fade-in {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.kp-pop-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  background: var(--kp-bg-elevated);
  border-bottom: 1px solid var(--kp-divider);
}

.kp-brand {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  font-size: 12px;
  color: var(--kp-text);
}

.kp-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--kp-accent);
}

.kp-dot[data-phase="locked"] {
  background: var(--kp-warn);
}

.kp-dot[data-phase="disconnected"],
.kp-dot[data-phase="error"] {
  background: var(--kp-danger);
}

.kp-pop-list {
  max-height: 248px;
  overflow-y: auto;
  padding: 5px;
}

.kp-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 8px;
  border: none;
  border-radius: var(--kp-radius-item);
  background: transparent;
  color: var(--kp-text);
  text-align: left;
  cursor: pointer;
  transition: background 90ms ease;
}

.kp-item:hover,
.kp-item[data-active="true"] {
  background: var(--kp-hover);
}

.kp-avatar {
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
  border-radius: var(--kp-radius-control);
  background: var(--kp-accent-soft);
  color: var(--kp-accent);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 12px;
}

.kp-item-text {
  min-width: 0;
  flex: 1;
}

.kp-item-title {
  font-weight: 600;
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kp-item-sub {
  font-size: 11.5px;
  color: var(--kp-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kp-pill {
  font-size: 10.5px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--kp-accent-soft);
  color: var(--kp-accent);
  white-space: nowrap;
}

.kp-pill-warn {
  background: var(--kp-warn-soft);
  color: var(--kp-warn);
}

.kp-empty {
  padding: 14px 12px;
  text-align: center;
  color: var(--kp-text-muted);
  font-size: 12.5px;
}

.kp-cta-row {
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.kp-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: var(--kp-radius-control);
  border: 1px solid var(--kp-border);
  background: var(--kp-bg-elevated);
  color: var(--kp-text);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background 110ms ease, border-color 110ms ease;
}

.kp-btn:hover {
  background: var(--kp-hover);
}

.kp-btn-primary {
  background: var(--kp-accent);
  border-color: var(--kp-accent);
  color: #ffffff;
}

.kp-btn-primary:hover {
  background: var(--kp-accent-hover);
}

.kp-gen-box {
  padding: 8px 10px;
  border-top: 1px solid var(--kp-divider);
  background: var(--kp-bg-elevated);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kp-gen-preview {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  background: var(--kp-bg);
  border: 1px solid var(--kp-border);
  border-radius: var(--kp-radius-control);
}

.kp-gen-preview > span {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  word-break: break-all;
}

.kp-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: var(--kp-radius-item);
  background: transparent;
  color: var(--kp-text-muted);
  cursor: pointer;
}

.kp-icon-btn:hover {
  background: var(--kp-hover);
  color: var(--kp-text);
}

/* Save / Update Floating Banner (1Password-style top-right card) */
.kp-save-card {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 2147483647;
  width: 340px;
  max-width: calc(100vw - 32px);
  background: var(--kp-bg);
  color: var(--kp-text);
  border: 1px solid var(--kp-border);
  border-radius: var(--kp-radius-container);
  box-shadow: var(--kp-shadow);
  overflow: hidden;
  font-size: 13px;
  animation: kp-fade-in 150ms ease-out;
}

.kp-save-body {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.kp-field-label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--kp-text-muted);
}

.kp-input {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border-radius: var(--kp-radius-control);
  border: 1px solid var(--kp-border);
  background: var(--kp-bg-elevated);
  color: var(--kp-text);
  font-size: 12.5px;
  outline: none;
}

.kp-input:focus {
  border-color: var(--kp-accent);
}

.kp-save-error {
  color: var(--kp-danger);
  font-size: 12px;
}

.kp-pop-notice {
  margin: 0 10px 8px;
  padding: 7px 9px;
  border-radius: 7px;
  border: 1px solid var(--kp-border);
  background: var(--kp-bg-elevated);
  color: var(--kp-text-muted);
  font-size: 11.5px;
  line-height: 1.35;
}

.kp-save-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 2px;
}
`;
