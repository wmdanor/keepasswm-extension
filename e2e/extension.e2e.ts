import type { Page } from 'puppeteer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  clickInlineGeneratorFill,
  clickInlinePopoverCta,
  clickSaveCardPrimary,
  DELIBERATE_DELAY_MS,
  focusInputTrusted,
  launchExtensionBrowser,
  sleep,
  waitForOverlayHost,
  waitUntil,
  type BrowserSession,
  type BrowserTarget,
} from './browser-harness';
import { startFixtureServer, type FixtureServer } from './fixture-server';
import type { MockEntry } from './mock-keepass-backend';

function selectedTargets(): BrowserTarget[] {
  const raw = (process.env.E2E_BROWSER ?? 'all').toLowerCase();
  if (raw === 'chromium' || raw === 'chrome') return ['chromium'];
  if (raw === 'firefox') return ['firefox'];
  return ['chromium', 'firefox'];
}

function defaultEntries(baseUrl: string): MockEntry[] {
  return [
    {
      uuid: '11111111-1111-4111-8111-111111111111',
      name: 'Example Portal (Primary)',
      url: `${baseUrl}/login`,
      login: 'alice@example.test',
      password: 'Correct-Horse-42!',
      group: 'Accounts',
      totp: '654321',
    },
    {
      uuid: '22222222-2222-4222-8222-222222222222',
      name: 'Example Portal (Admin)',
      url: `${baseUrl}/login`,
      login: 'bob@example.test',
      password: 'Battery-Staple-99!',
      group: 'Work',
    },
    {
      uuid: '33333333-3333-4333-8333-333333333333',
      name: 'Other Site Account',
      url: 'https://other-site.example.test/signin',
      login: 'other@example.test',
      password: 'Other-Password-11!',
      group: 'Other',
    },
  ];
}

let fixtures: FixtureServer;

beforeAll(async () => {
  fixtures = await startFixtureServer();
});

afterAll(async () => {
  await fixtures.close();
});

for (const target of selectedTargets()) {
  describe(`[${target}] KeePassWM extension end-to-end`, () => {
    let session: BrowserSession;
    let activePage: Page | null = null;
    let extraPages: Page[] = [];

    beforeAll(async () => {
      session = await launchExtensionBrowser(target);
      await session.backend.waitForConnection(1);
      await session.backend.waitForAction('change-public-keys');
      await session.backend.waitForAction('get-databasehash');
    });

    afterAll(async () => {
      await session.close();
    });

    beforeEach(async () => {
      session.backend.autoUnlockOnTrigger = true;
      session.backend.entries = defaultEntries(fixtures.localhostUrl);
      if (session.backend.locked) {
        session.backend.clearReceived();
        const unlocked = session.backend.waitForAction('test-associate');
        session.backend.unlock();
        await unlocked.catch(() => {});
      }
      session.backend.clearReceived();
    });

    afterEach(async (ctx) => {
      if (ctx.task.result?.state === 'fail') {
        await session.saveFailureScreenshot(activePage, ctx.task.name);
        for (let i = 0; i < extraPages.length; i++) {
          await session.saveFailureScreenshot(extraPages[i] ?? null, `${ctx.task.name}-extra-${i}`);
        }
      }
      for (const p of [activePage, ...extraPages]) {
        if (p && !p.isClosed()) {
          await p.close().catch(() => {});
        }
      }
      activePage = null;
      extraPages = [];
    });

    it('pairs via native messaging from the inline popover and autofills a login form', async () => {
      const page = await session.newPage(`${fixtures.localhostUrl}/login`);
      activePage = page;
      await waitForOverlayHost(page);

      // Security invariant: page scripts cannot inspect the closed Shadow DOM host
      const hostExposedShadow = await page.evaluate(() => {
        const host = document.querySelector('html > div[popover="manual"]');
        return host ? host.shadowRoot !== null : null;
      });
      expect(hostExposedShadow).toBe(false);

      // Focus input with a trusted user click -> popover opens in "unassociated" state
      const userRect = await focusInputTrusted(page, '#username');
      await sleep(DELIBERATE_DELAY_MS);

      // Click "Connect Database" inside the inline popover -> triggers NaCl `associate` + `get-logins`
      const assocPromise = session.backend.waitForAction('associate');
      const loginsPromise = session.backend.waitForAction('get-logins');
      await clickInlinePopoverCta(page, userRect);

      const assocReq = await assocPromise;
      expect(typeof assocReq.payload.idKey).toBe('string');
      expect(session.backend.storedKeys.size).toBe(1);

      const loginsReq = await loginsPromise;
      expect(String(loginsReq.payload.url)).toContain(fixtures.localhostUrl);

      // After pairing, entries are loaded into the open popover -> deliberate Enter fills entry #1
      await sleep(DELIBERATE_DELAY_MS);
      await page.keyboard.press('Enter');

      await waitUntil(async () => {
        const vals = await page.evaluate(() => ({
          user: (document.querySelector('#username') as HTMLInputElement).value,
          pass: (document.querySelector('#password') as HTMLInputElement).value,
        }));
        return vals.user === 'alice@example.test' && vals.pass === 'Correct-Horse-42!';
      }, { label: 'filled first login entry' });
    });

    it('navigates multiple entries with ArrowDown/Enter and fills TOTP codes', async () => {
      const page = await session.newPage(`${fixtures.localhostUrl}/login?stay=1`);
      activePage = page;
      await waitForOverlayHost(page);

      // Programmatic focus without a trusted user gesture must NOT open the popover or allow Enter to fill
      await page.evaluate(() => {
        (document.querySelector('#username') as HTMLInputElement).focus();
      });
      await sleep(DELIBERATE_DELAY_MS);
      await page.keyboard.press('Enter');
      await sleep(100);
      const afterSynthetic = await page.evaluate(
        () => (document.querySelector('#username') as HTMLInputElement).value,
      );
      expect(afterSynthetic).toBe('');

      // Blur first so the trusted click below triggers a real focusin transition
      await page.click('h1');

      // Trusted click opens popover -> ArrowDown selects second entry (Bob) -> Enter fills Bob
      const loginsPromise = session.backend.waitForAction('get-logins');
      await focusInputTrusted(page, '#username');
      await loginsPromise;
      await sleep(DELIBERATE_DELAY_MS);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');

      await waitUntil(async () => {
        const vals = await page.evaluate(() => ({
          user: (document.querySelector('#username') as HTMLInputElement).value,
          pass: (document.querySelector('#password') as HTMLInputElement).value,
        }));
        return vals.user === 'bob@example.test' && vals.pass === 'Battery-Staple-99!';
      }, { label: 'filled second login entry via ArrowDown' });

      // On /login-totp, filling Alice's entry also fetches live TOTP via `get-totp`
      await page.goto(`${fixtures.localhostUrl}/login-totp`, { waitUntil: 'domcontentloaded' });
      await waitForOverlayHost(page);
      session.backend.clearReceived();

      const totpLogins = session.backend.waitForAction('get-logins');
      await focusInputTrusted(page, '#username');
      await totpLogins;
      await sleep(DELIBERATE_DELAY_MS);

      const totpReqPromise = session.backend.waitForAction('get-totp');
      await page.keyboard.press('Enter');
      const totpReq = await totpReqPromise;
      expect(totpReq.payload.uuid).toBe('11111111-1111-4111-8111-111111111111');

      await waitUntil(async () => {
        const vals = await page.evaluate(() => ({
          user: (document.querySelector('#username') as HTMLInputElement).value,
          pass: (document.querySelector('#password') as HTMLInputElement).value,
          totp: (document.querySelector('#totp') as HTMLInputElement).value,
        }));
        return (
          vals.user === 'alice@example.test' &&
          vals.pass === 'Correct-Horse-42!' &&
          vals.totp === '654321'
        );
      }, { label: 'filled username, password, and TOTP' });
    });

    it('isolates credentials by origin (does not offer localhost logins on 127.0.0.1)', async () => {
      const page = await session.newPage(`${fixtures.loopbackIpUrl}/login?stay=1`);
      activePage = page;
      await waitForOverlayHost(page);

      const loginsPromise = session.backend.waitForAction('get-logins');
      await focusInputTrusted(page, '#username');
      const req = await loginsPromise;
      expect(String(req.payload.url)).toContain(fixtures.loopbackIpUrl);

      await sleep(DELIBERATE_DELAY_MS);
      await page.keyboard.press('Enter');
      await sleep(150);

      const vals = await page.evaluate(() => ({
        user: (document.querySelector('#username') as HTMLInputElement).value,
        pass: (document.querySelector('#password') as HTMLInputElement).value,
      }));
      expect(vals).toEqual({ user: '', pass: '' });
    });

    it('autofills SPA controlled inputs (dispatching input/change events) and Shadow DOM forms', async () => {
      // 1. SPA controlled inputs
      const page = await session.newPage(`${fixtures.localhostUrl}/spa-login`);
      activePage = page;
      await waitForOverlayHost(page);

      const spaLogins = session.backend.waitForAction('get-logins');
      await focusInputTrusted(page, '#spa-user');
      await spaLogins;
      await sleep(DELIBERATE_DELAY_MS);
      await page.keyboard.press('Enter');

      await waitUntil(async () => {
        const state = await page.evaluate(() => ({
          user: (document.querySelector('#spa-user') as HTMLInputElement).value,
          pass: (document.querySelector('#spa-pass') as HTMLInputElement).value,
          events: JSON.parse(document.querySelector('#event-log')?.textContent ?? '{}') as Record<
            string,
            number
          >,
        }));
        return (
          state.user === 'alice@example.test' &&
          state.pass === 'Correct-Horse-42!' &&
          (state.events.userInput ?? 0) > 0 &&
          (state.events.userChange ?? 0) > 0 &&
          (state.events.passInput ?? 0) > 0 &&
          (state.events.passChange ?? 0) > 0
        );
      }, { label: 'SPA input and change events after autofill' });

      // 2. Shadow DOM login form
      await page.goto(`${fixtures.localhostUrl}/shadow-login`, { waitUntil: 'domcontentloaded' });
      await waitForOverlayHost(page);
      session.backend.clearReceived();

      const shadowLogins = session.backend.waitForAction('get-logins');
      await focusInputTrusted(page, '#shadow-user', '#widget');
      await shadowLogins;
      await sleep(DELIBERATE_DELAY_MS);
      await page.keyboard.press('Enter');

      await waitUntil(async () => {
        const vals = await page.evaluate(() => {
          const shadow = document.querySelector('#widget')!.shadowRoot!;
          return {
            user: (shadow.querySelector('#shadow-user') as HTMLInputElement).value,
            pass: (shadow.querySelector('#shadow-pass') as HTMLInputElement).value,
          };
        });
        return vals.user === 'alice@example.test' && vals.pass === 'Correct-Horse-42!';
      }, { label: 'Shadow DOM login autofill' });
    });

    it('autofills styled forms with rounded outlines, 3D CSS, subtle focus tints, overlay placeholders, MUI underlines, and rotated icons, while blocking opaque covers', async () => {
      const page = await session.newPage(`${fixtures.localhostUrl}/styled-login`);
      activePage = page;
      await waitForOverlayHost(page);

      const styledLogins = session.backend.waitForAction('get-logins');
      await focusInputTrusted(page, '#styled-user');
      await styledLogins;
      await sleep(DELIBERATE_DELAY_MS);
      await page.keyboard.press('Enter');

      await waitUntil(async () => {
        const vals = await page.evaluate(() => ({
          user: (document.querySelector('#styled-user') as HTMLInputElement).value,
          pass: (document.querySelector('#styled-pass') as HTMLInputElement).value,
        }));
        return vals.user === 'alice@example.test' && vals.pass === 'Correct-Horse-42!';
      }, { label: 'styled login form autofill' });

      // Adding an opaque pointer-events: none cover over the inputs must still refuse autofill
      await page.evaluate(() => {
        (document.querySelector('#styled-user') as HTMLInputElement).value = '';
        (document.querySelector('#styled-pass') as HTMLInputElement).value = '';
        const cover = document.createElement('div');
        cover.id = 'opaque-cover';
        cover.style.cssText =
          'position:fixed;inset:0;background:#fff;pointer-events:none;z-index:9999';
        document.body.appendChild(cover);
      });
      await focusInputTrusted(page, '#styled-user');
      await sleep(DELIBERATE_DELAY_MS);
      await page.keyboard.press('Enter');
      await sleep(150);

      const blockedVals = await page.evaluate(() => ({
        user: (document.querySelector('#styled-user') as HTMLInputElement).value,
        pass: (document.querySelector('#styled-pass') as HTMLInputElement).value,
      }));
      expect(blockedVals).toEqual({ user: '', pass: '' });
    });

    it('generates and fills a matching strong password into new-password and confirm fields', async () => {
      // Keep entry list empty on this origin so the inline popover layout is deterministic
      session.backend.entries = [];

      const page = await session.newPage(`${fixtures.localhostUrl}/signup`);
      activePage = page;
      await waitForOverlayHost(page);

      const loginsPromise = session.backend.waitForAction('get-logins');
      const newPassRect = await focusInputTrusted(page, '#new-password');
      await loginsPromise;
      await sleep(DELIBERATE_DELAY_MS);

      await clickInlineGeneratorFill(page, newPassRect);

      const filled = await waitUntil(async () => {
        const vals = await page.evaluate(() => ({
          pw: (document.querySelector('#new-password') as HTMLInputElement).value,
          confirm: (document.querySelector('#confirm-password') as HTMLInputElement).value,
        }));
        return vals.pw.length >= 20 && vals.pw === vals.confirm ? vals : null;
      }, { label: 'generated password in new-password and confirm-password' });

      expect(filled.pw.length).toBe(20);
      expect(filled.confirm).toBe(filled.pw);
    });

    it('offers and saves a new login after form submission, and updates an existing login on password change', async () => {
      // 1. New login via traditional <form> POST -> redirect to /dashboard
      const page = await session.newPage(`${fixtures.localhostUrl}/login`);
      activePage = page;
      await waitForOverlayHost(page);

      await page.click('#username');
      await page.keyboard.press('Escape');
      await page.type('#username', 'carol@example.test');
      await page.click('#password');
      await page.keyboard.press('Escape');
      await page.type('#password', 'BrandNew-Pass-77!');

      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.click('#submit'),
      ]);
      expect(page.url()).toContain('/dashboard');

      // Save card appears on /dashboard after redirect -> click "Save Login"
      const savePromise = session.backend.waitForAction('set-login');
      await clickSaveCardPrimary(page);
      const saveReq = await savePromise;

      expect(saveReq.payload.login).toBe('carol@example.test');
      expect(saveReq.payload.password).toBe('BrandNew-Pass-77!');
      expect(saveReq.payload.uuid).toBeUndefined();

      // 2. Existing user with changed password on SPA form -> Update Password sends Alice's uuid
      await page.goto(`${fixtures.localhostUrl}/spa-login`, { waitUntil: 'domcontentloaded' });
      await waitForOverlayHost(page);
      session.backend.clearReceived();

      await page.click('#spa-user');
      await page.keyboard.press('Escape');
      await page.type('#spa-user', 'alice@example.test');
      await page.click('#spa-pass');
      await page.keyboard.press('Escape');
      await page.type('#spa-pass', 'Updated-Pass-88!');
      await page.click('#spa-submit');

      // SPA save card appears after the 700ms beat in src/content/index.ts
      await sleep(850);
      const updatePromise = session.backend.waitForAction('set-login');
      await clickSaveCardPrimary(page);
      const updateReq = await updatePromise;

      expect(updateReq.payload.login).toBe('alice@example.test');
      expect(updateReq.payload.password).toBe('Updated-Pass-88!');
      expect(updateReq.payload.uuid).toBe('11111111-1111-4111-8111-111111111111');
    });

    it('drops credentials on database-locked, recovers on database-unlocked, and auto-heals after proxy disconnect', async () => {
      const page = await session.newPage(`${fixtures.localhostUrl}/login?stay=1`);
      activePage = page;
      await waitForOverlayHost(page);

      // Populate state.entries in the content script first so locking must drop already-loaded logins
      session.backend.clearReceived();
      const initialLogins = session.backend.waitForAction('get-logins');
      await focusInputTrusted(page, '#username');
      await initialLogins;
      await sleep(DELIBERATE_DELAY_MS);

      // Push database-locked -> cached entries must be cleared so Enter does not fill
      session.backend.autoUnlockOnTrigger = false;
      session.backend.lock();
      await sleep(400);

      await page.keyboard.press('Enter');
      await sleep(300);

      const afterLockEnter = await page.evaluate(() => ({
        user: (document.querySelector('#username') as HTMLInputElement).value,
        pass: (document.querySelector('#password') as HTMLInputElement).value,
      }));
      expect(afterLockEnter).toEqual({ user: '', pass: '' });

      // Re-focusing while locked must also not fill any credentials
      await page.click('h1');
      await focusInputTrusted(page, '#username');
      await sleep(DELIBERATE_DELAY_MS);
      await page.keyboard.press('Enter');
      await sleep(150);

      const afterRefocusLocked = await page.evaluate(() => ({
        user: (document.querySelector('#username') as HTMLInputElement).value,
        pass: (document.querySelector('#password') as HTMLInputElement).value,
      }));
      expect(afterRefocusLocked).toEqual({ user: '', pass: '' });

      // Push database-unlocked -> extension auto-wakes with test-associate
      session.backend.autoUnlockOnTrigger = true;
      const reAuthPromise = session.backend.waitForAction('test-associate');
      session.backend.unlock();
      await reAuthPromise;

      // Simulate native proxy crash -> focusing input auto-wakes on a brand-new native host connection
      const prevConns = session.backend.connectionCount;
      session.backend.dropConnections();
      await sleep(250);

      await page.goto(`${fixtures.localhostUrl}/login?stay=1`, { waitUntil: 'domcontentloaded' });
      await waitForOverlayHost(page);
      session.backend.clearReceived();

      const reconnectConn = session.backend.waitForConnection(prevConns + 1);
      const loginsAfterHeal = session.backend.waitForAction('get-logins');
      await focusInputTrusted(page, '#username');

      await reconnectConn;
      await loginsAfterHeal;
      await sleep(DELIBERATE_DELAY_MS);
      await page.keyboard.press('Enter');

      await waitUntil(async () => {
        const vals = await page.evaluate(() => ({
          user: (document.querySelector('#username') as HTMLInputElement).value,
          pass: (document.querySelector('#password') as HTMLInputElement).value,
        }));
        return vals.user === 'alice@example.test' && vals.pass === 'Correct-Horse-42!';
      }, { label: 'autofill after proxy disconnect and auto-wake' });
    });

    it('bridges WebAuthn passkeys-get and passkeys-register over native messaging on localhost', async () => {
      const page = await session.newPage(`${fixtures.localhostUrl}/passkey`);
      activePage = page;

      // 1. navigator.credentials.get -> passkeys-get
      const getReqPromise = session.backend.waitForAction('passkeys-get');
      await page.click('#btn-get');
      const getReq = await getReqPromise;
      expect(getReq.payload.origin).toBe(fixtures.localhostUrl);

      const getResult = await waitUntil(async () => {
        const raw = await page.evaluate(() => document.querySelector('#passkey-result')?.textContent ?? '');
        if (!raw.startsWith('{')) return null;
        return JSON.parse(raw) as Record<string, unknown>;
      }, { label: 'passkeys-get DOM result' });

      expect(getResult).toMatchObject({
        ok: true,
        op: 'get',
        id: 'e2e-passkey-cred-id',
        type: 'public-key',
        origin: fixtures.localhostUrl,
        hasSignature: true,
        hasAuthData: true,
      });

      // 2. navigator.credentials.create -> passkeys-register
      const regReqPromise = session.backend.waitForAction('passkeys-register');
      await page.click('#btn-create');
      const regReq = await regReqPromise;
      expect(regReq.payload.origin).toBe(fixtures.localhostUrl);

      const createResult = await waitUntil(async () => {
        const raw = await page.evaluate(() => document.querySelector('#passkey-result')?.textContent ?? '');
        if (!raw.startsWith('{')) return null;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        return parsed.op === 'create' ? parsed : null;
      }, { label: 'passkeys-register DOM result' });

      expect(createResult).toMatchObject({
        ok: true,
        op: 'create',
        id: 'e2e-new-passkey-id',
        type: 'public-key',
        origin: fixtures.localhostUrl,
        transports: ['internal'],
        hasAttestation: true,
      });
    });

    it('blocks WebAuthn passkey requests from a cross-origin embedded iframe before reaching the backend', async () => {
      // Outer page is 127.0.0.1 embedding a localhost/passkey iframe so passkeys-page.js injects
      // into the iframe and exercises assertSameOriginWithAncestors in the background script.
      const page = await session.newPage(`${fixtures.loopbackIpUrl}/iframe-passkey`);
      activePage = page;

      const iframe = await waitUntil(
        () => page.frames().find((f) => f.url().startsWith(`${fixtures.localhostUrl}/passkey`)) ?? null,
        { label: 'cross-origin localhost passkey iframe' },
      );
      await waitUntil(
        async () =>
          (await page.evaluate(() => document.readyState === 'complete')) &&
          (await iframe.evaluate(() => document.readyState === 'complete')),
        { label: 'cross-origin localhost passkey iframe load' },
      );
      await iframe.waitForSelector('#btn-get');
      await iframe.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
      session.backend.clearReceived();

      await iframe.click('#btn-get');

      const bridgeMsg = await waitUntil(async () => {
        const raw = await iframe.evaluate(
          () => document.querySelector('#bridge-result')?.textContent ?? '',
        );
        if (!raw.startsWith('{')) return null;
        return JSON.parse(raw) as { ok: boolean; fallback: boolean; error: string | null };
      }, { label: 'passkey bridge rejection inside cross-origin iframe' });

      expect(bridgeMsg.ok).toBe(false);
      expect(bridgeMsg.fallback).toBe(true);
      expect(bridgeMsg.error).toContain('embedded third-party frames');

      // Confirm no passkey request was forwarded to the native messaging backend
      await sleep(200);
      expect(
        session.backend.received.filter(
          (r) => r.action === 'passkeys-get' || r.action === 'passkeys-register',
        ),
      ).toHaveLength(0);
    });

    if (target === 'chromium') {
      it('drives the real toolbar popup (Suggestions fill, Vault search, Generator, Lock/Unlock)', async () => {
        const page = await session.newPage(`${fixtures.localhostUrl}/login`);
        activePage = page;
        await waitForOverlayHost(page);

        // Open real toolbar popup for the active /login tab
        let popup = await session.openPopup(page);
        extraPages.push(popup);
        await waitUntil(async () => {
          const text = await popup.evaluate(() => document.body.innerText);
          return text.includes('Connected') && text.includes('Example Portal (Primary)');
        }, { label: 'popup Connected state and suggestions' });

        // Click "Fill" on the first suggestion -> fills active tab and closes popup
        await popup.evaluate(() => {
          const btn = [...document.querySelectorAll('.entry-card button')].find(
            (b) => b.textContent?.trim() === 'Fill',
          ) as HTMLButtonElement | undefined;
          btn?.click();
        });

        await waitUntil(async () => {
          const vals = await page.evaluate(() => ({
            user: (document.querySelector('#username') as HTMLInputElement).value,
            pass: (document.querySelector('#password') as HTMLInputElement).value,
          }));
          return vals.user === 'alice@example.test' && vals.pass === 'Correct-Horse-42!';
        }, { label: 'active tab filled from toolbar popup' });

        // Re-open popup to test Vault search, Details reveal, Copy, Generator, and Lock/Unlock
        popup = await session.openPopup(page);
        extraPages = [popup];
        await waitUntil(async () => {
          const text = await popup.evaluate(() => document.body.innerText);
          return text.includes('Connected');
        }, { label: 're-opened popup Connected state' });

        // Switch to Vault tab and search
        const vaultReqPromise = session.backend.waitForAction('get-database-entries');
        await popup.evaluate(() => {
          const tab = [...document.querySelectorAll('[role="tab"]')].find(
            (b) => b.textContent?.trim() === 'Vault',
          ) as HTMLButtonElement | undefined;
          tab?.click();
        });
        await vaultReqPromise;

        await waitUntil(async () => {
          const text = await popup.evaluate(() => document.body.innerText);
          return text.includes('Other Site Account') && text.includes('Example Portal (Primary)');
        }, { label: 'vault entries listed' });

        await popup.type('.search-input', 'Admin');
        await waitUntil(async () => {
          const rows = await popup.evaluate(() =>
            [...document.querySelectorAll('.vault-row .entry-title')].map((el) => el.textContent),
          );
          return rows.length === 1 && rows[0] === 'Example Portal (Admin)';
        }, { label: 'filtered vault list' });

        // Open item details and reveal password
        await popup.click('.vault-row');
        await waitUntil(async () => {
          const text = await popup.evaluate(() => document.body.innerText);
          return text.includes('bob@example.test') && text.includes('••••••••••••');
        }, { label: 'item detail view loaded' });

        await popup.evaluate(() => {
          const showBtn = [...document.querySelectorAll('button')].find(
            (b) => b.textContent?.trim() === 'Show',
          ) as HTMLButtonElement | undefined;
          showBtn?.click();
        });
        await waitUntil(async () => {
          const text = await popup.evaluate(() => document.body.innerText);
          return text.includes('Battery-Staple-99!');
        }, { label: 'revealed password in details view' });

        // Copy username and confirm toast
        await popup.evaluate(() => {
          const copyBtn = [...document.querySelectorAll('.field-item button')].find(
            (b) => b.textContent?.trim() === 'Copy',
          ) as HTMLButtonElement | undefined;
          copyBtn?.click();
        });
        await waitUntil(async () => {
          const text = await popup.evaluate(() => document.querySelector('.toast')?.textContent ?? '');
          return text.includes('Copied username');
        }, { label: 'copy toast displayed' });

        // Back -> Generator tab -> verify passphrase toggle
        await popup.click('.detail-back');
        await popup.evaluate(() => {
          const tab = [...document.querySelectorAll('[role="tab"]')].find(
            (b) => b.textContent?.trim() === 'Generator',
          ) as HTMLButtonElement | undefined;
          tab?.click();
        });
        await waitUntil(async () => {
          const text = await popup.evaluate(() => document.body.innerText);
          return text.includes('Copy Password') && text.includes('Passphrase');
        }, { label: 'generator tab rendered' });

        // Switch back to Suggestions so the locked state card replaces site suggestions on lock
        await popup.evaluate(() => {
          const tab = [...document.querySelectorAll('[role="tab"]')].find((b) =>
            b.textContent?.trim().startsWith('Suggestions'),
          ) as HTMLButtonElement | undefined;
          tab?.click();
        });

        // Lock database from header button -> Locked state -> Unlock back to Connected
        const lockPromise = session.backend.waitForAction('lock-database');
        await popup.click('button[title="Lock KeePassWM database"]');
        await lockPromise;

        await waitUntil(async () => {
          const text = await popup.evaluate(() => document.body.innerText);
          return text.includes('Locked') && text.includes('KeePassWM is Locked');
        }, { label: 'locked card in popup' });

        await popup.evaluate(() => {
          const unlockBtn = [...document.querySelectorAll('button')].find(
            (b) => b.textContent?.trim() === 'Unlock KeePassWM',
          ) as HTMLButtonElement | undefined;
          unlockBtn?.click();
        });
        await waitUntil(async () => {
          const text = await popup.evaluate(() => document.body.innerText);
          return text.includes('Connected');
        }, { label: 'recovered to Connected after unlock' });
      });

      it('persists settings changes on the real options page', async () => {
        const optionsPage = await session.openOptions();
        extraPages.push(optionsPage);

        await waitUntil(async () => {
          const text = await optionsPage.evaluate(() => document.body.innerText);
          return text.includes('KeePassWM Settings') && text.includes('Phase: ready');
        }, { label: 'options page ready status' });

        // Change Theme select to "dark" and verify persistence across reload
        await optionsPage.select('select.select-input', 'dark');
        await waitUntil(async () => {
          const attr = await optionsPage.evaluate(() =>
            document.documentElement.getAttribute('data-theme'),
          );
          return attr === 'dark';
        }, { label: 'dark theme applied' });

        await optionsPage.reload({ waitUntil: 'domcontentloaded' });
        await waitUntil(async () => {
          const state = await optionsPage.evaluate(() => ({
            attr: document.documentElement.getAttribute('data-theme'),
            val: (document.querySelector('select.select-input') as HTMLSelectElement | null)?.value,
          }));
          return state.attr === 'dark' && state.val === 'dark';
        }, { label: 'dark theme persisted after reload' });

        // Restore system theme
        await optionsPage.select('select.select-input', 'system');
      });

      it('keeps toolbar popup Fill out of embedded cross-origin iframes', async () => {
        // 1. Main localhost form + cross-origin 127.0.0.1 iframe -> fills main form only
        const page = await session.newPage(`${fixtures.localhostUrl}/iframe-login`);
        activePage = page;
        await waitForOverlayHost(page);

        const xoriginFrame = await waitUntil(
          () => page.frames().find((f) => f.url().startsWith(`${fixtures.loopbackIpUrl}/login`)) ?? null,
          { label: 'cross-origin 127.0.0.1 login iframe' },
        );
        await xoriginFrame.waitForSelector('html > div[popover="manual"]', { timeout: 8_000 });

        let popup = await session.openPopup(page);
        extraPages.push(popup);
        await waitUntil(async () => {
          const text = await popup.evaluate(() => document.body.innerText);
          return text.includes('Connected') && text.includes('Example Portal (Primary)');
        }, { label: 'popup suggestions on /iframe-login' });

        await popup.evaluate(() => {
          const btn = [...document.querySelectorAll('.entry-card button')].find(
            (b) => b.textContent?.trim() === 'Fill',
          ) as HTMLButtonElement | undefined;
          btn?.click();
        });

        await waitUntil(async () => {
          const vals = await page.evaluate(() => ({
            user: (document.querySelector('#username') as HTMLInputElement).value,
            pass: (document.querySelector('#password') as HTMLInputElement).value,
          }));
          return vals.user === 'alice@example.test' && vals.pass === 'Correct-Horse-42!';
        }, { label: 'main localhost form filled from popup' });

        await sleep(200);
        const iframeValsAfterMainFill = await xoriginFrame.evaluate(() => ({
          user: (document.querySelector('#username') as HTMLInputElement).value,
          pass: (document.querySelector('#password') as HTMLInputElement).value,
        }));
        expect(iframeValsAfterMainFill).toEqual({ user: '', pass: '' });

        // 2. No top-level form + cross-origin 127.0.0.1 iframe -> fillInTab must NOT fall through to iframe
        await page.goto(`${fixtures.localhostUrl}/iframe-only-login`, {
          waitUntil: 'domcontentloaded',
        });
        const iframeOnlyFrame = await waitUntil(
          () => page.frames().find((f) => f.url().startsWith(`${fixtures.loopbackIpUrl}/login`)) ?? null,
          { label: 'cross-origin 127.0.0.1 iframe on /iframe-only-login' },
        );
        await iframeOnlyFrame.waitForSelector('html > div[popover="manual"]', { timeout: 8_000 });

        popup = await session.openPopup(page);
        extraPages = [popup];
        await waitUntil(async () => {
          const text = await popup.evaluate(() => document.body.innerText);
          return text.includes('Connected') && text.includes('Example Portal (Primary)');
        }, { label: 'popup suggestions on /iframe-only-login' });

        await popup.evaluate(() => {
          const btn = [...document.querySelectorAll('.entry-card button')].find(
            (b) => b.textContent?.trim() === 'Fill',
          ) as HTMLButtonElement | undefined;
          btn?.click();
        });

        await waitUntil(async () => {
          const toast = await popup.evaluate(() => document.querySelector('.toast')?.textContent ?? '');
          return toast.includes('No matching field found on this page');
        }, { label: 'popup no-matching-field toast when only cross-origin iframe has a form' });

        const iframeOnlyVals = await iframeOnlyFrame.evaluate(() => ({
          user: (document.querySelector('#username') as HTMLInputElement).value,
          pass: (document.querySelector('#password') as HTMLInputElement).value,
        }));
        expect(iframeOnlyVals).toEqual({ user: '', pass: '' });
      });
    }
  });
}
