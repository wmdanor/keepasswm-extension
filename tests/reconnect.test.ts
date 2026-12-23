import { expect, it, vi } from 'vitest';
import { KeePassNativeClient } from '@protocol/native-client';
import type { AssociationRecord } from '@shared/types';
import { MockKeePassServer } from './mock-keepassxc';

it('reconnects once when several requests lose the connection together', async () => {
  const server = new MockKeePassServer();
  const persisted: Record<string, AssociationRecord> = {};
  const connectNative = vi.fn(() => server.createPort());
  const client = new KeePassNativeClient({
    connectNative,
    loadAssociations: async () => ({ ...persisted }),
    saveAssociation: async (rec) => {
      persisted[rec.hash] = rec;
    },
    getNativeHostName: () => 'test.host',
    healthCheckIntervalMs: 0,
  });
  await client.associate();
  connectNative.mockClear();

  server.silent.add('get-totp');
  const requests = ['u1', 'u2', 'u3'].map((uuid) => client.getTotp(uuid));
  await vi.waitFor(() => expect(server.received.at(-1)?.action).toBe('get-totp'));

  server.silent.clear();
  server.simulateCrash();
  expect(await Promise.all(requests)).toEqual(['123456', '123456', '123456']);
  expect(connectNative).toHaveBeenCalledTimes(1);
  client.dispose();
});

it('opens a new connection when the current one stops answering', async () => {
  const oldApp = new MockKeePassServer();
  const newApp = new MockKeePassServer();
  newApp.storedKeys = oldApp.storedKeys;
  let app = oldApp;
  const persisted: Record<string, AssociationRecord> = {};
  const connectNative = vi.fn(() => app.createPort());
  const client = new KeePassNativeClient({
    connectNative,
    loadAssociations: async () => ({ ...persisted }),
    saveAssociation: async (rec) => {
      persisted[rec.hash] = rec;
    },
    getNativeHostName: () => 'test.host',
    healthCheckIntervalMs: 0,
  });
  await client.associate();
  connectNative.mockClear();

  vi.useFakeTimers();
  try {
    // KeePassWM restarted, but the proxy of the old one is still open
    oldApp.silent.add('get-databasehash');
    app = newApp;
    const woken = client.wake();
    await vi.advanceTimersByTimeAsync(9_000);
    expect((await woken).phase).toBe('ready');
    expect(connectNative).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    client.dispose();
  }
});

it('does not retry in a loop when KeePassWM never answers', async () => {
  const server = new MockKeePassServer();
  server.silent.add('get-databasehash');
  const connectNative = vi.fn(() => server.createPort());
  const client = new KeePassNativeClient({
    connectNative,
    loadAssociations: async () => ({}),
    saveAssociation: async () => {},
    getNativeHostName: () => 'test.host',
    healthCheckIntervalMs: 0,
  });

  vi.useFakeTimers();
  try {
    const woken = client.wake();
    await vi.advanceTimersByTimeAsync(8_500);
    expect(await woken).toMatchObject({
      phase: 'disconnected',
      lastError: 'Timed out waiting for KeePassWM (get-databasehash).',
    });
    expect(connectNative).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    client.dispose();
  }
});
