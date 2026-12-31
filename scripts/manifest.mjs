import shared from '../manifest.json' with { type: 'json' };

/** Installed copies look for updates here, so this address has to keep working. */
export const REPOSITORY_URL = 'https://github.com/wmdanor/keepasswm-extension';

const icons = (extension, sizes) =>
  Object.fromEntries(sizes.map((size) => [size, `icons/icon-${size}.${extension}`]));

/** What each browser needs on top of the shared manifest.json. */
const TARGETS = {
  firefox: {
    iconExtension: 'svg',
    permissions: [],
    manifest: {
      browser_specific_settings: {
        gecko: { id: 'keepasswm@wmdanor.dev', strict_min_version: '128.0' },
      },
      background: { scripts: ['background.js'] },
    },
  },
  chromium: {
    // Chromium does not accept SVG icons in the manifest
    iconExtension: 'png',
    // Service workers cannot read the clipboard, so an offscreen page clears it
    permissions: ['offscreen'],
    manifest: {
      // The first version with the `browser` namespace and promises from message listeners
      minimum_chrome_version: '148',
      // A public key. It fixes the extension ID, which the native messaging host has to allow
      key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAlaEsYGXI0gycCKDWkW+AUuyLl9C9Uwd08Tj1Yxwwks0EEYSw+yFI/UHLA8maazrmd1a3gDPCItsoFjjQAYP4oX0nZgzopcWJ/gXPn75KUEx/RoEq2CwHjpk53GDaHtb+l4hHd4yUquduic3FM0vIhe6GFJ6m1wN1zrpL0RwZOtpOUrXEVsu/+rbIJ+iPd1y7u4AHbd2vDEkvJhmWW4c93moL1dDOONrmYCiGGPsjHVe0stGAvbD8RDXUN3xWIChqlgR80zFDyKJ3eB/C9J0TGaD1ULAucLD6uRukG8n3S8QGb3DbjvvtdSVwAyHXNxdTIZXtplM2hZ4D28cJg5cOGQIDAQAB',
      update_url: `${REPOSITORY_URL}/releases/latest/download/updates.xml`,
      background: { service_worker: 'background.js' },
    },
  },
};

export const CHROMIUM_EXTENSION_ID = 'mmcienfgemainnfncakgjkfbjjnihbnh';
export const CHROMIUM_PREVIEW_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvMHlWy/rEJagsnwH2DrQU/VJW0N7cYpm6Nf2f2zoxr8HzHXn5dZ7euBC7T6ZqtDfo/0ydWlxk8htx5z/EEWUxq+ehouTpumgrKXlgfzZqHYDf/EUbmv+VPE+MO49ccSr0Lf9bzyztcEL5OYKJlnfSte194GTPO0yq+i43C5P72vHIo7jQEJrX/CzrCsHdyiTYL7zfK7Q8Eq/SlyIp4IbF9FiC7gMh4snketUZqYoiihjitEyca55qmxwixv41f+3HlOq2ziP7B9MshtpHXeeHnpTidh63vwemM9mtM28Kk6io5uDguQTQxEDOtEb95GNb4Un8JRq9vVri7rPjfpmhwIDAQAB';
export const CHROMIUM_PREVIEW_EXTENSION_ID = 'niboalddkefeefggmblpkhnkijcfmmoa';
export const PREVIEW_EXTENSION_NAME = 'KeePassWM Preview';
export const PREVIEW_UPDATE_URL = `${REPOSITORY_URL}/releases/download/preview/updates.xml`;
export const TARGET_NAMES = Object.keys(TARGETS);

export function createManifest(target) {
  const { iconExtension: extension, permissions, manifest } = TARGETS[target];
  return {
    ...shared,
    ...manifest,
    icons: icons(extension, [16, 32, 48, 128]),
    action: { ...shared.action, default_icon: icons(extension, [16, 32]) },
    permissions: [...shared.permissions, ...permissions],
  };
}
