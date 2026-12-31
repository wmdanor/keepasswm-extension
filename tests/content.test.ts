import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { OverlayCallbacks, OverlayState } from '@content/autofill-ui';
import { DEFAULT_SETTINGS, type BgRequest, type LoginEntry } from '@shared/types';

const overlay = vi.hoisted(() => ({
  state: null as OverlayState | null,
  callbacks: null as OverlayCallbacks | null,
  presented: true,
}));

vi.mock('@content/autofill-ui', () => ({
  computePopoverRect: (input: HTMLInputElement) => {
    const rect = input.getBoundingClientRect();
    return { top: rect.bottom + 6, left: Math.max(8, rect.left), width: Math.max(296, Math.min(340, rect.width)) };
  },
  ShadowOverlayHost: class {
    renderState(state: OverlayState, callbacks: OverlayCallbacks): void {
      Object.assign(overlay, { state, callbacks });
    }
    raise(): void {}
    isPresentedToUser = () => overlay.presented;
    getHostElement = () => null;
    containsTarget = () => false;
  },
}));
vi.mock('@content/passkeys-bridge', () => ({ installPasskeysBridge: () => {} }));

const entry: LoginEntry = { uuid: 'u1', name: 'Site', login: 'alice', password: 'secret' };
const secondEntry: LoginEntry = { uuid: 'u2', name: 'Site Work', login: 'bob', password: 'secret-two' };
let mockLogins: LoginEntry[] = [entry];
const sent: BgRequest[] = [];
let onMessage: (msg: unknown) => unknown;
let username: HTMLInputElement;
let password: HTMLInputElement;

/** Dispatches an event as if the user caused it. */
function trusted(target: EventTarget, event: Event): void {
  Object.defineProperty(event, 'isTrusted', { value: true });
  target.dispatchEvent(event);
}

function click(input: HTMLInputElement): void {
  trusted(input, new MouseEvent('mousedown', { bubbles: true, composed: true }));
  input.focus();
  trusted(input, new MouseEvent('click', { bubbles: true, composed: true }));
}

async function openPopover(input: HTMLInputElement, expectedEntries: LoginEntry[] = mockLogins): Promise<void> {
  click(input);
  await vi.waitFor(() => expect(overlay.state).toMatchObject({ popoverOpen: true, entries: expectedEntries }));
  await vi.advanceTimersByTimeAsync(400);
}

function submit(): BgRequest | undefined {
  sent.length = 0;
  trusted(password.form!, new Event('submit', { bubbles: true, cancelable: true }));
  return sent.find((m) => m.type === 'CAPTURE_SUBMITTED_LOGIN');
}

beforeAll(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // happy-dom does not mark the focus events it fires as trusted, as a browser does
  document.addEventListener('focusin', (e) => Object.defineProperty(e, 'isTrusted', { value: true }), true);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 220, 34));
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: undefined });
  vi.stubGlobal('browser', {
    runtime: {
      sendMessage: async (req: BgRequest) => {
        sent.push(req);
        if (req.type === 'GET_SETTINGS') return { ok: true, data: DEFAULT_SETTINGS };
        if (req.type === 'GET_STATUS') return { ok: true, data: { phase: 'ready' } };
        if (req.type === 'GET_LOGINS') return { ok: true, data: mockLogins };
        return { ok: true, data: null };
      },
      onMessage: { addListener: (cb: typeof onMessage) => (onMessage = cb) },
    },
  });
  await import('@content/index');
});

beforeEach(async () => {
  mockLogins = [entry];
  document.body.innerHTML = `<form action="/session">
    <input name="username" autocomplete="username">
    <input name="password" type="password" autocomplete="current-password">
  </form>`;
  [username, password] = document.querySelectorAll('input') as unknown as [HTMLInputElement, HTMLInputElement];
  // By identity, because toEqual() takes the fields of the previous form for equal
  await vi.waitFor(() => expect(overlay.state?.fields[1]?.input === password).toBe(true));
});

it.each(['mouse', 'keyboard'])('stays closed after filling with the %s, until the next click', async (how) => {
  await openPopover(username);
  // Pages may also move the focus on their own once a field is filled
  password.addEventListener('input', () => setTimeout(() => (username.focus(), password.focus()), 50));
  if (how === 'mouse') {
    trusted(document.body, new MouseEvent('pointerdown', { bubbles: true }));
    overlay.callbacks!.onSelectEntry(entry, overlay.state!.activeField!);
  } else {
    trusted(username, new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
  }
  await vi.advanceTimersByTimeAsync(100);
  expect([username.value, password.value]).toEqual(['alice', 'secret']);
  expect(document.activeElement).toBe(password);
  expect(overlay.state?.popoverOpen).toBe(false);

  click(password);
  expect(overlay.state).toMatchObject({ popoverOpen: true, activeField: { input: password } });
  overlay.callbacks!.onClosePopover();
  click(username);
  expect(overlay.state).toMatchObject({ popoverOpen: true, activeField: { input: username } });
  overlay.callbacks!.onClosePopover();
});

it('navigates popover entries with ArrowDown, ArrowUp, Escape, and fills active entry with Enter', async () => {
  mockLogins = [entry, secondEntry];
  onMessage({ type: 'STATUS_CHANGED', status: { phase: 'locked' } });
  onMessage({ type: 'STATUS_CHANGED', status: { phase: 'ready' } });
  await openPopover(username, [entry, secondEntry]);
  expect(overlay.state?.activeIndex).toBe(0);

  // ArrowDown moves to index 1, then wraps back to 0
  trusted(username, new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true, composed: true }));
  expect(overlay.state?.activeIndex).toBe(1);
  trusted(username, new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true, composed: true }));
  expect(overlay.state?.activeIndex).toBe(0);

  // ArrowUp wraps to the last entry (index 1)
  trusted(username, new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true, composed: true }));
  expect(overlay.state?.activeIndex).toBe(1);

  // Escape closes the popover without filling
  trusted(username, new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, composed: true }));
  expect(overlay.state?.popoverOpen).toBe(false);
  expect(username.value).toBe('');

  // Reopen, move to second entry, and fill with Enter
  await openPopover(username, [entry, secondEntry]);
  trusted(username, new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true, composed: true }));
  expect(overlay.state?.activeIndex).toBe(1);
  trusted(username, new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, composed: true }));
  expect([username.value, password.value]).toEqual(['bob', 'secret-two']);
  expect(overlay.state?.popoverOpen).toBe(false);

  // Clear cached multi-entry state before subsequent tests
  onMessage({ type: 'STATUS_CHANGED', status: { phase: 'locked' } });
  onMessage({ type: 'STATUS_CHANGED', status: { phase: 'ready' } });
});

it('does not open for a focus or click made by the page', async () => {
  await vi.advanceTimersByTimeAsync(500);
  username.focus();
  username.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
  expect(overlay.state?.popoverOpen).toBe(false);
});

it('stays closed after filling a generated password', async () => {
  await openPopover(password);
  trusted(document.body, new MouseEvent('pointerdown', { bubbles: true }));
  overlay.callbacks!.onUseGeneratedPassword('generated', overlay.state!.activeField!);
  expect(password.value).toBe('generated');
  expect(overlay.state?.popoverOpen).toBe(false);
  expect(submit()).toMatchObject({ password: 'generated', alreadySaved: false });
});

it('reports a submitted login as saved only while it is the one that was filled', async () => {
  const origin = window.origin;
  const fill = () => onMessage({ type: 'CMD_FILL_CREDENTIALS', expectedOrigin: origin, entry, mode: 'credentials' });
  expect(await fill()).toBe(true);
  expect(submit()).toMatchObject({ login: 'alice', password: 'secret', alreadySaved: true });

  username.value = '';
  expect(submit()).toMatchObject({ login: '', alreadySaved: true });
  username.value = 'bob';
  expect(submit()).toMatchObject({ login: 'bob', alreadySaved: false });
  username.value = 'alice';
  password.value = 'changed';
  expect(submit()).toMatchObject({ password: 'changed', alreadySaved: false });

  await fill();
  onMessage({ type: 'STATUS_CHANGED', status: { phase: 'locked' } });
  expect(submit()).toMatchObject({ alreadySaved: false });
  onMessage({ type: 'STATUS_CHANGED', status: { phase: 'ready' } });
});

it('refuses to fill occluded password and TOTP fields and skips GET_TOTP when TOTP field is covered', async () => {
  document.body.innerHTML = `<form action="/login">
    <input name="username" autocomplete="username">
    <input name="password" type="password" autocomplete="current-password">
    <input name="otp" type="text" autocomplete="one-time-code">
  </form><div id="cover"></div>`;
  const inputs = Array.from(document.querySelectorAll('input'));
  const [userEl, passEl, otpEl] = inputs as [HTMLInputElement, HTMLInputElement, HTMLInputElement];
  const cover = document.getElementById('cover')!;
  await vi.waitFor(() => expect(overlay.state?.fields.some((f) => f.input === otpEl)).toBe(true));

  const prevEfp = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      void x;
      void y;
      return cover;
    },
  });
  try {
    sent.length = 0;
    const filled = await onMessage({
      type: 'CMD_FILL_CREDENTIALS',
      expectedOrigin: window.origin,
      entry,
      mode: 'credentials',
    });
    expect(filled).toBe(false);
    expect(userEl.value).toBe('');
    expect(passEl.value).toBe('');
    expect(otpEl.value).toBe('');
    expect(sent.some((m) => m.type === 'GET_TOTP')).toBe(false);
  } finally {
    if (prevEfp) {
      Object.defineProperty(document, 'elementFromPoint', prevEfp);
    } else {
      Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: undefined });
    }
  }
});

it('guards Unlock, Reconnect, and Associate CTAs against hasty clicks before MIN_REACTION_MS', async () => {
  click(username);
  await vi.waitFor(() => expect(overlay.state?.popoverOpen).toBe(true));
  sent.length = 0;
  // Immediate clicks before 350ms reaction window must be ignored
  overlay.callbacks!.onUnlockClick();
  overlay.callbacks!.onReconnectClick();
  overlay.callbacks!.onAssociateClick();
  expect(sent.filter((m) => m.type === 'WAKE' || m.type === 'ASSOCIATE')).toHaveLength(0);

  await vi.advanceTimersByTimeAsync(400);
  overlay.callbacks!.onUnlockClick();
  expect(sent.some((m) => m.type === 'WAKE' && m.triggerUnlock)).toBe(true);
  overlay.callbacks!.onClosePopover();
});

it('requires continuous overlay presentation across the reaction window before filling and shows a notice while paused', async () => {
  try {
    await openPopover(username);
    expect(overlay.state?.popoverNotice ?? null).toBeNull();
    // Interrupting presentation shows the user-facing pause notice and resets the reaction window
    overlay.presented = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(overlay.state?.popoverNotice).toContain('toolbar button');
    overlay.presented = true;
    await vi.advanceTimersByTimeAsync(100);
    expect(overlay.state?.popoverNotice ?? null).toBeNull();

    overlay.callbacks!.onSelectEntry(entry, overlay.state!.activeField!);
    expect(username.value).toBe('');
    expect(password.value).toBe('');

    // Once continuously presented for a full reaction window, filling succeeds
    await vi.advanceTimersByTimeAsync(350);
    overlay.callbacks!.onSelectEntry(entry, overlay.state!.activeField!);
    expect([username.value, password.value]).toEqual(['alice', 'secret']);
  } finally {
    overlay.presented = true;
    overlay.callbacks?.onClosePopover();
  }
});
