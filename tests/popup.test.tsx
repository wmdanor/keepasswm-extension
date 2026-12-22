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
