import { runInNewContext } from 'node:vm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PASSKEY_CHANNEL } from '@content/passkeys-channel';

const nativeGet = vi.fn(async (_options?: CredentialRequestOptions): Promise<Credential | null> => null);
const posted = vi.fn();

describe('content/passkeys-page', () => {
  beforeAll(async () => {
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { get: nativeGet },
    });
    window.location.href = 'https://site.example/';
    vi.spyOn(window, 'postMessage').mockImplementation((msg: unknown) => posted(msg));
    await import('@content/passkeys-page');
  });

  beforeEach(() => vi.clearAllMocks());

  const request = (challenge: BufferSource, signal?: AbortSignal) =>
    navigator.credentials.get({ publicKey: { challenge, rpId: 'site.example' }, signal });

  it('encodes buffers, including those from another frame', async () => {
    const foreign = runInNewContext('new Uint8Array([251, 255, 254]).buffer') as ArrayBuffer;
    expect(foreign instanceof ArrayBuffer).toBe(false);
    for (const challenge of [foreign, new Uint8Array([0, 251, 255, 254]).subarray(1)]) {
      const abort = new AbortController();
      const result = request(challenge, abort.signal);
      expect(posted.mock.lastCall![0]).toMatchObject({
        channel: PASSKEY_CHANNEL,
        publicKey: { challenge: '-__-' },
      });
      abort.abort();
      await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    }
    expect(nativeGet).not.toHaveBeenCalled();
  });

  it('does not ask KeePassXC once the page has cancelled', async () => {
    await expect(request(new Uint8Array(3), AbortSignal.abort())).rejects.toBeDefined();
    expect(posted).not.toHaveBeenCalled();
  });

  it('enforces bounds, rejects cycles and deep graphs, and falls back without posting', async () => {
    const { sanitizePublicKeyOptions } = await import('@shared/passkeys');

    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => sanitizePublicKeyOptions(cyclic)).toThrow(/circular/i);

    let deep: Record<string, unknown> = { ok: true };
    for (let i = 0; i < 10; i++) deep = { nested: deep };
    expect(() => sanitizePublicKeyOptions(deep)).toThrow(/nesting/i);

    // Non-cyclic exponential DAG within max depth must still hit node limit
    let dag: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 6; i++) dag = { a: dag, b: dag, c: dag, d: dag };
    expect(() => sanitizePublicKeyOptions(dag)).toThrow(/node/i);

    expect(() => sanitizePublicKeyOptions({ items: new Array(129).fill('x') })).toThrow(/array/i);
    expect(() => sanitizePublicKeyOptions({ s: 'a'.repeat(16_385) })).toThrow(/string/i);
    expect(() => sanitizePublicKeyOptions({ a: 'a'.repeat(16_000), b: 'b'.repeat(16_000), c: 'c'.repeat(16_000), d: 'd'.repeat(16_000), e: 'e'.repeat(16_000) })).toThrow(/size/i);
    expect(() =>
      sanitizePublicKeyOptions({ buf: new Uint8Array(12_289) }, () => 'x'),
    ).toThrow(/buffer/i);

    const manyKeys: Record<string, number> = {};
    for (let i = 0; i < 65; i++) manyKeys[`k${i}`] = i;
    expect(() => sanitizePublicKeyOptions(manyKeys)).toThrow(/properties/i);

    // Prototype-pollution keys are stripped and null-prototype objects are returned
    const clean = sanitizePublicKeyOptions(JSON.parse('{"__proto__":{"polluted":true},"rpId":"site.example"}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(clean)).toBeNull();
    expect(clean.rpId).toBe('site.example');

    // Spoofed Symbol.toStringTag must not pass as an ArrayBuffer
    const { isBufferSource } = await import('@shared/passkeys');
    const spoofed = { [Symbol.toStringTag]: 'ArrayBuffer', byteLength: 99_999_999 };
    expect(isBufferSource(spoofed)).toBe(false);

    // Page-world wrapper falls back cleanly to nativeGet without posting oversized buffers
    await navigator.credentials.get({ publicKey: { challenge: new Uint8Array(12_289), rpId: 'site.example' } });
    expect(posted).not.toHaveBeenCalled();
    expect(nativeGet).toHaveBeenCalledOnce();
  });

  it('requires user activation for create without consuming unprompted get allowance in passkeys-bridge', async () => {
    const sendMessage = vi.fn(async () => ({ ok: true, data: { id: 'ok' } }));
    vi.stubGlobal('browser', { runtime: { sendMessage } });
    let isActive = false;
    Object.defineProperty(navigator, 'userActivation', {
      configurable: true,
      get: () => ({ isActive }),
    });
    const { installPasskeysBridge } = await import('@content/passkeys-bridge');
    installPasskeysBridge();

    const dispatch = (op: string, requestId: string, publicKey: Record<string, unknown> = {}) =>
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window,
          data: { channel: PASSKEY_CHANNEL, direction: 'page->ext', requestId, op, publicKey },
        }),
      );

    // Unactivated create fails without consuming the unprompted get allowance
    dispatch('create', 'r-create-unauth');
    await vi.waitFor(() =>
      expect(posted).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: 'r-create-unauth', ok: false }),
      ),
    );
    expect(sendMessage).not.toHaveBeenCalled();

    // Invalid op fails cleanly without consuming the unprompted get allowance
    dispatch('delete', 'r-invalid-op');
    await vi.waitFor(() =>
      expect(posted).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: 'r-invalid-op', ok: false }),
      ),
    );
    expect(sendMessage).not.toHaveBeenCalled();

    // First unprompted get still succeeds
    dispatch('get', 'r-get-1');
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    expect(sendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'PASSKEYS_GET', userActivated: false }),
    );

    // Second unprompted get fails
    dispatch('get', 'r-get-2');
    await vi.waitFor(() =>
      expect(posted).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: 'r-get-2', ok: false }),
      ),
    );
    expect(sendMessage).toHaveBeenCalledTimes(1);

    // Activated create succeeds
    isActive = true;
    dispatch('create', 'r-create-ok');
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
    expect(sendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'PASSKEYS_REGISTER', userActivated: true }),
    );
  });
});
