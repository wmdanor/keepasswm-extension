// @ts-expect-error This project has no Node types, and only this test needs a second realm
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
});
