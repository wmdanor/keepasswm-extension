import { describe, expect, it } from 'vitest';
import {
  decryptPayload,
  encryptPayload,
  fromBase64,
  generateKeyPair,
  incrementNonceB64,
} from '@protocol/crypto';
import { KeePassErrorCode } from '@protocol/errors';
import { KeePassNativeClient, type NativePortLike } from '@protocol/native-client';
import type { AssociationRecord } from '@shared/types';

class MockKeePassServer {
  readonly serverKeys = generateKeyPair();
  locked = false;
  dbHash = 'deadbeefhash';
  storedKeys = new Map<string, string>();
  logins: Array<Record<string, unknown>> = [
    { uuid: '11111111-1111-1111-1111-111111111111', name: 'GitHub', login: 'alice', password: 'pw!' },
  ];

  private msgListeners: Array<(msg: unknown) => void> = [];
  private discListeners: Array<(port: NativePortLike) => void> = [];
  private clientPubKey: Uint8Array | null = null;
  lastPort: NativePortLike | null = null;

  createPort(): NativePortLike {
    this.msgListeners = [];
    this.discListeners = [];

    const port: NativePortLike = {
      postMessage: (raw: unknown) => {
        queueMicrotask(() => this.handleIncoming(raw as Record<string, unknown>));
      },
      disconnect: () => {},
      onMessage: {
        addListener: (cb) => this.msgListeners.push(cb),
        removeListener: (cb) => {
          this.msgListeners = this.msgListeners.filter((x) => x !== cb);
        },
      },
      onDisconnect: {
        addListener: (cb) => this.discListeners.push(cb),
        removeListener: (cb) => {
          this.discListeners = this.discListeners.filter((x) => x !== cb);
        },
      },
    };
    this.lastPort = port;
    return port;
  }

  emitPush(msg: Record<string, unknown>): void {
    for (const cb of [...this.msgListeners]) cb(msg);
  }

  simulateCrash(): void {
    const port = this.lastPort;
    if (!port) return;
    port.error = { message: 'Native host crashed' };
    for (const cb of [...this.discListeners]) cb(port);
  }

  private replyEncrypted(action: string, reqNonceB64: string, body: Record<string, unknown>): void {
    const respNonceB64 = incrementNonceB64(reqNonceB64);
    const encrypted = encryptPayload(
      body,
      fromBase64(respNonceB64),
      this.clientPubKey!,
      this.serverKeys.secretKey,
    );
    this.emitPush({ action, message: encrypted, nonce: respNonceB64 });
  }

  private handleIncoming(msg: Record<string, unknown>): void {
    const action = String(msg.action ?? '');
    const nonce = String(msg.nonce ?? '');

    if (action === 'change-public-keys') {
      this.clientPubKey = fromBase64(String(msg.publicKey));
      this.emitPush({
        action,
        publicKey: this.serverKeys.publicKeyB64,
        nonce: incrementNonceB64(nonce),
        version: '2.8.0-modern-gui',
        success: 'true',
      });
      return;
    }

    const decoded = decryptPayload<Record<string, unknown>>(
      String(msg.message),
      nonce,
      this.clientPubKey!,
      this.serverKeys.secretKey,
    );

    if (this.locked && action !== 'associate') {
      this.emitPush({
        action,
        errorCode: KeePassErrorCode.DATABASE_NOT_OPENED,
        error: 'Database not opened',
      });
      return;
    }

    if (action === 'get-databasehash') {
      this.replyEncrypted(action, nonce, { hash: this.dbHash, success: 'true' });
      return;
    }

    if (action === 'associate') {
      const id = 'firefox-modern-1';
      this.storedKeys.set(id, String(decoded.idKey));
      this.replyEncrypted(action, nonce, { id, hash: this.dbHash, success: 'true' });
      return;
    }

    if (action === 'test-associate') {
      const id = String(decoded.id);
      const key = String(decoded.key);
      if (this.storedKeys.get(id) === key) {
        this.replyEncrypted(action, nonce, { id, hash: this.dbHash, success: 'true' });
      } else {
        this.emitPush({
          action,
          errorCode: KeePassErrorCode.ASSOCIATION_FAILED,
          error: 'Association failed',
        });
      }
      return;
    }

    if (action === 'get-logins') {
      if (this.logins.length === 0) {
        this.emitPush({
          action,
          errorCode: KeePassErrorCode.NO_LOGINS_FOUND,
          error: 'No logins found',
        });
      } else {
        this.replyEncrypted(action, nonce, {
          count: this.logins.length,
          entries: this.logins,
          hash: this.dbHash,
        });
      }
      return;
    }

    if (action === 'get-totp') {
      this.replyEncrypted(action, nonce, { totp: '123456' });
      return;
    }

    if (action === 'get-database-entries') {
      this.replyEncrypted(action, nonce, {
        entries: [
          {
            uuid: '11111111-1111-1111-1111-111111111111',
            title: 'GitHub',
            url: 'https://github.com',
          },
        ],
      });
      return;
    }
  }
}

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
      getNativeHostName: () => 'org.keepassxc.keepassxc_modern',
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
      getNativeHostName: () => 'org.keepassxc.keepassxc_modern',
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
