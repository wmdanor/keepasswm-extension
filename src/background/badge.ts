import type { ConnectionStatus } from '@shared/types';

const COLORS = {
  ready: '#277e4b',
  locked: '#b86614',
  unassociated: '#135fd0',
  offline: '#c93737',
  text: '#ffffff',
};

export async function updateBadgeForTab(
  tabId: number | undefined,
  status: ConnectionStatus,
  matchCount = 0,
): Promise<void> {
  const target = tabId !== undefined ? { tabId } : {};

  try {
    await browser.action.setBadgeTextColor({ ...target, color: COLORS.text });
  } catch {
    // Some Firefox versions ignore setBadgeTextColor on certain platforms
  }

  switch (status.phase) {
    case 'ready': {
      const text = matchCount > 0 ? String(Math.min(matchCount, 99)) : '';
      await browser.action.setBadgeText({ ...target, text });
      await browser.action.setBadgeBackgroundColor({ ...target, color: COLORS.ready });
      await browser.action.setTitle({
        ...target,
        title:
          matchCount > 0
            ? `KeePassXC Modern — ${matchCount} matching ${matchCount === 1 ? 'login' : 'logins'}`
            : 'KeePassXC Modern — Connected',
      });
      break;
    }
    case 'locked':
      await browser.action.setBadgeText({ ...target, text: '!' });
      await browser.action.setBadgeBackgroundColor({ ...target, color: COLORS.locked });
      await browser.action.setTitle({
        ...target,
        title: 'KeePassXC Modern — Database locked (click to unlock)',
      });
      break;
    case 'unassociated':
      await browser.action.setBadgeText({ ...target, text: '?' });
      await browser.action.setBadgeBackgroundColor({ ...target, color: COLORS.unassociated });
      await browser.action.setTitle({
        ...target,
        title: 'KeePassXC Modern — Click to pair with KeePassXC',
      });
      break;
    case 'connecting':
    case 'handshaking':
      await browser.action.setBadgeText({ ...target, text: '…' });
      await browser.action.setBadgeBackgroundColor({ ...target, color: COLORS.unassociated });
      await browser.action.setTitle({
        ...target,
        title: 'KeePassXC Modern — Connecting…',
      });
      break;
    case 'disconnected':
    case 'error':
      await browser.action.setBadgeText({ ...target, text: '×' });
      await browser.action.setBadgeBackgroundColor({ ...target, color: COLORS.offline });
      await browser.action.setTitle({
        ...target,
        title: `KeePassXC Modern — Disconnected${status.lastError ? `: ${status.lastError}` : ''}`,
      });
      break;
  }
}
