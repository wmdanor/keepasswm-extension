import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  type BgRequest,
  type BroadcastEvent,
  type ConnectionPhase,
  type ConnectionStatus,
  type LoginEntry,
} from '@shared/types';
import { PopupApp } from '../src/ui/popup/PopupApp';

const PAGE = 'https://github.com/login';
const LOGINS: LoginEntry[] = [
  { uuid: 'u1', name: 'GitHub', login: 'alice', password: 'a' },
  { uuid: 'u2', name: 'GitHub work', login: 'bob', password: 'b' },
];

const listeners = new Set<(msg: unknown) => void>();
const getLogins = vi.fn(async (_url: string): Promise<LoginEntry[]> => LOGINS);
let phase: ConnectionPhase;
let root: HTMLElement;

function status(next: ConnectionPhase): ConnectionStatus {
  return {
    phase: next,
    keepassxcVersion: null,
    databaseHash: null,
    associationId: null,
    nativeHost: 'host',
    lastError: null,
    lastErrorCode: null,
    lastConnectedAt: null,
    reconnectAttempt: 0,
    latencyMs: null,
  };
}

async function reply(req: BgRequest): Promise<unknown> {
  switch (req.type) {
    case 'GET_STATUS':
      return { ok: true, data: status(phase) };
    case 'GET_SETTINGS':
      return { ok: true, data: DEFAULT_SETTINGS };
    case 'GET_LOGINS':
      return getLogins(req.url).then(
        (data) => ({ ok: true, data }),
        (err: Error) => ({ ok: false, error: err.message }),
      );
    default:
      return { ok: true, data: [] };
  }
}

function announce(next: ConnectionPhase): void {
  const event: BroadcastEvent = { type: 'STATUS_CHANGED', status: status(next) };
  for (const cb of [...listeners]) cb(event);
}

const cards = () => root.querySelectorAll('.entry-card').length;

describe('popup suggestions', () => {
  beforeEach(() => {
    phase = 'ready';
    getLogins.mockReset().mockResolvedValue(LOGINS);
    vi.stubGlobal('browser', {
      runtime: {
        sendMessage: reply,
        onMessage: {
          addListener: (cb: (msg: unknown) => void) => listeners.add(cb),
          removeListener: (cb: (msg: unknown) => void) => listeners.delete(cb),
        },
      },
      tabs: { query: async () => [{ id: 7, url: PAGE }] },
    });
    root = document.body.appendChild(document.createElement('div'));
    render(<PopupApp />, root);
  });

  afterEach(() => {
    render(null, root);
    root.remove();
    vi.unstubAllGlobals();
  });

  it.each(['disconnected', 'locked'] as const)('come back after the vault was %s', async (gone) => {
    await vi.waitFor(() => expect(cards()).toBe(2));

    announce(gone);
    await vi.waitFor(() => expect(cards()).toBe(0));

    announce('connecting');
    await vi.waitFor(() => expect(root.textContent).toContain('Loading matching logins'));
    expect(root.textContent).not.toContain('No Matching Logins');

    announce('ready');
    await vi.waitFor(() => expect(cards()).toBe(2));
    expect(getLogins).toHaveBeenLastCalledWith(PAGE);
  });

  it('ignores an answer that arrives after the vault was locked', async () => {
    await vi.waitFor(() => expect(cards()).toBe(2));
    let answer!: (entries: LoginEntry[]) => void;
    getLogins.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    announce('ready');
    await vi.waitFor(() => expect(getLogins).toHaveBeenCalledTimes(2));

    announce('locked');
    answer(LOGINS);
    await vi.waitFor(() => expect(root.textContent).toContain('is Locked'));
    expect(root.textContent).not.toContain('(2)');
  });

  it('says that loading failed instead of that nothing matched', async () => {
    await vi.waitFor(() => expect(cards()).toBe(2));
    getLogins.mockRejectedValueOnce(new Error('not responding'));
    announce('ready');
    await vi.waitFor(() => expect(root.textContent).toContain('not responding'));
    expect(root.textContent).not.toContain('No Matching Logins');

    const retry = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Retry');
    retry!.click();
    await vi.waitFor(() => expect(cards()).toBe(2));
  });
});

describe('PopupApp views, states, and interactions', () => {
  const TEST_PAGE = 'https://portal.example.test/signin';
  const TEST_LOGINS: LoginEntry[] = [
    { uuid: 'e1', name: 'Portal Main', login: 'alice@example.test', password: 'synthetic-password-alpha' },
    { uuid: 'e2', name: 'Portal Admin', login: 'admin@example.test', password: 'synthetic-password-beta' },
  ];
  const TEST_VAULT = [
    { uuid: 'v1', title: 'Zeta Cloud', url: 'https://zeta.example.test', login: 'z@example.test', group: 'Cloud' },
    { uuid: 'v2', title: 'Alpha Bank', url: 'https://bank.example.test', login: 'alice@example.test', group: 'Finance' },
    { uuid: 'v3', title: 'My Alpha Notes', url: 'https://notes.example.test', login: 'note@example.test', group: 'Personal' },
  ];

  let sent: BgRequest[];
  let activePhase: ConnectionPhase;
  let lastError: string | null;
  let settingsTheme: 'system' | 'light' | 'dark';
  let fillResult: boolean;
  let vaultFailure: string | null;
  let wakePhase: ConnectionPhase | null;
  let popupRoot: HTMLElement;
  let popupListeners: Set<(msg: unknown) => void>;
  let openOptionsPage: ReturnType<typeof vi.fn>;
  let writeText: ReturnType<typeof vi.fn>;
  let closeSpy: ReturnType<typeof vi.spyOn>;

  function makePopupStatus(next: ConnectionPhase, err: string | null = null): ConnectionStatus {
    return {
      phase: next,
      keepassxcVersion: '2.8.0-wm',
      databaseHash: 'db-hash',
      associationId: 'pair-1',
      nativeHost: 'io.github.wmdanor.keepasswm',
      lastError: err,
      lastErrorCode: null,
      lastConnectedAt: 1700000000000,
      reconnectAttempt: 0,
      latencyMs: 9,
    };
  }

  function broadcast(ev: BroadcastEvent): void {
    for (const cb of [...popupListeners]) cb(ev);
  }

  function button(label: string): HTMLButtonElement {
    const found = [...popupRoot.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
    if (!found) throw new Error(`Button not found: ${label}`);
    return found;
  }

  function tabButton(prefix: string): HTMLButtonElement {
    const found = [...popupRoot.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.trim().startsWith(prefix),
    );
    if (!found) throw new Error(`Tab not found: ${prefix}`);
    return found;
  }

  function mountPopup(): void {
    render(<PopupApp />, popupRoot);
  }

  beforeEach(() => {
    document.documentElement.removeAttribute('data-theme');
    sent = [];
    activePhase = 'ready';
    lastError = null;
    settingsTheme = 'light';
    fillResult = true;
    vaultFailure = null;
    wakePhase = null;
    popupListeners = new Set();
    openOptionsPage = vi.fn(async () => {});
    writeText = vi.fn(async () => {});
    closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText },
    });

    vi.stubGlobal('browser', {
      runtime: {
        openOptionsPage,
        sendMessage: async (req: BgRequest) => {
          sent.push(req);
          switch (req.type) {
            case 'GET_STATUS':
              return { ok: true, data: makePopupStatus(activePhase, lastError) };
            case 'GET_SETTINGS':
              return { ok: true, data: { ...DEFAULT_SETTINGS, theme: settingsTheme } };
            case 'GET_LOGINS':
              return { ok: true, data: TEST_LOGINS };
            case 'GET_ALL_ENTRIES':
              return vaultFailure
                ? { ok: false, error: vaultFailure }
                : { ok: true, data: TEST_VAULT };
            case 'GET_TOTP':
              return { ok: true, data: '314159' };
            case 'FILL_IN_TAB':
              return { ok: true, data: fillResult };
            case 'WAKE':
              activePhase = wakePhase ?? activePhase;
              return { ok: true, data: makePopupStatus(activePhase, lastError) };
            case 'ASSOCIATE':
              activePhase = 'ready';
              return { ok: true, data: makePopupStatus('ready') };
            case 'LOCK_DATABASE':
              activePhase = 'locked';
              return { ok: true, data: makePopupStatus('locked') };
            case 'SECRET_COPIED':
              return { ok: true, data: true };
            default:
              return { ok: true, data: null };
          }
        },
        onMessage: {
          addListener: (cb: (msg: unknown) => void) => popupListeners.add(cb),
          removeListener: (cb: (msg: unknown) => void) => popupListeners.delete(cb),
        },
      },
      tabs: {
        query: async () => [{ id: 11, url: TEST_PAGE }],
        create: vi.fn(async () => ({})),
      },
    });

    popupRoot = document.body.appendChild(document.createElement('div'));
  });

  afterEach(() => {
    render(null, popupRoot);
    popupRoot.remove();
    document.documentElement.removeAttribute('data-theme');
    closeSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it('applies theme on mount and updates live on SETTINGS_CHANGED, plus toggles the diagnostics drawer', async () => {
    settingsTheme = 'dark';
    mountPopup();

    await vi.waitFor(() =>
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark'),
    );
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.entry-card')).toHaveLength(2));

    broadcast({ type: 'SETTINGS_CHANGED', settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
    await vi.waitFor(() =>
      expect(document.documentElement.getAttribute('data-theme')).toBe('light'),
    );

    // Toggle diagnostics drawer via status pill
    expect(popupRoot.querySelector('.diag-drawer')).toBeNull();
    popupRoot.querySelector<HTMLButtonElement>('.status-pill')!.click();
    await vi.waitFor(() => expect(popupRoot.querySelector('.diag-drawer')).not.toBeNull());
    expect(popupRoot.querySelector('.diag-drawer')!.textContent).toContain('io.github.wmdanor.keepasswm');
    expect(popupRoot.querySelector('.diag-drawer')!.textContent).toContain('2.8.0-wm');
    expect(popupRoot.querySelector('.diag-drawer')!.textContent).toContain('pair-1');
    popupRoot.querySelector<HTMLButtonElement>('.status-pill')!.click();
    await vi.waitFor(() => expect(popupRoot.querySelector('.diag-drawer')).toBeNull());
  });

  it('renders locked, unassociated, and disconnected/error states and wires Unlock, Connect, Lock, and Setup actions', async () => {
    // 1. Locked -> Unlock
    activePhase = 'locked';
    wakePhase = 'ready';
    mountPopup();
    await vi.waitFor(() => expect(popupRoot.textContent).toContain('KeePassWM is Locked'));
    expect(popupRoot.querySelector('.status-pill')?.textContent).toContain('Locked');

    button('Unlock KeePassWM').click();
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.entry-card')).toHaveLength(2));
    expect(sent).toContainEqual({ type: 'WAKE', triggerUnlock: true });

    // Lock from topbar
    popupRoot.querySelector<HTMLButtonElement>('button[title="Lock KeePassWM database"]')!.click();
    await vi.waitFor(() => expect(popupRoot.textContent).toContain('KeePassWM is Locked'));
    expect(sent).toContainEqual({ type: 'LOCK_DATABASE' });
    expect(popupRoot.querySelector('.toast')?.textContent).toBe('Database locked');

    // 2. Unassociated -> Connect Database
    render(null, popupRoot);
    activePhase = 'unassociated';
    mountPopup();
    await vi.waitFor(() => expect(popupRoot.textContent).toContain('Pair with KeePassWM'));
    button('Connect Database').click();
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.entry-card')).toHaveLength(2));
    expect(sent).toContainEqual({ type: 'ASSOCIATE' });

    // 3. Error / Disconnected -> auto-wakes once on open, still shows error & Setup button
    render(null, popupRoot);
    sent = [];
    activePhase = 'error';
    wakePhase = 'error';
    lastError = 'Native host exited unexpectedly';
    mountPopup();
    await vi.waitFor(() => expect(popupRoot.textContent).toContain('KeePassWM Not Reachable'));
    expect(popupRoot.textContent).toContain('Native host exited unexpectedly');
    expect(sent).toContainEqual({ type: 'WAKE', triggerUnlock: false });

    button('Setup').click();
    expect(openOptionsPage).toHaveBeenCalledTimes(1);
  });

  it('filters suggestions with Escape/Clear, fills via Enter or button, and enforces SECRET_COPIED clipboard hygiene', async () => {
    mountPopup();
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.entry-card')).toHaveLength(2));

    const search = popupRoot.querySelector<HTMLInputElement>('.search-input')!;
    search.value = 'admin';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.entry-card')).toHaveLength(1));
    expect(popupRoot.textContent).toContain('Portal Admin');

    // Escape clears active query
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.entry-card')).toHaveLength(2));

    // Copy User does NOT trigger SECRET_COPIED; Copy Pass and 2FA DO
    const firstCard = popupRoot.querySelector('.entry-card')!;
    const cardBtn = (label: string) =>
      [...firstCard.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;

    cardBtn('Copy User').click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('alice@example.test'));
    expect(sent.filter((r) => r.type === 'SECRET_COPIED')).toHaveLength(0);

    cardBtn('Copy Pass').click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('synthetic-password-alpha'));
    expect(sent).toContainEqual({ type: 'SECRET_COPIED', value: 'synthetic-password-alpha' });

    cardBtn('2FA').click();
    await vi.waitFor(() => expect(popupRoot.querySelector('.totp-code')?.textContent).toBe('314 159'));
    expect(writeText).toHaveBeenCalledWith('314159');
    expect(sent).toContainEqual({ type: 'SECRET_COPIED', value: '314159' });

    // Fill failure shows toast and keeps popup open
    fillResult = false;
    search.value = 'admin';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.entry-card')).toHaveLength(1));
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() =>
      expect(popupRoot.querySelector('.toast')?.textContent).toBe('No matching field found on this page'),
    );
    expect(closeSpy).not.toHaveBeenCalled();

    // Fill success sends expectedOrigin and closes popup
    fillResult = true;
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(closeSpy).toHaveBeenCalledTimes(1));
    expect(sent).toContainEqual({
      type: 'FILL_IN_TAB',
      tabId: 11,
      expectedOrigin: 'https://portal.example.test',
      entry: TEST_LOGINS[1],
      mode: 'credentials',
    });
  });

  it('opens ItemDetailView from Details button and clears it immediately if the vault locks', async () => {
    mountPopup();
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.entry-card')).toHaveLength(2));

    const detailsBtn = [...popupRoot.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Details'),
    )!;
    detailsBtn.click();
    await vi.waitFor(() => expect(popupRoot.querySelector('.detail-title')?.textContent).toBe('Portal Main'));
    expect(popupRoot.querySelector('.search-input')).toBeNull();

    // Locking clears ItemDetailView so no secrets remain visible
    broadcast({ type: 'STATUS_CHANGED', status: makePopupStatus('locked') });
    await vi.waitFor(() => expect(popupRoot.textContent).toContain('KeePassWM is Locked'));
    expect(popupRoot.querySelector('.detail-title')).toBeNull();
  });

  it('loads, sorts, filters, and handles errors on the Vault tab, and opens top match with Enter', async () => {
    vaultFailure = 'Vault access disabled in KeePassWM';
    mountPopup();
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.entry-card')).toHaveLength(2));

    tabButton('Vault').click();
    await vi.waitFor(() => expect(popupRoot.textContent).toContain('Vault Browse Disabled'));
    expect(popupRoot.textContent).toContain('Vault access disabled in KeePassWM');

    // Retry succeeds and sorts alphabetically
    vaultFailure = null;
    button('Retry').click();
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.vault-row')).toHaveLength(3));
    const titles = [...popupRoot.querySelectorAll('.vault-row .entry-title')].map((el) => el.textContent);
    expect(titles).toEqual(['Alpha Bank', 'My Alpha Notes', 'Zeta Cloud']);

    // Search prioritizes title prefix matches, and Enter inspects the first result
    const search = popupRoot.querySelector<HTMLInputElement>('.search-input')!;
    search.value = 'alpha';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.vault-row')).toHaveLength(2));
    expect(popupRoot.querySelector('.vault-row .entry-title')?.textContent).toBe('Alpha Bank');

    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(popupRoot.querySelector('.detail-title')?.textContent).toBe('Alpha Bank'));
  });

  it('generates passwords and passphrases in the Generator tab and copies with SECRET_COPIED', async () => {
    mountPopup();
    await vi.waitFor(() => expect(popupRoot.querySelectorAll('.entry-card')).toHaveLength(2));

    tabButton('Generator').click();
    await vi.waitFor(() => expect(popupRoot.textContent).toContain('Copy Password'));

    const pwDisplay = () =>
      popupRoot.querySelector<HTMLElement>('.main-scroll .card .mono')!.textContent ?? '';
    const firstPw = pwDisplay();
    expect(firstPw).toHaveLength(DEFAULT_SETTINGS.defaultPasswordLength);

    button('Regenerate').click();
    await vi.waitFor(() => expect(pwDisplay()).not.toBe(firstPw));

    // Switch to Passphrase mode (5 words + 2-digit suffix joined by '-')
    button('Passphrase').click();
    await vi.waitFor(() => expect(popupRoot.textContent).toContain('Words'));
    const phrase = pwDisplay();
    expect(phrase).toMatch(/^[A-Z][a-z]+(?:-[a-z]+){4}-\d{2}$/);

    button('Copy Password').click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(phrase));
    expect(sent).toContainEqual({ type: 'SECRET_COPIED', value: phrase });
  });
});

