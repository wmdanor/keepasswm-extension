import { sha256Hex } from '@shared/digest';
import type { OffscreenRequest } from '@shared/types';

/** Clears the clipboard for Chromium's service worker, which cannot reach it. */

function readClipboard(): string {
  // This page never has focus, which navigator.clipboard requires
  const field = document.querySelector('textarea')!;
  field.value = '';
  field.select();
  document.execCommand('paste');
  const text = field.value;
  field.value = '';
  return text;
}

function emptyClipboard(): void {
  document.addEventListener(
    'copy',
    (event) => {
      event.preventDefault();
      event.clipboardData?.setData('text/plain', '');
    },
    { once: true },
  );
  document.execCommand('copy');
}

browser.runtime.onMessage.addListener((message: unknown, sender) => {
  const req = message as OffscreenRequest | undefined;
  // Content scripts send from a tab; only the background script may ask
  if (req?.type !== 'OFFSCREEN_CLEAR_CLIPBOARD' || sender.id !== browser.runtime.id || sender.tab) {
    return undefined;
  }
  return sha256Hex(readClipboard()).then((digest) => {
    if (digest === req.digest) emptyClipboard();
    return true;
  });
});
