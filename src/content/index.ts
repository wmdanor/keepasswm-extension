import {
  DEFAULT_SETTINGS,
  type BroadcastEvent,
  type ConnectionStatus,
  type ExtensionSettings,
  type LoginEntry,
  type PendingSavePrompt,
  type TabCommand,
} from '@shared/types';
import {
  ShadowOverlayHost,
  computePopoverRect,
  type OverlayCallbacks,
  type OverlayState,
} from './autofill-ui';
import {
  checkInputsAccessible,
  fillInputValue,
  isInputAccessibleAtPoint,
  isSideButton,
  safeContains,
  safeDocumentBody,
  safeFormAction,
  scanDocumentForFields,
  type DetectedCredentialGroup,
  type DetectedField,
} from './form-detector';
import { installPasskeysBridge } from './passkeys-bridge';
import { sendBg } from '@shared/rpc';

// Install Passkeys bridge immediately at document_start before page scripts capture navigator.credentials
installPasskeysBridge();

const overlay = new ShadowOverlayHost();

let state: OverlayState = {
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
  popoverNotice: null,
  activeIndex: 0,
};

let scanScheduled = false;
let repositionScheduled = false;
let entriesFetchedAt = 0;
const ENTRIES_CACHE_MS = 10_000;

let lastPopoverAnchor: { top: number; left: number; width: number } | null = null;

/** How long the overlay and target fields must stay continuously visible before an action counts. */
const MIN_REACTION_MS = 350;
const PRESENTATION_SAMPLE_MS = 50;
const MIN_INPUT_SAMPLE_MS = 100;
const MAX_OVERLAY_PACE_MS = 120;
const MAX_INPUT_PACE_MS = 250;
const POPOVER_BLOCKED_NOTICE =
  'Inline autofill is paused while a page dialog or overlay is open. Use the KeePassWM toolbar button instead.';

let popoverChangedAt = 0;
let saveCardShownAt = 0;
let lastOverlaySampleAt = 0;
let lastOverlayPresented = false;
let lastOverlayScanDurationMs = 0;
let lastInputSampleAt = 0;
let lastInputScanDurationMs = 0;
let lastPointerDownSampleAt = 0;
let inputVisibleSince = new WeakMap<HTMLInputElement, number>();
let lastAccessibleInputs = new Set<HTMLInputElement>();
let lastSampledEvent: Event | null = null;
let monitorTimer: ReturnType<typeof setTimeout> | null = null;

function getOverlayPaceMs(): number {
  return Math.max(
    PRESENTATION_SAMPLE_MS,
    Math.min(MAX_OVERLAY_PACE_MS, Math.ceil(lastOverlayScanDurationMs * 4)),
  );
}

function getInputPaceMs(): number {
  return Math.max(
    MIN_INPUT_SAMPLE_MS,
    Math.min(MAX_INPUT_PACE_MS, Math.ceil(lastInputScanDurationMs * 6)),
  );
}

function syncPopoverNotice(notice: string | null): void {
  const next = state.popoverOpen ? notice : null;
  if (state.popoverNotice !== next) {
    state = { ...state, popoverNotice: next };
    overlay.renderState(state, callbacks);
  }
}

function collectGroupInputs(
  group: DetectedCredentialGroup | null,
  extraInput?: HTMLInputElement | null,
): HTMLInputElement[] {
  const result: HTMLInputElement[] = [];
  const push = (el: HTMLInputElement | null | undefined) => {
    if (el && !result.includes(el)) result.push(el);
  };
  push(extraInput);
  if (group) {
    push(group.usernameField);
    push(group.passwordField);
    push(group.confirmPasswordField);
    push(group.totpField);
  }
  return result;
}

function stopPresentationMonitor(): void {
  if (monitorTimer !== null) {
    clearTimeout(monitorTimer);
    monitorTimer = null;
  }
  lastOverlaySampleAt = 0;
  lastOverlayPresented = false;
  lastOverlayScanDurationMs = 0;
  lastInputSampleAt = 0;
  lastInputScanDurationMs = 0;
  lastPointerDownSampleAt = 0;
  lastAccessibleInputs = new Set();
  lastSampledEvent = null;
  inputVisibleSince = new WeakMap();
}

function recordInputAccessibilitySample(
  inputs: ReadonlyArray<HTMLInputElement>,
  accessible: Set<HTMLInputElement>,
  completedAt: number,
  activeInput: HTMLInputElement | null,
): void {
  lastOverlaySampleAt = completedAt;
  lastInputSampleAt = completedAt;
  lastAccessibleInputs = accessible;
  for (const inp of inputs) {
    if (accessible.has(inp)) {
      if (!inputVisibleSince.has(inp)) {
        inputVisibleSince.set(inp, completedAt);
      }
    } else {
      inputVisibleSince.delete(inp);
      if (inp === activeInput) {
        popoverChangedAt = completedAt;
      }
    }
  }
}

function resetPresentationFailure(ts: number): void {
  lastOverlaySampleAt = ts;
  lastOverlayPresented = false;
  lastSampledEvent = null;
  popoverChangedAt = ts;
  saveCardShownAt = ts;
  lastAccessibleInputs = new Set();
  inputVisibleSince = new WeakMap();
}

function sampleOverlayPresentation(
  now = Date.now(),
  checkInputs = true,
  event: Event | null = null,
): boolean {
  if (!state.popoverOpen && !state.pendingSave) {
    return false;
  }
  try {
    const maxOverlayGapMs = Math.max(180, getOverlayPaceMs() + 150);
    if (lastOverlaySampleAt > 0 && now - lastOverlaySampleAt > maxOverlayGapMs) {
      popoverChangedAt = now;
      saveCardShownAt = now;
      inputVisibleSince = new WeakMap();
    }

    const tOverlay = performance.now();
    const presented = overlay.isPresentedToUser();
    lastOverlayScanDurationMs = performance.now() - tOverlay;
    const sampleTs = Date.now();
    if (!presented) {
      resetPresentationFailure(sampleTs);
      syncPopoverNotice(POPOVER_BLOCKED_NOTICE);
      return false;
    }

    syncPopoverNotice(null);

    if (checkInputs && state.popoverOpen && state.activeField) {
      const maxInputGapMs = Math.max(300, getInputPaceMs() + 200);
      if (lastInputSampleAt > 0 && now - lastInputSampleAt > maxInputGapMs) {
        inputVisibleSince = new WeakMap();
      }
      const inputs = collectGroupInputs(state.activeField.group, state.activeField.input);
      const t0 = performance.now();
      const accessible = checkInputsAccessible(inputs, overlay.getHostElement());
      lastInputScanDurationMs = performance.now() - t0;
      recordInputAccessibilitySample(inputs, accessible, Date.now(), state.activeField.input);
    }

    lastOverlaySampleAt = Date.now();
    lastOverlayPresented = true;
    lastSampledEvent = event;
    return true;
  } catch {
    resetPresentationFailure(Date.now());
    return false;
  }
}

function ensurePresentationMonitor(): void {
  if (!state.popoverOpen && !state.pendingSave) {
    stopPresentationMonitor();
    return;
  }
  if (monitorTimer !== null) return;
  const tick = () => {
    monitorTimer = null;
    if (!state.popoverOpen && !state.pendingSave) return;
    try {
      const now = Date.now();
      const inputPaceMs = getInputPaceMs();
      const shouldCheckInputs =
        state.popoverOpen && (lastInputSampleAt === 0 || now - lastInputSampleAt >= inputPaceMs);
      sampleOverlayPresentation(now, shouldCheckInputs);
    } finally {
      if (state.popoverOpen || state.pendingSave) {
        monitorTimer = setTimeout(tick, getOverlayPaceMs());
      }
    }
  };
  monitorTimer = setTimeout(tick, getOverlayPaceMs());
}

function renderOverlay(): void {
  if (state.popoverOpen && state.activeField) {
    const pos = computePopoverRect(state.activeField.input);
    if (!lastPopoverAnchor) {
      lastPopoverAnchor = pos;
    } else if (
      Math.abs(pos.top - lastPopoverAnchor.top) >= 4 ||
      Math.abs(pos.left - lastPopoverAnchor.left) >= 4 ||
      Math.abs(pos.width - lastPopoverAnchor.width) >= 4
    ) {
      popoverChangedAt = Date.now();
      inputVisibleSince = new WeakMap();
      lastPopoverAnchor = pos;
    }
  } else {
    lastPopoverAnchor = null;
  }
  overlay.renderState(state, callbacks);
}

function setState(
  patch: Partial<OverlayState>,
  precheckedInputs?: { inputs: HTMLInputElement[]; accessible: Set<HTMLInputElement>; durationMs: number },
): void {
  const previous = state;
  state = { ...state, ...patch };
  if (!state.popoverOpen) {
    state.popoverNotice = null;
  }
  if (state.status?.phase !== 'ready') {
    // Do not keep logins or pending save prompts around once the vault is locked or unavailable
    if (state.entries.length > 0) state.entries = [];
    state.pendingSave = null;
    state.savingPending = false;
    state.saveError = null;
    if (previous.status?.phase === 'ready') statusGeneration++;
  }

  const now = Date.now();
  const opened = state.popoverOpen && !previous.popoverOpen;
  const hasNewEntries =
    state.popoverOpen &&
    state.entries.map((e) => e.uuid).join() !== previous.entries.map((e) => e.uuid).join();
  const statusPhaseChanged =
    state.popoverOpen && state.status?.phase !== previous.status?.phase;
  const generatorToggled =
    state.popoverOpen && state.showGeneratorInPopover !== previous.showGeneratorInPopover;
  const activeFieldChanged = state.activeField?.input !== previous.activeField?.input;
  if (opened || hasNewEntries || statusPhaseChanged || generatorToggled || activeFieldChanged) {
    popoverChangedAt = now;
    if (opened || activeFieldChanged) {
      inputVisibleSince = new WeakMap();
    }
  }
  const newSaveCard = state.pendingSave !== null && state.pendingSave.id !== previous.pendingSave?.id;
  if (newSaveCard) saveCardShownAt = now;

  renderOverlay();
  if (opened || newSaveCard) overlay.raise(true);

  if (state.popoverOpen || state.pendingSave) {
    if (opened || newSaveCard || activeFieldChanged || lastOverlaySampleAt === 0) {
      if (precheckedInputs && state.popoverOpen && state.activeField) {
        if (sampleOverlayPresentation(now, false)) {
          lastInputScanDurationMs = precheckedInputs.durationMs;
          recordInputAccessibilitySample(
            precheckedInputs.inputs,
            precheckedInputs.accessible,
            Date.now(),
            state.activeField.input,
          );
        }
      } else {
        sampleOverlayPresentation(now, true);
      }
    }
    ensurePresentationMonitor();
  } else {
    stopPresentationMonitor();
  }
}

function isDeliberate(surface: 'popover' | 'save', now = Date.now()): boolean {
  if (!sampleOverlayPresentation(now, surface === 'popover')) return false;
  const shownAt = surface === 'popover' ? popoverChangedAt : saveCardShownAt;
  return lastOverlayPresented && now - shownAt >= MIN_REACTION_MS;
}

function evaluateDeliberateFill(
  group: DetectedCredentialGroup | null,
  fieldInput: HTMLInputElement,
  now = Date.now(),
  reuseSameEvent: Event | null = null,
): Set<HTMLInputElement> | null {
  const alreadySampled = reuseSameEvent !== null && lastSampledEvent === reuseSameEvent;
  if (alreadySampled) {
    if (!lastOverlayPresented || now - popoverChangedAt < MIN_REACTION_MS) return null;
  } else {
    if (!sampleOverlayPresentation(now, true)) return null;
    if (!lastOverlayPresented || now - popoverChangedAt < MIN_REACTION_MS) return null;
  }
  const inputs = collectGroupInputs(group, fieldInput);
  let accessible: Set<HTMLInputElement>;
  try {
    accessible =
      state.activeField?.input === fieldInput && lastAccessibleInputs.size > 0
        ? lastAccessibleInputs
        : checkInputsAccessible(inputs, overlay.getHostElement());
  } catch {
    resetPresentationFailure(Date.now());
    return null;
  }
  const verified = new Set<HTMLInputElement>();
  for (const inp of inputs) {
    const since = inputVisibleSince.get(inp);
    if (accessible.has(inp) && since !== undefined && now - since >= MIN_REACTION_MS) {
      verified.add(inp);
    }
  }
  return verified.has(fieldInput) ? verified : null;
}

/** The login last filled into this page, so that submitting it does not offer to save it again. */
let filledLogin: Pick<LoginEntry, 'login' | 'password'> | null = null;
let statusGeneration = 0;
const userOrGeneratedInputs = new WeakSet<HTMLInputElement>();

function clearSecrets(): void {
  entriesFetchedAt = 0;
  filledLogin = null;
  statusGeneration++;
  stopPresentationMonitor();
  setState({ entries: [], pendingSave: null, savingPending: false, saveError: null, popoverOpen: false });
}

function scheduleScan(): void {
  if (scanScheduled) return;
  scanScheduled = true;
  requestAnimationFrame(() => {
    scanScheduled = false;
    if (!safeDocumentBody(document)) return;
    const fields = scanDocumentForFields(document, overlay.getHostElement());
    const activeStillValid =
      state.activeField && fields.some((f) => f.input === state.activeField?.input)
        ? state.activeField
        : null;

    setState({
      fields,
      activeField: activeStillValid,
      popoverOpen: activeStillValid ? state.popoverOpen : false,
    });
  });
}

function scheduleReposition(): void {
  if (repositionScheduled) return;
  if (state.fields.length === 0 && !state.popoverOpen) return;
  repositionScheduled = true;
  requestAnimationFrame(() => {
    repositionScheduled = false;
    renderOverlay();
  });
}

async function fetchEntriesAsync(force = false, triggerUnlock = false): Promise<void> {
  if (!force && Date.now() - entriesFetchedAt < ENTRIES_CACHE_MS && state.entries.length > 0) {
    return;
  }

  setState({ loadingEntries: true });
  try {
    const status = await sendBg<ConnectionStatus>({ type: 'GET_STATUS' });
    setState({ status });

    if (status.phase !== 'ready') {
      if (
        (status.phase === 'disconnected' || status.phase === 'error') &&
        state.settings.autoWakeOnFocus
      ) {
        const woken = await sendBg<ConnectionStatus>({ type: 'WAKE', triggerUnlock });
        setState({ status: woken });
        if (woken.phase !== 'ready') {
          setState({ loadingEntries: false });
          return;
        }
      } else {
        setState({ loadingEntries: false });
        return;
      }
    }

    const entries = await sendBg<LoginEntry[]>({
      type: 'GET_LOGINS',
      url: window.location.href,
      triggerUnlock,
    });
    entriesFetchedAt = Date.now();
    setState({
      entries,
      loadingEntries: false,
      activeIndex: 0,
    });
  } catch {
    const status = await sendBg<ConnectionStatus>({ type: 'GET_STATUS' }).catch(() => state.status);
    setState({ status, loadingEntries: false });
  }
}

/**
 * Fills a field without opening the popover on it. Filling moves the focus, and the page may move it
 * again in response, so the click or key press that chose the login must not count for either.
 */
function fillField(input: HTMLInputElement, value: string): void {
  lastTrustedGestureAt = 0;
  fillInputValue(input, value);
}

function fillVisible(
  input: HTMLInputElement | null,
  value: string | undefined | null,
  preverified?: Set<HTMLInputElement>,
): boolean {
  if (!input || !value) return false;
  const ok = preverified
    ? preverified.has(input)
    : isInputAccessibleAtPoint(input, overlay.getHostElement());
  if (!ok) return false;
  fillField(input, value);
  return true;
}

function fillPassword(
  input: HTMLInputElement | null,
  entry: LoginEntry,
  preverified?: Set<HTMLInputElement>,
): boolean {
  if (!input || !fillVisible(input, entry.password, preverified)) return false;
  userOrGeneratedInputs.delete(input);
  filledLogin = { login: entry.login, password: entry.password };
  return true;
}

/** Whether this is the login that was filled. The page or the entry may not have a username. */
function isFilledLogin(login: string, password: string): boolean {
  if (!filledLogin || filledLogin.password !== password) return false;
  const filledName = filledLogin.login.trim().toLowerCase();
  return !login || !filledName || filledName === login.toLowerCase();
}

/** Fills the visible, unobstructed fields of a login form and reports whether anything was filled. */
async function fillEntry(
  entry: LoginEntry,
  targetField: DetectedField | null,
  mode: 'credentials' | 'username' | 'password' | 'totp' = 'credentials',
  preverified?: Set<HTMLInputElement>,
): Promise<boolean> {
  const group: DetectedCredentialGroup | null =
    targetField?.group ?? state.fields[0]?.group ?? null;

  if (!group) return false;

  const allowed =
    preverified ??
    checkInputsAccessible(
      collectGroupInputs(group, targetField?.input ?? null),
      overlay.getHostElement(),
    );

  const fillTotp = async (input: HTMLInputElement | null): Promise<boolean> => {
    if (!input || !allowed.has(input)) return false;
    if (entry.totp) {
      return fillVisible(input, entry.totp, allowed);
    }
    const code = entry.uuid
      ? await sendBg<string | null>({ type: 'GET_TOTP', uuid: entry.uuid }).catch(() => null)
      : null;
    // Re-verify live accessibility after async IPC round-trip
    return fillVisible(input, code);
  };

  if (mode === 'totp' || targetField?.kind === 'totp') {
    return fillTotp(targetField?.kind === 'totp' ? targetField.input : group.totpField);
  }
  if (mode === 'username') return fillVisible(group.usernameField, entry.login, allowed);
  if (mode === 'password') return fillPassword(group.passwordField, entry, allowed);

  const filledUsername = fillVisible(group.usernameField, entry.login, allowed);
  const filledPassword = fillPassword(group.passwordField, entry, allowed);
  const filledTotp = await fillTotp(group.totpField);
  return filledUsername || filledPassword || filledTotp;
}

function captureCredentialsFromGroup(group: DetectedCredentialGroup): void {
  const passwordField = group.passwordField;
  const password = passwordField?.value ?? '';
  if (!passwordField || !password) return;
  const login = group.usernameField?.value?.trim() ?? '';
  const alreadySaved = isFilledLogin(login, password);
  if (!alreadySaved && !userOrGeneratedInputs.has(passwordField)) return;
  const formAction = safeFormAction(group.container);
  const submitUrl = formAction || window.location.href;
  const captureGen = statusGeneration;

  void sendBg<PendingSavePrompt | null>({
    type: 'CAPTURE_SUBMITTED_LOGIN',
    url: window.location.href,
    submitUrl,
    login,
    password,
    alreadySaved,
  })
    .then((pending) => {
      // If SPA stays on the same page (no full reload), show the save card after a short beat
      if (pending) {
        setTimeout(() => {
          if (statusGeneration !== captureGen || state.status?.phase !== 'ready') return;
          setState({ pendingSave: pending, saveError: null });
        }, 700);
      }
    })
    .catch(() => {});
}

const callbacks: OverlayCallbacks = {
  onIconClick: (field) => {
    const isSameOpen = state.popoverOpen && state.activeField?.input === field.input;
    if (isSameOpen) {
      setState({ popoverOpen: false });
      return;
    }
    const inputs = collectGroupInputs(field.group, field.input);
    const t0 = performance.now();
    const accessible = checkInputsAccessible(inputs, overlay.getHostElement());
    const durationMs = performance.now() - t0;
    if (!accessible.has(field.input)) {
      return;
    }
    field.input.focus({ preventScroll: true });
    setState(
      {
        activeField: field,
        popoverOpen: true,
        showGeneratorInPopover: field.kind === 'new-password',
        activeIndex: 0,
      },
      { inputs, accessible, durationMs },
    );
    void fetchEntriesAsync(true);
  },

  onSelectEntry: (entry, field) => {
    const verified = evaluateDeliberateFill(field.group, field.input);
    if (!verified) return;
    setState({ popoverOpen: false });
    void fillEntry(entry, field, 'credentials', verified);
  },

  onUseGeneratedPassword: (password, field) => {
    const verified = evaluateDeliberateFill(field.group, field.input);
    if (!verified) return;
    setState({ popoverOpen: false });
    const group = field.group;
    if (group.passwordField && verified.has(group.passwordField)) {
      fillField(group.passwordField, password);
      if (group.passwordField.value.length > 0) userOrGeneratedInputs.add(group.passwordField);
    }
    if (group.confirmPasswordField && verified.has(group.confirmPasswordField)) {
      fillField(group.confirmPasswordField, password);
      if (group.confirmPasswordField.value.length > 0) {
        userOrGeneratedInputs.add(group.confirmPasswordField);
      }
    }
  },

  onUnlockClick: () => {
    if (!isDeliberate('popover')) return;
    setState({ loadingEntries: true });
    void sendBg<ConnectionStatus>({ type: 'WAKE', triggerUnlock: true })
      .then((status) => {
        setState({ status });
        if (status.phase === 'ready') {
          void fetchEntriesAsync(true);
        } else {
          setState({ loadingEntries: false });
        }
      })
      .catch(() => setState({ loadingEntries: false }));
  },

  onReconnectClick: () => {
    if (!isDeliberate('popover')) return;
    setState({ loadingEntries: true });
    void sendBg<ConnectionStatus>({ type: 'WAKE', triggerUnlock: false })
      .then((status) => {
        setState({ status });
        if (status.phase === 'ready') {
          void fetchEntriesAsync(true);
        } else {
          setState({ loadingEntries: false });
        }
      })
      .catch(() => setState({ loadingEntries: false }));
  },

  onAssociateClick: () => {
    if (!isDeliberate('popover')) return;
    setState({ loadingEntries: true });
    void sendBg<ConnectionStatus>({ type: 'ASSOCIATE' })
      .then((status) => {
        setState({ status });
        if (status.phase === 'ready') {
          void fetchEntriesAsync(true);
        } else {
          setState({ loadingEntries: false });
        }
      })
      .catch(() => setState({ loadingEntries: false }));
  },

  onClosePopover: () => {
    setState({ popoverOpen: false });
  },

  onSavePending: (login, password) => {
    const pending = state.pendingSave;
    if (!pending) return;
    const now = Date.now();
    if (!sampleOverlayPresentation(now, false)) {
      setState({ saveError: 'This page may be covering this prompt. Close its pop-ups and try again.' });
      return;
    }
    if (now - saveCardShownAt < MIN_REACTION_MS) return;
    setState({ savingPending: true, saveError: null });
    void sendBg({
      type: 'SAVE_PENDING',
      id: pending.id,
      login,
      password,
    })
      .then(() => {
        setState({ pendingSave: null, savingPending: false, saveError: null });
        entriesFetchedAt = 0;
      })
      .catch((err) => {
        setState({
          savingPending: false,
          saveError: err instanceof Error ? err.message : String(err),
        });
      });
  },

  onDismissPending: () => {
    setState({ pendingSave: null, saveError: null });
    void sendBg({ type: 'DISMISS_PENDING_SAVE' }).catch(() => {});
  },
};

// ---- Event Listeners ----

const TRUSTED_GESTURE_WINDOW_MS = 400;
let lastTrustedGestureAt = 0;

function recordTrustedGesture(event: Event): void {
  if (event.isTrusted) {
    lastTrustedGestureAt = Date.now();
  }
}

function onWindowPreActionSample(event: Event): void {
  if (!event.isTrusted) return;
  if (state.popoverOpen || state.pendingSave) {
    const now = Date.now();
    const skipDupMousedownScan =
      event.type === 'mousedown' && now - lastPointerDownSampleAt < 16;
    const isNonFillKey =
      event.type === 'keydown' && (event as KeyboardEvent).key !== 'Enter';
    sampleOverlayPresentation(
      now,
      state.popoverOpen && !skipDupMousedownScan && !isNonFillKey,
      event,
    );
    if (event.type === 'pointerdown') {
      lastPointerDownSampleAt = Date.now();
    }
  }
}

// Registered on window at document_start capture phase so presentation is sampled ahead of page listeners
window.addEventListener('pointerdown', onWindowPreActionSample, true);
window.addEventListener('mousedown', onWindowPreActionSample, true);
window.addEventListener('keydown', onWindowPreActionSample, true);

document.addEventListener('pointerdown', recordTrustedGesture, true);
document.addEventListener('mousedown', recordTrustedGesture, true);
document.addEventListener('keydown', recordTrustedGesture, true);

document.addEventListener(
  'input',
  (event) => {
    if (!event.isTrusted) return;
    const target = innerTarget(event);
    if (!(target instanceof HTMLInputElement)) return;
    if (target.value.length > 0) {
      userOrGeneratedInputs.add(target);
    } else {
      userOrGeneratedInputs.delete(target);
    }
  },
  true,
);

function hasRecentTrustedGesture(): boolean {
  return Date.now() - lastTrustedGestureAt <= TRUSTED_GESTURE_WINDOW_MS;
}

/** The element inside a shadow root that got the event, where `target` names only its host. */
function innerTarget(event: Event): EventTarget | null {
  return event.composedPath()[0] ?? event.target;
}

function findFieldForTarget(target: EventTarget | null): DetectedField | null {
  if (!(target instanceof HTMLInputElement)) return null;
  return state.fields.find((f) => f.input === target) ?? null;
}

function openPopoverFor(field: DetectedField): void {
  const inputs = collectGroupInputs(field.group, field.input);
  const t0 = performance.now();
  const accessible = checkInputsAccessible(inputs, overlay.getHostElement());
  const durationMs = performance.now() - t0;
  if (!accessible.has(field.input)) return;
  setState(
    {
      activeField: field,
      popoverOpen: true,
      showGeneratorInPopover: field.kind === 'new-password',
      activeIndex: 0,
    },
    { inputs, accessible, durationMs },
  );
  void fetchEntriesAsync(false);
}

document.addEventListener(
  'focusin',
  (event) => {
    const field = findFieldForTarget(innerTarget(event));
    if (!field) {
      if (state.popoverOpen && !overlay.containsTarget(event.target)) {
        setState({ popoverOpen: false });
      }
      return;
    }

    // Block programmatic input.focus() side-channel probing (1Leak-style attacks):
    // only open the inline popover when focus results from a recent trusted user gesture
    // and the target input is genuinely visible and unobstructed.
    if (!event.isTrusted || !hasRecentTrustedGesture()) {
      return;
    }
    openPopoverFor(field);
  },
  true,
);

// A field that already has the focus, as after filling, gets no focus event when it is clicked
document.addEventListener(
  'click',
  (event) => {
    if (!event.isTrusted || state.popoverOpen) return;
    const field = findFieldForTarget(innerTarget(event));
    if (field) openPopoverFor(field);
  },
  true,
);

document.addEventListener(
  'mousedown',
  (event) => {
    if (!state.popoverOpen) return;
    if (overlay.containsTarget(event.target)) return;
    if (state.activeField && innerTarget(event) === state.activeField.input) return;
    setState({ popoverOpen: false });
  },
  true,
);

document.addEventListener(
  'keydown',
  (event) => {
    if (!event.isTrusted) return;

    if (!state.popoverOpen) {
      // Detect Enter inside password input for SPA forms without <form> submit
      if (event.key === 'Enter') {
        const field = findFieldForTarget(innerTarget(event));
        if (field && (field.kind === 'password' || field.kind === 'new-password')) {
          captureCredentialsFromGroup(field.group);
        }
      }
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      setState({ popoverOpen: false });
      return;
    }

    if (state.entries.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setState({ activeIndex: (state.activeIndex + 1) % state.entries.length });
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setState({
          activeIndex: (state.activeIndex - 1 + state.entries.length) % state.entries.length,
        });
      } else if (event.key === 'Enter') {
        const chosen = state.entries[state.activeIndex];
        if (!chosen || !state.activeField || event.composedPath()[0] !== state.activeField.input) {
          return;
        }
        const verified = evaluateDeliberateFill(
          state.activeField.group,
          state.activeField.input,
          Date.now(),
          event,
        );
        if (!verified) return;
        event.preventDefault();
        setState({ popoverOpen: false });
        void fillEntry(chosen, state.activeField, 'credentials', verified);
      }
    }
  },
  true,
);

// Classic form submit capture
document.addEventListener(
  'submit',
  (event) => {
    if (!event.isTrusted) return;
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const match = state.fields.find((f) => f.group.container === form || f.input.form === form);
    if (match) {
      captureCredentialsFromGroup(match.group);
    }
  },
  true,
);

// SPA button click submit capture
document.addEventListener(
  'click',
  (event) => {
    if (!event.isTrusted) return;
    const target = innerTarget(event);
    const btn =
      target instanceof Element
        ? target.closest<HTMLButtonElement | HTMLInputElement>('button, input[type="submit"]')
        : null;
    if (!btn || isSideButton(btn)) return;
    for (const f of state.fields) {
      if (
        (f.kind === 'password' || f.kind === 'new-password') &&
        f.input.value.length > 0 &&
        safeContains(f.group.container, btn) &&
        f.group.passwordField !== null &&
        isInputAccessibleAtPoint(f.group.passwordField, overlay.getHostElement())
      ) {
        captureCredentialsFromGroup(f.group);
        break;
      }
    }
  },
  true,
);

window.addEventListener('scroll', scheduleReposition, { passive: true, capture: true });
window.addEventListener('resize', scheduleReposition, { passive: true });

// Do not leave logins behind in pages kept in the back/forward cache
window.addEventListener('pagehide', clearSecrets);

/** True in the one frame the user is working in, so commands do not run in embedded frames. */
function isFocusedFrame(): boolean {
  const active = document.activeElement;
  return (
    document.hasFocus() &&
    !(active instanceof HTMLIFrameElement || active instanceof HTMLFrameElement)
  );
}

// Listen for background broadcasts & commands
browser.runtime.onMessage.addListener((message: unknown) => {
  if (!message || typeof message !== 'object' || !('type' in message)) return undefined;
  const msg = message as BroadcastEvent | TabCommand;

  switch (msg.type) {
    case 'STATUS_CHANGED':
      if (msg.status.phase !== 'ready') {
        filledLogin = null;
        setState({
          status: msg.status,
          entries: [],
          pendingSave: null,
          savingPending: false,
          saveError: null,
        });
      } else {
        setState({ status: msg.status });
        if (state.popoverOpen) {
          void fetchEntriesAsync(true);
        }
      }
      break;
    case 'SETTINGS_CHANGED':
      setState({ settings: msg.settings });
      break;
    case 'PENDING_SAVE_READY':
      if (window.top !== window || window.origin === 'null') break;
      if (!msg.pending) {
        setState({ pendingSave: null, savingPending: false, saveError: null });
        break;
      }
      if (state.status?.phase !== 'ready') break;
      {
        const announceGen = statusGeneration;
        void sendBg<PendingSavePrompt | null>({ type: 'GET_PENDING_SAVE' })
          .then((pending) => {
            if (
              window.origin === 'null' ||
              statusGeneration !== announceGen ||
              state.status?.phase !== 'ready'
            ) {
              return;
            }
            setState({ pendingSave: pending, saveError: null });
          })
          .catch(() => {});
      }
      break;
    case 'CMD_FILL_CREDENTIALS':
      if (window.origin !== msg.expectedOrigin) return Promise.resolve(false);
      return fillEntry(msg.entry, state.activeField, msg.mode);
    case 'CMD_TRIGGER_AUTOFILL': {
      if (!isFocusedFrame()) break;
      const target = state.activeField ?? state.fields[0] ?? null;
      if (target) {
        target.input.focus({ preventScroll: true });
        setState({ activeField: target, popoverOpen: true, activeIndex: 0 });
        void fetchEntriesAsync(true, true);
      }
      break;
    }
    case 'CMD_OPEN_GENERATOR': {
      if (!isFocusedFrame()) break;
      const target =
        state.activeField ??
        state.fields.find((f) => f.kind === 'new-password' || f.kind === 'password') ??
        state.fields[0] ??
        null;
      if (target) {
        target.input.focus({ preventScroll: true });
        setState({
          activeField: target,
          popoverOpen: true,
          showGeneratorInPopover: true,
        });
      }
      break;
    }
  }
  return undefined;
});

// ---- Initialization ----

async function initContent(): Promise<void> {
  try {
    const [settings, status, pending] = await Promise.all([
      sendBg<ExtensionSettings>({ type: 'GET_SETTINGS' }),
      sendBg<ConnectionStatus>({ type: 'GET_STATUS' }),
      window.top === window && window.origin !== 'null'
        ? sendBg<PendingSavePrompt | null>({ type: 'GET_PENDING_SAVE' })
        : Promise.resolve(null),
    ]);
    setState({ settings, status, pendingSave: pending });
  } catch {
    // Background may still be initializing
  }

  scheduleScan();

  const observer = new MutationObserver(() => {
    scheduleScan();
  });

  const body = safeDocumentBody(document);
  if (body) {
    observer.observe(body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['type', 'hidden', 'style', 'class', 'aria-hidden'],
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void initContent(), { once: true });
} else {
  void initContent();
}
