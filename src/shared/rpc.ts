import type { BgRequest, BgResponse } from './types';

/** An error reply from the background script, with KeePassXC's error code if it sent one. */
export class BgError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = 'BgError';
  }
}

export async function sendBg<T>(req: BgRequest): Promise<T> {
  const res = (await browser.runtime.sendMessage(req)) as BgResponse<T> | undefined;
  if (!res) throw new BgError('No response from KeePassXC Modern background');
  if (!res.ok) throw new BgError(res.error || 'Request failed', res.errorCode);
  return res.data;
}
