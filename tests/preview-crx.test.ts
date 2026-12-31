import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CHROMIUM_EXTENSION_ID,
  CHROMIUM_PREVIEW_EXTENSION_ID,
  CHROMIUM_PREVIEW_KEY,
  createManifest,
  PREVIEW_EXTENSION_NAME,
  PREVIEW_UPDATE_URL,
  REPOSITORY_URL,
  // @ts-expect-error The build scripts are plain JavaScript without type declarations
} from '../scripts/manifest.mjs';

const REPO_ROOT = resolve(__dirname, '..');
const PACK_SCRIPT = resolve(REPO_ROOT, 'scripts/pack-crx.mjs');
const SIGN_PREVIEW_SCRIPT = resolve(REPO_ROOT, 'scripts/sign-preview.sh');
const INSTALL_HOST_SCRIPT = resolve(REPO_ROOT, 'scripts/install-native-host.sh');
const GENERATE_KEY_SCRIPT = resolve(REPO_ROOT, 'scripts/generate-signing-key.sh');

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findChromiumBinary(): string | undefined {
  const pathDirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  const envChrome = process.env.CHROME_BIN;
  if (envChrome) {
    if (envChrome.includes('/') && isExecutableFile(envChrome)) {
      return envChrome;
    }
    for (const dir of pathDirs) {
      const candidate = join(dir, envChrome);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  const names = [
    'google-chrome',
    'google-chrome-stable',
    'chromium',
    'chromium-browser',
    'brave-browser',
    'brave',
  ];
  for (const name of names) {
    for (const dir of pathDirs) {
      const candidate = join(dir, name);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return undefined;
}

const CHROMIUM_BINARY = findChromiumBinary();
const SKIP_REAL_CRX_PACK = !process.env.CI && !CHROMIUM_BINARY;

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function deriveChromiumId(spkiBase64: string): string {
  const digest = createHash('sha256')
    .update(Buffer.from(spkiBase64, 'base64'))
    .digest()
    .subarray(0, 16);
  return Array.from(digest, (byte) =>
    String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15)),
  ).join('');
}

function createThrowawayKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const extensionId = deriveChromiumId(publicB64);
  return { privatePem, publicB64, extensionId };
}

function createPatchedScriptsDir(
  parentDir: string,
  previewPublicKeyB64: string,
  previewExtId: string,
) {
  const scriptsDir = join(parentDir, 'scripts');
  mkdirSync(scriptsDir, { recursive: true });
  copyFileSync(resolve(REPO_ROOT, 'manifest.json'), join(parentDir, 'manifest.json'));
  copyFileSync(PACK_SCRIPT, join(scriptsDir, 'pack-crx.mjs'));
  copyFileSync(SIGN_PREVIEW_SCRIPT, join(scriptsDir, 'sign-preview.sh'));
  chmodSync(join(scriptsDir, 'sign-preview.sh'), 0o755);

  let manifestSrc = readFileSync(resolve(REPO_ROOT, 'scripts/manifest.mjs'), 'utf8');
  manifestSrc = manifestSrc.replace(
    /(export const CHROMIUM_PREVIEW_KEY =\n\s*)'[^']+';/,
    `$1'${previewPublicKeyB64}';`,
  );
  manifestSrc = manifestSrc.replace(
    /(export const CHROMIUM_PREVIEW_EXTENSION_ID = )'[^']+';/,
    `$1'${previewExtId}';`,
  );
  writeFileSync(join(scriptsDir, 'manifest.mjs'), manifestSrc);
  return {
    packScript: join(scriptsDir, 'pack-crx.mjs'),
    signPreviewScript: join(scriptsDir, 'sign-preview.sh'),
  };
}

function createMinimalExtensionDir(dir: string, manifestOverrides: Record<string, unknown> = {}) {
  mkdirSync(dir, { recursive: true });
  const manifest = {
    manifest_version: 3,
    name: 'KeePassWM',
    short_name: 'KeePassWM',
    version: '0.4.2',
    minimum_chrome_version: '148',
    action: { default_title: 'KeePassWM' },
    key: createManifest('chromium').key,
    update_url: createManifest('chromium').update_url,
    background: { service_worker: 'background.js' },
    ...manifestOverrides,
  };
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(dir, 'background.js'), '// minimal stub\n');
  return join(dir, 'manifest.json');
}

function buildZipViaPython(pyCode: string, args: string[]) {
  const res = spawnSync('python3', ['-I', '-c', pyCode, ...args], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  if (res.status !== 0) {
    throw new Error(`Python zip builder failed: ${res.stderr || res.stdout}`);
  }
}

function readManifestFromCrx3(crxPath: string): Record<string, unknown> {
  const buf = readFileSync(crxPath);
  expect(buf.toString('latin1', 0, 4)).toBe('Cr24');
  expect(buf.readUInt32LE(4)).toBe(3);
  const headerSize = buf.readUInt32LE(8);
  const zipBytes = buf.subarray(12 + headerSize);
  const temp = makeTempDir('kpwm-crx-zip-');
  try {
    const zipPath = join(temp, 'payload.zip');
    writeFileSync(zipPath, zipBytes);
    const res = spawnSync(
      'python3',
      [
        '-I',
        '-c',
        'import sys, zipfile; zf=zipfile.ZipFile(sys.argv[1]); sys.stdout.write(zf.read("manifest.json").decode("utf-8"))',
        zipPath,
      ],
      { encoding: 'utf8', timeout: 15_000 },
    );
    if (res.status !== 0) {
      throw new Error(`Failed reading CRX payload: ${res.stderr}`);
    }
    return JSON.parse(res.stdout) as Record<string, unknown>;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

describe('KeePassWM Preview CRX channel', () => {
  let baseTemp: string;
  let previewKey: ReturnType<typeof createThrowawayKeyPair>;
  let wrongKey: ReturnType<typeof createThrowawayKeyPair>;
  let patchedScripts: ReturnType<typeof createPatchedScriptsDir>;
  let validExtDir: string;
  let validZipPath: string;

  beforeAll(() => {
    baseTemp = makeTempDir('kpwm-preview-crx-test-');
    previewKey = createThrowawayKeyPair();
    wrongKey = createThrowawayKeyPair();
    patchedScripts = createPatchedScriptsDir(
      join(baseTemp, 'patched-repo'),
      previewKey.publicB64,
      previewKey.extensionId,
    );
    validExtDir = join(baseTemp, 'ext-src');
    createMinimalExtensionDir(validExtDir);

    validZipPath = join(baseTemp, 'valid-chromium.zip');
    buildZipViaPython(
      `
import sys, zipfile
zip_path, m_path, bg_path = sys.argv[1:4]
with zipfile.ZipFile(zip_path, "w") as zf:
    zf.write(m_path, "manifest.json")
    zf.write(bg_path, "background.js")
`,
      [validZipPath, join(validExtDir, 'manifest.json'), join(validExtDir, 'background.js')],
    );
  });

  afterAll(() => {
    rmSync(baseTemp, { recursive: true, force: true });
  });

  it('exports pinned preview constants matching the derived preview extension ID', () => {
    expect(CHROMIUM_PREVIEW_EXTENSION_ID).toBe('niboalddkefeefggmblpkhnkijcfmmoa');
    expect(PREVIEW_EXTENSION_NAME).toBe('KeePassWM Preview');
    expect(PREVIEW_UPDATE_URL).toBe(`${REPOSITORY_URL}/releases/download/preview/updates.xml`);
    expect(deriveChromiumId(CHROMIUM_PREVIEW_KEY)).toBe(CHROMIUM_PREVIEW_EXTENSION_ID);
    expect(CHROMIUM_PREVIEW_EXTENSION_ID).not.toBe(CHROMIUM_EXTENSION_ID);
    expect(createManifest('chromium').update_url).toBe(
      `${REPOSITORY_URL}/releases/latest/download/updates.xml`,
    );
  });

  it.skipIf(SKIP_REAL_CRX_PACK)(
    'packs a valid Cr24 preview extension without mutating the source directory',
    () => {
      expect(CHROMIUM_BINARY, 'Expected a Chromium binary on PATH when CI is set').toBeTruthy();
      const srcManifestPath = join(validExtDir, 'manifest.json');
      const beforeManifest = readFileSync(srcManifestPath, 'utf8');
      const keyFile = join(baseTemp, 'preview-key.pem');
      writeFileSync(keyFile, previewKey.privatePem, { mode: 0o600 });
      const outDir = join(baseTemp, 'pack-out');

      const res = spawnSync(
        process.execPath,
        [
          patchedScripts.packScript,
          '--preview',
          '--dir',
          validExtDir,
          '--key',
          keyFile,
          '--build-number',
          '7',
          '--version-name',
          '0.4.2 (PR #39 · 5901a65)',
          '--chrome',
          CHROMIUM_BINARY!,
          '--out',
          outDir,
        ],
        { encoding: 'utf8', timeout: 60_000 },
      );
      expect(res.status, res.stderr || res.stdout).toBe(0);

      // Input manifest must stay byte-identical.
      expect(readFileSync(srcManifestPath, 'utf8')).toBe(beforeManifest);

      const crxName = 'keepasswm-chromium-preview-0.0.0.7.crx';
      const crxPath = join(outDir, crxName);
      expect(existsSync(crxPath)).toBe(true);
      const crxManifest = readManifestFromCrx3(crxPath);
      expect(crxManifest.name).toBe('KeePassWM Preview');
      expect(crxManifest.short_name).toBe('KeePassWM Preview');
      expect((crxManifest.action as Record<string, unknown>).default_title).toBe('KeePassWM Preview');
      expect(crxManifest.version).toBe('0.0.0.7');
      expect(crxManifest.version_name).toBe('0.4.2 (PR #39 · 5901a65)');
      expect(crxManifest.key).toBe(previewKey.publicB64);
      expect(crxManifest.update_url).toBe(PREVIEW_UPDATE_URL);

      const xml = readFileSync(join(outDir, 'updates.xml'), 'utf8');
      expect(xml).toContain(`appid="${previewKey.extensionId}"`);
      expect(xml).toContain(
        `codebase="${REPOSITORY_URL}/releases/download/preview/${crxName}"`,
      );
      expect(xml).toContain('version="0.0.0.7"');
      expect(xml).toContain('prodversionmin="148"');

      // Omitting --version-name defaults to "<baseVersion> (preview.<buildNumber>)".
      const defaultOutDir = join(baseTemp, 'pack-default-out');
      const resDefault = spawnSync(
        process.execPath,
        [
          patchedScripts.packScript,
          '--preview',
          '--dir',
          validExtDir,
          '--key',
          keyFile,
          '--build-number',
          '8',
          '--chrome',
          CHROMIUM_BINARY!,
          '--out',
          defaultOutDir,
        ],
        { encoding: 'utf8', timeout: 60_000 },
      );
      expect(resDefault.status, resDefault.stderr || resDefault.stdout).toBe(0);
      const defaultManifest = readManifestFromCrx3(
        join(defaultOutDir, 'keepasswm-chromium-preview-0.0.0.8.crx'),
      );
      expect(defaultManifest.version).toBe('0.0.0.8');
      expect(defaultManifest.version_name).toBe('0.4.2 (preview.8)');
    },
    60_000,
  );

  it('rejects wrong signing key, invalid flags, and malformed manifests in pack-crx.mjs', () => {
    const keyFile = join(baseTemp, 'preview-key-neg.pem');
    const wrongKeyFile = join(baseTemp, 'wrong-key.pem');
    writeFileSync(keyFile, previewKey.privatePem, { mode: 0o600 });
    writeFileSync(wrongKeyFile, wrongKey.privatePem, { mode: 0o600 });
    const outDir = join(baseTemp, 'pack-neg-out');

    const cases: Array<{ args: string[]; pattern: RegExp }> = [
      {
        args: ['--preview', '--dir', validExtDir, '--key', wrongKeyFile, '--build-number', '1', '--out', outDir],
        pattern: /does not belong to the public key/,
      },
      {
        args: ['--preview', '--dir', validExtDir, '--key', keyFile, '--out', outDir],
        pattern: /--build-number/,
      },
      {
        args: ['--preview', '--dir', validExtDir, '--key', keyFile, '--build-number', '0', '--out', outDir],
        pattern: /--build-number/,
      },
      {
        args: ['--preview', '--dir', validExtDir, '--key', keyFile, '--build-number', '65536', '--out', outDir],
        pattern: /--build-number/,
      },
      {
        args: ['--preview', '--dir', validExtDir, '--key', keyFile, '--build-number', '1.5', '--out', outDir],
        pattern: /--build-number/,
      },
      {
        args: ['--preview', '--dir', validExtDir, '--key', keyFile, '--build-number', '1', '--version-name', 'a\nb', '--out', outDir],
        pattern: /--version-name/,
      },
      {
        args: ['--preview', '--dir', validExtDir, '--key', keyFile, '--build-number', '1', '--version-name', 'x'.repeat(81), '--out', outDir],
        pattern: /--version-name/,
      },
      {
        args: ['--preview', '--dir', validExtDir, '--key', keyFile, '--build-number', '1', '--crx-name', '../evil.crx', '--out', outDir],
        pattern: /--crx-name/,
      },
      {
        args: ['--preview', '--dir', validExtDir, '--key', keyFile, '--build-number', '1', '--crx-name', 'bad.zip', '--out', outDir],
        pattern: /--crx-name/,
      },
      {
        args: ['--preview', '--dir', validExtDir, '--key', keyFile, '--build-number', '1', '--codebase-tag', '../preview', '--out', outDir],
        pattern: /--codebase-tag/,
      },
      {
        args: ['--key', keyFile, '--tag', 'v0.4.2', '--build-number', '1', '--out', outDir],
        pattern: /only valid with --preview/,
      },
    ];

    for (const c of cases) {
      const res = spawnSync(process.execPath, [patchedScripts.packScript, ...c.args], {
        encoding: 'utf8',
        timeout: 15_000,
      });
      expect(res.status, `Expected failure for ${c.args.join(' ')}`).not.toBe(0);
      expect(res.stderr).toMatch(c.pattern);
    }

    const badMvDir = join(baseTemp, 'bad-mv');
    createMinimalExtensionDir(badMvDir, { manifest_version: 2 });
    const mvRes = spawnSync(
      process.execPath,
      [patchedScripts.packScript, '--preview', '--dir', badMvDir, '--key', keyFile, '--build-number', '1', '--out', outDir],
      { encoding: 'utf8', timeout: 15_000 },
    );
    expect(mvRes.status).not.toBe(0);
    expect(mvRes.stderr).toMatch(/manifest_version/);

    const badVerDir = join(baseTemp, 'bad-ver');
    createMinimalExtensionDir(badVerDir, { version: '0.4.2.1' });
    const verRes = spawnSync(
      process.execPath,
      [patchedScripts.packScript, '--preview', '--dir', badVerDir, '--key', keyFile, '--build-number', '1', '--out', outDir],
      { encoding: 'utf8', timeout: 15_000 },
    );
    expect(verRes.status).not.toBe(0);
    expect(verRes.stderr).toMatch(/base version/);
  });

  it('supports --preview in generate-signing-key.sh help and rejects extra flags', () => {
    const help = spawnSync('bash', [GENERATE_KEY_SCRIPT, '--help'], { encoding: 'utf8' });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('--preview');
    expect(help.stdout).toContain('CHROMIUM_PREVIEW_SIGNING_KEY');

    const bad = spawnSync('bash', [GENERATE_KEY_SCRIPT, '--preview', '--unexpected'], { encoding: 'utf8' });
    expect(bad.status).not.toBe(0);
  });

  it('rejects missing/wrong keys, invalid flags, and malicious archives in sign-preview.sh', () => {
    const outDir = join(baseTemp, 'sign-neg-out');

    // Missing key fails closed.
    const envWithoutKey = { ...process.env };
    delete envWithoutKey.CHROMIUM_PREVIEW_SIGNING_KEY;
    const missingKey = spawnSync(
      'bash',
      [SIGN_PREVIEW_SCRIPT, '--zip', validZipPath, '--build-number', '12', '--out', outDir],
      { env: envWithoutKey, encoding: 'utf8' },
    );
    expect(missingKey.status).not.toBe(0);
    expect(missingKey.stderr).toContain('CHROMIUM_PREVIEW_SIGNING_KEY');

    // Mismatched key against the real repo manifest fails closed.
    const wrongReal = spawnSync(
      'bash',
      [SIGN_PREVIEW_SCRIPT, '--zip', validZipPath, '--build-number', '12', '--out', outDir],
      {
        env: { ...process.env, CHROMIUM_PREVIEW_SIGNING_KEY: wrongKey.privatePem },
        encoding: 'utf8',
      },
    );
    expect(wrongReal.status).not.toBe(0);
    expect(wrongReal.stderr).toContain('does not belong to the public key');

    // Invalid CLI flags fail closed (including >64-bit build number overflow).
    for (const extraArgs of [
      ['--build-number', '0'],
      ['--build-number', '65536'],
      ['--build-number', '99999999999999999999'],
      ['--build-number', '12', '--pr', '0'],
      ['--build-number', '12', '--sha', 'not-hex!'],
    ]) {
      const badArg = spawnSync(
        'bash',
        [SIGN_PREVIEW_SCRIPT, '--zip', validZipPath, '--out', outDir, ...extraArgs],
        {
          env: { ...process.env, CHROMIUM_PREVIEW_SIGNING_KEY: previewKey.privatePem },
          encoding: 'utf8',
        },
      );
      expect(badArg.status, extraArgs.join(' ')).not.toBe(0);
    }

    // Malicious zips fail closed before invoking pack-crx.mjs.
    const badZips: Array<{ name: string; py: string; pattern: RegExp }> = [
      {
        name: 'zip-slip.zip',
        py: `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as zf:
    zf.writestr("../evil.txt", "boom")
    zf.writestr("manifest.json", '{"manifest_version":3,"version":"0.4.2","minimum_chrome_version":"148"}')
`,
        pattern: /Invalid path segment|Unsafe archive entry/,
      },
      {
        name: 'backslash.zip',
        py: `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as zf:
    zf.writestr("a\\\\b.txt", "boom")
    zf.writestr("manifest.json", '{"manifest_version":3,"version":"0.4.2","minimum_chrome_version":"148"}')
`,
        pattern: /Unsafe archive entry/,
      },
      {
        name: 'symlink.zip',
        py: `
import stat, sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as zf:
    info = zipfile.ZipInfo("evil-link")
    info.external_attr = (stat.S_IFLNK | 0o777) << 16
    zf.writestr(info, "/etc/passwd")
    zf.writestr("manifest.json", '{"manifest_version":3,"version":"0.4.2","minimum_chrome_version":"148"}')
`,
        pattern: /Symlink or special entry/,
      },
      {
        name: 'encrypted.zip',
        py: `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as zf:
    zf.writestr("manifest.json", b'{"manifest_version":3,"version":"0.4.2","minimum_chrome_version":"148"}')
raw = bytearray(open(sys.argv[1], "rb").read())
for sig, flags_off, name_len_off, name_off in ((b"PK\\x03\\x04", 6, 26, 30), (b"PK\\x01\\x02", 8, 28, 46)):
    idx = 0
    while True:
        pos = raw.find(sig, idx)
        if pos == -1:
            break
        nlen = int.from_bytes(raw[pos + name_len_off : pos + name_len_off + 2], "little")
        if raw[pos + name_off : pos + name_off + nlen] == b"manifest.json":
            flags = int.from_bytes(raw[pos + flags_off : pos + flags_off + 2], "little") | 0x1
            raw[pos + flags_off : pos + flags_off + 2] = flags.to_bytes(2, "little")
        idx = pos + 4
open(sys.argv[1], "wb").write(raw)
`,
        pattern: /Encrypted archive entry/,
      },
      {
        name: 'case-collision.zip',
        py: `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as zf:
    zf.writestr("manifest.json", '{"manifest_version":3,"version":"0.4.2","minimum_chrome_version":"148"}')
    zf.writestr("Manifest.json", '{"manifest_version":3,"version":"0.4.2","minimum_chrome_version":"148"}')
`,
        pattern: /Duplicate or case-colliding/,
      },
      {
        name: 'dup-json-key.zip',
        py: `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as zf:
    zf.writestr("manifest.json", '{"manifest_version":3,"manifest_version":3,"version":"0.4.2","minimum_chrome_version":"148"}')
`,
        pattern: /Duplicate JSON key/,
      },
      {
        name: 'file-dir-collision.zip',
        py: `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as zf:
    zf.writestr("manifest.json", '{"manifest_version":3,"version":"0.4.2","minimum_chrome_version":"148"}')
    zf.writestr("assets", "file")
    zf.writestr("assets/icon.png", "child")
`,
        pattern: /Path collision/,
      },
    ];

    for (const bz of badZips) {
      const zipPath = join(baseTemp, bz.name);
      buildZipViaPython(bz.py, [zipPath]);
      const res = spawnSync(
        'bash',
        [patchedScripts.signPreviewScript, '--zip', zipPath, '--build-number', '12', '--out', outDir],
        {
          env: { ...process.env, CHROMIUM_PREVIEW_SIGNING_KEY: previewKey.privatePem },
          encoding: 'utf8',
          timeout: 30_000,
        },
      );
      expect(res.status, bz.name).not.toBe(0);
      expect(res.stderr, bz.name).toMatch(bz.pattern);
    }
  }, 60_000);

  it.skipIf(SKIP_REAL_CRX_PACK)(
    'signs safely end-to-end via sign-preview.sh including --unaudited marking',
    () => {
      expect(CHROMIUM_BINARY, 'Expected a Chromium binary on PATH when CI is set').toBeTruthy();
      const outDir = join(baseTemp, 'sign-ok-out');
      const ok = spawnSync(
        'bash',
        [
          patchedScripts.signPreviewScript,
          '--zip',
          validZipPath,
          '--build-number',
          '12',
          '--out',
          outDir,
          '--pr',
          '39',
          '--sha',
          '5901a65deadbeef',
          '--chrome',
          CHROMIUM_BINARY!,
        ],
        {
          env: { ...process.env, CHROMIUM_PREVIEW_SIGNING_KEY: previewKey.privatePem },
          encoding: 'utf8',
          timeout: 60_000,
        },
      );
      expect(ok.status, ok.stderr || ok.stdout).toBe(0);
      const crxManifest = readManifestFromCrx3(
        join(outDir, 'keepasswm-chromium-preview-0.0.0.12.crx'),
      );
      expect(crxManifest.name).toBe('KeePassWM Preview');
      expect(crxManifest.short_name).toBe('KeePassWM Preview');
      expect((crxManifest.action as Record<string, unknown>).default_title).toBe('KeePassWM Preview');
      expect(crxManifest.version).toBe('0.0.0.12');
      expect(crxManifest.version_name).toBe('0.4.2 (PR #39 · 5901a65)');
      expect(crxManifest.key).toBe(previewKey.publicB64);
      expect(crxManifest.update_url).toBe(PREVIEW_UPDATE_URL);

      const unauditedOutDir = join(baseTemp, 'sign-unaudited-out');
      const unaudited = spawnSync(
        'bash',
        [
          patchedScripts.signPreviewScript,
          '--zip',
          validZipPath,
          '--build-number',
          '13',
          '--out',
          unauditedOutDir,
          '--pr',
          '39',
          '--sha',
          '5901a65deadbeef',
          '--unaudited',
          '--chrome',
          CHROMIUM_BINARY!,
        ],
        {
          env: { ...process.env, CHROMIUM_PREVIEW_SIGNING_KEY: previewKey.privatePem },
          encoding: 'utf8',
          timeout: 60_000,
        },
      );
      expect(unaudited.status, unaudited.stderr || unaudited.stdout).toBe(0);
      const unauditedManifest = readManifestFromCrx3(
        join(unauditedOutDir, 'keepasswm-chromium-preview-0.0.0.13.crx'),
      );
      expect(unauditedManifest.version).toBe('0.0.0.13');
      expect(unauditedManifest.version_name).toBe('0.4.2 (PR #39 · 5901a65 · UNAUDITED)');
    },
    60_000,
  );

  it('manages stable, preview, Chrome, and custom dev origins safely in install-native-host.sh', () => {
    const fakeHome = join(baseTemp, 'host-home');
    const xdgConfig = join(fakeHome, '.config');
    const chromiumDir = join(xdgConfig, 'chromium');
    const braveDir = join(xdgConfig, 'BraveSoftware/Brave-Browser');
    const chromeDir = join(xdgConfig, 'google-chrome');
    mkdirSync(chromiumDir, { recursive: true });
    mkdirSync(braveDir, { recursive: true });
    mkdirSync(chromeDir, { recursive: true });

    const proxy = join(baseTemp, 'dummy-proxy');
    writeFileSync(proxy, '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
    chmodSync(proxy, 0o755);

    const env = { ...process.env, HOME: fakeHome, XDG_CONFIG_HOME: xdgConfig };
    const stableOrigin = `chrome-extension://${CHROMIUM_EXTENSION_ID}/`;
    const previewOrigin = `chrome-extension://${CHROMIUM_PREVIEW_EXTENSION_ID}/`;
    const devOrigin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/';
    const hostFile = (dir: string) => join(dir, 'NativeMessagingHosts/io.github.wmdanor.keepasswm.json');
    const stableExt = (dir: string) => join(dir, `External Extensions/${CHROMIUM_EXTENSION_ID}.json`);
    const previewExt = (dir: string) =>
      join(dir, `External Extensions/${CHROMIUM_PREVIEW_EXTENSION_ID}.json`);

    // 1. Stable --extension only.
    const r1 = spawnSync(
      'bash',
      [INSTALL_HOST_SCRIPT, '--browser', 'chromium', '--extension', '--proxy', proxy],
      { env, encoding: 'utf8' },
    );
    expect(r1.status, r1.stderr).toBe(0);
    expect(JSON.parse(readFileSync(stableExt(chromiumDir), 'utf8')).external_update_url).toBe(
      `${REPOSITORY_URL}/releases/latest/download/updates.xml`,
    );
    expect(existsSync(previewExt(chromiumDir))).toBe(false);
    expect(JSON.parse(readFileSync(hostFile(chromiumDir), 'utf8')).allowed_origins).toEqual([
      stableOrigin,
    ]);
    expect(JSON.parse(readFileSync(hostFile(chromeDir), 'utf8')).allowed_origins).toEqual([
      stableOrigin,
    ]);

    // 2. --keep --preview-extension updates existing stable-only manifests without needing --proxy.
    const r2 = spawnSync(
      'bash',
      [INSTALL_HOST_SCRIPT, '--browser', 'chromium', '--keep', '--preview-extension'],
      { env, encoding: 'utf8' },
    );
    expect(r2.status, r2.stderr || r2.stdout).toBe(0);
    expect(r2.stdout).toContain('Google Chrome cannot install the preview extension this way');
    expect(r2.stdout).toContain('Update native messaging manifest files at startup');
    expect(JSON.parse(readFileSync(previewExt(chromiumDir), 'utf8')).external_update_url).toBe(
      PREVIEW_UPDATE_URL,
    );
    expect(JSON.parse(readFileSync(previewExt(braveDir), 'utf8')).external_update_url).toBe(
      PREVIEW_UPDATE_URL,
    );
    expect(existsSync(previewExt(chromeDir))).toBe(false);
    for (const dir of [chromiumDir, braveDir, chromeDir]) {
      const parsed = JSON.parse(readFileSync(hostFile(dir), 'utf8'));
      expect(parsed.path).toBe(proxy);
      expect(parsed.allowed_origins).toEqual([stableOrigin, previewOrigin]);
    }

    // 3. Re-running --keep --extension (like scripts/install.sh) preserves preview origin even for Google Chrome.
    const r3 = spawnSync(
      'bash',
      [INSTALL_HOST_SCRIPT, '--browser', 'chromium', '--keep', '--extension'],
      { env, encoding: 'utf8' },
    );
    expect(r3.status, r3.stderr).toBe(0);
    for (const dir of [chromiumDir, braveDir, chromeDir]) {
      expect(JSON.parse(readFileSync(hostFile(dir), 'utf8')).allowed_origins).toEqual([
        stableOrigin,
        previewOrigin,
      ]);
    }

    // 4. Re-running without --keep or --preview-extension also preserves preview origin from Chrome's manifest.
    const r4 = spawnSync(
      'bash',
      [INSTALL_HOST_SCRIPT, '--browser', 'chromium', '--proxy', proxy],
      { env, encoding: 'utf8' },
    );
    expect(r4.status, r4.stderr).toBe(0);
    for (const dir of [chromiumDir, braveDir, chromeDir]) {
      expect(JSON.parse(readFileSync(hostFile(dir), 'utf8')).allowed_origins).toEqual([
        stableOrigin,
        previewOrigin,
      ]);
    }

    // 5. --keep leaves an extra dev origin untouched when required origins are present, and appends missing origins without dropping it.
    const chromiumManifest = JSON.parse(readFileSync(hostFile(chromiumDir), 'utf8'));
    chromiumManifest.allowed_origins = [stableOrigin, previewOrigin, devOrigin];
    writeFileSync(hostFile(chromiumDir), `${JSON.stringify(chromiumManifest, null, 2)}\n`);
    const r5a = spawnSync(
      'bash',
      [INSTALL_HOST_SCRIPT, '--browser', 'chromium', '--keep', '--extension'],
      { env, encoding: 'utf8' },
    );
    expect(r5a.status, r5a.stderr).toBe(0);
    expect(JSON.parse(readFileSync(hostFile(chromiumDir), 'utf8')).allowed_origins).toEqual([
      stableOrigin,
      previewOrigin,
      devOrigin,
    ]);

    chromiumManifest.allowed_origins = [stableOrigin, devOrigin];
    writeFileSync(hostFile(chromiumDir), `${JSON.stringify(chromiumManifest, null, 2)}\n`);
    const r5b = spawnSync(
      'bash',
      [INSTALL_HOST_SCRIPT, '--browser', 'chromium', '--keep', '--preview-extension'],
      { env, encoding: 'utf8' },
    );
    expect(r5b.status, r5b.stderr).toBe(0);
    expect(JSON.parse(readFileSync(hostFile(chromiumDir), 'utf8')).allowed_origins).toEqual([
      stableOrigin,
      devOrigin,
      previewOrigin,
    ]);

    // 6. --uninstall-preview removes only preview External Extensions and reverts manifests (including Chrome) to stable-only.
    const r6 = spawnSync(
      'bash',
      [INSTALL_HOST_SCRIPT, '--browser', 'chromium', '--uninstall-preview'],
      { env, encoding: 'utf8' },
    );
    expect(r6.status, r6.stderr).toBe(0);
    expect(existsSync(previewExt(chromiumDir))).toBe(false);
    expect(existsSync(previewExt(braveDir))).toBe(false);
    expect(existsSync(stableExt(chromiumDir))).toBe(true);
    expect(existsSync(stableExt(braveDir))).toBe(true);
    for (const dir of [chromiumDir, braveDir, chromeDir]) {
      const parsed = JSON.parse(readFileSync(hostFile(dir), 'utf8'));
      expect(parsed.path).toBe(proxy);
      expect(parsed.allowed_origins).toEqual([stableOrigin]);
      expect(statSync(hostFile(dir)).mode & 0o444).toBe(0o444);
    }

    // 7. Full --uninstall removes both stable and preview External Extensions and native host manifests.
    writeFileSync(previewExt(chromiumDir), '{"external_update_url":"x"}\n');
    const r7 = spawnSync(
      'bash',
      [INSTALL_HOST_SCRIPT, '--browser', 'chromium', '--uninstall'],
      { env, encoding: 'utf8' },
    );
    expect(r7.status, r7.stderr).toBe(0);
    for (const dir of [chromiumDir, braveDir, chromeDir]) {
      expect(existsSync(stableExt(dir))).toBe(false);
      expect(existsSync(previewExt(dir))).toBe(false);
      expect(existsSync(hostFile(dir))).toBe(false);
    }
  }, 60_000);

  it('replaces a non-object JSON native host manifest ([]) cleanly under --keep', () => {
    const fakeHome = join(baseTemp, 'host-nonobj-home');
    const xdgConfig = join(fakeHome, '.config');
    const chromiumDir = join(xdgConfig, 'chromium');
    const hostDir = join(chromiumDir, 'NativeMessagingHosts');
    mkdirSync(hostDir, { recursive: true });
    const manifestPath = join(hostDir, 'io.github.wmdanor.keepasswm.json');
    writeFileSync(manifestPath, '[]\n');

    const proxy = join(baseTemp, 'dummy-proxy-nonobj');
    writeFileSync(proxy, '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
    chmodSync(proxy, 0o755);

    const env = { ...process.env, HOME: fakeHome, XDG_CONFIG_HOME: xdgConfig };
    const res = spawnSync(
      'bash',
      [INSTALL_HOST_SCRIPT, '--browser', 'chromium', '--keep', '--proxy', proxy],
      { env, encoding: 'utf8' },
    );
    expect(res.status, res.stderr || res.stdout).toBe(0);
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
    expect(parsed.path).toBe(proxy);
    expect(parsed.allowed_origins).toEqual([`chrome-extension://${CHROMIUM_EXTENSION_ID}/`]);
  });
});
