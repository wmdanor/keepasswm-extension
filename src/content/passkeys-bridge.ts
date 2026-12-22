import { isPasskeyContext, PASSKEY_CHANNEL } from './passkeys-channel';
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

    void (async () => {
      try {
        const origin = window.location.origin;
        const userActivated = navigator.userActivation?.isActive ?? false;
        if (!userActivated) {
          if (unpromptedRequestUsed) throw new Error('Passkey request needs a user action');
          unpromptedRequestUsed = true;
        }
        const data =
          msg.op === 'create'
            ? await sendBg<Record<string, unknown>>({
                type: 'PASSKEYS_REGISTER',
                publicKey: msg.publicKey ?? {},
                userActivated,
              })
            : await sendBg<Record<string, unknown>>({
                type: 'PASSKEYS_GET',
                publicKey: msg.publicKey ?? {},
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
          window.location.origin,
        );
      }
    })();
  });
}
