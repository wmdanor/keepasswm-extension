import type { BgRequest, BgResponse } from '@shared/types';

export async function sendBg<T>(req: BgRequest): Promise<T> {
  const res = (await browser.runtime.sendMessage(req)) as BgResponse<T> | undefined;
  if (!res) {
    throw new Error('No response from KeePassXC Modern background');
  }
  if (!res.ok) {
    const err = new Error(res.error);
    (err as Error & { code?: number }).code = res.errorCode;
    throw err;
  }
  return res.data;
}
