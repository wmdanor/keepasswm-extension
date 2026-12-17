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
  type PendingSaveCredential,
  type TabCommand,
} from '@shared/types';
import { updateBadgeForTab } from './badge';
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

const client = new KeePassNativeClient({
  connectNative: (hostName) => browser.runtime.connectNative(hostName),
  loadAssociations,
  saveAssociation,
  getNativeHostName: () => currentSettings.nativeHostName,
  onStatusChange: (status) => {
    void handleStatusChanged(status);
  },
  onDatabaseLocked: () => {
    tabMatchCounts.clear();
  },
  onDatabaseUnlocked: () => {
    void refreshActiveTabBadge();
  },
});

function broadcast(event: BroadcastEvent): void {
  // Notify popup / options pages (ignore error when no UI page is open)
  void browser.runtime.sendMessage(event).catch(() => {});

  // Notify active tab content scripts asynchronously
  void browser.tabs
    .query({ active: true })
    .then((tabs) => {
      for (const tab of tabs) {
        if (tab.id !== undefined && isHttpUrl(tab.url)) {
          void browser.tabs.sendMessage(tab.id, event).catch(() => {});
        }
      }
    })
    .catch(() => {});
}

function isHttpUrl(url?: string): url is string {
  return typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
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
  tabId: number | undefined,
  req: Extract<BgRequest, { type: 'CAPTURE_SUBMITTED_LOGIN' }>,
): Promise<PendingSaveCredential | null> {
  if (tabId === undefined || !currentSettings.showSavePrompt) return null;
  if (!req.password || !isHttpUrl(req.url)) return null;

  let origin = '';
  try {
    origin = new URL(req.url).origin;
  } catch {
    return null;
  }

  let existingUuid: string | undefined;
  let existingName: string | undefined;
  let isUpdate = false;

  if (client.getStatus().phase === 'ready') {
    try {
      const existing = await client.getLogins(req.url, req.submitUrl);
      const exactMatch = existing.find(
        (e) =>
          e.login.toLowerCase() === req.login.toLowerCase() &&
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
    tabId,
    url: req.url,
    submitUrl: req.submitUrl || req.url,
    origin,
    login: req.login,
    password: req.password,
    existingUuid,
    existingName,
    isUpdate,
    detectedAt: Date.now(),
  };

  pendingSaves.set(tabId, pending);
  return pending;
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
  sender: browser.runtime.MessageSender,
): Promise<BgResponse> {
  try {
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
        const entries = await client.getLogins(req.url, req.submitUrl, {
          triggerUnlock: req.triggerUnlock,
        });
        if (sender.tab?.id !== undefined) {
          tabMatchCounts.set(sender.tab.id, entries.length);
          void updateBadgeForTab(sender.tab.id, client.getStatus(), entries.length);
        }
        return { ok: true, data: entries };
      }

      case 'GET_TOTP': {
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

      case 'SAVE_LOGIN': {
        await client.setLogin({
          url: req.url,
          submitUrl: req.submitUrl,
          login: req.login,
          password: req.password,
          uuid: req.uuid,
          group: req.group,
          groupUuid: req.groupUuid,
        });
        if (sender.tab?.id !== undefined) {
          pendingSaves.delete(sender.tab.id);
        }
        void refreshActiveTabBadge();
        return { ok: true, data: true };
      }

      case 'CAPTURE_SUBMITTED_LOGIN': {
        const pending = await handleCaptureSubmittedLogin(sender.tab?.id, req);
        return { ok: true, data: pending };
      }

      case 'GET_PENDING_SAVE': {
        const pending = getValidPendingSave(sender.tab?.id);
        return { ok: true, data: pending };
      }

      case 'DISMISS_PENDING_SAVE': {
        if (sender.tab?.id !== undefined) {
          pendingSaves.delete(sender.tab.id);
        }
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
        const response = await client.passkeysGet(req.publicKey, req.origin);
        return { ok: true, data: response };
      }

      case 'PASSKEYS_REGISTER': {
        if (!currentSettings.enablePasskeys) {
          return { ok: false, error: 'Passkeys disabled in settings' };
        }
        const response = await client.passkeysRegister(req.publicKey, req.origin, req.groupName);
        return { ok: true, data: response };
      }

      case 'FILL_IN_ACTIVE_TAB': {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        const tab = tabs[0];
        if (!tab || tab.id === undefined) {
          return { ok: false, error: 'No active tab' };
        }
        const cmd: TabCommand = {
          type: 'CMD_FILL_CREDENTIALS',
          entry: req.entry,
          mode: req.mode ?? 'credentials',
        };
        await browser.tabs.sendMessage(tab.id, cmd);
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
        .sendMessage(tabId, { type: 'PENDING_SAVE_READY', pending } satisfies BroadcastEvent)
        .catch(() => {});
    }
  }
});

browser.tabs.onRemoved.addListener((tabId) => {
  pendingSaves.delete(tabId);
  tabMatchCounts.delete(tabId);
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

async function bootstrap(): Promise<void> {
  currentSettings = await loadSettings();
  client.start();
}

void bootstrap();
