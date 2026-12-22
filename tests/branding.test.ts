import { describe, expect, it } from 'vitest';
import manifest from '../manifest.json';
// @ts-expect-error Vite's ?raw import has no type declaration here
import installer from '../scripts/install-native-host.sh?raw';
// @ts-expect-error Vite's ?raw import has no type declaration here
import unsignedInstaller from '../scripts/install-unsigned.sh?raw';
import { DEFAULT_SETTINGS } from '../src/shared/types';

describe('KeePassWM identity', () => {
  it('names the extension KeePassWM', () => {
    expect(manifest.name).toBe('KeePassWM');
    expect(manifest.short_name).toBe('KeePassWM');
  });

  it('registers the native host for the same extension ID and host name the extension uses', () => {
    expect(installer).toContain(`EXT_ID="${manifest.browser_specific_settings.gecko.id}"`);
    expect(installer).toContain(`HOST_NAME="${DEFAULT_SETTINGS.nativeHostName}"`);
  });

  it('installs the unsigned extension under the same ID and host name', () => {
    expect(unsignedInstaller).toContain(`EXT_ID="${manifest.browser_specific_settings.gecko.id}"`);
    expect(unsignedInstaller).toContain(`/${DEFAULT_SETTINGS.nativeHostName}.json"`);
  });

  it('uses a host name Firefox accepts', () => {
    expect(DEFAULT_SETTINGS.nativeHostName).toMatch(/^\w+(\.\w+)*$/);
  });
});
