/**
 * Signs dist/chromium as a .crx and writes the update manifest that installed copies poll.
 * Format: https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux
 *
 * Usage:
 *   node scripts/pack-crx.mjs --key signing-key.pem --tag v1.2.3 --out release-assets
 *   node scripts/pack-crx.mjs --preview --key preview-key.pem --build-number 42 --out preview-assets [--dir dist/chromium] [--version-name "0.4.2 (PR #39)"]
 */
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  CHROMIUM_EXTENSION_ID,
  CHROMIUM_PREVIEW_EXTENSION_ID,
  CHROMIUM_PREVIEW_KEY,
  createManifest,
  PREVIEW_EXTENSION_NAME,
  PREVIEW_UPDATE_URL,
  REPOSITORY_URL,
} from './manifest.mjs';

const CRX_NAME_RE = /^[A-Za-z0-9._-]+\.crx$/;
const CODEBASE_TAG_RE = /^[A-Za-z0-9._-]+$/;
const BASE_VERSION_RE = /^\d+\.\d+\.\d+$/;
const MIN_CHROME_VERSION_RE = /^\d+(?:\.\d+)*$/;
const POSITIVE_INT_RE = /^[1-9][0-9]*$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

function deriveExtensionId(spkiBase64) {
  const der = Buffer.from(spkiBase64, 'base64');
  if (der.length === 0 || der.toString('base64') !== spkiBase64) {
    throw new Error('The public key is not valid base64 DER');
  }
  const digest = createHash('sha256').update(der).digest().subarray(0, 16);
  return Array.from(digest, (byte) =>
    String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15)),
  ).join('');
}

function escapeXmlAttr(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function validateFilename(value, pattern, label) {
  if (!pattern.test(value) || value === '.' || value === '..' || value.startsWith('.') || value.includes('..')) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return value;
}

const { values } = parseArgs({
  options: {
    key: { type: 'string' },
    tag: { type: 'string' },
    out: { type: 'string' },
    chrome: { type: 'string', default: 'google-chrome' },
    preview: { type: 'boolean', default: false },
    dir: { type: 'string' },
    'build-number': { type: 'string' },
    'version-name': { type: 'string' },
    'crx-name': { type: 'string' },
    'codebase-tag': { type: 'string' },
  },
  strict: true,
});

const isPreview = values.preview === true;
if (!values.key || !values.out) {
  throw new Error('--key and --out are required');
}
if (!isPreview && !values.tag) {
  throw new Error('--tag is required');
}
if (!isPreview && (values['build-number'] !== undefined || values['version-name'] !== undefined)) {
  throw new Error('--build-number and --version-name are only valid with --preview');
}

const dist = values.dir ? resolve(values.dir) : resolve(import.meta.dirname, '../dist/chromium');
if (!lstatSync(dist).isDirectory()) {
  throw new Error(`Extension directory is not a directory: ${dist}`);
}

let expectedKey;
let expectedAppId;
let version;
let minimumVersion;
let crxName;
let codebaseTag;
let previewManifestPatch = null;

if (isPreview) {
  const rawBuild = values['build-number'];
  if (!rawBuild || !POSITIVE_INT_RE.test(rawBuild)) {
    throw new Error('--build-number must be an integer between 1 and 65535');
  }
  const buildNumber = Number.parseInt(rawBuild, 10);
  if (buildNumber < 1 || buildNumber > 65535) {
    throw new Error('--build-number must be an integer between 1 and 65535');
  }

  let versionName;
  if (values['version-name'] !== undefined) {
    versionName = values['version-name'];
    if (versionName.length === 0 || versionName.length > 80 || CONTROL_CHAR_RE.test(versionName)) {
      throw new Error('--version-name must be 1..80 printable characters with no control characters');
    }
  }

  const manifestPath = join(dist, 'manifest.json');
  const manifestStat = lstatSync(manifestPath);
  if (!manifestStat.isFile()) {
    throw new Error('manifest.json must be a regular file');
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid manifest.json: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('manifest.json root must be an object');
  }
  if (manifest.manifest_version !== 3) {
    throw new Error(`Expected manifest_version 3, got ${String(manifest.manifest_version)}`);
  }
  if (typeof manifest.version !== 'string' || !BASE_VERSION_RE.test(manifest.version)) {
    throw new Error(`Invalid base version in manifest.json: ${String(manifest.version)}`);
  }
  if (
    typeof manifest.minimum_chrome_version !== 'string' ||
    !MIN_CHROME_VERSION_RE.test(manifest.minimum_chrome_version)
  ) {
    throw new Error(
      `Invalid minimum_chrome_version in manifest.json: ${String(manifest.minimum_chrome_version)}`,
    );
  }

  expectedKey = CHROMIUM_PREVIEW_KEY;
  expectedAppId = CHROMIUM_PREVIEW_EXTENSION_ID;
  if (deriveExtensionId(expectedKey) !== expectedAppId) {
    throw new Error('CHROMIUM_PREVIEW_KEY does not match CHROMIUM_PREVIEW_EXTENSION_ID');
  }

  // Fixed 0.0.0.<buildNumber> keeps preview versions strictly monotonic across base version changes.
  version = `0.0.0.${buildNumber}`;
  versionName = versionName ?? `${manifest.version} (preview.${buildNumber})`;
  minimumVersion = manifest.minimum_chrome_version;
  crxName = validateFilename(
    values['crx-name'] ?? `keepasswm-chromium-preview-${version}.crx`,
    CRX_NAME_RE,
    '--crx-name',
  );
  codebaseTag = validateFilename(values['codebase-tag'] ?? 'preview', CODEBASE_TAG_RE, '--codebase-tag');
  previewManifestPatch = {
    ...manifest,
    name: PREVIEW_EXTENSION_NAME,
    short_name: PREVIEW_EXTENSION_NAME,
    version,
    version_name: versionName,
    key: CHROMIUM_PREVIEW_KEY,
    update_url: PREVIEW_UPDATE_URL,
  };
  if (manifest.action && typeof manifest.action === 'object' && !Array.isArray(manifest.action)) {
    previewManifestPatch.action = {
      ...manifest.action,
      default_title: PREVIEW_EXTENSION_NAME,
    };
  }
} else {
  const stable = createManifest('chromium');
  if (values.tag !== `v${stable.version}`) {
    throw new Error(`The tag ${values.tag} does not match version ${stable.version} in manifest.json`);
  }
  expectedKey = stable.key;
  expectedAppId = CHROMIUM_EXTENSION_ID;
  version = stable.version;
  minimumVersion = stable.minimum_chrome_version;
  crxName = validateFilename(
    values['crx-name'] ?? `keepasswm-chromium-${values.tag}.crx`,
    CRX_NAME_RE,
    '--crx-name',
  );
  codebaseTag = validateFilename(
    values['codebase-tag'] ?? values.tag,
    CODEBASE_TAG_RE,
    '--codebase-tag',
  );
}

// Installed copies ignore an update signed with any other key
const publicKey = createPublicKey(createPrivateKey(readFileSync(values.key)));
const actualPublicKeyB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
if (actualPublicKeyB64 !== expectedKey) {
  throw new Error('The signing key does not belong to the public key in scripts/manifest.mjs');
}
if (isPreview && deriveExtensionId(actualPublicKeyB64) !== CHROMIUM_PREVIEW_EXTENSION_ID) {
  throw new Error('The signing key does not derive CHROMIUM_PREVIEW_EXTENSION_ID');
}

const codebase = new URL(`${REPOSITORY_URL}/releases/download/${codebaseTag}/${crxName}`).toString();
const out = resolve(values.out);
const work = mkdtempSync(join(tmpdir(), 'keepasswm-crx-'));
try {
  const extensionDir = join(work, 'extension');
  cpSync(dist, extensionDir, { recursive: true });
  if (previewManifestPatch !== null) {
    writeFileSync(join(extensionDir, 'manifest.json'), `${JSON.stringify(previewManifestPatch, null, 2)}\n`);
  }
  execFileSync(
    values.chrome,
    [
      '--headless',
      '--no-sandbox',
      '--no-message-box',
      `--user-data-dir=${join(work, 'profile')}`,
      `--pack-extension=${extensionDir}`,
      `--pack-extension-key=${resolve(values.key)}`,
    ],
    { stdio: 'inherit', timeout: 60_000 },
  );
  const crx = readFileSync(join(work, 'extension.crx'));
  if (crx.toString('latin1', 0, 4) !== 'Cr24') throw new Error('The browser did not write a .crx file');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, crxName), crx);
} finally {
  rmSync(work, { recursive: true, force: true });
}

writeFileSync(
  join(out, 'updates.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="${escapeXmlAttr(expectedAppId)}">
    <updatecheck codebase="${escapeXmlAttr(codebase)}" version="${escapeXmlAttr(version)}" prodversionmin="${escapeXmlAttr(minimumVersion)}" />
  </app>
</gupdate>
`,
);
console.log(`Signed ${crxName} for ${expectedAppId}`);
