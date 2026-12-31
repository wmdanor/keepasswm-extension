import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BgRequest, BgResponse, LoginEntry, PendingSavePrompt } from '@shared/types';
import { MockKeePassServer } from './mock-keepassxc';

const EXT_ID = 'keepasswm@wmdanor.dev';
const EXT_URL = 'moz-extension://uuid/';
const BANK = 'https://bank.example';
const ADS = 'https://ads.example';
const TAB = 7;

interface FakeFrame {
  frameId: number;
  parentFrameId: number;
  url: string;
}

const server = new MockKeePassServer();
const sendToTab = vi.fn(async (..._args: unknown[]): Promise<unknown> => false);
const sessionStore = new Map<string, unknown>();
const clearAlarm = vi.fn(async () => true);
const createAlarm = vi.fn();
let tabUrl = `${BANK}/login`;
let frames: FakeFrame[] = [];
let onMessage: (msg: unknown, sender: unknown) => Promise<BgResponse> | undefined;
let onTabUpdated: (tabId: number, changeInfo: { status?: string; url?: string }, tab: { id: number; active: boolean; url: string }) => void;
let onTabRemoved: (tabId: number) => void;
let onCommitted: (details: { tabId: number; frameId: number; url?: string }) => void;

const event = () => ({ addListener: vi.fn() });

function fakeBrowser() {
  return {
    runtime: {
      id: EXT_ID,
      getURL: (path: string) => EXT_URL + path,
      connectNative: () => server.createPort(),
      sendMessage: async () => {},
      onMessage: { addListener: (cb: typeof onMessage) => (onMessage = cb) },
    },
    storage: {
      local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      session: {
        get: async (key: string) => (sessionStore.has(key) ? { [key]: sessionStore.get(key) } : {}),
        set: async (items: Record<string, unknown>) =>
          Object.entries(items).forEach(([k, v]) => sessionStore.set(k, v)),
        remove: async (key: string) => void sessionStore.delete(key),
      },
    },
    alarms: { create: createAlarm, clear: clearAlarm, onAlarm: event() },
    tabs: {
      query: async () => [],
      get: async () => ({ id: TAB, url: tabUrl }),
      sendMessage: sendToTab,
      onActivated: event(),
      onUpdated: { addListener: (cb: typeof onTabUpdated) => (onTabUpdated = cb) },
      onRemoved: { addListener: (cb: typeof onTabRemoved) => (onTabRemoved = cb) },
    },
    webNavigation: {
      getAllFrames: async () => frames,
      getFrame: async ({ frameId }: { frameId: number }) =>
        frames.find((f) => f.frameId === frameId) ?? null,
      onCommitted: { addListener: (cb: typeof onCommitted) => (onCommitted = cb) },
    },
    windows: { WINDOW_ID_NONE: -1, onFocusChanged: event() },
    commands: { onCommand: event() },
    action: {
      setBadgeTextColor: async () => {},
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {},
      setTitle: async () => {},
    },
  };
}

function page(url: string, frameId = 0, origin: string | undefined = new URL(url).origin, active = true) {
  return { id: EXT_ID, url, origin, frameId, tab: { id: TAB, active } };
}

const popup = { id: EXT_ID, url: `${EXT_URL}popup/index.html` };

async function send<T = unknown>(msg: BgRequest, sender: unknown): Promise<BgResponse<T>> {
  return (await onMessage(msg, sender)) as BgResponse<T>;
}

const entry: LoginEntry = { uuid: 'u1', name: 'Bank', login: 'alice', password: 'secret' };

describe('background request handling', () => {
  beforeAll(async () => {
    vi.stubGlobal('browser', fakeBrowser());
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: async () => '', writeText: async () => {} },
    });
    await import('@background/index');
    await send({ type: 'ASSOCIATE' }, popup);
  });

  beforeEach(() => {
    server.received.length = 0;
    server.silent.clear();
    delete server.replies['get-databasehash'];
    server.logins = [{ uuid: 'u1', name: 'Bank', login: 'alice', password: 'secret' }];
    sendToTab.mockReset().mockResolvedValue(false);
    sessionStore.clear();
    clearAlarm.mockClear();
    createAlarm.mockClear();
    tabUrl = `${BANK}/login`;
    frames = [
      { frameId: 0, parentFrameId: -1, url: `${BANK}/login` },
      { frameId: 3, parentFrameId: 0, url: `${ADS}/banner` },
      { frameId: 4, parentFrameId: 0, url: `${BANK}/embedded-login` },
      { frameId: 5, parentFrameId: 3, url: `${BANK}/nested` },
    ];
    onTabRemoved(TAB);
    onTabRemoved(TAB + 1);
  });

  it.each([
    { type: 'GET_ALL_ENTRIES' },
    { type: 'UPDATE_SETTINGS', patch: { nativeHostName: 'evil.host' } },
    { type: 'CLEAR_ASSOCIATIONS' },
    { type: 'LOCK_DATABASE' },
    { type: 'OPEN_ENTRY', uuid: 'u1' },
    { type: 'FILL_IN_TAB', tabId: TAB, expectedOrigin: BANK, entry },
  ] satisfies BgRequest[])('refuses $type from a web page', async (msg) => {
    const res = await send(msg, page(`${BANK}/`));
    expect(res).toMatchObject({ ok: false, error: 'Not allowed from a web page' });
    expect(server.received).toHaveLength(0);
  });

  it('looks up logins only for the page that asks', async () => {
    const own = await send({ type: 'GET_LOGINS', url: `${BANK}/login` }, page(`${BANK}/`));
    expect(own.ok).toBe(true);
    server.received.length = 0;

    for (const url of [`${ADS}/`, 'keepassxc://by-uuid/u1', 'http://bank.example/']) {
      expect((await send({ type: 'GET_LOGINS', url }, page(`${BANK}/`))).ok).toBe(false);
    }
    const sandboxed = page(`${BANK}/user-content`, 4, 'null');
    expect((await send({ type: 'GET_LOGINS', url: sandboxed.url }, sandboxed)).ok).toBe(false);
    const missingOrigin = { ...page(`${BANK}/user-content`, 0), origin: undefined };
    expect((await send({ type: 'GET_LOGINS', url: missingOrigin.url }, missingOrigin)).ok).toBe(false);
    expect(server.received).toHaveLength(0);
  });

  it('sends KeePassXC the URLs it checked, not the text it was given', async () => {
    const tricky = 'https://bank.example\\@ads.example/';
    await send({ type: 'GET_LOGINS', url: tricky, submitUrl: tricky }, page(`${BANK}/`));
    const normalized = `${BANK}/@ads.example/`;
    expect(server.received.at(-1)).toMatchObject({ url: normalized, submitUrl: normalized });

    await send({ type: 'GET_LOGINS', url: BANK, submitUrl: 'javascript:void 0' }, page(`${BANK}/`));
    expect(server.received.at(-1)).not.toHaveProperty('submitUrl');
  });

  it('gives a page 2FA codes only for entries it was given', async () => {
    await send({ type: 'GET_LOGINS', url: `${BANK}/` }, page(`${BANK}/`));
    expect((await send({ type: 'GET_TOTP', uuid: 'u1' }, page(`${BANK}/`))).ok).toBe(true);
    expect((await send({ type: 'GET_TOTP', uuid: 'u2' }, page(`${BANK}/`))).ok).toBe(false);
    expect((await send({ type: 'GET_TOTP', uuid: 'u1' }, page(`${ADS}/`, 3))).ok).toBe(false);
    expect((await send({ type: 'GET_TOTP', uuid: 'u2' }, popup)).ok).toBe(true);
  });

  it('fills only frames whose full ancestor chain matches the site shown in the popup', async () => {
    frames.push(
      { frameId: 6, parentFrameId: 99, url: `${BANK}/orphan` },
      { frameId: 7, parentFrameId: 8, url: `${BANK}/cycle-a` },
      { frameId: 8, parentFrameId: 7, url: `${BANK}/cycle-b` },
    );
    const fill: BgRequest = { type: 'FILL_IN_TAB', tabId: TAB, expectedOrigin: BANK, entry };
    expect(await send(fill, popup)).toEqual({ ok: true, data: false });
    expect(sendToTab.mock.calls.map((c) => c[2])).toEqual([
      { frameId: 0 },
      { frameId: 4 },
    ]);

    sendToTab.mockReset().mockResolvedValue(true);
    expect(await send(fill, popup)).toEqual({ ok: true, data: true });
    expect(sendToTab).toHaveBeenCalledTimes(1);
  });

  it('does not fill when the tab has moved to another site', async () => {
    tabUrl = `${ADS}/phish`;
    const res = await send({ type: 'FILL_IN_TAB', tabId: TAB, expectedOrigin: BANK, entry }, popup);
    expect(res.ok).toBe(false);
    expect(sendToTab).not.toHaveBeenCalled();
  });

  it('saves a captured login where it was captured and hides it from other sites and sandboxed pages', async () => {
    server.logins = [{ uuid: 'u1', name: 'Bank', login: 'alice', password: 'old' }];
    const captured = await send<PendingSavePrompt>(
      {
        type: 'CAPTURE_SUBMITTED_LOGIN',
        url: `${BANK}/login?token=abc`,
        submitUrl: `${BANK}/session`,
        login: 'alice',
        password: 'typed',
      },
      page(`${BANK}/login`),
    );
    if (!captured.ok) throw new Error(captured.error);
    expect(captured.data).toMatchObject({ password: 'typed', isUpdate: true });
    expect(captured.data).not.toHaveProperty('existingUuid');

    // tabs.onUpdated announcement must never include the plaintext password
    onTabUpdated(TAB, { status: 'complete' }, { id: TAB, active: true, url: `${BANK}/dashboard` });
    expect(sendToTab).toHaveBeenCalledWith(
      TAB,
      expect.objectContaining({
        type: 'PENDING_SAVE_READY',
        pending: expect.objectContaining({ id: captured.data.id, password: null }),
      }),
      { frameId: 0 },
    );

    const sandboxedTop = page(`${BANK}/dashboard`, 0, 'null');
    expect((await send({ type: 'GET_PENDING_SAVE' }, sandboxedTop)).ok).toBe(false);
    expect(
      (await send({ type: 'SAVE_PENDING', id: captured.data.id, login: 'alice', password: null }, sandboxedTop)).ok,
    ).toBe(false);
    expect((await send({ type: 'DISMISS_PENDING_SAVE' }, sandboxedTop)).ok).toBe(false);

    const other = await send<PendingSavePrompt>({ type: 'GET_PENDING_SAVE' }, page('https://app.example/'));
    expect(other).toMatchObject({ ok: true, data: { origin: BANK, password: null } });
    const frame = await send({ type: 'GET_PENDING_SAVE' }, page(`${ADS}/banner`, 3));
    expect(frame).toEqual({ ok: true, data: null });

    server.replies['set-login'] = { error: 'success' };
    const id = captured.data.id;
    const save: BgRequest = { type: 'SAVE_PENDING', id, login: 'alice', password: null };
    expect((await send(save, page(`${ADS}/banner`, 3))).ok).toBe(false);
    expect((await send(save, page('https://app.example/'))).ok).toBe(true);
    expect(server.received.find((m) => m.action === 'set-login')).toMatchObject({
      url: `${BANK}/login`,
      uuid: 'u1',
      password: 'typed',
    });
    expect((await send(save, page('https://app.example/'))).ok).toBe(false);
  });

  it('rejects background-tab capture and rate-limits rapid credential probing', async () => {
    const inactive = await send(
      {
        type: 'CAPTURE_SUBMITTED_LOGIN',
        url: `${BANK}/login`,
        submitUrl: `${BANK}/login`,
        login: 'alice',
        password: 'typed',
      },
      page(`${BANK}/login`, 0, BANK, false),
    );
    expect(inactive).toEqual({ ok: true, data: null });
    expect(server.received).toHaveLength(0);

    for (let i = 0; i < 15; i++) {
      const ok = await send(
        {
          type: 'CAPTURE_SUBMITTED_LOGIN',
          url: `${BANK}/login`,
          submitUrl: `${BANK}/login`,
          login: 'alice',
          password: `guess-${i}`,
        },
        page(`${BANK}/login`),
      );
      expect(ok.ok).toBe(true);
    }
    const throttled = await send(
      {
        type: 'CAPTURE_SUBMITTED_LOGIN',
        url: `${BANK}/login`,
        submitUrl: `${BANK}/login`,
        login: 'alice',
        password: 'guess-overflow',
      },
      page(`${BANK}/login`),
    );
    expect(throttled.ok).toBe(false);
  });

  it.each([
    { name: 'the same login', login: 'Alice', password: 'secret', offered: false },
    { name: 'a saved password without a username', login: '', password: 'secret', offered: false },
    { name: 'another password without a username', login: '', password: 'new', offered: true },
    { name: 'another user with the same password', login: 'bob', password: 'secret', offered: true },
    { name: 'a filled login', login: '', password: 'other-site', alreadySaved: true, offered: false },
  ])('offers to save $name: $offered', async ({ offered, name: _name, ...login }) => {
    const sender = page(`${BANK}/login`);
    const capture = { type: 'CAPTURE_SUBMITTED_LOGIN', url: sender.url, submitUrl: sender.url } as const;
    // A mistyped attempt before it must not be offered any more either
    await send({ ...capture, login: 'alice', password: 'typo' }, sender);

    const res = await send<PendingSavePrompt | null>({ ...capture, ...login }, sender);
    expect(res).toMatchObject({ ok: true, data: offered ? { login: login.login, isUpdate: false } : null });
    const pending = await send({ type: 'GET_PENDING_SAVE' }, sender);
    expect(pending).toMatchObject({ ok: true, data: offered ? { password: login.password } : null });
  });

  it('clears pending saves, copied secret timer/digest, and passkey allowances when database locks', async () => {
    await send({ type: 'SECRET_COPIED', value: 'pw-to-clear' }, popup);
    expect(sessionStore.size).toBe(1);
    await send(
      {
        type: 'CAPTURE_SUBMITTED_LOGIN',
        url: `${BANK}/login`,
        submitUrl: `${BANK}/login`,
        login: 'alice',
        password: 'new-password',
      },
      page(`${BANK}/login`),
    );
    server.replies['passkeys-get'] = { response: { id: 'cred' } };
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/login`))).ok).toBe(true);
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/login`))).ok).toBe(false);

    clearAlarm.mockClear();
    server.emitPush({ action: 'database-locked' });
    await vi.waitFor(() => expect(clearAlarm).toHaveBeenCalled());
    expect(sessionStore.size).toBe(0);
    expect(await send({ type: 'GET_PENDING_SAVE' }, page(`${BANK}/login`))).toEqual({ ok: true, data: null });

    // Re-associate / unlock and confirm unprompted passkey allowance was reset on lock
    server.emitPush({ action: 'database-unlocked' });
    await vi.waitFor(async () =>
      expect(await send<{ phase: string }>({ type: 'GET_STATUS' }, popup)).toMatchObject({
        ok: true,
        data: { phase: 'ready' },
      }),
    );
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/login`))).ok).toBe(true);
  });

  it('takes the passkey origin from the browser, enforces active/activation/bounds/limits, and refuses third-party frames', async () => {
    server.replies['passkeys-get'] = { response: { id: 'cred' } };
    server.replies['passkeys-register'] = { response: { id: 'new-cred' } };
    const msg: BgRequest = { type: 'PASSKEYS_GET', publicKey: {}, userActivated: true };
    const spoofed = { ...msg, origin: ADS } as BgRequest;
    expect((await send(spoofed, page(`${BANK}/login`))).ok).toBe(true);
    expect(server.received.at(-1)).toMatchObject({ action: 'passkeys-get', origin: BANK });

    expect((await send(msg, page(`${BANK}/embedded-login`, 4))).ok).toBe(true);
    server.received.length = 0;
    expect((await send(msg, page(`${ADS}/banner`, 3))).ok).toBe(false);
    expect((await send(msg, page(`${BANK}/nested`, 5))).ok).toBe(false);
    expect((await send(msg, page(`${BANK}/login`, 0, BANK, false))).ok).toBe(false);
    expect((await send({ type: 'PASSKEYS_REGISTER', publicKey: {}, userActivated: false }, page(`${BANK}/login`))).ok).toBe(false);
    expect((await send({ type: 'PASSKEYS_REGISTER', publicKey: {}, userActivated: true }, page(`${BANK}/login`, 0, BANK, false))).ok).toBe(false);

    // Oversized / cyclic publicKey rejected before forwarding
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect((await send({ type: 'PASSKEYS_GET', publicKey: cyclic, userActivated: true }, page(`${BANK}/login`))).ok).toBe(false);
    expect(server.received).toHaveLength(0);

    // Unprompted GET allowed once per (tabId, origin), not bypassed by pushState/hashchange
    // (Chromium emits `{ status: 'loading', url }`) or subframe commits; reset only on frame 0 commit.
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/login`))).ok).toBe(true);
    onTabUpdated(TAB, { url: `${BANK}/step-2` }, { id: TAB, active: true, url: `${BANK}/step-2` });
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/step-2`))).ok).toBe(false);
    onTabUpdated(TAB, { status: 'loading', url: `${BANK}/step-3` }, { id: TAB, active: true, url: `${BANK}/step-3` });
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/step-3`))).ok).toBe(false);
    onTabUpdated(TAB, { status: 'loading' }, { id: TAB, active: true, url: `${BANK}/step-3` });
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/step-3`))).ok).toBe(false);
    onCommitted({ tabId: TAB, frameId: 3, url: `${BANK}/embedded-login` });
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/step-3`))).ok).toBe(false);
    onCommitted({ tabId: TAB, frameId: 0, url: `${BANK}/login` });
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/login`))).ok).toBe(true);

    // Concurrent in-flight passkey requests on the same tab are rejected
    const p1 = send(msg, page(`${BANK}/login`));
    const p2 = send(msg, page(`${BANK}/login`));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(Number(r1.ok) + Number(r2.ok)).toBe(1);
    expect(r1.ok ? r2.ok : r1.ok).toBe(false);
  });

  it('scopes passkey in-flight tracking per tab and releases on navigation or close without clobbering newer requests', async () => {
    server.silent.add('passkeys-get');
    const msg: BgRequest = { type: 'PASSKEYS_GET', publicKey: {}, userActivated: true };
    const tab2Sender = { id: EXT_ID, url: `${BANK}/login`, origin: BANK, frameId: 0, tab: { id: TAB + 1, active: true } };

    // Start unanswered request on TAB; same tab rejects a second request
    const pTab1 = send(msg, page(`${BANK}/login`));
    await vi.waitFor(() => expect(server.received.filter((m) => m.action === 'passkeys-get')).toHaveLength(1));
    expect(await send(msg, page(`${BANK}/login`))).toMatchObject({
      ok: false,
      error: 'Another passkey request is already in progress',
    });

    // Another active tab can still issue a passkey request while TAB waits (queued in native-client)
    const pTab2 = send(msg, tab2Sender);
    // Give the handler a tick to enter passkeyInFlightTabs
    await Promise.resolve();
    expect(await send(msg, tab2Sender)).toMatchObject({
      ok: false,
      error: 'Another passkey request is already in progress',
    });

    // Frame-0 commit on TAB releases TAB's lock so a replacement request can start; TAB+1 stays locked
    onCommitted({ tabId: TAB, frameId: 0, url: `${BANK}/after-nav` });
    const pTab1New = send(msg, page(`${BANK}/after-nav`));
    await Promise.resolve();
    expect(await send(msg, tab2Sender)).toMatchObject({
      ok: false,
      error: 'Another passkey request is already in progress',
    });

    // Closing TAB+1 releases its lock independently
    onTabRemoved(TAB + 1);
    const pTab2New = send(msg, tab2Sender);

    // Let queued requests complete via normal replies once the silent head request is answered
    server.silent.clear();
    server.replies['passkeys-get'] = { response: { id: 'cred' } };
    server.answerSilent('passkeys-get', { response: { id: 'cred-1' } });
    await expect(pTab1).resolves.toEqual({ ok: true, data: { id: 'cred-1' } });
    await expect(pTab2).resolves.toEqual({ ok: true, data: { id: 'cred' } });
    await expect(pTab1New).resolves.toEqual({ ok: true, data: { id: 'cred' } });
    await expect(pTab2New).resolves.toEqual({ ok: true, data: { id: 'cred' } });

    // Confirm stale finally did not leave either tab locked after completion
    expect((await send(msg, page(`${BANK}/after-nav`))).ok).toBe(true);
    expect((await send(msg, tab2Sender)).ok).toBe(true);
  });

  it('runs lock cleanup when performWake transitions to locked and drops captures while locked', async () => {
    await send({ type: 'SECRET_COPIED', value: 'pw-wake-clear' }, popup);
    expect(sessionStore.size).toBe(1);
    await send(
      {
        type: 'CAPTURE_SUBMITTED_LOGIN',
        url: `${BANK}/login`,
        submitUrl: `${BANK}/login`,
        login: 'alice',
        password: 'new-password',
      },
      page(`${BANK}/login`),
    );
    server.replies['passkeys-get'] = { response: { id: 'cred' } };
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/login`))).ok).toBe(true);
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/login`))).ok).toBe(false);

    clearAlarm.mockClear();
    server.replies['get-databasehash'] = { hash: '' };
    const wakeRes = await send<{ phase: string }>({ type: 'WAKE' }, popup);
    expect(wakeRes).toMatchObject({ ok: true, data: { phase: 'locked' } });

    await vi.waitFor(() => expect(clearAlarm).toHaveBeenCalled());
    expect(sessionStore.size).toBe(0);
    expect(await send({ type: 'GET_PENDING_SAVE' }, page(`${BANK}/login`))).toEqual({ ok: true, data: null });

    // Captures arriving while already locked must return null immediately without storing credentials
    const lockedCapture = await send(
      {
        type: 'CAPTURE_SUBMITTED_LOGIN',
        url: `${BANK}/login`,
        submitUrl: `${BANK}/login`,
        login: 'alice',
        password: 'while-locked-password',
      },
      page(`${BANK}/login`),
    );
    expect(lockedCapture).toEqual({ ok: true, data: null });
    expect(await send({ type: 'GET_PENDING_SAVE' }, page(`${BANK}/login`))).toEqual({ ok: true, data: null });

    // Restore unlocked state so subsequent tests start ready
    delete server.replies['get-databasehash'];
    expect(await send<{ phase: string }>({ type: 'WAKE' }, popup)).toMatchObject({
      ok: true,
      data: { phase: 'ready' },
    });
    expect((await send({ type: 'PASSKEYS_GET', publicKey: {}, userActivated: false }, page(`${BANK}/login`))).ok).toBe(true);
  });
});
