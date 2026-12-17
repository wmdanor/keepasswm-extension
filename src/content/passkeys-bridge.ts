import { sendBg } from './rpc';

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
  if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost') {
    return;
  }
  installed = true;

  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const channel = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || typeof event.data !== 'object') return;
    const msg = event.data as Partial<PagePasskeyRequest>;
    if (msg.channel !== channel || msg.direction !== 'page->ext' || !msg.requestId) return;

    void (async () => {
      try {
        const origin = window.location.origin;
        const data =
          msg.op === 'create'
            ? await sendBg<Record<string, unknown>>({
                type: 'PASSKEYS_REGISTER',
                publicKey: msg.publicKey ?? {},
                origin,
              })
            : await sendBg<Record<string, unknown>>({
                type: 'PASSKEYS_GET',
                publicKey: msg.publicKey ?? {},
                origin,
              });

        window.postMessage(
          {
            channel,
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
            channel,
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

  // Inject page-world interceptor script
  const script = document.createElement('script');
  script.src = browser.runtime.getURL('passkeys-page.js');
  script.dataset.channel = channel;
  script.async = false;
  script.onload = () => script.remove();
  script.onerror = () => script.remove();
  (document.documentElement || document.head || document.body)?.appendChild(script);
}
