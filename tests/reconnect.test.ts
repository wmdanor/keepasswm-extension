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
