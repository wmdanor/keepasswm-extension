import {
  decryptPayload,
  encryptPayload,
  fromBase64,
  generateClientId,
  generateKeyPair,
  generateNonce,
  incrementNonceB64,
  toBase64,
  type KeyPairB64,
} from './crypto';
import { KeePassErrorCode, KeePassProtocolError, KeePassTimeoutError } from './errors';
import type {
  AssociationRecord,
  ConnectionPhase,
  ConnectionStatus,
  DatabaseGroupsResponse,
  LoginEntry,
  VaultEntrySummary,
} from '@shared/types';

export interface NativePortLike {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: {
    addListener(cb: (msg: unknown) => void): void;
    removeListener(cb: (msg: unknown) => void): void;
  };
  onDisconnect: {
    addListener(cb: (port: NativePortLike) => void): void;
    removeListener(cb: (port: NativePortLike) => void): void;
  };
  error?: { message?: string } | null;
}

export interface NativeClientDeps {
  connectNative: (hostName: string) => NativePortLike;
  loadAssociations: () => Promise<Record<string, AssociationRecord>>;
  saveAssociation: (record: AssociationRecord) => Promise<void>;
  getNativeHostName: () => string;
  /** Why the port closed, for browsers that do not set `port.error`. Read while handling the disconnect. */
  getDisconnectError?: () => string | undefined;
  onStatusChange?: (status: ConnectionStatus) => void;
  onDatabaseLocked?: () => void;
  onDatabaseUnlocked?: () => void;
  healthCheckIntervalMs?: number;
}

interface PendingRequest {
  action: string;
  expectedNonceB64: string;
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  startedAt: number;
}

const DEFAULT_TIMEOUT_MS = 8_000;
const INTERACTIVE_TIMEOUT_MS = 60_000;
const BACKOFF_SCHEDULE_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000];
const FALLBACK_HOST = 'org.keepassxc.keepassxc_browser';

export class KeePassNativeClient {
  private readonly deps: NativeClientDeps;
  private port: NativePortLike | null = null;
  private activeHostName: string;
  private clientId: string = generateClientId();
  private clientKeys: KeyPairB64 = generateKeyPair();
  private serverPublicKey: Uint8Array | null = null;
  private pending = new Map<string, PendingRequest>();
  private wakeInFlight: Promise<ConnectionStatus> | null = null;
  private requestQueue: Promise<unknown> = Promise.resolve();
  private loginLookups = new Map<string, Promise<LoginEntry[]>>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private associations: Record<string, AssociationRecord> = {};
  private associationsLoaded = false;
  private disposed = false;

  private status: ConnectionStatus;

  constructor(deps: NativeClientDeps) {
    this.deps = deps;
    this.activeHostName = deps.getNativeHostName();
    this.status = {
      phase: 'disconnected',
      keepassxcVersion: null,
      databaseHash: null,
      associationId: null,
      nativeHost: this.activeHostName,
      lastError: null,
      lastErrorCode: null,
      lastConnectedAt: null,
      reconnectAttempt: 0,
      latencyMs: null,
    };
  }

  getStatus(): ConnectionStatus {
    return { ...this.status };
  }

  start(): void {
    this.disposed = false;
    const interval = this.deps.healthCheckIntervalMs ?? 20_000;
    if (this.healthTimer) clearInterval(this.healthTimer);
    if (interval > 0) {
      this.healthTimer = setInterval(() => {
        void this.runHealthCheck();
      }, interval);
    }
    void this.wake();
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    this.teardownPort('Client disposed');
  }

  /**
   * Immediately wakes / reconnects to KeePassXC, single-flight deduplicated.
   * Never throws; returns the resulting ConnectionStatus.
   */
  async wake(options?: { triggerUnlock?: boolean; forceReconnect?: boolean }): Promise<ConnectionStatus> {
    if (this.disposed) return this.getStatus();

    const triggerUnlock = options?.triggerUnlock ?? false;
    const forceReconnect = options?.forceReconnect ?? false;

    if (this.wakeInFlight && !triggerUnlock && !forceReconnect) {
      return this.wakeInFlight;
    }

    this.clearReconnectTimer();

    const run = this.performWake(triggerUnlock, forceReconnect);
    this.wakeInFlight = run;
    try {
      return await run;
    } finally {
      if (this.wakeInFlight === run) {
        this.wakeInFlight = null;
      }
    }
  }

  async ensureReady(triggerUnlock = false): Promise<ConnectionStatus> {
    if (this.status.phase === 'ready' && this.port && this.serverPublicKey) {
      return this.getStatus();
    }
    return this.wake({ triggerUnlock });
  }

  async associate(): Promise<ConnectionStatus> {
    await this.ensureHandshaked(true);

    const idPair = generateKeyPair();
    const res = await this.sendEncrypted(
      'associate',
      {
        action: 'associate',
        key: this.clientKeys.publicKeyB64,
        idKey: idPair.publicKeyB64,
      },
      { timeoutMs: INTERACTIVE_TIMEOUT_MS, triggerUnlock: true },
    );

    const id = String(res.id ?? '');
    const hash = String(res.hash ?? this.status.databaseHash ?? '');
    if (!id || !hash) {
      throw new KeePassProtocolError('associate', KeePassErrorCode.ASSOCIATION_FAILED);
    }

    const record: AssociationRecord = {
      id,
      idKey: idPair.publicKeyB64,
      hash,
      associatedAt: Date.now(),
    };
    this.associations[hash] = record;
    await this.deps.saveAssociation(record);

    this.updateStatus({
      phase: 'ready',
      databaseHash: hash,
      associationId: id,
      lastError: null,
      lastErrorCode: null,
      lastConnectedAt: Date.now(),
      reconnectAttempt: 0,
    });
    return this.getStatus();
  }

  async lockDatabase(): Promise<void> {
    if (!this.port || !this.serverPublicKey) return;
    try {
      await this.sendEncrypted('lock-database', { action: 'lock-database' }, { timeoutMs: 4_000 });
    } catch {
      // KeePassXC may immediately emit database-locked or return an error if already locked
    }
    this.updateStatus({
      phase: 'locked',
      lastError: null,
      lastErrorCode: null,
    });
    this.deps.onDatabaseLocked?.();
  }

  async getLogins(
    url: string,
    submitUrl?: string,
    options?: { triggerUnlock?: boolean },
  ): Promise<LoginEntry[]> {
    const status = await this.ensureReady(options?.triggerUnlock ?? false);
    if (status.phase !== 'ready') {
      throw new KeePassProtocolError(
        'get-logins',
        status.phase === 'locked'
          ? KeePassErrorCode.DATABASE_NOT_OPENED
          : status.phase === 'unassociated'
            ? KeePassErrorCode.ASSOCIATION_FAILED
            : KeePassErrorCode.TIMEOUT_OR_NOT_CONNECTED,
      );
    }

    // The page load and the focused field both ask, and each lookup can show an access prompt
    const lookupKey = JSON.stringify([url, submitUrl ?? '']);
    let lookup = this.loginLookups.get(lookupKey);
    if (!lookup) {
      lookup = this.lookUpLogins(url, submitUrl).finally(() => this.loginLookups.delete(lookupKey));
      this.loginLookups.set(lookupKey, lookup);
    }
    return lookup;
  }

  private async lookUpLogins(url: string, submitUrl?: string): Promise<LoginEntry[]> {
    const keys = Object.values(this.associations).map((a) => ({ id: a.id, key: a.idKey }));
    const payload: Record<string, unknown> = {
      action: 'get-logins',
      url,
      keys,
    };
    if (submitUrl) payload.submitUrl = submitUrl;

    try {
      const res = await this.sendEncryptedWithAutoHeal('get-logins', payload, {
        timeoutMs: INTERACTIVE_TIMEOUT_MS,
        retryAfterTimeout: false,
        retryAfterDisconnect: true,
      });
      const rawEntries = Array.isArray(res.entries) ? res.entries : [];
      return rawEntries as LoginEntry[];
    } catch (err) {
      if (err instanceof KeePassProtocolError && err.code === KeePassErrorCode.NO_LOGINS_FOUND) {
        return [];
      }
      throw err;
    }
  }

  async getTotp(uuid: string): Promise<string | null> {
    const status = await this.ensureReady(false);
    if (status.phase !== 'ready') return null;

    const res = await this.sendEncryptedWithAutoHeal('get-totp', {
      action: 'get-totp',
      uuid,
    });
    const totp = typeof res.totp === 'string' && res.totp.length > 0 ? res.totp : null;
    return totp;
  }

  async getAllEntries(): Promise<VaultEntrySummary[]> {
    const status = await this.ensureReady(false);
    if (status.phase !== 'ready') {
      throw new KeePassProtocolError('get-database-entries', KeePassErrorCode.DATABASE_NOT_OPENED);
    }

    const res = await this.sendEncryptedWithAutoHeal('get-database-entries', {
      action: 'get-database-entries',
    });
    const rawEntries = Array.isArray(res.entries)
      ? (res.entries as Array<Record<string, unknown>>)
      : [];
    return rawEntries.map((raw) => ({
      uuid: String(raw.uuid ?? ''),
      title: String(raw.title ?? raw.name ?? '').trim(),
      url: typeof raw.url === 'string' && raw.url.trim() ? raw.url.trim() : undefined,
      login: typeof raw.login === 'string' && raw.login.trim() ? raw.login.trim() : undefined,
      group: typeof raw.group === 'string' && raw.group.trim() ? raw.group.trim() : undefined,
    }));
  }

  async openEntry(uuid: string): Promise<void> {
    const status = await this.ensureReady(false);
    if (status.phase !== 'ready') {
      throw new KeePassProtocolError('open-entry', KeePassErrorCode.DATABASE_NOT_OPENED);
    }
    await this.sendEncryptedWithAutoHeal('open-entry', {
      action: 'open-entry',
      uuid,
    });
  }

  async getDatabaseGroups(): Promise<DatabaseGroupsResponse> {
    const status = await this.ensureReady(false);
    if (status.phase !== 'ready') {
      throw new KeePassProtocolError('get-database-groups', KeePassErrorCode.DATABASE_NOT_OPENED);
    }
    const res = await this.sendEncryptedWithAutoHeal('get-database-groups', {
      action: 'get-database-groups',
    });
    const groupsObj = (res.groups ?? {}) as Record<string, unknown>;
    return {
      defaultGroup: String(res.defaultGroup ?? 'KeePassXC-Browser Passwords'),
      defaultGroupAlwaysAsk: Boolean(res.defaultGroupAlwaysAsk),
      groups: Array.isArray(groupsObj.groups) ? (groupsObj.groups as DatabaseGroupsResponse['groups']) : [],
    };
  }

  async generatePasswordNative(): Promise<string> {
    const status = await this.ensureReady(false);
    if (status.phase !== 'ready') {
      throw new KeePassProtocolError('generate-password', KeePassErrorCode.DATABASE_NOT_OPENED);
    }
    const res = await this.sendEncryptedWithAutoHeal('generate-password', {
      action: 'generate-password',
    });
    if (typeof res.password === 'string' && res.password.length > 0) {
      return res.password;
    }
    throw new KeePassProtocolError('generate-password', KeePassErrorCode.EMPTY_MESSAGE_RECEIVED);
  }

  async setLogin(params: {
    url: string;
    submitUrl?: string;
    login: string;
    password: string;
    uuid?: string;
    group?: string;
    groupUuid?: string;
  }): Promise<void> {
    const status = await this.ensureReady(true);
    if (status.phase !== 'ready' || !status.associationId) {
      throw new KeePassProtocolError('set-login', KeePassErrorCode.ASSOCIATION_FAILED);
    }

    const payload: Record<string, unknown> = {
      action: 'set-login',
      id: status.associationId,
      url: params.url,
      submitUrl: params.submitUrl || params.url,
      login: params.login,
      password: params.password,
      downloadFavicon: 'true',
    };
    if (params.uuid) payload.uuid = params.uuid;
    if (params.group) payload.group = params.group;
    if (params.groupUuid) payload.groupUuid = params.groupUuid;

    const res = await this.sendEncryptedWithAutoHeal('set-login', payload, {
      timeoutMs: INTERACTIVE_TIMEOUT_MS,
      retryAfterTimeout: false,
    });
    if (res.error === 'error') {
      throw new KeePassProtocolError(
        'set-login',
        KeePassErrorCode.ACTION_CANCELLED_OR_DENIED,
        'KeePassWM did not save this login.',
      );
    }
  }

  async passkeysGet(
    publicKey: Record<string, unknown>,
    origin: string,
    triggerUnlock: boolean,
  ): Promise<Record<string, unknown>> {
    const status = await this.ensureReady(triggerUnlock);
    if (status.phase !== 'ready') {
      throw new KeePassProtocolError('passkeys-get', KeePassErrorCode.DATABASE_NOT_OPENED);
    }
    const keys = Object.values(this.associations).map((a) => ({ id: a.id, key: a.idKey }));
    const res = await this.sendEncryptedWithAutoHeal(
      'passkeys-get',
      {
        action: 'passkeys-get',
        publicKey,
        origin,
        keys,
      },
      { timeoutMs: INTERACTIVE_TIMEOUT_MS, retryAfterTimeout: false },
    );
    return readPasskeyResponse('passkeys-get', res);
  }

  async passkeysRegister(
    publicKey: Record<string, unknown>,
    origin: string,
    triggerUnlock: boolean,
  ): Promise<Record<string, unknown>> {
    const status = await this.ensureReady(triggerUnlock);
    if (status.phase !== 'ready') {
      throw new KeePassProtocolError('passkeys-register', KeePassErrorCode.DATABASE_NOT_OPENED);
    }
    const keys = Object.values(this.associations).map((a) => ({ id: a.id, key: a.idKey }));
    const payload: Record<string, unknown> = {
      action: 'passkeys-register',
      publicKey,
      origin,
      keys,
    };
    const res = await this.sendEncryptedWithAutoHeal('passkeys-register', payload, {
      timeoutMs: INTERACTIVE_TIMEOUT_MS,
      retryAfterTimeout: false,
    });
    return readPasskeyResponse('passkeys-register', res);
  }

  async reloadAssociations(): Promise<void> {
    this.associations = await this.deps.loadAssociations();
    this.associationsLoaded = true;
  }

  // ---- Internal connection & protocol lifecycle ----

  private async performWake(triggerUnlock: boolean, forceReconnect: boolean): Promise<ConnectionStatus> {
    let port: NativePortLike | null = null;
    let reusedPort = false;
    try {
      if (!this.associationsLoaded) {
        await this.reloadAssociations();
      }

      if (forceReconnect) {
        this.teardownPort('Reconnecting');
      }

      const previousPort = this.port;
      await this.ensureHandshaked(triggerUnlock);
      port = this.port;
      reusedPort = port !== null && port === previousPort;

      // Step 2: Query database hash (optionally prompting KeePassXC to unlock)
      let hashRes: Record<string, unknown>;
      try {
        hashRes = await this.sendEncrypted(
          'get-databasehash',
          { action: 'get-databasehash' },
          {
            triggerUnlock,
            timeoutMs: triggerUnlock ? INTERACTIVE_TIMEOUT_MS : DEFAULT_TIMEOUT_MS,
          },
        );
      } catch (err) {
        if (err instanceof KeePassProtocolError) {
          if (
            err.code === KeePassErrorCode.DATABASE_NOT_OPENED ||
            err.code === KeePassErrorCode.ACTION_CANCELLED_OR_DENIED
          ) {
            this.updateStatus({
              phase: 'locked',
              databaseHash: null,
              associationId: null,
              lastError: err.message,
              lastErrorCode: err.code,
              reconnectAttempt: 0,
            });
            return this.getStatus();
          }
        }
        throw err;
      }

      const hash = String(hashRes.hash ?? '');
      if (!hash) {
        this.updateStatus({
          phase: 'locked',
          databaseHash: null,
          associationId: null,
          lastError: 'KeePassWM database is locked.',
          lastErrorCode: KeePassErrorCode.DATABASE_NOT_OPENED,
          reconnectAttempt: 0,
        });
        return this.getStatus();
      }

      // Step 3: Verify association for this database hash
      const existing = this.associations[hash];
      if (!existing) {
        this.updateStatus({
          phase: 'unassociated',
          databaseHash: hash,
          associationId: null,
          lastError: null,
          lastErrorCode: null,
          reconnectAttempt: 0,
        });
        return this.getStatus();
      }

      try {
        await this.sendEncrypted('test-associate', {
          action: 'test-associate',
          id: existing.id,
          key: existing.idKey,
        });

        this.updateStatus({
          phase: 'ready',
          databaseHash: hash,
          associationId: existing.id,
          lastError: null,
          lastErrorCode: null,
          lastConnectedAt: Date.now(),
          reconnectAttempt: 0,
        });
        return this.getStatus();
      } catch (err) {
        if (err instanceof KeePassProtocolError && err.code === KeePassErrorCode.ASSOCIATION_FAILED) {
          this.updateStatus({
            phase: 'unassociated',
            databaseHash: hash,
            associationId: null,
            lastError: 'Stored key is no longer recognized by this database. Pair again.',
            lastErrorCode: err.code,
            reconnectAttempt: 0,
          });
          return this.getStatus();
        }
        throw err;
      }
    } catch (err) {
      // An older proxy stays open after KeePassWM closes and never answers again, so a retry needs a new connection
      if (err instanceof KeePassTimeoutError && port && port === this.port) {
        this.teardownPort(err.message);
        if (reusedPort && !triggerUnlock && !this.disposed) {
          return this.performWake(false, false);
        }
      }

      const message = err instanceof Error ? err.message : String(err);
      const code = err instanceof KeePassProtocolError ? err.code : null;
      const isClosed = !this.port;
      this.updateStatus({
        phase: isClosed ? 'disconnected' : 'error',
        lastError: message,
        lastErrorCode: code,
      });
      this.scheduleReconnect();
      return this.getStatus();
    }
  }

  private async ensureHandshaked(allowFallbackHost: boolean): Promise<void> {
    if (this.port && this.serverPublicKey) {
      return;
    }

    const preferredHost = this.deps.getNativeHostName();
    const candidates =
      allowFallbackHost && preferredHost !== FALLBACK_HOST
        ? [preferredHost, FALLBACK_HOST]
        : [preferredHost];

    let lastErr: Error | null = null;
    for (const hostName of candidates) {
      try {
        await this.openPortAndHandshake(hostName);
        return;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        this.teardownPort(lastErr.message);
      }
    }
    throw lastErr ?? new Error('Unable to connect to KeePassWM native host.');
  }

  private async openPortAndHandshake(hostName: string): Promise<void> {
    this.activeHostName = hostName;
    this.updateStatus({
      phase: 'connecting',
      nativeHost: hostName,
      lastError: null,
      lastErrorCode: null,
    });

    this.clientId = generateClientId();
    this.clientKeys = generateKeyPair();
    this.serverPublicKey = null;

    const port = this.deps.connectNative(hostName);
    this.port = port;

    port.onMessage.addListener(this.handlePortMessage);
    port.onDisconnect.addListener(this.handlePortDisconnect);

    this.updateStatus({ phase: 'handshaking' });

    const nonce = generateNonce();
    const nonceB64 = toBase64(nonce);
    const expectedNonceB64 = incrementNonceB64(nonceB64);

    const res = await this.sendRaw(
      'change-public-keys',
      {
        action: 'change-public-keys',
        publicKey: this.clientKeys.publicKeyB64,
        nonce: nonceB64,
        clientID: this.clientId,
      },
      expectedNonceB64,
      DEFAULT_TIMEOUT_MS,
    );

    const serverPubB64 = String(res.publicKey ?? '');
    if (!serverPubB64) {
      throw new KeePassProtocolError('change-public-keys', KeePassErrorCode.KEY_CHANGE_FAILED);
    }

    this.serverPublicKey = fromBase64(serverPubB64);
    this.updateStatus({
      keepassxcVersion: typeof res.version === 'string' ? res.version : this.status.keepassxcVersion,
    });
  }

  private async sendEncryptedWithAutoHeal(
    action: string,
    payload: Record<string, unknown>,
    options?: {
      timeoutMs?: number;
      triggerUnlock?: boolean;
      retryAfterTimeout?: boolean;
      /** Defaults to `retryAfterTimeout`. */
      retryAfterDisconnect?: boolean;
    },
  ): Promise<Record<string, unknown>> {
    const port = this.port;
    const retryAfterTimeout = options?.retryAfterTimeout ?? true;
    const retryAfterDisconnect = options?.retryAfterDisconnect ?? retryAfterTimeout;
    try {
      return await this.sendEncrypted(action, payload, options);
    } catch (err) {
      if (
        err instanceof KeePassProtocolError &&
        (err.code === KeePassErrorCode.CANNOT_DECRYPT_MESSAGE ||
          err.code === KeePassErrorCode.KEY_CHANGE_FAILED ||
          (err.code === KeePassErrorCode.TIMEOUT_OR_NOT_CONNECTED &&
            (err instanceof KeePassTimeoutError ? retryAfterTimeout : retryAfterDisconnect)))
      ) {
        // Another failed request may already be reconnecting; starting over would cut that off
        const recovered = await this.wake({ forceReconnect: this.port === port });
        if (recovered.phase === 'ready') {
          return this.sendEncrypted(action, payload, options);
        }
      }
      throw err;
    }
  }

  /**
   * Sends one request at a time. While KeePassWM shows a prompt it leaves later requests unread, and they would
   * time out and drop the connection.
   */
  private sendEncrypted(
    action: string,
    payload: Record<string, unknown>,
    options?: { timeoutMs?: number; triggerUnlock?: boolean },
  ): Promise<Record<string, unknown>> {
    const run = this.requestQueue.then(() => this.sendEncryptedNow(action, payload, options));
    this.requestQueue = run.catch(() => undefined);
    return run;
  }

  private async sendEncryptedNow(
    action: string,
    payload: Record<string, unknown>,
    options?: { timeoutMs?: number; triggerUnlock?: boolean },
  ): Promise<Record<string, unknown>> {
    if (!this.port || !this.serverPublicKey) {
      throw new KeePassProtocolError(action, KeePassErrorCode.TIMEOUT_OR_NOT_CONNECTED);
    }

    const nonce = generateNonce();
    const nonceB64 = toBase64(nonce);
    const expectedNonceB64 = incrementNonceB64(nonceB64);
    const encrypted = encryptPayload(
      payload,
      nonce,
      this.serverPublicKey,
      this.clientKeys.secretKey,
    );

    const envelope: Record<string, unknown> = {
      action,
      message: encrypted,
      nonce: nonceB64,
      clientID: this.clientId,
    };
    if (options?.triggerUnlock) {
      envelope.triggerUnlock = 'true';
    }

    const raw = await this.sendRaw(
      action,
      envelope,
      expectedNonceB64,
      options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );

    if (typeof raw.message === 'string' && typeof raw.nonce === 'string') {
      return decryptPayload(
        raw.message,
        raw.nonce,
        this.serverPublicKey,
        this.clientKeys.secretKey,
      );
    }
    throw new KeePassProtocolError(
      action,
      KeePassErrorCode.CANNOT_DECRYPT_MESSAGE,
      'KeePassWM sent an unencrypted reply.',
    );
  }

  private sendRaw(
    action: string,
    message: Record<string, unknown>,
    expectedNonceB64: string,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    if (!this.port) {
      return Promise.reject(
        new KeePassProtocolError(action, KeePassErrorCode.TIMEOUT_OR_NOT_CONNECTED),
      );
    }

    const key = `${action}:${expectedNonceB64}`;
    const startedAt = Date.now();

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(key);
        reject(new KeePassTimeoutError(action));
      }, timeoutMs);

      this.pending.set(key, {
        action,
        expectedNonceB64,
        resolve,
        reject,
        timer,
        startedAt,
      });

      try {
        this.port!.postMessage(message);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(key);
        const msg = err instanceof Error ? err.message : String(err);
        this.teardownPort(msg);
        reject(new KeePassProtocolError(action, KeePassErrorCode.TIMEOUT_OR_NOT_CONNECTED, msg));
      }
    });
  }

  private readonly handlePortMessage = (raw: unknown): void => {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as Record<string, unknown>;
    const action = typeof msg.action === 'string' ? msg.action : '';

    // Handle unsolicited push events from KeePassXC
    if (action === 'database-locked') {
      this.updateStatus({
        phase: 'locked',
        databaseHash: null,
        associationId: null,
        lastError: null,
        lastErrorCode: null,
      });
      this.deps.onDatabaseLocked?.();
      return;
    }

    if (action === 'database-unlocked') {
      this.deps.onDatabaseUnlocked?.();
      void this.wake();
      return;
    }

    const nonceB64 = typeof msg.nonce === 'string' ? msg.nonce : '';
    const exactKey = `${action}:${nonceB64}`;
    let entry = this.pending.get(exactKey);

    const isError = Boolean(msg.errorCode) || (Boolean(msg.error) && !msg.message);
    if (entry) {
      this.pending.delete(exactKey);
    } else if (isError && !nonceB64) {
      // Error replies from KeePassXC omit nonce, so match oldest pending request for this action.
      // Data replies must match exactly, or a late answer for one site could reach another.
      for (const [k, candidate] of this.pending.entries()) {
        if (candidate.action === action) {
          entry = candidate;
          this.pending.delete(k);
          break;
        }
      }
    }

    if (!entry) return;
    clearTimeout(entry.timer);

    const latencyMs = Math.max(0, Date.now() - entry.startedAt);
    this.status = { ...this.status, latencyMs };

    if (typeof msg.errorCode === 'number' || (typeof msg.errorCode === 'string' && msg.errorCode.length > 0)) {
      const code = Number(msg.errorCode);
      const errMsg =
        code === KeePassErrorCode.ACCESS_TO_ALL_ENTRIES_DENIED
          ? undefined
          : typeof msg.error === 'string'
            ? msg.error
            : undefined;
      entry.reject(new KeePassProtocolError(action, code, errMsg));
      return;
    }

    if (typeof msg.error === 'string' && msg.error.length > 0 && !msg.message) {
      entry.reject(new KeePassProtocolError(action, KeePassErrorCode.TIMEOUT_OR_NOT_CONNECTED, msg.error));
      return;
    }

    entry.resolve(msg);
  };

  private readonly handlePortDisconnect = (port: NativePortLike): void => {
    const reason = port.error?.message || this.deps.getDisconnectError?.();
    if (port !== this.port) return;
    const errMessage = reason || 'KeePassWM native host disconnected.';
    this.teardownPort(errMessage);
    if (!this.disposed) {
      this.updateStatus({
        phase: 'disconnected',
        lastError: errMessage,
        lastErrorCode: KeePassErrorCode.TIMEOUT_OR_NOT_CONNECTED,
      });
      this.scheduleReconnect();
    }
  };

  private teardownPort(reason: string): void {
    const port = this.port;
    this.port = null;
    this.serverPublicKey = null;

    if (port) {
      try {
        port.onMessage.removeListener(this.handlePortMessage);
        port.onDisconnect.removeListener(this.handlePortDisconnect);
        port.disconnect();
      } catch {
        // Ignore already-closed port
      }
    }

    for (const req of this.pending.values()) {
      clearTimeout(req.timer);
      req.reject(new KeePassProtocolError(req.action, KeePassErrorCode.TIMEOUT_OR_NOT_CONNECTED, reason));
    }
    this.pending.clear();
  }

  private async runHealthCheck(): Promise<void> {
    if (this.disposed || this.wakeInFlight || this.pending.size > 0) return;

    if (this.status.phase === 'disconnected' || this.status.phase === 'error') {
      return; // Reconnect backoff handles this
    }

    if (!this.port || !this.serverPublicKey) {
      void this.wake();
      return;
    }

    try {
      const res = await this.sendEncrypted('get-databasehash', { action: 'get-databasehash' }, { timeoutMs: 4_000 });
      const hash = String(res.hash ?? '');
      if (hash && this.status.phase === 'locked') {
        // Database was unlocked externally!
        void this.wake();
      } else if (hash && hash !== this.status.databaseHash) {
        // User switched active KeePassXC database!
        void this.wake();
      }
    } catch (err) {
      if (err instanceof KeePassProtocolError && err.code === KeePassErrorCode.DATABASE_NOT_OPENED) {
        if (this.status.phase !== 'locked') {
          this.updateStatus({
            phase: 'locked',
            databaseHash: null,
            associationId: null,
            lastError: null,
            lastErrorCode: null,
          });
          this.deps.onDatabaseLocked?.();
        }
      } else {
        this.teardownPort('Health check failed');
        this.updateStatus({
          phase: 'disconnected',
          lastError: 'Lost connection to KeePassWM.',
          lastErrorCode: KeePassErrorCode.TIMEOUT_OR_NOT_CONNECTED,
        });
        this.scheduleReconnect();
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer) return;
    const attempt = this.status.reconnectAttempt;
    const delay = BACKOFF_SCHEDULE_MS[Math.min(attempt, BACKOFF_SCHEDULE_MS.length - 1)]!;
    this.updateStatus({ reconnectAttempt: attempt + 1 });

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed) {
        void this.wake();
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private updateStatus(patch: Partial<ConnectionStatus>): void {
    const next: ConnectionStatus = { ...this.status, ...patch };
    const changed = (Object.keys(next) as Array<keyof ConnectionStatus>).some(
      (k) => next[k] !== this.status[k],
    );
    this.status = next;
    if (changed) {
      this.deps.onStatusChange?.(this.getStatus());
    }
  }
}

/** KeePassXC reports passkey failures inside a successful reply. */
function readPasskeyResponse(
  action: string,
  res: Record<string, unknown>,
): Record<string, unknown> {
  const response = (res.response ?? {}) as Record<string, unknown>;
  const code = Number(response.errorCode ?? 0);
  if (code !== 0 || typeof response.id !== 'string' || !response.id) {
    throw new KeePassProtocolError(
      action,
      code || KeePassErrorCode.EMPTY_MESSAGE_RECEIVED,
      'KeePassWM did not provide a passkey.',
    );
  }
  return response;
}

export function isConnectedPhase(phase: ConnectionPhase): boolean {
  return phase === 'ready' || phase === 'locked' || phase === 'unassociated';
}
