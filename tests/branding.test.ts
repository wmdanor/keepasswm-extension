import { describe, expect, it } from 'vitest';
import manifest from '../manifest.json';
// @ts-expect-error The build scripts are plain JavaScript without type declarations
import { CHROMIUM_EXTENSION_ID, createManifest, REPOSITORY_URL } from '../scripts/manifest.mjs';
// @ts-expect-error Vite's ?raw import has no type declaration here
import installer from '../scripts/install-native-host.sh?raw';
// @ts-expect-error Vite's ?raw import has no type declaration here
import unsignedInstaller from '../scripts/install-unsigned.sh?raw';
import { fromBase64 } from '../src/shared/base64';
import { DEFAULT_SETTINGS } from '../src/shared/types';

const FIREFOX_ID = createManifest('firefox').browser_specific_settings.gecko.id;

describe('KeePassWM identity', () => {
  it('names the extension KeePassWM', () => {
    expect(manifest.name).toBe('KeePassWM');
    expect(manifest.short_name).toBe('KeePassWM');
  });

  it('registers the native host for the same extension ID and host name the extension uses', () => {
    expect(installer).toContain(`EXT_ID="${FIREFOX_ID}"`);
    expect(installer).toContain(`CHROMIUM_EXT_ID="${CHROMIUM_EXTENSION_ID}"`);
    expect(installer).toContain(`HOST_NAME="${DEFAULT_SETTINGS.nativeHostName}"`);
  });

  it('installs the unsigned extension under the same ID and host name', () => {
    expect(unsignedInstaller).toContain(`EXT_ID="${FIREFOX_ID}"`);
    expect(unsignedInstaller).toContain(`/${DEFAULT_SETTINGS.nativeHostName}.json"`);
  });

  it('derives the Chromium extension ID from the key in the manifest', async () => {
    const key = fromBase64(createManifest('chromium').key);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', key as BufferSource));
    // Chromium writes the first 16 bytes in hex, with the letters a to p as digits
    const id = Array.from(digest.slice(0, 16), (byte) =>
      String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15)),
    ).join('');
    expect(id).toBe(CHROMIUM_EXTENSION_ID);
  });

  it('installs and updates from the latest stable release', () => {
    const { update_url: updateUrl } = createManifest('chromium');
    expect(updateUrl).toBe(`${REPOSITORY_URL}/releases/latest/download/updates.xml`);
    expect(installer).toContain(`UPDATE_URL="${updateUrl}"`);
    expect(createManifest('firefox')).not.toHaveProperty('update_url');
  });

  it('gives each browser only the manifest keys it understands', () => {
    const firefox = createManifest('firefox');
    const chromium = createManifest('chromium');
    expect(firefox.background).toEqual({ scripts: ['background.js'] });
    expect(firefox.permissions).toEqual(manifest.permissions);
    expect(firefox).not.toHaveProperty('key');
    expect(chromium.background).toEqual({ service_worker: 'background.js' });
    expect(chromium.permissions).toEqual([...manifest.permissions, 'offscreen']);
    expect(chromium).not.toHaveProperty('browser_specific_settings');
    expect(JSON.stringify(chromium)).not.toContain('.svg');
  });

  it('uses a host name the browsers accept', () => {
    expect(DEFAULT_SETTINGS.nativeHostName).toMatch(/^\w+(\.\w+)*$/);
  });
});
