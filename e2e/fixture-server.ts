import http from 'node:http';

export interface FixtureServer {
  readonly port: number;
  readonly localhostUrl: string;
  readonly loopbackIpUrl: string;
  close(): Promise<void>;
}

const SHARED_STYLE = `
  body { font-family: system-ui, sans-serif; margin: 32px; background: #f8fafc; color: #0f172a; }
  form, .panel { display: flex; flex-direction: column; gap: 12px; width: 320px; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 14px; }
  input { height: 36px; padding: 0 38px 0 10px; font-size: 14px; border: 1px solid #cbd5e1; border-radius: 6px; box-sizing: border-box; width: 100%; }
  button { height: 36px; padding: 0 14px; border-radius: 6px; border: 1px solid #94a3b8; cursor: pointer; font-size: 14px; }
`;

function htmlPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>${SHARED_STYLE}</style>
</head>
<body>
${body}
</body>
</html>`;
}

const PAGES: Record<string, string> = {
  '/login': htmlPage(
    'Login Fixture',
    `<h1>Sign In</h1>
    <form id="login-form" method="POST" action="/dashboard">
      <label>Username
        <input id="username" name="username" type="text" autocomplete="username" />
      </label>
      <label>Password
        <input id="password" name="password" type="password" autocomplete="current-password" />
      </label>
      <button id="submit" type="submit">Sign In</button>
    </form>
    <script>
      if (new URLSearchParams(window.location.search).has('stay')) {
        document.getElementById('login-form').addEventListener('submit', (e) => e.preventDefault());
      }
    </script>`,
  ),

  '/login-totp': htmlPage(
    'Login + TOTP Fixture',
    `<h1>Sign In with 2FA</h1>
    <form id="totp-form" method="POST" action="/dashboard">
      <label>Username
        <input id="username" name="username" type="text" autocomplete="username" />
      </label>
      <label>Password
        <input id="password" name="password" type="password" autocomplete="current-password" />
      </label>
      <label>2FA Code
        <input id="totp" name="totp" type="text" autocomplete="one-time-code" inputmode="numeric" maxlength="6" />
      </label>
      <button id="submit" type="submit">Verify</button>
    </form>`,
  ),

  '/spa-login': htmlPage(
    'SPA Login Fixture',
    `<h1>SPA Sign In</h1>
    <div id="spa-form" class="panel">
      <label>Email
        <input id="spa-user" name="email" type="email" autocomplete="username" />
      </label>
      <label>Password
        <input id="spa-pass" name="password" type="password" autocomplete="current-password" />
      </label>
      <button id="spa-submit" type="button">Continue</button>
      <pre id="event-log"></pre>
    </div>
    <script>
      const events = { userInput: 0, userChange: 0, passInput: 0, passChange: 0, submitted: 0 };
      const log = document.getElementById('event-log');
      const render = () => { log.textContent = JSON.stringify(events); };
      const u = document.getElementById('spa-user');
      const p = document.getElementById('spa-pass');
      u.addEventListener('input', () => { events.userInput++; render(); });
      u.addEventListener('change', () => { events.userChange++; render(); });
      p.addEventListener('input', () => { events.passInput++; render(); });
      p.addEventListener('change', () => { events.passChange++; render(); });
      document.getElementById('spa-submit').addEventListener('click', () => {
        events.submitted++;
        render();
      });
      render();
    </script>`,
  ),

  '/shadow-login': htmlPage(
    'Shadow DOM Login Fixture',
    `<h1>Shadow DOM Sign In</h1>
    <login-widget id="widget"></login-widget>
    <script>
      class LoginWidget extends HTMLElement {
        constructor() {
          super();
          const shadow = this.attachShadow({ mode: 'open' });
          shadow.innerHTML = \`
            <style>${SHARED_STYLE}</style>
            <form method="POST" action="/dashboard">
              <label>Username
                <input id="shadow-user" name="username" type="text" autocomplete="username" />
              </label>
              <label>Password
                <input id="shadow-pass" name="password" type="password" autocomplete="current-password" />
              </label>
              <button id="shadow-submit" type="submit">Sign In</button>
            </form>
          \`;
        }
      }
      customElements.define('login-widget', LoginWidget);
    </script>`,
  ),

  '/signup': htmlPage(
    'Signup Fixture',
    `<h1>Create Account</h1>
    <form id="signup-form" method="POST" action="/dashboard">
      <label>Email
        <input id="signup-email" name="email" type="email" autocomplete="username" />
      </label>
      <label>New Password
        <input id="new-password" name="new-password" type="password" autocomplete="new-password" />
      </label>
      <label>Confirm Password
        <input id="confirm-password" name="confirm-password" type="password" autocomplete="new-password" />
      </label>
      <button id="signup-submit" type="submit">Create Account</button>
    </form>`,
  ),

  '/passkey': htmlPage(
    'Passkeys Fixture',
    `<h1>Passkey Demo</h1>
    <div class="panel">
      <button id="btn-get" type="button">Sign in with Passkey</button>
      <button id="btn-create" type="button">Create Passkey</button>
      <pre id="passkey-result">idle</pre>
      <pre id="bridge-result">idle</pre>
    </div>
    <script>
      const out = document.getElementById('passkey-result');
      const bridgeOut = document.getElementById('bridge-result');
      window.addEventListener('message', (event) => {
        if (event.source !== window || !event.data || typeof event.data !== 'object') return;
        if (event.data.channel === 'keepasswm-passkeys' && event.data.direction === 'ext->page') {
          bridgeOut.textContent = JSON.stringify({
            ok: Boolean(event.data.ok),
            fallback: Boolean(event.data.fallback),
            error: event.data.error ?? null,
          });
        }
      });

      document.getElementById('btn-get').addEventListener('click', async () => {
        try {
          const cred = await navigator.credentials.get({
            signal: AbortSignal.timeout(1500),
            publicKey: {
              challenge: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
              rpId: window.location.hostname,
              userVerification: 'preferred',
            },
          });
          const clientData = JSON.parse(new TextDecoder().decode(cred.response.clientDataJSON));
          out.textContent = JSON.stringify({
            ok: true,
            op: 'get',
            id: cred.id,
            type: cred.type,
            origin: clientData.origin,
            hasSignature: cred.response.signature.byteLength > 0,
            hasAuthData: cred.response.authenticatorData.byteLength > 0,
          });
        } catch (err) {
          out.textContent = JSON.stringify({ ok: false, error: String(err) });
        }
      });

      document.getElementById('btn-create').addEventListener('click', async () => {
        try {
          const cred = await navigator.credentials.create({
            signal: AbortSignal.timeout(1500),
            publicKey: {
              challenge: new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]),
              rp: { name: 'KeePassWM E2E', id: window.location.hostname },
              user: {
                id: new Uint8Array([42, 43, 44]),
                name: 'alice@example.test',
                displayName: 'Alice Test',
              },
              pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
            },
          });
          const clientData = JSON.parse(new TextDecoder().decode(cred.response.clientDataJSON));
          out.textContent = JSON.stringify({
            ok: true,
            op: 'create',
            id: cred.id,
            type: cred.type,
            origin: clientData.origin,
            transports: cred.response.getTransports(),
            hasAttestation: cred.response.attestationObject.byteLength > 0,
          });
        } catch (err) {
          out.textContent = JSON.stringify({ ok: false, error: String(err) });
        }
      });
    </script>`,
  ),

  '/styled-login': htmlPage(
    'Styled Login Fixture',
    `<style>
      body { perspective: 1000px; }
      .tw-outline-wrap {
        position: relative;
        display: block;
        border-radius: 6px;
        outline: 2px solid #2563eb;
        outline-offset: -2px;
      }
      .tw-outline-outset {
        position: relative;
        display: block;
        border-radius: 8px;
        outline: 2px solid #64748b;
        outline-offset: 2px;
        margin-top: 8px;
      }
      .focus-tint {
        position: absolute;
        inset: 0;
        background: rgba(0, 0, 0, 0.08);
        pointer-events: none;
        border-radius: 6px;
      }
      .placeholder-wrap .fake-ph {
        position: absolute;
        left: 8px;
        right: 0;
        top: 0;
        height: 36px;
        line-height: 36px;
        color: #64748b;
        pointer-events: none;
      }
      .floating-wrap label {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        color: #475569;
      }
      .mui-field { position: relative; }
      .mui-field::before {
        content: "\\00a0";
        position: absolute;
        left: 0;
        right: 0;
        top: 0;
        bottom: 0;
        border-bottom: 1px solid rgba(0, 0, 0, 0.42);
        pointer-events: none;
      }
      .rotated-chevron {
        position: fixed;
        top: 620px;
        left: 40px;
        width: 20px;
        height: 20px;
        transform: rotate(180deg);
        pointer-events: none;
      }
      .rotated-chevron::before {
        content: "\\25be";
        display: block;
      }
      .rotated-diamond {
        position: fixed;
        top: 420px;
        left: 40px;
        width: 16px;
        height: 16px;
        transform: rotate(45deg);
        pointer-events: none;
      }
      .rotated-diamond::before {
        content: "";
        display: block;
        width: 12px;
        height: 12px;
        border-right: 2px solid #334155;
        border-bottom: 2px solid #334155;
      }
      .card-3d {
        position: fixed;
        top: 32px;
        left: 620px;
        width: 200px;
        height: 110px;
        transform: rotateX(1deg);
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
        background: #ffffff;
        padding: 12px;
      }
      .flip-3d {
        position: fixed;
        top: 180px;
        left: 620px;
        width: 200px;
        height: 110px;
        transform: rotateY(180deg);
        transform-style: preserve-3d;
        background: #ffffff;
      }
      .page-shell {
        position: relative;
        padding: 16px;
        border-radius: 10px;
      }
      .decor-bg {
        position: absolute;
        inset: 0;
        background: #eef2ff;
        pointer-events: none;
        border-radius: 10px;
      }
      .page-shell main {
        position: relative;
      }
      .page-shell main::after {
        content: "";
        position: absolute;
        inset: 0;
        background: #2563eb;
        pointer-events: none;
        transform: scale(0);
      }
      #styled-form input {
        box-shadow: 0 7px 29px rgba(100, 100, 111, 0.2);
      }
    </style>
    <h1>Styled Sign In</h1>
    <div class="page-shell">
      <div class="decor-bg" aria-hidden="true"></div>
      <main>
        <form id="styled-form" method="POST" action="/dashboard">
          <div class="tw-outline-wrap">
            <label class="placeholder-wrap mui-field">
              <span class="fake-ph">Username</span>
              <input id="styled-user" name="username" type="text" autocomplete="username" />
            </label>
            <div class="focus-tint" aria-hidden="true"></div>
          </div>
          <div class="tw-outline-outset floating-wrap mui-field">
            <label for="styled-pass"><mat-label>Password</mat-label></label>
            <input id="styled-pass" name="password" type="password" autocomplete="current-password" />
          </div>
          <button id="styled-submit" type="submit">Sign In</button>
        </form>
      </main>
    </div>
    <div class="card-3d" aria-hidden="true"><p>3D card</p></div>
    <div class="flip-3d" aria-hidden="true"><p>3D flip carousel</p></div>
    <i class="rotated-chevron" aria-hidden="true"></i>
    <span class="rotated-diamond" aria-hidden="true"></span>
    <script>
      document.getElementById('styled-form').addEventListener('submit', (e) => e.preventDefault());
    </script>`,
  ),

  '/dashboard': htmlPage(
    'Dashboard Fixture',
    `<h1>Welcome</h1><p id="status">Signed in successfully.</p>`,
  ),
};

function renderDynamicPage(pathname: string, port: number): string | null {
  switch (pathname) {
    case '/iframe-login':
      return htmlPage(
        'Cross-Origin Iframe Login Fixture',
        `<h1>Main Sign In</h1>
        <form id="login-form" method="POST" action="/dashboard">
          <label>Username
            <input id="username" name="username" type="text" autocomplete="username" />
          </label>
          <label>Password
            <input id="password" name="password" type="password" autocomplete="current-password" />
          </label>
          <button id="submit" type="submit">Sign In</button>
        </form>
        <h2>Embedded Third-Party Frame</h2>
        <iframe id="xorigin-frame" src="http://127.0.0.1:${port}/login?stay=1" width="420" height="320"></iframe>`,
      );

    case '/iframe-only-login':
      return htmlPage(
        'Cross-Origin Iframe Only Fixture',
        `<h1>Page Without Top-Level Login Form</h1>
        <p>Only the embedded cross-origin iframe below contains login inputs.</p>
        <iframe id="xorigin-frame" src="http://127.0.0.1:${port}/login?stay=1" width="420" height="320"></iframe>`,
      );

    case '/iframe-passkey':
      return htmlPage(
        'Cross-Origin Passkey Iframe Fixture',
        `<h1>Third-Party Host Embedding Localhost Passkey Frame</h1>
        <iframe
          id="xorigin-passkey"
          src="http://localhost:${port}/passkey"
          allow="publickey-credentials-get *; publickey-credentials-create *"
          width="420"
          height="280"
        ></iframe>`,
      );

    default:
      return null;
  }
}

export async function startFixtureServer(): Promise<FixtureServer> {
  let boundPort = 0;

  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
    const html = PAGES[parsed.pathname] ?? renderDynamicPage(parsed.pathname, boundPort);
    if (!html) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    // Consume POST body before replying so form submission redirects cleanly
    req.resume();
    req.on('end', () => {
      if (req.method === 'POST' && parsed.pathname === '/dashboard') {
        res.writeHead(303, { location: '/dashboard' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind local fixture server');
  }
  boundPort = addr.port;

  return {
    port: addr.port,
    localhostUrl: `http://localhost:${addr.port}`,
    loopbackIpUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
