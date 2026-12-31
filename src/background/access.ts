import type { BgRequest, PendingSaveCredential, PendingSavePrompt } from '@shared/types';
import { mayRevealToPage } from '@shared/domain';

export type Sender = Pick<browser.runtime.MessageSender, 'id' | 'url' | 'frameId' | 'tab'> & {
  origin?: string;
};

/** Requests web pages' content scripts may make. Everything else is for the popup and options. */
const CONTENT_SCRIPT_REQUESTS: ReadonlySet<BgRequest['type']> = new Set<BgRequest['type']>([
  'GET_STATUS',
  'WAKE',
  'ASSOCIATE',
  'GET_LOGINS',
  'GET_TOTP',
  'CAPTURE_SUBMITTED_LOGIN',
  'GET_PENDING_SAVE',
  'SAVE_PENDING',
  'DISMISS_PENDING_SAVE',
  'GET_SETTINGS',
  'PASSKEYS_GET',
  'PASSKEYS_REGISTER',
]);

function parseHttpUrl(url?: string): URL | null {
  try {
    const parsed = new URL(url ?? '');
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null;
  } catch {
    return null;
  }
}

export function isHttpUrl(url?: string): url is string {
  return parseHttpUrl(url) !== null;
}

export function originOf(url?: string): string | null {
  return parseHttpUrl(url)?.origin ?? null;
}

/**
 * The URL as our own parser understood it. KeePassXC parses URLs again with Qt, which can read a
 * different host out of text that has not been normalized.
 */
export function normalizeHttpUrl(url?: string): string | undefined {
  return parseHttpUrl(url)?.href;
}

export function isExtensionPage(sender: Sender, extensionId: string, baseUrl: string): boolean {
  return sender.id === extensionId && typeof sender.url === 'string' && sender.url.startsWith(baseUrl);
}

export function isAllowedFromContentScript(type: BgRequest['type']): boolean {
  return CONTENT_SCRIPT_REQUESTS.has(type);
}

/**
 * The web origin a content script speaks for, taken from the browser and never from the message.
 * Sandboxed frames have an opaque origin and must not receive the logins of the host serving them.
 */
export function senderOrigin(sender: Sender): string {
  const origin = originOf(sender.url);
  if (!origin || typeof sender.origin !== 'string' || sender.origin !== origin) {
    throw new Error('This page cannot use saved logins');
  }
  return origin;
}

/** Page URL to look up, kept only if it is on the sender's own origin. */
export function lookupUrlFor(sender: Sender, claimedUrl: string): string {
  const url = parseHttpUrl(claimedUrl);
  if (!url || url.origin !== senderOrigin(sender)) {
    throw new Error('Request does not match the page it came from');
  }
  return url.href;
}

/** Drops the query and fragment, which can carry one-time tokens, before a URL is stored. */
export function urlForStorage(url: string): string {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}

export function toSavePrompt(pending: PendingSaveCredential, pageUrl: string): PendingSavePrompt {
  return {
    id: pending.id,
    origin: pending.origin,
    login: pending.login,
    password: mayRevealToPage(pending.origin, pageUrl) ? pending.password : null,
    existingName: pending.existingName,
    isUpdate: pending.isUpdate,
    detectedAt: pending.detectedAt,
  };
}
