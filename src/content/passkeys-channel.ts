/**
 * Marks messages between the page-world script and the content script. It is not a secret: a page
 * can only ever act as itself, and the background checks origin and frame for every request.
 */
export const PASSKEY_CHANNEL = 'keepassxc-modern-passkeys';

/** Both sides must agree on where passkeys are handled, or requests would wait for a timeout. */
export function isPasskeyContext(): boolean {
  return window.location.protocol === 'https:' || window.location.hostname === 'localhost';
}
