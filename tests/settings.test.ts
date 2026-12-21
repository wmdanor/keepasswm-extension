import { describe, expect, it } from 'vitest';
import { sanitizeSettings } from '@shared/settings';

describe('shared/settings', () => {
  it('keeps valid settings and drops unknown or invalid ones', () => {
    expect(
      sanitizeSettings({
        theme: 'dark',
        nativeHostName: '../evil',
        clipboardClearSeconds: -1,
        defaultPasswordLength: 24,
        showInlineIcon: 'yes',
        extra: 1,
      }),
    ).toEqual({ theme: 'dark', defaultPasswordLength: 24 });
    expect(sanitizeSettings(null)).toEqual({});
  });
});
