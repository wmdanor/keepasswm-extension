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
      key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA74MQYl46+rnl7KdRgrj0IfqKc8mqkoyFhEr+Ws/McilC/bgUsuQ35cJO5KQihTQLt4C2mBo/L84AfeneJZ6s6xQob/xqvcVgF4pPwfuYuGskrNComt1bwHzdmjeXsqfiRxQnQnvoWRIcM+4HwXFFetzfcGXsWoeAmmpp6JWkT3tMD8/e7Ggf21Rw3SPOtlKTeQPdOi4n3N6iytDA1Tg6Xz3SjOQuSBwFzxFqkzd0qwKWRzP39sbyzmSISNrvIxq3w0W/76nnwNqygdt3WPnOZlqTegW0iI/2XCu9e4voCr6oTribzsX4m7DB1+IfFazXuWKcWOJsmftKAsvXPKTPowIDAQAB',
      update_url: `${REPOSITORY_URL}/releases/latest/download/updates.xml`,
      background: { service_worker: 'background.js' },
    },
  },
};

export const CHROMIUM_EXTENSION_ID = 'hnjdooioijgedjkmnchfknggmmdnlpki';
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
