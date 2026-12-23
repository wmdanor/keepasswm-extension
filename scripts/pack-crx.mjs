/**
 * Signs dist/chromium as a .crx and writes the update manifest that installed copies poll.
 * Format: https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux
 *
 * Usage: node scripts/pack-crx.mjs --key signing-key.pem --tag v1.2.3 --out release-assets
 */
import { execFileSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CHROMIUM_EXTENSION_ID, createManifest, REPOSITORY_URL } from './manifest.mjs';

const { values } = parseArgs({
  options: {
    key: { type: 'string' },
    tag: { type: 'string' },
    out: { type: 'string' },
    chrome: { type: 'string', default: 'google-chrome' },
  },
});
if (!values.key || !values.tag || !values.out) throw new Error('--key, --tag and --out are required');

const dist = resolve(import.meta.dirname, '../dist/chromium');
const { key, version, minimum_chrome_version: minimumVersion } = createManifest('chromium');
if (values.tag !== `v${version}`) {
  throw new Error(`The tag ${values.tag} does not match version ${version} in manifest.json`);
}

// Installed copies ignore an update signed with any other key
const publicKey = createPublicKey(createPrivateKey(readFileSync(values.key)));
if (publicKey.export({ type: 'spki', format: 'der' }).toString('base64') !== key) {
  throw new Error('The signing key does not belong to the public key in scripts/manifest.mjs');
}

const out = resolve(values.out);
const name = `keepasswm-chromium-${values.tag}.crx`;
const work = mkdtempSync(join(tmpdir(), 'keepasswm-crx-'));
try {
  cpSync(dist, join(work, 'extension'), { recursive: true });
  execFileSync(
    values.chrome,
    [
      '--headless',
      '--no-sandbox',
      '--no-message-box',
      `--user-data-dir=${join(work, 'profile')}`,
      `--pack-extension=${join(work, 'extension')}`,
      `--pack-extension-key=${resolve(values.key)}`,
    ],
    { stdio: 'inherit', timeout: 60_000 },
  );
  const crx = readFileSync(join(work, 'extension.crx'));
  if (crx.toString('latin1', 0, 4) !== 'Cr24') throw new Error('The browser did not write a .crx file');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, name), crx);
} finally {
  rmSync(work, { recursive: true, force: true });
}

writeFileSync(
  join(out, 'updates.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="${CHROMIUM_EXTENSION_ID}">
    <updatecheck codebase="${REPOSITORY_URL}/releases/download/${values.tag}/${name}" version="${version}" prodversionmin="${minimumVersion}" />
  </app>
</gupdate>
`,
);
console.log(`Signed ${name} for ${CHROMIUM_EXTENSION_ID}`);
