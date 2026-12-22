export const KeePassErrorCode = {
  DATABASE_NOT_OPENED: 1,
  DATABASE_HASH_NOT_RECEIVED: 2,
  CLIENT_PUBLIC_KEY_NOT_RECEIVED: 3,
  CANNOT_DECRYPT_MESSAGE: 4,
  TIMEOUT_OR_NOT_CONNECTED: 5,
  ACTION_CANCELLED_OR_DENIED: 6,
  CANNOT_ENCRYPT_MESSAGE: 7,
  ASSOCIATION_FAILED: 8,
  KEY_CHANGE_FAILED: 9,
  ENCRYPTION_KEY_UNRECOGNIZED: 10,
  NO_SAVED_DATABASES_FOUND: 11,
  INCORRECT_ACTION: 12,
  EMPTY_MESSAGE_RECEIVED: 13,
  NO_URL_PROVIDED: 14,
  NO_LOGINS_FOUND: 15,
  NO_GROUPS_FOUND: 16,
  CANNOT_CREATE_NEW_GROUP: 17,
  NO_VALID_UUID_PROVIDED: 18,
  ACCESS_TO_ALL_ENTRIES_DENIED: 19,
  PASSKEYS_ATTESTATION_NOT_SUPPORTED: 20,
  PASSKEYS_CREDENTIAL_IS_EXCLUDED: 21,
  PASSKEYS_REQUEST_CANCELED: 22,
  PASSKEYS_INVALID_USER_VERIFICATION: 23,
  PASSKEYS_EMPTY_PUBLIC_KEY: 24,
  PASSKEYS_INVALID_URL_PROVIDED: 25,
  PASSKEYS_ORIGIN_NOT_ALLOWED: 26,
  PASSKEYS_DOMAIN_IS_NOT_VALID: 27,
  PASSKEYS_DOMAIN_RPID_MISMATCH: 28,
  PASSKEYS_NO_SUPPORTED_ALGORITHMS: 29,
  PASSKEYS_WAIT_FOR_LIFETIMER: 30,
  PASSKEYS_UNKNOWN_ERROR: 31,
  PASSKEYS_INVALID_CHALLENGE: 32,
  PASSKEYS_INVALID_USER_ID: 33,
  CANNOT_USE_REFERENCES: 34,
} as const;

export class KeePassProtocolError extends Error {
  readonly code: number;
  readonly action: string;

  constructor(action: string, code: number, message?: string) {
    super(message || getKeePassErrorMessage(code));
    this.name = 'KeePassProtocolError';
    this.code = code;
    this.action = action;
  }
}

/** The connection stayed up, but no answer came in time. */
export class KeePassTimeoutError extends KeePassProtocolError {
  constructor(action: string) {
    super(
      action,
      KeePassErrorCode.TIMEOUT_OR_NOT_CONNECTED,
      `Timed out waiting for KeePassWM (${action}).`,
    );
  }
}

export function getKeePassErrorMessage(code: number): string {
  switch (code) {
    case KeePassErrorCode.DATABASE_NOT_OPENED:
      return 'KeePassWM database is locked or not opened.';
    case KeePassErrorCode.DATABASE_HASH_NOT_RECEIVED:
      return 'Could not read database hash from KeePassWM.';
    case KeePassErrorCode.CLIENT_PUBLIC_KEY_NOT_RECEIVED:
      return 'Public key handshake failed.';
    case KeePassErrorCode.CANNOT_DECRYPT_MESSAGE:
      return 'Session encryption out of sync; reconnecting.';
    case KeePassErrorCode.TIMEOUT_OR_NOT_CONNECTED:
      return 'KeePassWM is not responding or not running.';
    case KeePassErrorCode.ACTION_CANCELLED_OR_DENIED:
      return 'Action was cancelled or denied in KeePassWM.';
    case KeePassErrorCode.ASSOCIATION_FAILED:
      return 'Extension is not paired with this KeePassWM database.';
    case KeePassErrorCode.NO_LOGINS_FOUND:
      return 'No matching logins found.';
    case KeePassErrorCode.ACCESS_TO_ALL_ENTRIES_DENIED:
      return 'In KeePassWM, open Settings → Browser Integration → Advanced and enable "Allow limited access to all entries in connected databases".';
    case KeePassErrorCode.PASSKEYS_REQUEST_CANCELED:
      return 'Passkey request was cancelled.';
    case KeePassErrorCode.PASSKEYS_ORIGIN_NOT_ALLOWED:
    case KeePassErrorCode.PASSKEYS_DOMAIN_RPID_MISMATCH:
      return 'Passkey origin or domain mismatch.';
    default:
      return `KeePassWM error (${code}).`;
  }
}
