import { KeePassNativeClient } from '@protocol/native-client';
import { KeePassProtocolError } from '@protocol/errors';
import { generateLocalPassword } from '@shared/password';
import {
  DEFAULT_SETTINGS,
  type BgRequest,
  type BgResponse,
  type BroadcastEvent,
  type ConnectionStatus,
  type ExtensionSettings,
  type LoginEntry,
  type PendingSaveCredential,
  type PendingSavePrompt,
  type TabCommand,
} from '@shared/types';
import {
  isAllowedFromContentScript,
  isExtensionPage,
  isHttpUrl,
  lookupUrlFor,
  normalizeHttpUrl,
  originOf,
  senderOrigin,
  toSavePrompt,
  urlForStorage,
  type Sender,
} from './access';
import { updateBadgeForTab } from './badge';
import { CLIPBOARD_ALARM, clearCopiedSecret, scheduleClipboardClear } from './clipboard';
import {
  clearAssociations,
  loadAssociations,
  loadSettings,
  saveAssociation,
  saveSettings,
} from './storage';

const PENDING_SAVE_TTL_MS = 90_000;

let currentSettings: ExtensionSettings = { ...DEFAULT_SETTINGS };
const pendingSaves = new Map<number, PendingSaveCredential>();
const tabMatchCounts = new Map<number, number>();
/** Entries each page origin was given, per tab; it may only ask for the 2FA codes of those. */
const releasedEntries = new Map<number, Map<string, Set<string>>>();

// The browser stops this script when it is idle, and an event can restart it before the settings are back
const settingsLoaded = loadSettings().then((settings) => {
  currentSettings = settings;
});

const client = new KeePassNativeClient({
  connectNative: (hostName) => browser.runtime.connectNative(hostName),
  getDisconnectError: () => browser.runtime.lastError?.message,
  // The client asks for this before it connects, and the host name is a setting
  loadAssociations: async () => {
    await settingsLoaded;
    return loadAssociations();
  },
  saveAssociation,
  getNativeHostName: () => currentSettings.nativeHostName,
  onStatusChange: (status) => {
    void handleStatusChanged(status);
  },
  onDatabaseLocked: () => {
    tabMatchCounts.clear();
    releasedEntries.clear();
  },
  onDatabaseUnlocked: () => {
    void refreshActiveTabBadge();
  },
});

function broadcast(event: BroadcastEvent): void {
  // Notify popup / options pages (ignore error when no UI page is open)
  void browser.runtime.sendMessage(event).catch(() => {});

  // Every tab has to drop its cached logins once the vault is no longer available
  const everyTab =
    event.type === 'STATUS_CHANGED' &&
    ['locked', 'unassociated', 'disconnected', 'error'].includes(event.status.phase);

  // Notify content scripts asynchronously
  void browser.tabs
    .query(everyTab ? {} : { active: true })
    .then((tabs) => {
      for (const tab of tabs) {
        if (tab.id !== undefined && isHttpUrl(tab.url)) {
          void browser.tabs.sendMessage(tab.id, event).catch(() => {});
        }
      }
    })
    .catch(() => {});
}

async function handleStatusChanged(status: ConnectionStatus): Promise<void> {
  broadcast({ type: 'STATUS_CHANGED', status });
  await refreshActiveTabBadge(status);
}

async function refreshActiveTabBadge(status = client.getStatus()): Promise<void> {
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab || tab.id === undefined) {
      await updateBadgeForTab(undefined, status, 0);
      return;
    }

    if (status.phase !== 'ready' || !isHttpUrl(tab.url)) {
      await updateBadgeForTab(tab.id, status, 0);
      return;
    }

    try {
      const entries = await client.getLogins(tab.url);
      tabMatchCounts.set(tab.id, entries.length);
      await updateBadgeForTab(tab.id, status, entries.length);
    } catch {
      await updateBadgeForTab(tab.id, client.getStatus(), 0);
    }
  } catch {
    // Ignore tab query failures during window transitions
  }
}

async function handleCaptureSubmittedLogin(
  sender: Sender,
  req: Extract<BgRequest, { type: 'CAPTURE_SUBMITTED_LOGIN' }>,
): Promise<PendingSaveCredential | null> {
  const tabId = sender.tab?.id;
  if (tabId === undefined || !currentSettings.showSavePrompt) return null;
  if (!req.password) return null;
  const url = lookupUrlFor(sender, req.url);
  const submitUrl = normalizeHttpUrl(req.submitUrl);
  const origin = senderOrigin(sender);
  const frameId = sender.frameId ?? 0;

  // An embedded frame must not replace the login captured from the page itself
  if (frameId !== 0 && getValidPendingSave(tabId)?.frameId === 0) return null;

  if (req.alreadySaved) {
    pendingSaves.delete(tabId);
    return null;
  }

  let existingUuid: string | undefined;
  let existingName: string | undefined;
  let isUpdate = false;

  if (client.getStatus().phase === 'ready') {
    try {
      const existing = await client.getLogins(url, submitUrl);
      // Without a username, as when the site asks for it in an earlier step, the password decides
      const exactMatch = existing.find(
        (e) =>
          (!req.login || e.login.toLowerCase() === req.login.toLowerCase()) &&
          e.password === req.password,
      );
      if (exactMatch) {
        pendingSaves.delete(tabId);
        return null;
      }

      const sameUser = existing.find(
        (e) => req.login && e.login.toLowerCase() === req.login.toLowerCase(),
      );
      if (sameUser) {
        isUpdate = true;
        existingUuid = sameUser.uuid;
        existingName = sameUser.name;
      }
    } catch {
      // Proceed with offering save even if lookup failed
    }
  }

  const pending: PendingSaveCredential = {
    id: crypto.randomUUID(),
    tabId,
    frameId,
    url: urlForStorage(url),
    submitUrl: urlForStorage(submitUrl ?? url),
    origin,
    login: req.login,
    password: req.password,
    existingUuid,
    existingName,
    isUpdate,
    detectedAt: Date.now(),
  };

  pendingSaves.set(tabId, pending);
  setTimeout(() => {
    if (pendingSaves.get(tabId)?.id === pending.id) pendingSaves.delete(tabId);
  }, PENDING_SAVE_TTL_MS);
  return pending;
}

/** The tab's pending save, if this sender is the page or the frame it was captured in. */
function getPendingSaveFor(sender: Sender): PendingSaveCredential | null {
  const pending = getValidPendingSave(sender.tab?.id);
  if (!pending) return null;
  const isTopFrame = sender.frameId === 0;
  const isSourceFrame =
    sender.frameId === pending.frameId && senderOrigin(sender) === pending.origin;
  return isTopFrame || isSourceFrame ? pending : null;
}

function rememberReleasedEntries(tabId: number, origin: string, entries: LoginEntry[]): void {
  const byOrigin = releasedEntries.get(tabId) ?? new Map<string, Set<string>>();
  byOrigin.set(origin, new Set(entries.map((e) => e.uuid)));
  releasedEntries.set(tabId, byOrigin);
}

/** WebAuthn is not available to frames embedded by another origin unless that origin allows it. */
async function assertSameOriginWithAncestors(sender: Sender): Promise<void> {
  const origin = senderOrigin(sender);
  let frameId = sender.frameId ?? 0;
  while (frameId !== 0) {
    const tabId = sender.tab?.id;
    const frame =
      tabId === undefined ? null : await browser.webNavigation.getFrame({ tabId, frameId });
    const parent =
      !frame || tabId === undefined
        ? null
        : await browser.webNavigation.getFrame({ tabId, frameId: frame.parentFrameId });
    if (!frame || !parent || originOf(parent.url) !== origin) {
      throw new Error('Passkeys are not available in embedded third-party frames');
    }
    frameId = frame.parentFrameId;
  }
}

async function fillInTab(
  req: Extract<BgRequest, { type: 'FILL_IN_TAB' }>,
): Promise<boolean> {
  const tab = await browser.tabs.get(req.tabId);
  if (!originOf(tab.url) || originOf(tab.url) !== req.expectedOrigin) {
    throw new Error('The page changed. Reopen the popup and try again.');
  }

  // Never broadcast to the whole tab: that would hand the login to embedded third-party frames
  const frames = await browser.webNavigation.getAllFrames({ tabId: req.tabId });
  const frameIds = (frames ?? [])
    .filter((f) => originOf(f.url) === req.expectedOrigin)
    .map((f) => f.frameId)
    .sort((a, b) => a - b);

  const cmd: TabCommand = {
    type: 'CMD_FILL_CREDENTIALS',
    expectedOrigin: req.expectedOrigin,
    entry: req.entry,
    mode: req.mode ?? 'credentials',
  };
  for (const frameId of frameIds) {
    const filled = await browser.tabs
      .sendMessage(req.tabId, cmd, { frameId })
      .catch(() => false);
    if (filled === true) return true;
  }
  return false;
}

function getValidPendingSave(tabId: number | undefined): PendingSaveCredential | null {
  if (tabId === undefined) return null;
  const item = pendingSaves.get(tabId);
  if (!item) return null;
  if (Date.now() - item.detectedAt > PENDING_SAVE_TTL_MS) {
    pendingSaves.delete(tabId);
    return null;
  }
  return item;
}

async function handleRequest(
  req: BgRequest,
  sender: Sender,
): Promise<BgResponse> {
  try {
    const fromExtensionPage = isExtensionPage(
      sender,
      browser.runtime.id,
      browser.runtime.getURL(''),
    );
    if (!fromExtensionPage && !isAllowedFromContentScript(req.type)) {
      return { ok: false, error: 'Not allowed from a web page' };
    }

    await settingsLoaded;

    switch (req.type) {
      case 'GET_STATUS':
        return { ok: true, data: client.getStatus() };

      case 'WAKE': {
        const status = await client.wake({
          triggerUnlock: req.triggerUnlock ?? false,
          forceReconnect: false,
        });
        return { ok: true, data: status };
      }

      case 'ASSOCIATE': {
        const status = await client.associate();
        return { ok: true, data: status };
      }

      case 'LOCK_DATABASE': {
        await client.lockDatabase();
        return { ok: true, data: client.getStatus() };
      }

      case 'GET_LOGINS': {
        const url = fromExtensionPage ? req.url : lookupUrlFor(sender, req.url);
        const entries = await client.getLogins(url, normalizeHttpUrl(req.submitUrl), {
          triggerUnlock: req.triggerUnlock,
        });
        const tabId = sender.tab?.id;
        if (!fromExtensionPage && tabId !== undefined) {
          rememberReleasedEntries(tabId, senderOrigin(sender), entries);
          if (sender.frameId === 0) {
            tabMatchCounts.set(tabId, entries.length);
            void updateBadgeForTab(tabId, client.getStatus(), entries.length);
          }
        }
        return { ok: true, data: entries };
      }

      case 'GET_TOTP': {
        if (!fromExtensionPage) {
          const released = releasedEntries.get(sender.tab?.id ?? -1)?.get(senderOrigin(sender));
          if (!released?.has(req.uuid)) {
            return { ok: false, error: 'This entry does not belong to this page' };
          }
        }
        const totp = await client.getTotp(req.uuid);
        return { ok: true, data: totp };
      }

      case 'GET_ALL_ENTRIES': {
        const entries = await client.getAllEntries();
        return { ok: true, data: entries };
      }

      case 'OPEN_ENTRY': {
        await client.openEntry(req.uuid);
        return { ok: true, data: true };
      }

      case 'GET_GROUPS': {
        const groups = await client.getDatabaseGroups();
        return { ok: true, data: groups };
      }

      case 'GENERATE_PASSWORD': {
        if (req.preferNative && client.getStatus().phase === 'ready') {
          try {
            const pw = await client.generatePasswordNative();
            return { ok: true, data: pw };
          } catch {
            // Fall through to local CSPRNG generator
          }
        }
        const pw = generateLocalPassword({
          length: currentSettings.defaultPasswordLength,
          uppercase: currentSettings.includeUppercase,
          lowercase: currentSettings.includeLowercase,
          digits: currentSettings.includeDigits,
          symbols: currentSettings.includeSymbols,
          excludeAmbiguous: currentSettings.excludeAmbiguous,
        });
        return { ok: true, data: pw };
      }

      case 'SAVE_PENDING': {
        // Where and what to overwrite comes from our own capture, not from the message
        const pending = getPendingSaveFor(sender);
        if (!pending || pending.id !== req.id) {
          return { ok: false, error: 'This login is no longer waiting to be saved' };
        }
        await client.setLogin({
          url: pending.url,
          submitUrl: pending.submitUrl,
          login: req.login,
          password: req.password ?? pending.password,
          uuid: pending.isUpdate ? pending.existingUuid : undefined,
        });
        if (pendingSaves.get(pending.tabId)?.id === pending.id) {
          pendingSaves.delete(pending.tabId);
        }
        void refreshActiveTabBadge();
        return { ok: true, data: true };
      }

      case 'CAPTURE_SUBMITTED_LOGIN': {
        const pending = await handleCaptureSubmittedLogin(sender, req);
        const prompt: PendingSavePrompt | null = pending && toSavePrompt(pending, req.url);
        return { ok: true, data: prompt };
      }

      case 'GET_PENDING_SAVE': {
        const pending = getPendingSaveFor(sender);
        return { ok: true, data: pending && toSavePrompt(pending, sender.url ?? '') };
      }

      case 'DISMISS_PENDING_SAVE': {
        const pending = getPendingSaveFor(sender);
        if (pending) pendingSaves.delete(pending.tabId);
        return { ok: true, data: true };
      }

      case 'GET_SETTINGS':
        return { ok: true, data: currentSettings };

      case 'UPDATE_SETTINGS': {
        const prevHost = currentSettings.nativeHostName;
        currentSettings = await saveSettings(req.patch);
        broadcast({ type: 'SETTINGS_CHANGED', settings: currentSettings });
        if (req.patch.nativeHostName && req.patch.nativeHostName !== prevHost) {
          void client.wake({ forceReconnect: true });
        }
        return { ok: true, data: currentSettings };
      }

      case 'CLEAR_ASSOCIATIONS': {
        await clearAssociations();
        await client.reloadAssociations();
        const status = await client.wake({ forceReconnect: true });
        return { ok: true, data: status };
      }

      case 'PASSKEYS_GET': {
        if (!currentSettings.enablePasskeys) {
          return { ok: false, error: 'Passkeys disabled in settings' };
        }
        await assertSameOriginWithAncestors(sender);
        const response = await client.passkeysGet(
          req.publicKey,
          senderOrigin(sender),
          req.userActivated === true,
        );
        return { ok: true, data: response };
      }

      case 'PASSKEYS_REGISTER': {
        if (!currentSettings.enablePasskeys) {
          return { ok: false, error: 'Passkeys disabled in settings' };
        }
        await assertSameOriginWithAncestors(sender);
        const response = await client.passkeysRegister(
          req.publicKey,
          senderOrigin(sender),
          req.userActivated === true,
        );
        return { ok: true, data: response };
      }

      case 'FILL_IN_TAB':
        return { ok: true, data: await fillInTab(req) };

      case 'SECRET_COPIED': {
        await scheduleClipboardClear(req.value, currentSettings.clipboardClearSeconds);
        return { ok: true, data: true };
      }
    }
  } catch (err) {
    if (err instanceof KeePassProtocolError) {
      return { ok: false, error: err.message, errorCode: err.code };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ---- Lifecycle & Auto-Wake Triggers ----

browser.runtime.onMessage.addListener((message: unknown, sender) => {
  if (!message || typeof message !== 'object' || !('type' in message)) {
    return undefined;
  }
  if (sender.id !== browser.runtime.id) return undefined;
  const req = message as BgRequest;
  return handleRequest(req, sender);
});

browser.tabs.onActivated.addListener(() => {
  const phase = client.getStatus().phase;
  if (phase === 'disconnected' || phase === 'error') {
    void client.wake();
  } else {
    void refreshActiveTabBadge();
  }
});

browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.active && isHttpUrl(tab.url)) {
    const phase = client.getStatus().phase;
    if (phase === 'disconnected' || phase === 'error') {
      void client.wake();
    } else {
      void refreshActiveTabBadge();
    }

    // Re-announce any pending credential save after login redirect completes
    const pending = getValidPendingSave(tabId);
    if (pending) {
      void browser.tabs
        .sendMessage(
          tabId,
          {
            type: 'PENDING_SAVE_READY',
            pending: toSavePrompt(pending, tab.url),
          } satisfies BroadcastEvent,
          { frameId: 0 },
        )
        .catch(() => {});
    }
  }
});

browser.tabs.onRemoved.addListener((tabId) => {
  pendingSaves.delete(tabId);
  tabMatchCounts.delete(tabId);
  releasedEntries.delete(tabId);
});

browser.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== browser.windows.WINDOW_ID_NONE) {
    const phase = client.getStatus().phase;
    if (phase === 'disconnected' || phase === 'error' || phase === 'locked') {
      void client.wake();
    }
  }
});

browser.commands.onCommand.addListener((command) => {
  void browser.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
    const tab = tabs[0];
    if (!tab || tab.id === undefined) return;
    if (command === 'autofill-active') {
      void browser.tabs
        .sendMessage(tab.id, { type: 'CMD_TRIGGER_AUTOFILL' } satisfies TabCommand)
        .catch(() => {});
    } else if (command === 'generate-password') {
      void browser.tabs
        .sendMessage(tab.id, { type: 'CMD_OPEN_GENERATOR' } satisfies TabCommand)
        .catch(() => {});
    }
  });
});

// Fires even if the browser has stopped this background script in the meantime
browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CLIPBOARD_ALARM) void clearCopiedSecret();
});

client.start();
