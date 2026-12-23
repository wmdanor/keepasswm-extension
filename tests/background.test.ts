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
let tabUrl = `${BANK}/login`;
let frames: FakeFrame[] = [];
let onMessage: (msg: unknown, sender: unknown) => Promise<BgResponse> | undefined;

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
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
    alarms: { onAlarm: event() },
    tabs: {
      query: async () => [],
      get: async () => ({ id: TAB, url: tabUrl }),
      sendMessage: sendToTab,
      onActivated: event(),
      onUpdated: event(),
      onRemoved: event(),
    },
    webNavigation: {
      getAllFrames: async () => frames,
      getFrame: async ({ frameId }: { frameId: number }) =>
        frames.find((f) => f.frameId === frameId) ?? null,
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

function page(url: string, frameId = 0, origin = new URL(url).origin) {
  return { id: EXT_ID, url, origin, frameId, tab: { id: TAB } };
}

const popup = { id: EXT_ID, url: `${EXT_URL}popup/index.html` };

async function send<T = unknown>(msg: BgRequest, sender: unknown): Promise<BgResponse<T>> {
  return (await onMessage(msg, sender)) as BgResponse<T>;
}

const entry: LoginEntry = { uuid: 'u1', name: 'Bank', login: 'alice', password: 'secret' };

describe('background request handling', () => {
  beforeAll(async () => {
    vi.stubGlobal('browser', fakeBrowser());
    await import('@background/index');
    await send({ type: 'ASSOCIATE' }, popup);
  });

  beforeEach(() => {
    server.received.length = 0;
    server.logins = [{ uuid: 'u1', name: 'Bank', login: 'alice', password: 'secret' }];
    sendToTab.mockReset().mockResolvedValue(false);
    tabUrl = `${BANK}/login`;
    frames = [
      { frameId: 0, parentFrameId: -1, url: `${BANK}/login` },
      { frameId: 3, parentFrameId: 0, url: `${ADS}/banner` },
      { frameId: 4, parentFrameId: 0, url: `${BANK}/embedded-login` },
      { frameId: 5, parentFrameId: 3, url: `${BANK}/nested` },
    ];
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

  it('fills only frames of the site shown in the popup, one at a time', async () => {
    const fill: BgRequest = { type: 'FILL_IN_TAB', tabId: TAB, expectedOrigin: BANK, entry };
    expect(await send(fill, popup)).toEqual({ ok: true, data: false });
    expect(sendToTab.mock.calls.map((c) => c[2])).toEqual([
      { frameId: 0 },
      { frameId: 4 },
      { frameId: 5 },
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

  it('saves a captured login where it was captured and hides it from other sites', async () => {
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

  it('takes the passkey origin from the browser and refuses third-party frames', async () => {
    server.replies['passkeys-get'] = { response: { id: 'cred' } };
    const msg: BgRequest = { type: 'PASSKEYS_GET', publicKey: {}, userActivated: true };
    const spoofed = { ...msg, origin: ADS } as BgRequest;
    expect((await send(spoofed, page(`${BANK}/login`))).ok).toBe(true);
    expect(server.received.at(-1)).toMatchObject({ action: 'passkeys-get', origin: BANK });

    expect((await send(msg, page(`${BANK}/embedded-login`, 4))).ok).toBe(true);
    server.received.length = 0;
    expect((await send(msg, page(`${ADS}/banner`, 3))).ok).toBe(false);
    expect((await send(msg, page(`${BANK}/nested`, 5))).ok).toBe(false);
    expect(server.received).toHaveLength(0);
  });
});
