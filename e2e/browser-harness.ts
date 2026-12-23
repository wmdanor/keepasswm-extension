import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer, { type Browser, type Extension, type Page } from 'puppeteer';
import { MockKeePassBackend } from './mock-keepass-backend';

export type BrowserTarget = 'chromium' | 'firefox';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SHIM_SCRIPT = path.resolve(__dirname, 'native-proxy-shim.mjs');
const ARTIFACTS_DIR = path.resolve(REPO_ROOT, 'e2e-artifacts');

const NATIVE_HOST_NAME = 'io.github.wmdanor.keepasswm';
const CHROMIUM_EXTENSION_ID = 'mmcienfgemainnfncakgjkfbjjnihbnh';
const FIREFOX_EXTENSION_ID = 'keepasswm@wmdanor.dev';

/** Matches MIN_REACTION_MS (350ms) in src/content/index.ts plus IPC round-trip margin for CI runners. */
export const DELIBERATE_DELAY_MS = 650;

export const VIEWPORT = { width: 1280, height: 800 };

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitUntil<T>(
  check: () => Promise<T | false | null | undefined> | T | false | null | undefined,
  options?: { timeoutMs?: number; intervalMs?: number; label?: string },
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? 8_000;
  const intervalMs = options?.intervalMs ?? 50;
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;

  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }

  const suffix = lastErr instanceof Error ? `: ${lastErr.message}` : '';
  throw new Error(`Timed out waiting for ${options?.label ?? 'condition'}${suffix}`);
}

export interface BrowserSession {
  readonly target: BrowserTarget;
  readonly browser: Browser;
  readonly extension: Extension;
  readonly backend: MockKeePassBackend;
  readonly tempDir: string;
  newPage(url?: string): Promise<Page>;
  openPopup(activePage: Page): Promise<Page>;
  openOptions(): Promise<Page>;
  saveFailureScreenshot(page: Page | null, name: string): Promise<string | null>;
  close(): Promise<void>;
}

export async function launchExtensionBrowser(target: BrowserTarget): Promise<BrowserSession> {
  const distDir = path.resolve(REPO_ROOT, 'dist', target);
  if (!existsSync(path.join(distDir, 'manifest.json'))) {
    throw new Error(`Built extension missing at ${distDir}. Run "npm run build" before E2E tests.`);
  }

  const tempDir = mkdtempSync(path.join(os.tmpdir(), `keepasswm-e2e-${target}-`));
  const socketPath = path.join(tempDir, 'mock-keepass.sock');
  const launcherPath = path.join(tempDir, 'mock-proxy.sh');

  writeFileSync(
    launcherPath,
    `#!/usr/bin/env bash\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(SHIM_SCRIPT)} ${JSON.stringify(socketPath)}\n`,
    { mode: 0o755 },
  );
  chmodSync(launcherPath, 0o755);

  const backend = new MockKeePassBackend();
  await backend.listen(socketPath);

  let browser: Browser;
  if (target === 'chromium') {
    const userDataDir = path.join(tempDir, 'chromium-profile');
    const nmhDir = path.join(userDataDir, 'NativeMessagingHosts');
    mkdirSync(nmhDir, { recursive: true });
    writeFileSync(
      path.join(nmhDir, `${NATIVE_HOST_NAME}.json`),
      JSON.stringify(
        {
          name: NATIVE_HOST_NAME,
          description: 'KeePassWM E2E mock native messaging host',
          path: launcherPath,
          type: 'stdio',
          allowed_origins: [`chrome-extension://${CHROMIUM_EXTENSION_ID}/`],
        },
        null,
        2,
      ),
    );

    browser = await puppeteer.launch({
      browser: 'chrome',
      headless: true,
      pipe: true,
      enableExtensions: true,
      userDataDir,
      defaultViewport: VIEWPORT,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--no-first-run',
        '--no-default-browser-check',
        `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
      ],
    });
  } else {
    const fakeHome = path.join(tempDir, 'firefox-home');
    const nmhDir = path.join(fakeHome, '.mozilla', 'native-messaging-hosts');
    mkdirSync(nmhDir, { recursive: true });
    writeFileSync(
      path.join(nmhDir, `${NATIVE_HOST_NAME}.json`),
      JSON.stringify(
        {
          name: NATIVE_HOST_NAME,
          description: 'KeePassWM E2E mock native messaging host',
          path: launcherPath,
          type: 'stdio',
          allowed_extensions: [FIREFOX_EXTENSION_ID],
        },
        null,
        2,
      ),
    );

    browser = await puppeteer.launch({
      browser: 'firefox',
      headless: true,
      defaultViewport: VIEWPORT,
      env: { ...process.env, HOME: fakeHome },
      args: [`--width=${VIEWPORT.width}`, `--height=${VIEWPORT.height}`],
    });
  }

  const extension = await browser.installExtension(distDir);

  return {
    target,
    browser,
    extension,
    backend,
    tempDir,

    async newPage(url?: string): Promise<Page> {
      const page = await browser.newPage();
      await page.setViewport(VIEWPORT);
      if (url) {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
      }
      return page;
    },

    async openPopup(activePage: Page): Promise<Page> {
      if (target !== 'chromium') {
        throw new Error('openPopup() is only supported in Chromium (Firefox BiDi does not expose toolbar popups)');
      }
      await activePage.bringToFront();
      await extension.triggerAction(activePage);
      return waitUntil(
        async () => {
          const pages = await extension.pages();
          return pages.find((p) => p.url().includes('/popup/index.html')) ?? null;
        },
        { label: 'extension toolbar popup page' },
      );
    },

    async openOptions(): Promise<Page> {
      if (target !== 'chromium') {
        throw new Error('openOptions() is only supported in Chromium (Firefox BiDi blocks moz-extension:// navigation)');
      }
      const page = await browser.newPage();
      await page.setViewport(VIEWPORT);
      await page.goto(`chrome-extension://${CHROMIUM_EXTENSION_ID}/options/index.html`, {
        waitUntil: 'domcontentloaded',
      });
      return page;
    },

    async saveFailureScreenshot(page: Page | null, name: string): Promise<string | null> {
      if (!page || page.isClosed()) return null;
      mkdirSync(ARTIFACTS_DIR, { recursive: true });
      const safe = name.replace(/[^a-zA-Z0-9._-]+/g, '_');
      const file = path.join(ARTIFACTS_DIR, `${target}-${safe}.png`);
      try {
        await page.screenshot({ path: file });
        return file;
      } catch {
        return null;
      }
    },

    async close(): Promise<void> {
      try {
        await browser.close();
      } finally {
        await backend.close();
        rmSync(tempDir, { recursive: true, force: true });
      }
    },
  };
}

/** Waits for the content script to mount its closed Shadow DOM overlay host on a form page. */
export async function waitForOverlayHost(page: Page): Promise<void> {
  await page.waitForSelector('html > div[popover="manual"]', { timeout: 8_000 });
}

interface BoxRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** Returns viewport bounding box of an element, piercing an optional shadow host selector. */
export async function getInputRect(
  page: Page,
  selector: string,
  shadowHostSelector?: string,
): Promise<BoxRect> {
  const rect = await page.evaluate(
    (sel: string, hostSel: string | undefined) => {
      const root: ParentNode = hostSel
        ? (document.querySelector(hostSel)?.shadowRoot ?? document)
        : document;
      const el = root.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        top: r.top,
        left: r.left,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      };
    },
    selector,
    shadowHostSelector,
  );
  if (!rect) {
    throw new Error(`Input not found: ${shadowHostSelector ? `${shadowHostSelector} >>> ` : ''}${selector}`);
  }
  return rect;
}

/**
 * Clicks an input with a real trusted mouse event (not hitting the right-side shield badge),
 * opening the inline autofill popover.
 */
export async function focusInputTrusted(
  page: Page,
  selector: string,
  shadowHostSelector?: string,
): Promise<BoxRect> {
  const rect = await getInputRect(page, selector, shadowHostSelector);
  // Click left-of-center so we never hit the inline shield icon on the right edge
  await page.mouse.click(rect.left + 24, rect.top + rect.height / 2);
  return rect;
}

/**
 * Clicks the primary CTA button inside the inline popover ("Connect Database", "Unlock KeePassWM",
 * or "Wake & Reconnect"), positioned deterministically below the active input.
 */
export async function clickInlinePopoverCta(page: Page, inputRect: BoxRect): Promise<void> {
  const popWidth = Math.max(296, Math.min(340, inputRect.width));
  const popLeft = Math.max(8, Math.min(VIEWPORT.width - popWidth - 8, inputRect.left));
  const popTop = inputRect.bottom + 6;
  // .kp-pop-header (~41px) + .kp-cta-row top padding (10px) + 1-line .kp-item-sub (~16px) + gap (8px) + half button (16px)
  await page.mouse.click(popLeft + popWidth / 2, popTop + 91);
}

/**
 * Clicks "Fill Suggested Password" inside the inline generator popover on a `new-password` input
 * when there are no saved logins for the page.
 */
export async function clickInlineGeneratorFill(page: Page, inputRect: BoxRect): Promise<void> {
  const popWidth = Math.max(296, Math.min(340, inputRect.width));
  const popLeft = Math.max(8, Math.min(VIEWPORT.width - popWidth - 8, inputRect.left));
  const popTop = inputRect.bottom + 6;
  // Header (~41) + empty list (~55) + gen-box padding/title/preview (~78) + half primary button (16)
  await page.mouse.click(popLeft + popWidth / 2, popTop + 190);
}

/**
 * Clicks the primary action button ("Save Login" or "Update Password") on the floating top-right
 * `.kp-save-card` overlay after waiting past MIN_REACTION_MS.
 */
export async function clickSaveCardPrimary(page: Page): Promise<void> {
  await waitForOverlayHost(page);
  await sleep(DELIBERATE_DELAY_MS);
  // .kp-save-card is fixed top: 16px; right: 16px; width: 340px -> right edge at VIEWPORT.width - 16
  // Primary button is right-aligned in .kp-save-actions at y ≈ 237px
  await page.mouse.click(VIEWPORT.width - 68, 237);
}
