import { isPasskeyContext, PASSKEY_CHANNEL } from './passkeys-channel';
import { sanitizePublicKeyOptions } from '@shared/passkeys';
import { sendBg } from '@shared/rpc';

interface PagePasskeyRequest {
  channel: string;
  direction: 'page->ext';
  requestId: string;
  op: 'get' | 'create';
  publicKey: Record<string, unknown>;
}

let installed = false;

export function installPasskeysBridge(): void {
  if (installed) return;
  if (!isPasskeyContext()) return;
  installed = true;

  // Pages may ask once without a click (sign-in pages that prompt on load), but cannot keep
  // raising KeePassXC dialogs on their own.
  let unpromptedRequestUsed = false;

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || typeof event.data !== 'object') return;
    const msg = event.data as Partial<PagePasskeyRequest>;
    if (msg.channel !== PASSKEY_CHANNEL || msg.direction !== 'page->ext' || !msg.requestId) return;
    const origin = window.location.origin;
    if (origin === 'null') return;

    void (async () => {
      try {
        if (msg.op !== 'get' && msg.op !== 'create') {
          throw new Error('Invalid passkey operation');
        }
        const userActivated = navigator.userActivation?.isActive ?? false;
        if (msg.op === 'create' && !userActivated) {
          throw new Error('Passkey registration needs a user action');
        }
        const publicKey = sanitizePublicKeyOptions(msg.publicKey ?? {});
        if (msg.op === 'get' && !userActivated) {
          if (unpromptedRequestUsed) throw new Error('Passkey request needs a user action');
          unpromptedRequestUsed = true;
        }
        const data =
          msg.op === 'create'
            ? await sendBg<Record<string, unknown>>({
                type: 'PASSKEYS_REGISTER',
                publicKey,
                userActivated,
              })
            : await sendBg<Record<string, unknown>>({
                type: 'PASSKEYS_GET',
                publicKey,
                userActivated,
              });

        window.postMessage(
          {
            channel: PASSKEY_CHANNEL,
            direction: 'ext->page',
            requestId: msg.requestId,
            ok: true,
            data,
          },
          origin,
        );
      } catch (err) {
        window.postMessage(
          {
            channel: PASSKEY_CHANNEL,
            direction: 'ext->page',
            requestId: msg.requestId,
            ok: false,
            fallback: true,
            error: err instanceof Error ? err.message : String(err),
          },
          origin,
        );
      }
    })();
  });
}
