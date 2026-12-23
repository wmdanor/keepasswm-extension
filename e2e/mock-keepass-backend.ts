import { randomUUID } from 'node:crypto';
import net from 'node:net';
import {
  decryptPayload,
  encryptPayload,
  fromBase64,
  generateKeyPair,
  incrementNonceB64,
} from '@protocol/crypto';
import { KeePassErrorCode } from '@protocol/errors';

export interface MockEntry {
  uuid: string;
  name: string;
  url: string;
  login: string;
  password: string;
  group?: string;
  totp?: string;
  stringFields?: Array<Record<string, string>>;
}

export interface ReceivedRequest {
  action: string;
  payload: Record<string, unknown>;
  envelope: Record<string, unknown>;
}

interface ClientConn {
  socket: net.Socket;
  buffer: Buffer;
  clientPubKey: Uint8Array | null;
}

function encodeNativeFrame(msg: Record<string, unknown>): Buffer {
  const json = Buffer.from(JSON.stringify(msg), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length, 0);
  return Buffer.concat([header, json]);
}

function originOf(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

/**
 * In-process mock KeePassWM backend listening on a local Unix socket.
 * Speaks the real KeePassXC browser protocol (4-byte LE native messaging frames + NaCl box encryption).
 */
export class MockKeePassBackend {
  readonly serverKeys = generateKeyPair();
  readonly dbHash = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4';
  readonly version = '2.8.0-wm-e2e';
  readonly storedKeys = new Map<string, string>();
  readonly received: ReceivedRequest[] = [];

  locked = false;
  autoUnlockOnTrigger = true;
  entries: MockEntry[] = [];

  private server: net.Server | null = null;
  private readonly connections = new Set<ClientConn>();
  private totalConnections = 0;
  private readonly actionWaiters: Array<{
    predicate: (req: ReceivedRequest) => boolean;
    resolve: (req: ReceivedRequest) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private readonly connectionWaiters: Array<{
    minCount: number;
    resolve: () => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  async listen(socketPath: string): Promise<void> {
    this.server = net.createServer((socket) => {
      const conn: ClientConn = { socket, buffer: Buffer.alloc(0), clientPubKey: null };
      this.connections.add(conn);
      this.totalConnections++;
      this.notifyConnectionWaiters();

      socket.on('data', (chunk: Buffer) => {
        conn.buffer = Buffer.concat([conn.buffer, chunk]);
        while (conn.buffer.length >= 4) {
          const msgLen = conn.buffer.readUInt32LE(0);
          if (conn.buffer.length < 4 + msgLen) break;
          const body = conn.buffer.subarray(4, 4 + msgLen).toString('utf8');
          conn.buffer = conn.buffer.subarray(4 + msgLen);
          try {
            const parsed = JSON.parse(body) as Record<string, unknown>;
            this.handleMessage(conn, parsed);
          } catch {
            // Ignore malformed test input
          }
        }
      });

      socket.on('close', () => {
        this.connections.delete(conn);
      });
      socket.on('error', () => {
        this.connections.delete(conn);
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(socketPath, () => resolve());
    });
  }

  async close(): Promise<void> {
    for (const conn of [...this.connections]) {
      conn.socket.destroy();
    }
    this.connections.clear();
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = null;
    }
  }

  get connectionCount(): number {
    return this.totalConnections;
  }

  get activeConnectionCount(): number {
    return this.connections.size;
  }

  clearReceived(): void {
    this.received.length = 0;
  }

  lock(): void {
    this.locked = true;
    this.broadcast({ action: 'database-locked' });
  }

  unlock(): void {
    this.locked = false;
    this.broadcast({ action: 'database-unlocked' });
  }

  /** Simulates `keepassxc-proxy` crashing / disconnecting abruptly. */
  dropConnections(): void {
    for (const conn of [...this.connections]) {
      conn.socket.destroy();
    }
    this.connections.clear();
  }

  waitForConnection(minCount = 1, timeoutMs = 10_000): Promise<void> {
    if (this.totalConnections >= minCount) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for native host connection #${minCount}`));
      }, timeoutMs);
      this.connectionWaiters.push({ minCount, resolve, timer });
    });
  }

  waitForAction(
    action: string,
    options?: { sinceIndex?: number; timeoutMs?: number },
  ): Promise<ReceivedRequest> {
    const sinceIndex = options?.sinceIndex ?? 0;
    const timeoutMs = options?.timeoutMs ?? 10_000;
    const existing = this.received.slice(sinceIndex).find((r) => r.action === action);
    if (existing) return Promise.resolve(existing);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for KeePassWM action "${action}"`));
      }, timeoutMs);
      this.actionWaiters.push({
        predicate: (req) => req.action === action,
        resolve,
        timer,
      });
    });
  }

  private notifyConnectionWaiters(): void {
    for (let i = this.connectionWaiters.length - 1; i >= 0; i--) {
      const waiter = this.connectionWaiters[i]!;
      if (this.totalConnections >= waiter.minCount) {
        clearTimeout(waiter.timer);
        this.connectionWaiters.splice(i, 1);
        waiter.resolve();
      }
    }
  }

  private recordRequest(req: ReceivedRequest): void {
    this.received.push(req);
    for (let i = this.actionWaiters.length - 1; i >= 0; i--) {
      const waiter = this.actionWaiters[i]!;
      if (waiter.predicate(req)) {
        clearTimeout(waiter.timer);
        this.actionWaiters.splice(i, 1);
        waiter.resolve(req);
      }
    }
  }

  private send(conn: ClientConn, msg: Record<string, unknown>): void {
    if (!conn.socket.destroyed) {
      conn.socket.write(encodeNativeFrame(msg));
    }
  }

  private broadcast(msg: Record<string, unknown>): void {
    const frame = encodeNativeFrame(msg);
    for (const conn of [...this.connections]) {
      if (!conn.socket.destroyed) {
        conn.socket.write(frame);
      }
    }
  }

  private replyEncrypted(
    conn: ClientConn,
    action: string,
    reqNonceB64: string,
    body: Record<string, unknown>,
  ): void {
    if (!conn.clientPubKey) return;
    const respNonceB64 = incrementNonceB64(reqNonceB64);
    const encrypted = encryptPayload(
      body,
      fromBase64(respNonceB64),
      conn.clientPubKey,
      this.serverKeys.secretKey,
    );
    this.send(conn, { action, message: encrypted, nonce: respNonceB64 });
  }

  private replyError(conn: ClientConn, action: string, errorCode: number, error: string): void {
    this.send(conn, { action, errorCode, error });
  }

  private handleMessage(conn: ClientConn, msg: Record<string, unknown>): void {
    const action = String(msg.action ?? '');
    const nonce = String(msg.nonce ?? '');

    if (action === 'change-public-keys') {
      conn.clientPubKey = fromBase64(String(msg.publicKey ?? ''));
      this.recordRequest({ action, payload: msg, envelope: msg });
      this.send(conn, {
        action,
        publicKey: this.serverKeys.publicKeyB64,
        nonce: incrementNonceB64(nonce),
        version: this.version,
        success: 'true',
      });
      return;
    }

    if (!conn.clientPubKey || typeof msg.message !== 'string') {
      this.replyError(conn, action, KeePassErrorCode.CANNOT_DECRYPT_MESSAGE, 'Cannot decrypt message');
      return;
    }

    let decoded: Record<string, unknown>;
    try {
      decoded = decryptPayload<Record<string, unknown>>(
        msg.message,
        nonce,
        conn.clientPubKey,
        this.serverKeys.secretKey,
      );
    } catch {
      this.replyError(conn, action, KeePassErrorCode.CANNOT_DECRYPT_MESSAGE, 'Cannot decrypt message');
      return;
    }

    this.recordRequest({ action, payload: decoded, envelope: msg });

    if (this.locked && msg.triggerUnlock === 'true' && this.autoUnlockOnTrigger) {
      this.locked = false;
    }

    if (this.locked && action !== 'associate') {
      this.replyError(conn, action, KeePassErrorCode.DATABASE_NOT_OPENED, 'Database not opened');
      return;
    }

    switch (action) {
      case 'get-databasehash':
        this.replyEncrypted(conn, action, nonce, { hash: this.dbHash, success: 'true' });
        return;

      case 'associate': {
        const id = `keepasswm-e2e-${this.storedKeys.size + 1}`;
        this.storedKeys.set(id, String(decoded.idKey ?? ''));
        this.replyEncrypted(conn, action, nonce, { id, hash: this.dbHash, success: 'true' });
        return;
      }

      case 'test-associate': {
        const id = String(decoded.id ?? '');
        const key = String(decoded.key ?? '');
        if (this.storedKeys.get(id) === key) {
          this.replyEncrypted(conn, action, nonce, { id, hash: this.dbHash, success: 'true' });
        } else {
          this.replyError(conn, action, KeePassErrorCode.ASSOCIATION_FAILED, 'Association failed');
        }
        return;
      }

      case 'lock-database': {
        this.locked = true;
        this.replyEncrypted(conn, action, nonce, { success: 'true' });
        this.broadcast({ action: 'database-locked' });
        return;
      }

      case 'get-logins': {
        const reqOrigin = originOf(String(decoded.url ?? ''));
        const matched = reqOrigin
          ? this.entries.filter((entry) => originOf(entry.url) === reqOrigin)
          : [];
        if (matched.length === 0) {
          this.replyError(conn, action, KeePassErrorCode.NO_LOGINS_FOUND, 'No logins found');
          return;
        }
        this.replyEncrypted(conn, action, nonce, {
          count: matched.length,
          hash: this.dbHash,
          entries: matched.map((e) => ({
            uuid: e.uuid,
            name: e.name,
            login: e.login,
            password: e.password,
            ...(e.group ? { group: e.group } : {}),
            ...(e.stringFields ? { stringFields: e.stringFields } : {}),
          })),
        });
        return;
      }

      case 'get-totp': {
        const uuid = String(decoded.uuid ?? '');
        const entry = this.entries.find((e) => e.uuid === uuid);
        this.replyEncrypted(conn, action, nonce, {
          totp: entry?.totp ?? '',
          success: 'true',
        });
        return;
      }

      case 'get-database-entries': {
        this.replyEncrypted(conn, action, nonce, {
          entries: this.entries.map((e) => ({
            uuid: e.uuid,
            title: e.name,
            url: e.url,
            login: e.login,
            group: e.group ?? 'Root',
          })),
        });
        return;
      }

      case 'set-login': {
        const uuid = typeof decoded.uuid === 'string' && decoded.uuid ? decoded.uuid : randomUUID();
        const url = String(decoded.url ?? '');
        const login = String(decoded.login ?? '');
        const password = String(decoded.password ?? '');
        const existingIdx = this.entries.findIndex((e) => e.uuid === uuid);
        if (existingIdx >= 0) {
          this.entries[existingIdx] = {
            ...this.entries[existingIdx]!,
            login,
            password,
            url: url || this.entries[existingIdx]!.url,
          };
        } else {
          this.entries.push({
            uuid,
            name: `Saved ${login || 'login'}`,
            url,
            login,
            password,
            group: 'Saved',
          });
        }
        this.replyEncrypted(conn, action, nonce, { success: 'true' });
        return;
      }

      case 'generate-password': {
        this.replyEncrypted(conn, action, nonce, {
          password: 'MockNative!Password#2026',
          success: 'true',
        });
        return;
      }

      case 'passkeys-get': {
        const origin = String(decoded.origin ?? '');
        const clientData = Buffer.from(
          JSON.stringify({
            type: 'webauthn.get',
            challenge: String((decoded.publicKey as Record<string, unknown> | undefined)?.challenge ?? ''),
            origin,
          }),
          'utf8',
        ).toString('base64url');
        this.replyEncrypted(conn, action, nonce, {
          response: {
            id: 'e2e-passkey-cred-id',
            rawId: Buffer.from('e2e-passkey-cred-id').toString('base64url'),
            authenticatorAttachment: 'platform',
            response: {
              clientDataJSON: clientData,
              authenticatorData: Buffer.from('mock-auth-data').toString('base64url'),
              signature: Buffer.from('mock-signature').toString('base64url'),
              userHandle: Buffer.from('alice-user-handle').toString('base64url'),
            },
          },
        });
        return;
      }

      case 'passkeys-register': {
        const origin = String(decoded.origin ?? '');
        const clientData = Buffer.from(
          JSON.stringify({
            type: 'webauthn.create',
            challenge: String((decoded.publicKey as Record<string, unknown> | undefined)?.challenge ?? ''),
            origin,
          }),
          'utf8',
        ).toString('base64url');
        this.replyEncrypted(conn, action, nonce, {
          response: {
            id: 'e2e-new-passkey-id',
            rawId: Buffer.from('e2e-new-passkey-id').toString('base64url'),
            authenticatorAttachment: 'platform',
            response: {
              clientDataJSON: clientData,
              attestationObject: Buffer.from('mock-attestation').toString('base64url'),
              authenticatorData: Buffer.from('mock-reg-auth-data').toString('base64url'),
              transports: ['internal'],
              publicKeyAlgorithm: -7,
            },
          },
        });
        return;
      }

      default:
        this.replyError(conn, action, KeePassErrorCode.INCORRECT_ACTION, `Unsupported action: ${action}`);
    }
  }
}
