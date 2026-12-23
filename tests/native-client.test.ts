import { describe, expect, it, vi } from 'vitest';
import { KeePassNativeClient } from '@protocol/native-client';
import type { AssociationRecord } from '@shared/types';
import { MockKeePassServer } from './mock-keepassxc';

describe('KeePassNativeClient self-healing lifecycle', () => {
  it('handshakes, pairs, fetches logins/TOTP, and recovers from unexpected port disconnect', async () => {
    const server = new MockKeePassServer();
    const persisted: Record<string, AssociationRecord> = {};

    const client = new KeePassNativeClient({
      connectNative: () => server.createPort(),
      loadAssociations: async () => ({ ...persisted }),
      saveAssociation: async (rec) => {
        persisted[rec.hash] = rec;
      },
      getNativeHostName: () => 'io.github.wmdanor.keepasswm',
      healthCheckIntervalMs: 0,
    });

    // Initial wake -> unassociated
    const initial = await client.wake();
    expect(initial.phase).toBe('unassociated');
    expect(initial.keepassxcVersion).toBe('2.8.0-modern-gui');

    // Associate -> ready
    const paired = await client.associate();
    expect(paired.phase).toBe('ready');
    expect(paired.associationId).toBe('firefox-modern-1');

    // Fetch logins & TOTP
    const logins = await client.getLogins('https://github.com/login');
    expect(logins).toHaveLength(1);
    expect(logins[0]?.login).toBe('alice');

    const totp = await client.getTotp('11111111-1111-1111-1111-111111111111');
    expect(totp).toBe('123456');

    const vault = await client.getAllEntries();
    expect(vault).toHaveLength(1);
    expect(vault[0]).toMatchObject({
      uuid: '11111111-1111-1111-1111-111111111111',
      title: 'GitHub',
      url: 'https://github.com',
    });

    // Simulate native proxy crash -> disconnected
    server.simulateCrash();
    expect(client.getStatus().phase).toBe('disconnected');

    // Auto-wake via getLogins recovers seamlessly using persisted association!
    const recoveredLogins = await client.getLogins('https://github.com/login');
    expect(client.getStatus().phase).toBe('ready');
    expect(recoveredLogins).toHaveLength(1);

    client.dispose();
  });

  it('transitions on database-locked and auto-recovers on database-unlocked push events', async () => {
    const server = new MockKeePassServer();
    const persisted: Record<string, AssociationRecord> = {};

    const client = new KeePassNativeClient({
      connectNative: () => server.createPort(),
      loadAssociations: async () => ({ ...persisted }),
      saveAssociation: async (rec) => {
        persisted[rec.hash] = rec;
      },
      getNativeHostName: () => 'io.github.wmdanor.keepasswm',
      healthCheckIntervalMs: 0,
    });

    await client.associate();
    expect(client.getStatus().phase).toBe('ready');

    // KeePassXC locks
    server.locked = true;
    server.emitPush({ action: 'database-locked' });
    expect(client.getStatus().phase).toBe('locked');

    // KeePassXC unlocks externally
    server.locked = false;
    server.emitPush({ action: 'database-unlocked' });
    await new Promise((r) => setTimeout(r, 20));
    expect(client.getStatus().phase).toBe('ready');

    // Empty logins returns [] instead of throwing
    server.logins = [];
    const empty = await client.getLogins('https://unknown.example');
    expect(empty).toEqual([]);

    client.dispose();
  });
});

describe('KeePassNativeClient reply validation', () => {
  async function connect() {
    const server = new MockKeePassServer();
    const client = new KeePassNativeClient({
      connectNative: () => server.createPort(),
      loadAssociations: async () => ({}),
      saveAssociation: async () => {},
      getNativeHostName: () => 'io.github.wmdanor.keepasswm',
      healthCheckIntervalMs: 0,
    });
    await client.associate();
    return { server, client };
  }
  const tick = () => new Promise((r) => setTimeout(r, 5));

  it('does not hand a reply meant for one request to another', async () => {
    const { server, client } = await connect();
    server.silent.add('get-logins');
    let settled = false;
    const lookup = client.getLogins('https://evil.example').catch((err: Error) => err);
    void lookup.then(() => (settled = true));
    await tick();

    const otherRequestNonce = btoa('x'.repeat(24));
    server.replyEncrypted('get-logins', otherRequestNonce, {
      entries: [{ uuid: 'u', name: 'Bank', login: 'alice', password: 'secret' }],
    });
    await tick();
    expect(settled).toBe(false);

    client.dispose();
    expect(await lookup).toBeInstanceOf(Error);
  });

  it('reports a login KeePassXC refused to save', async () => {
    const { server, client } = await connect();
    const login = { url: 'https://example.com/', login: 'alice', password: 'pw' };
    server.replies['set-login'] = { error: 'error' };
    await expect(client.setLogin(login)).rejects.toThrow('did not save');
    server.replies['set-login'] = { error: 'success' };
    await expect(client.setLogin(login)).resolves.toBeUndefined();
    client.dispose();
  });

  it('treats a passkey error inside a reply as a failure', async () => {
    const { server, client } = await connect();
    server.replies['passkeys-get'] = { response: { errorCode: 22 } };
    await expect(client.passkeysGet({}, 'https://example.com', true)).rejects.toMatchObject({
      code: 22,
    });
    client.dispose();
  });

  it('asks once when a page looks up the same logins twice', async () => {
    const { server, client } = await connect();
    const [first, second] = await Promise.all([
      client.getLogins('https://github.com/login'),
      client.getLogins('https://github.com/login'),
    ]);
    expect(first).toHaveLength(1);
    expect(second).toEqual(first);
    expect(server.received.filter((m) => m.action === 'get-logins')).toHaveLength(1);

    await client.getLogins('https://github.com/login');
    expect(server.received.filter((m) => m.action === 'get-logins')).toHaveLength(2);
    client.dispose();
  });

  it('waits for an open access prompt before it sends the next request', async () => {
    const { server, client } = await connect();
    vi.useFakeTimers();
    try {
      server.silent.add('get-logins');
      const lookup = client.getLogins('https://github.com/login');
      const totp = client.getTotp('11111111-1111-1111-1111-111111111111');
      await vi.advanceTimersByTimeAsync(30_000); // the user takes their time
      expect(client.getStatus().phase).toBe('ready');
      expect(server.received.map((m) => m.action)).not.toContain('get-totp');

      server.answerSilent('get-logins', { entries: server.logins });
      await vi.advanceTimersByTimeAsync(10);
      expect(await lookup).toHaveLength(1);
      expect(await totp).toBe('123456');
    } finally {
      vi.useRealTimers();
      client.dispose();
    }
  });

  it('keeps sending requests after one fails', async () => {
    const { server, client } = await connect();
    server.replies['set-login'] = { error: 'error' };
    const login = { url: 'https://example.com/', login: 'alice', password: 'pw' };
    const save = client.setLogin(login).catch((err: Error) => err);
    const lookup = client.getLogins('https://github.com/login');
    expect(await save).toBeInstanceOf(Error);
    expect(await lookup).toHaveLength(1);
    client.dispose();
  });

  it('looks up logins again after a dropped connection, but not after an unanswered prompt', async () => {
    const server = new MockKeePassServer();
    const persisted: Record<string, AssociationRecord> = {};
    const client = new KeePassNativeClient({
      connectNative: () => server.createPort(),
      loadAssociations: async () => ({ ...persisted }),
      saveAssociation: async (rec) => {
        persisted[rec.hash] = rec;
      },
      getNativeHostName: () => 'io.github.wmdanor.keepasswm',
      healthCheckIntervalMs: 0,
    });
    await client.associate();
    const lookups = () => server.received.filter((m) => m.action === 'get-logins').length;

    server.silent.add('get-logins');
    const dropped = client.getLogins('https://github.com/login');
    await vi.waitFor(() => expect(lookups()).toBe(1));
    server.silent.clear();
    server.simulateCrash();
    expect(await dropped).toHaveLength(1);
    expect(lookups()).toBe(2);

    vi.useFakeTimers();
    try {
      server.silent.add('get-logins');
      const unanswered = client.getLogins('https://github.com/login').catch((err: Error) => err);
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await unanswered).toBeInstanceOf(Error);
      expect(lookups()).toBe(3);
    } finally {
      vi.useRealTimers();
      client.dispose();
    }
  });

  it('reports why the port closed in browsers that do not set port.error', async () => {
    const server = new MockKeePassServer();
    const client = new KeePassNativeClient({
      connectNative: () => {
        const port = server.createPort();
        const { addListener } = port.onDisconnect;
        // Chromium reports a missing host this way: a port that closes, not an exception
        port.onDisconnect.addListener = (cb) => {
          addListener(cb);
          queueMicrotask(() => cb(port));
        };
        return port;
      },
      getDisconnectError: () => 'Specified native messaging host not found.',
      loadAssociations: async () => ({}),
      saveAssociation: async () => {},
      getNativeHostName: () => 'io.github.wmdanor.keepasswm',
      healthCheckIntervalMs: 0,
    });
    const status = await client.wake();
    client.dispose();
    expect(status.lastError).toContain('Specified native messaging host not found.');
  });
});
