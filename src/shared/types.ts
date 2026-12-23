export type ConnectionPhase =
  | 'disconnected'
  | 'connecting'
  | 'handshaking'
  | 'locked'
  | 'unassociated'
  | 'ready'
  | 'error';

export interface ConnectionStatus {
  phase: ConnectionPhase;
  keepassxcVersion: string | null;
  databaseHash: string | null;
  associationId: string | null;
  nativeHost: string;
  lastError: string | null;
  lastErrorCode: number | null;
  lastConnectedAt: number | null;
  reconnectAttempt: number;
  latencyMs: number | null;
}

export interface AssociationRecord {
  id: string;
  idKey: string;
  hash: string;
  associatedAt: number;
}

export interface LoginStringField {
  [key: string]: string;
}

export interface LoginEntry {
  uuid: string;
  name: string;
  login: string;
  password: string;
  group?: string;
  expired?: string;
  totp?: string;
  stringFields?: LoginStringField[];
  skipAutoSubmit?: string;
}

export interface VaultEntrySummary {
  uuid: string;
  title: string;
  url?: string;
  login?: string;
  group?: string;
}

export interface DatabaseGroup {
  name: string;
  uuid: string;
  children?: DatabaseGroup[];
}

export interface DatabaseGroupsResponse {
  defaultGroup: string;
  defaultGroupAlwaysAsk: boolean;
  groups: DatabaseGroup[];
}

export interface PendingSaveCredential {
  id: string;
  frameId: number;
  tabId: number;
  url: string;
  submitUrl: string;
  origin: string;
  login: string;
  password: string;
  existingUuid?: string;
  existingName?: string;
  isUpdate: boolean;
  detectedAt: number;
}

/**
 * What a content script gets to see of a captured login. The password is null when the page that
 * shows the prompt is not on the site the login was captured from.
 */
export interface PendingSavePrompt {
  id: string;
  origin: string;
  login: string;
  password: string | null;
  existingName?: string;
  isUpdate: boolean;
  detectedAt: number;
}

export type ThemePreference = 'system' | 'light' | 'dark';

export interface ExtensionSettings {
  theme: ThemePreference;
  nativeHostName: string;
  autoWakeOnFocus: boolean;
  autoFillSingleMatch: boolean;
  showInlineIcon: boolean;
  showSavePrompt: boolean;
  enablePasskeys: boolean;
  clipboardClearSeconds: number;
  defaultPasswordLength: number;
  includeUppercase: boolean;
  includeLowercase: boolean;
  includeDigits: boolean;
  includeSymbols: boolean;
  excludeAmbiguous: boolean;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  theme: 'system',
  nativeHostName: 'io.github.wmdanor.keepasswm',
  autoWakeOnFocus: true,
  autoFillSingleMatch: false,
  showInlineIcon: true,
  showSavePrompt: true,
  enablePasskeys: true,
  clipboardClearSeconds: 30,
  defaultPasswordLength: 20,
  includeUppercase: true,
  includeLowercase: true,
  includeDigits: true,
  includeSymbols: true,
  excludeAmbiguous: false,
};

export interface PasswordGenOptions {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  digits: boolean;
  symbols: boolean;
  excludeAmbiguous: boolean;
}

export type PasswordStrengthQuality =
  | 'empty'
  | 'bad'
  | 'poor'
  | 'weak'
  | 'good'
  | 'excellent';

export interface PasswordStrengthResult {
  quality: PasswordStrengthQuality;
  label: string;
  entropyBits: number;
  score: number; // 0..100
}

// Background <-> Popup / Content / Options typed RPC messages
export type BgRequest =
  | { type: 'GET_STATUS' }
  | { type: 'WAKE'; triggerUnlock?: boolean }
  | { type: 'ASSOCIATE' }
  | { type: 'LOCK_DATABASE' }
  | { type: 'GET_LOGINS'; url: string; submitUrl?: string; triggerUnlock?: boolean }
  | { type: 'GET_TOTP'; uuid: string }
  | { type: 'GET_ALL_ENTRIES' }
  | { type: 'OPEN_ENTRY'; uuid: string }
  | { type: 'GET_GROUPS' }
  | { type: 'GENERATE_PASSWORD'; preferNative?: boolean }
  | { type: 'SAVE_PENDING'; id: string; login: string; password: string | null }
  | {
      type: 'CAPTURE_SUBMITTED_LOGIN';
      url: string;
      submitUrl: string;
      login: string;
      password: string;
      /** The extension filled this login itself, and it was not changed since. */
      alreadySaved?: boolean;
    }
  | { type: 'GET_PENDING_SAVE' }
  | { type: 'DISMISS_PENDING_SAVE' }
  | { type: 'GET_SETTINGS' }
  | { type: 'UPDATE_SETTINGS'; patch: Partial<ExtensionSettings> }
  | { type: 'CLEAR_ASSOCIATIONS' }
  | {
      type: 'PASSKEYS_GET';
      publicKey: Record<string, unknown>;
      userActivated: boolean;
    }
  | {
      type: 'PASSKEYS_REGISTER';
      publicKey: Record<string, unknown>;
      userActivated: boolean;
    }
  | {
      type: 'FILL_IN_TAB';
      tabId: number;
      /** Origin the user was shown when choosing to fill. */
      expectedOrigin: string;
      entry: LoginEntry;
      mode?: 'credentials' | 'username' | 'password' | 'totp';
    }
  | { type: 'SECRET_COPIED'; value: string };

export type BgResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; errorCode?: number };

// Background -> Content / Popup push notifications
export type BroadcastEvent =
  | { type: 'STATUS_CHANGED'; status: ConnectionStatus }
  | { type: 'SETTINGS_CHANGED'; settings: ExtensionSettings }
  | { type: 'PENDING_SAVE_READY'; pending: PendingSavePrompt | null };

// Background -> Content direct tab commands
export type TabCommand =
  | {
      type: 'CMD_FILL_CREDENTIALS';
      expectedOrigin: string;
      entry: LoginEntry;
      mode: 'credentials' | 'username' | 'password' | 'totp';
    }
  | { type: 'CMD_TRIGGER_AUTOFILL' }
  | { type: 'CMD_OPEN_GENERATOR' };

/** From the background script to Chromium's offscreen page. */
export interface OffscreenRequest {
  type: 'OFFSCREEN_CLEAR_CLIPBOARD';
  digest: string;
}
