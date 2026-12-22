/**
 * Page-world WebAuthn / Passkeys interceptor.
 * Runs as a MAIN world content script, so pages never see the extension's per-install URL,
 * talks to the isolated content script with window messages,
 * and gracefully falls back to native browser/hardware WebAuthn when KeePassXC is unavailable.
 */

import { fromBase64, toBase64 } from '@shared/base64';
import { isPasskeyContext, PASSKEY_CHANNEL } from './passkeys-channel';

interface BridgeRequestMsg {
  channel: string;
  direction: 'page->ext';
  requestId: string;
  op: 'get' | 'create';
  publicKey: Record<string, unknown>;
}

interface BridgeResponseMsg {
  channel: string;
  direction: 'ext->page';
  requestId: string;
  ok: boolean;
  fallback?: boolean;
  data?: Record<string, unknown>;
  error?: string;
}

/** Unlike `instanceof`, also recognizes buffers created in another frame. */
function isBufferSource(value: unknown): value is BufferSource {
  return ArrayBuffer.isView(value) || Object.prototype.toString.call(value) === '[object ArrayBuffer]';
}

function bytesToBase64Url(input: BufferSource): string {
  const bytes = ArrayBuffer.isView(input)
    ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    : new Uint8Array(input);
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToArrayBuffer(b64url: string): ArrayBuffer {
  return fromBase64(b64url.replace(/-/g, '+').replace(/_/g, '/')).buffer as ArrayBuffer;
}

function serializePublicKeyOptions(value: unknown): unknown {
  if (isBufferSource(value)) {
    return bytesToBase64Url(value);
  }
  if (Array.isArray(value)) {
    return value.map(serializePublicKeyOptions);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined && typeof v !== 'function') {
        out[k] = serializePublicKeyOptions(v);
      }
    }
    return out;
  }
  return value;
}

function buildPublicKeyCredential(raw: Record<string, unknown>, op: 'get' | 'create'): PublicKeyCredential {
  const id = String(raw.id ?? '');
  const rawId = typeof raw.rawId === 'string' ? base64UrlToArrayBuffer(raw.rawId) : base64UrlToArrayBuffer(id);
  const rawResp = (raw.response ?? {}) as Record<string, unknown>;

  const clientDataJSON =
    typeof rawResp.clientDataJSON === 'string'
      ? base64UrlToArrayBuffer(rawResp.clientDataJSON)
      : new ArrayBuffer(0);

  let response: Record<string, unknown>;
  if (op === 'create') {
    const attestationObject =
      typeof rawResp.attestationObject === 'string'
        ? base64UrlToArrayBuffer(rawResp.attestationObject)
        : new ArrayBuffer(0);
    const transports = Array.isArray(rawResp.transports)
      ? (rawResp.transports as string[])
      : ['internal'];
    response = {
      clientDataJSON,
      attestationObject,
      getTransports: () => transports,
      getAuthenticatorData: () =>
        typeof rawResp.authenticatorData === 'string'
          ? base64UrlToArrayBuffer(rawResp.authenticatorData)
          : new ArrayBuffer(0),
      getPublicKey: () =>
        typeof rawResp.publicKey === 'string'
          ? base64UrlToArrayBuffer(rawResp.publicKey)
          : null,
      getPublicKeyAlgorithm: () =>
        typeof rawResp.publicKeyAlgorithm === 'number' ? rawResp.publicKeyAlgorithm : -7,
    };
  } else {
    response = {
      clientDataJSON,
      authenticatorData:
        typeof rawResp.authenticatorData === 'string'
          ? base64UrlToArrayBuffer(rawResp.authenticatorData)
          : new ArrayBuffer(0),
      signature:
        typeof rawResp.signature === 'string'
          ? base64UrlToArrayBuffer(rawResp.signature)
          : new ArrayBuffer(0),
      userHandle:
        typeof rawResp.userHandle === 'string' && rawResp.userHandle.length > 0
          ? base64UrlToArrayBuffer(rawResp.userHandle)
          : null,
    };
  }

  const clientExtensionResults = (raw.clientExtensionResults ?? {}) as AuthenticationExtensionsClientOutputs;

  const credential = {
    id,
    rawId,
    type: 'public-key' as const,
    authenticatorAttachment:
      typeof raw.authenticatorAttachment === 'string' ? raw.authenticatorAttachment : 'platform',
    response,
    getClientExtensionResults: () => clientExtensionResults,
    toJSON: () => raw,
  };

  return credential as unknown as PublicKeyCredential;
}

(function initPasskeysPageBridge() {
  if (!isPasskeyContext() || !navigator.credentials) return;
  const channel = PASSKEY_CHANNEL;

  const credentialsContainer = navigator.credentials;
  const nativeCreate = credentialsContainer.create?.bind(credentialsContainer);
  const nativeGet = credentialsContainer.get?.bind(credentialsContainer);

  const pending = new Map<
    string,
    { resolve: (msg: BridgeResponseMsg) => void; timer: ReturnType<typeof setTimeout> }
  >();

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || typeof event.data !== 'object') return;
    const msg = event.data as BridgeResponseMsg;
    if (msg.channel !== channel || msg.direction !== 'ext->page') return;
    const waiter = pending.get(msg.requestId);
    if (!waiter) return;
    clearTimeout(waiter.timer);
    pending.delete(msg.requestId);
    waiter.resolve(msg);
  });

  function callExtension(
    op: 'get' | 'create',
    publicKey: Record<string, unknown>,
    signal?: AbortSignal | null,
  ): Promise<BridgeResponseMsg> {
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const timer = setTimeout(() => {
        pending.delete(requestId);
        resolve({
          channel,
          direction: 'ext->page',
          requestId,
          ok: false,
          fallback: true,
          error: 'Passkey request timed out',
        });
      }, 65_000);

      pending.set(requestId, { resolve, timer });
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          if (pending.delete(requestId)) reject(signal.reason);
        },
        { once: true },
      );

      const payload: BridgeRequestMsg = {
        channel,
        direction: 'page->ext',
        requestId,
        op,
        publicKey,
      };
      window.postMessage(payload, window.location.origin);
    });
  }

  if (nativeCreate) {
    credentialsContainer.create = async function (
      options?: CredentialCreationOptions,
    ): Promise<Credential | null> {
      const mediation = (options as { mediation?: string } | undefined)?.mediation;
      if (!options?.publicKey || mediation === 'conditional') {
        return nativeCreate(options);
      }
      const serialized = serializePublicKeyOptions(options.publicKey) as Record<string, unknown>;
      const res = await callExtension('create', serialized, options.signal);
      if (res.ok && res.data && Object.keys(res.data).length > 0) {
        return buildPublicKeyCredential(res.data, 'create');
      }
      return nativeCreate(options);
    };
  }

  if (nativeGet) {
    credentialsContainer.get = async function (
      options?: CredentialRequestOptions,
    ): Promise<Credential | null> {
      // Conditional and silent requests must not show a dialog, which KeePassXC always does
      if (
        !options?.publicKey ||
        options.mediation === 'conditional' ||
        options.mediation === 'silent'
      ) {
        return nativeGet(options);
      }
      const serialized = serializePublicKeyOptions(options.publicKey) as Record<string, unknown>;
      const res = await callExtension('get', serialized, options.signal);
      if (res.ok && res.data && Object.keys(res.data).length > 0) {
        return buildPublicKeyCredential(res.data, 'get');
      }
      return nativeGet(options);
    };
  }
})();
