import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error The build scripts are plain JavaScript without type declarations
import { CHROMIUM_EXTENSION_ID } from '../scripts/manifest.mjs';

const REPO_ROOT = resolve(__dirname, '..');
const PREVIEW_SCRIPT = resolve(REPO_ROOT, 'scripts/preview-pr.sh');

function runPreview(
  args: string[],
  envOverrides: Record<string, string> = {},
  scriptPath: string = PREVIEW_SCRIPT,
  cwd: string = REPO_ROOT,
) {
  const tempHome = envOverrides.HOME ? undefined : makeTempRoot('kpwm-preview-home-');
  try {
    return spawnSync('bash', [scriptPath, ...args], {
      cwd,
      env: {
        ...process.env,
        ...(tempHome ? { HOME: tempHome } : {}),
        ...envOverrides,
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
  } finally {
    if (tempHome) {
      rmSync(tempHome, { recursive: true, force: true });
    }
  }
}

function makeTempRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function createDummyProxy(dir: string): string {
  const proxy = join(dir, 'keepassxc-proxy');
  writeFileSync(proxy, '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
  chmodSync(proxy, 0o755);
  return proxy;
}

function buildZipViaPython(script: string, args: string[]) {
  const res = spawnSync('python3', ['-I', '-c', script, ...args], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  if (res.status !== 0) {
    throw new Error(`Python zip builder failed: ${res.stderr || res.stdout}`);
  }
}

describe('scripts/preview-pr.sh', () => {
  let baseTemp: string;
  let proxyPath: string;
  let validZipPath: string;

  beforeAll(() => {
    baseTemp = makeTempRoot('kpwm-preview-test-');
    proxyPath = createDummyProxy(baseTemp);
    validZipPath = join(baseTemp, 'valid-chromium.zip');
  });

  afterAll(() => {
    rmSync(baseTemp, { recursive: true, force: true });
  });

  it('prints usage with --help', () => {
    const res = runPreview(['--help']);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Usage: scripts/preview-pr.sh');
    expect(res.stdout).toContain('--local');
    expect(res.stdout).toContain('--head');
    expect(res.stdout).toContain('--clean-all');
  });

  it.each(['0', '-1', '../1', '1;id', '01', 'abc'])(
    'rejects invalid PR number %j',
    (badPr) => {
      const cacheHome = join(baseTemp, 'bad-pr-cache');
      const dataHome = join(baseTemp, 'bad-pr-data');
      const res = runPreview([badPr, '--no-launch'], {
        XDG_CACHE_HOME: cacheHome,
        XDG_DATA_HOME: dataHome,
      });
      expect(res.status).not.toBe(0);
      expect(res.stderr).toMatch(/invalid PR number|unknown option/i);
      expect(existsSync(cacheHome)).toBe(false);
    },
  );

  it('stages --head build, writes native messaging host manifest, and cleans up', () => {
    const cacheHome = join(baseTemp, 'head-cache');
    const dataHome = join(baseTemp, 'head-data');
    const env = { XDG_CACHE_HOME: cacheHome, XDG_DATA_HOME: dataHome };

    const res = runPreview(['--head', '--no-launch', '--proxy', proxyPath], env);
    expect(res.status, res.stderr).toBe(0);

    const unpackedDir = join(cacheHome, 'keepasswm-extension-preview', 'unpacked');
    const profileDir = join(dataHome, 'keepasswm-extension-preview', 'profile');
    const manifestPath = join(unpackedDir, 'manifest.json');
    const hostPath = join(
      profileDir,
      'NativeMessagingHosts',
      'io.github.wmdanor.keepasswm.json',
    );

    expect(existsSync(manifestPath)).toBe(true);
    const stagedManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    expect(stagedManifest.manifest_version).toBe(3);
    expect(stagedManifest.key).toBeTruthy();

    expect(statSync(profileDir).mode & 0o777).toBe(0o700);
    expect(existsSync(hostPath)).toBe(true);
    const hostManifest = JSON.parse(readFileSync(hostPath, 'utf8'));
    expect(hostManifest).toEqual({
      name: 'io.github.wmdanor.keepasswm',
      description: 'KeePassWM integration with native messaging support',
      path: proxyPath,
      type: 'stdio',
      allowed_origins: [`chrome-extension://${CHROMIUM_EXTENSION_ID}/`],
    });

    // Zip the valid built Chromium directory for archive tests below.
    buildZipViaPython(
      `
import os, sys, zipfile
src_dir, out_zip = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for root, dirs, files in os.walk(src_dir):
        for f in sorted(files):
            full = os.path.join(root, f)
            rel = os.path.relpath(full, src_dir).replace(os.sep, "/")
            zf.write(full, rel)
`,
      [unpackedDir, validZipPath],
    );

    // --clean removes cache/unpacked while keeping the persistent dev profile.
    const cleanRes = runPreview(['--clean'], env);
    expect(cleanRes.status, cleanRes.stderr).toBe(0);
    expect(existsSync(join(cacheHome, 'keepasswm-extension-preview'))).toBe(false);
    expect(existsSync(profileDir)).toBe(true);

    // --clean-all removes both cache and persistent dev profile.
    const cleanAllRes = runPreview(['--clean-all'], env);
    expect(cleanAllRes.status, cleanAllRes.stderr).toBe(0);
    expect(existsSync(profileDir)).toBe(false);
  }, 30_000);

  it('extracts a valid Chromium archive via --archive', () => {
    const cacheHome = join(baseTemp, 'archive-ok-cache');
    const dataHome = join(baseTemp, 'archive-ok-data');
    const res = runPreview(
      ['--archive', validZipPath, '--no-launch', '--proxy', proxyPath],
      { XDG_CACHE_HOME: cacheHome, XDG_DATA_HOME: dataHome },
    );
    expect(res.status, res.stderr).toBe(0);
    expect(
      existsSync(join(cacheHome, 'keepasswm-extension-preview', 'unpacked', 'manifest.json')),
    ).toBe(true);
  });

  it('rejects archives containing path traversal entries', () => {
    const badZip = join(baseTemp, 'traversal.zip');
    buildZipViaPython(
      `
import sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(src, "r") as zin, zipfile.ZipFile(dst, "w") as zout:
    for item in zin.infolist():
        zout.writestr(item, zin.read(item.filename))
    zout.writestr("../escape.txt", b"nope")
`,
      [validZipPath, badZip],
    );
    const cacheHome = join(baseTemp, 'traversal-cache');
    const dataHome = join(baseTemp, 'traversal-data');
    const res = runPreview(['--archive', badZip, '--no-launch', '--proxy', proxyPath], {
      XDG_CACHE_HOME: cacheHome,
      XDG_DATA_HOME: dataHome,
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/path segment|escape|invalid/i);
    expect(existsSync(join(cacheHome, 'escape.txt'))).toBe(false);
  });

  it('rejects archives containing symlink entries', () => {
    const badZip = join(baseTemp, 'symlink.zip');
    buildZipViaPython(
      `
import stat, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(src, "r") as zin, zipfile.ZipFile(dst, "w") as zout:
    for item in zin.infolist():
        zout.writestr(item, zin.read(item.filename))
    info = zipfile.ZipInfo("evil-link")
    info.create_system = 3
    info.external_attr = (stat.S_IFLNK | 0o777) << 16
    zout.writestr(info, b"/etc/passwd")
`,
      [validZipPath, badZip],
    );
    const cacheHome = join(baseTemp, 'symlink-cache');
    const dataHome = join(baseTemp, 'symlink-data');
    const res = runPreview(['--archive', badZip, '--no-launch', '--proxy', proxyPath], {
      XDG_CACHE_HOME: cacheHome,
      XDG_DATA_HOME: dataHome,
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/symlink/i);
  });

  it('rejects oversized decompressed archives (> 25 MiB)', () => {
    const badZip = join(baseTemp, 'oversized.zip');
    buildZipViaPython(
      `
import sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(src, "r") as zin, zipfile.ZipFile(dst, "w", compression=zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        zout.writestr(item, zin.read(item.filename))
    zout.writestr("assets/padding.bin", b"\\x00" * (26 * 1024 * 1024))
`,
      [validZipPath, badZip],
    );
    const cacheHome = join(baseTemp, 'oversized-cache');
    const dataHome = join(baseTemp, 'oversized-data');
    const res = runPreview(['--archive', badZip, '--no-launch', '--proxy', proxyPath], {
      XDG_CACHE_HOME: cacheHome,
      XDG_DATA_HOME: dataHome,
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/26214400|size limit|exceeds/i);
  });

  it('rejects archives with mismatched manifest key or wrong manifest_version', () => {
    const badKeyZip = join(baseTemp, 'bad-key.zip');
    const badMvZip = join(baseTemp, 'bad-mv.zip');
    buildZipViaPython(
      `
import json, sys, zipfile
src, dst_key, dst_mv = sys.argv[1], sys.argv[2], sys.argv[3]
with zipfile.ZipFile(src, "r") as zin:
    entries = [(item, zin.read(item.filename)) for item in zin.infolist()]
with zipfile.ZipFile(dst_key, "w") as zout:
    for item, data in entries:
        if item.filename == "manifest.json":
            m = json.loads(data.decode("utf-8"))
            m["key"] = "AAAA"
            data = json.dumps(m).encode("utf-8")
        zout.writestr(item.filename, data)
with zipfile.ZipFile(dst_mv, "w") as zout:
    for item, data in entries:
        if item.filename == "manifest.json":
            m = json.loads(data.decode("utf-8"))
            m["manifest_version"] = 2
            data = json.dumps(m).encode("utf-8")
        zout.writestr(item.filename, data)
`,
      [validZipPath, badKeyZip, badMvZip],
    );

    const keyRes = runPreview(['--archive', badKeyZip, '--no-launch', '--proxy', proxyPath], {
      XDG_CACHE_HOME: join(baseTemp, 'bad-key-cache'),
      XDG_DATA_HOME: join(baseTemp, 'bad-key-data'),
    });
    expect(keyRes.status).not.toBe(0);
    expect(keyRes.stderr).toMatch(/key/i);

    const mvRes = runPreview(['--archive', badMvZip, '--no-launch', '--proxy', proxyPath], {
      XDG_CACHE_HOME: join(baseTemp, 'bad-mv-cache'),
      XDG_DATA_HOME: join(baseTemp, 'bad-mv-data'),
    });
    expect(mvRes.status).not.toBe(0);
    expect(mvRes.stderr).toMatch(/manifest_version/i);
  });

  it('rejects archives with case-colliding entries, duplicate JSON keys, or encrypted flag', () => {
    const caseZip = join(baseTemp, 'case-collision.zip');
    const dupKeyZip = join(baseTemp, 'dup-json-key.zip');
    const encZip = join(baseTemp, 'encrypted-flag.zip');
    buildZipViaPython(
      `
import sys, zipfile
src, dst_case, dst_dup, dst_enc = sys.argv[1:5]
with zipfile.ZipFile(src, "r") as zin:
    entries = [(item, zin.read(item.filename)) for item in zin.infolist()]
with zipfile.ZipFile(dst_case, "w") as zout:
    for item, data in entries:
        zout.writestr(item.filename, data)
    zout.writestr("MANIFEST.JSON", b"{}")
with zipfile.ZipFile(dst_dup, "w") as zout:
    for item, data in entries:
        if item.filename == "manifest.json":
            text = data.decode("utf-8").strip()
            data = ('{"manifest_version": 2, ' + text[1:]).encode("utf-8")
        zout.writestr(item.filename, data)
with zipfile.ZipFile(dst_enc, "w") as zout:
    for item, data in entries:
        zout.writestr(item.filename, data)
raw = bytearray(open(dst_enc, "rb").read())
idx = 0
while True:
    pos = raw.find(b"PK\\x03\\x04", idx)
    if pos == -1:
        break
    name_len = int.from_bytes(raw[pos + 26 : pos + 28], "little")
    name = raw[pos + 30 : pos + 30 + name_len]
    if name == b"manifest.json":
        flags = int.from_bytes(raw[pos + 6 : pos + 8], "little") | 0x1
        raw[pos + 6 : pos + 8] = flags.to_bytes(2, "little")
    idx = pos + 4
idx = 0
while True:
    pos = raw.find(b"PK\\x01\\x02", idx)
    if pos == -1:
        break
    name_len = int.from_bytes(raw[pos + 28 : pos + 30], "little")
    name = raw[pos + 46 : pos + 46 + name_len]
    if name == b"manifest.json":
        flags = int.from_bytes(raw[pos + 8 : pos + 10], "little") | 0x1
        raw[pos + 8 : pos + 10] = flags.to_bytes(2, "little")
    idx = pos + 4
open(dst_enc, "wb").write(raw)
`,
      [validZipPath, caseZip, dupKeyZip, encZip],
    );

    const caseRes = runPreview(['--archive', caseZip, '--no-launch', '--proxy', proxyPath], {
      XDG_CACHE_HOME: join(baseTemp, 'case-cache'),
      XDG_DATA_HOME: join(baseTemp, 'case-data'),
    });
    expect(caseRes.status).not.toBe(0);
    expect(caseRes.stderr).toMatch(/case-colliding|duplicate/i);

    const dupRes = runPreview(['--archive', dupKeyZip, '--no-launch', '--proxy', proxyPath], {
      XDG_CACHE_HOME: join(baseTemp, 'dup-cache'),
      XDG_DATA_HOME: join(baseTemp, 'dup-data'),
    });
    expect(dupRes.status).not.toBe(0);
    expect(dupRes.stderr).toMatch(/duplicate json key/i);

    const encRes = runPreview(['--archive', encZip, '--no-launch', '--proxy', proxyPath], {
      XDG_CACHE_HOME: join(baseTemp, 'enc-cache'),
      XDG_DATA_HOME: join(baseTemp, 'enc-data'),
    });
    expect(encRes.status).not.toBe(0);
    expect(encRes.stderr).toMatch(/encrypted/i);
  });

  it('refuses symlinked managed directories during --clean and --clean-all', () => {
    const targetDir = join(baseTemp, 'real-target');
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(join(targetDir, 'keep.txt'), 'safe');

    const symCache = join(baseTemp, 'sym-cache');
    mkdirSync(symCache, { recursive: true });
    symlinkSync(targetDir, join(symCache, 'keepasswm-extension-preview'));

    const cleanRes = runPreview(['--clean'], {
      XDG_CACHE_HOME: symCache,
      XDG_DATA_HOME: join(baseTemp, 'sym-data-unused'),
    });
    expect(cleanRes.status).not.toBe(0);
    expect(cleanRes.stderr).toMatch(/symlink/i);
    expect(existsSync(join(targetDir, 'keep.txt'))).toBe(true);

    const okCache = join(baseTemp, 'sym-all-cache');
    const symData = join(baseTemp, 'sym-all-data');
    mkdirSync(symData, { recursive: true });
    symlinkSync(targetDir, join(symData, 'keepasswm-extension-preview'));

    const cleanAllRes = runPreview(['--clean-all'], {
      XDG_CACHE_HOME: okCache,
      XDG_DATA_HOME: symData,
    });
    expect(cleanAllRes.status).not.toBe(0);
    expect(cleanAllRes.stderr).toMatch(/symlink/i);
    expect(existsSync(join(targetDir, 'keep.txt'))).toBe(true);
  });

  it('sanitizes PR titles in pr-preview.yml jq expression without corrupting ASCII text', () => {
    const workflow = readFileSync(resolve(REPO_ROOT, '.github/workflows/pr-preview.yml'), 'utf8');
    const match = workflow.match(/PR_TITLE="\$\((jq -r '[^']+' <<<"\$PR_JSON")\)"/);
    expect(match?.[1]).toBeTruthy();
    const filter = workflow.match(/PR_TITLE="\$\(jq -r '([^']+)' <<<"\$PR_JSON"\)"/)?.[1];
    expect(filter).toBeTruthy();

    const jqRes = spawnSync('jq', ['-r', filter!], {
      input: JSON.stringify({
        title: 'feat: add PR preview workflow (fix #12)\nInjected\r\x1b[31m\x01\x7fend',
      }),
      encoding: 'utf8',
    });
    expect(jqRes.status, jqRes.stderr).toBe(0);
    expect(jqRes.stdout.trim()).toBe('feat: add PR preview workflow (fix #12) Injected [31m end');
  });

  it('exits non-zero on 404 without falling back to local build', () => {
    const stubBin = join(baseTemp, 'stub-404-bin');
    mkdirSync(stubBin, { recursive: true });
    const markerFile = join(baseTemp, 'should-not-build.marker');

    const stubGh = join(stubBin, 'gh');
    writeFileSync(stubGh, '#!/usr/bin/env bash\nexit 1\n', { mode: 0o755 });
    const stubCurl = join(stubBin, 'curl');
    writeFileSync(stubCurl, '#!/usr/bin/env bash\nprintf 404\n', { mode: 0o755 });
    const stubNpm = join(stubBin, 'npm');
    writeFileSync(stubNpm, '#!/usr/bin/env bash\ntouch "$TEST_BUILD_MARKER"\nexit 99\n', {
      mode: 0o755,
    });
    const stubGit = join(stubBin, 'git');
    writeFileSync(stubGit, '#!/usr/bin/env bash\ntouch "$TEST_BUILD_MARKER"\nexit 99\n', {
      mode: 0o755,
    });
    for (const tool of [stubGh, stubCurl, stubNpm, stubGit]) {
      chmodSync(tool, 0o755);
    }

    const res = runPreview(['42', '--no-launch'], {
      PATH: `${stubBin}:${process.env.PATH ?? ''}`,
      XDG_CACHE_HOME: join(baseTemp, 'no-fallback-cache'),
      XDG_DATA_HOME: join(baseTemp, 'no-fallback-data'),
      TEST_BUILD_MARKER: markerFile,
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('./scripts/preview-pr.sh 42 --local');
    expect(res.stderr).toMatch(/build scripts.*permissions/i);
    expect(existsSync(markerFile)).toBe(false);

    // Also verify gh HTTP 404 ("release not found") does not fall back.
    writeFileSync(
      stubGh,
      '#!/usr/bin/env bash\nif [[ "$1" == "auth" ]]; then exit 0; fi\necho "release not found" >&2\nexit 1\n',
      { mode: 0o755 },
    );
    chmodSync(stubGh, 0o755);
    const ghRes = runPreview(['42', '--no-launch'], {
      PATH: `${stubBin}:${process.env.PATH ?? ''}`,
      XDG_CACHE_HOME: join(baseTemp, 'no-fallback-gh-cache'),
      XDG_DATA_HOME: join(baseTemp, 'no-fallback-gh-data'),
      TEST_BUILD_MARKER: markerFile,
    });
    expect(ghRes.status).not.toBe(0);
    expect(ghRes.stderr).toContain('./scripts/preview-pr.sh 42 --local');
    expect(ghRes.stderr).toMatch(/build scripts.*permissions/i);
    expect(existsSync(markerFile)).toBe(false);
  });

  it('removes only its own missing worktree record during --clean without pruning unrelated worktrees', () => {
    const tempRepo = join(baseTemp, 'wt-repo');
    const tempScripts = join(tempRepo, 'scripts');
    mkdirSync(tempScripts, { recursive: true });
    const tempScript = join(tempScripts, 'preview-pr.sh');
    copyFileSync(PREVIEW_SCRIPT, tempScript);
    chmodSync(tempScript, 0o755);

    const initGit = (args: string[]) => {
      const r = spawnSync('git', ['-C', tempRepo, ...args], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      return r.stdout;
    };

    spawnSync('git', ['init', '-q', tempRepo], { encoding: 'utf8' });
    initGit(['-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'init']);

    const otherWt = join(baseTemp, 'unrelated-missing-wt');
    const cacheHome = join(baseTemp, 'wt-cache');
    const managedWt = join(cacheHome, 'keepasswm-extension-preview', 'worktree');
    mkdirSync(join(cacheHome, 'keepasswm-extension-preview'), { recursive: true });

    initGit(['worktree', 'add', '-q', '--detach', otherWt, 'HEAD']);
    initGit(['worktree', 'add', '-q', '--detach', managedWt, 'HEAD']);

    // Simulate both worktree directories being missing on disk.
    rmSync(otherWt, { recursive: true, force: true });
    rmSync(managedWt, { recursive: true, force: true });

    const res = runPreview(
      ['--clean'],
      { XDG_CACHE_HOME: cacheHome, XDG_DATA_HOME: join(baseTemp, 'wt-data') },
      tempScript,
      tempRepo,
    );
    expect(res.status, res.stderr).toBe(0);

    const wtList = initGit(['worktree', 'list', '--porcelain']);
    expect(wtList).toContain(otherWt);
    expect(wtList).not.toContain(managedWt);
  });

  it('fetches PR head from the KeePassWM repository URL rather than origin', () => {
    const tempRepo = join(baseTemp, 'fetch-repo');
    const tempScripts = join(tempRepo, 'scripts');
    mkdirSync(tempScripts, { recursive: true });
    const tempScript = join(tempScripts, 'preview-pr.sh');
    copyFileSync(PREVIEW_SCRIPT, tempScript);
    chmodSync(tempScript, 0o755);

    const initRes = spawnSync('git', ['init', '-q', tempRepo], { encoding: 'utf8' });
    expect(initRes.status, initRes.stderr).toBe(0);
    spawnSync('git', ['-C', tempRepo, 'remote', 'add', 'origin', 'https://github.com/fork-user/fork-repo.git']);

    const realGitRes = spawnSync('which', ['git'], { encoding: 'utf8' });
    expect(realGitRes.status).toBe(0);
    const realGit = realGitRes.stdout.trim();

    const stubBin = join(baseTemp, 'stub-fetch-bin');
    mkdirSync(stubBin, { recursive: true });
    const fetchLog = join(baseTemp, 'git-fetch-args.log');
    const stubGit = join(stubBin, 'git');
    writeFileSync(
      stubGit,
      `#!/usr/bin/env bash
for arg in "$@"; do
  if [[ "$arg" == "fetch" ]]; then
    printf '%s\\n' "$@" > "$TEST_FETCH_LOG"
    exit 42
  fi
done
exec "${realGit}" "$@"
`,
      { mode: 0o755 },
    );
    chmodSync(stubGit, 0o755);

    const res = runPreview(
      ['42', '--local', '--no-launch'],
      {
        PATH: `${stubBin}:${process.env.PATH ?? ''}`,
        XDG_CACHE_HOME: join(baseTemp, 'fetch-cache'),
        XDG_DATA_HOME: join(baseTemp, 'fetch-data'),
        TEST_FETCH_LOG: fetchLog,
      },
      tempScript,
      tempRepo,
    );
    expect(res.status).not.toBe(0);
    const loggedArgs = readFileSync(fetchLog, 'utf8').trim().split('\n');
    expect(loggedArgs).toContain('https://github.com/wmdanor/keepasswm-extension.git');
    expect(loggedArgs).toContain('refs/pull/42/head');
    expect(loggedArgs).not.toContain('origin');
  });

  it('redirects Darwin profile cleanup to the isolated HOME instead of touching XDG_DATA_HOME', () => {
    const stubBin = join(baseTemp, 'stub-darwin-bin');
    mkdirSync(stubBin, { recursive: true });
    const stubUname = join(stubBin, 'uname');
    writeFileSync(stubUname, '#!/usr/bin/env bash\necho Darwin\n', { mode: 0o755 });
    chmodSync(stubUname, 0o755);

    const fakeHome = join(baseTemp, 'darwin-home');
    const fakeXdgData = join(baseTemp, 'darwin-xdg-data');
    const darwinProfile = join(
      fakeHome,
      'Library',
      'Application Support',
      'KeePassWM-Extension-Preview',
      'profile',
    );
    const xdgProfile = join(fakeXdgData, 'keepasswm-extension-preview', 'profile');
    mkdirSync(darwinProfile, { recursive: true });
    mkdirSync(xdgProfile, { recursive: true });

    const res = runPreview(['--clean-all'], {
      PATH: `${stubBin}:${process.env.PATH ?? ''}`,
      HOME: fakeHome,
      XDG_CACHE_HOME: join(baseTemp, 'darwin-cache'),
      XDG_DATA_HOME: fakeXdgData,
    });
    expect(res.status, res.stderr).toBe(0);
    expect(existsSync(darwinProfile)).toBe(false);
    expect(existsSync(xdgProfile)).toBe(true);
  });

  it('skips dependabot[bot] PRs in pr-preview.yml jq filter', () => {
    const workflow = readFileSync(resolve(REPO_ROOT, '.github/workflows/pr-preview.yml'), 'utf8');
    const match = workflow.match(/jq -c --arg sha "\$HEAD_SHA" --arg repo "\$GITHUB_REPOSITORY"\s+\\\n\s+'([^']+)'/);
    const filter = match?.[1];
    if (!filter) {
      throw new Error('Could not extract PR resolution jq filter from pr-preview.yml');
    }

    const sha = 'a'.repeat(40);
    const repo = 'wmdanor/keepasswm-extension';
    const depPr = {
      number: 99,
      head: { sha, repo: { full_name: repo } },
      user: { login: 'dependabot[bot]' },
    };
    const humanPr = {
      number: 100,
      head: { sha, repo: { full_name: repo } },
      user: { login: 'wmdanor' },
    };

    const depRes = spawnSync('jq', ['-c', '--arg', 'sha', sha, '--arg', 'repo', repo, filter], {
      input: JSON.stringify([depPr]),
      encoding: 'utf8',
    });
    expect(depRes.status, depRes.stderr).toBe(0);
    expect(depRes.stdout.trim()).toBe('');

    const humanRes = spawnSync('jq', ['-c', '--arg', 'sha', sha, '--arg', 'repo', repo, filter], {
      input: JSON.stringify([depPr, humanPr]),
      encoding: 'utf8',
    });
    expect(humanRes.status, humanRes.stderr).toBe(0);
    expect(JSON.parse(humanRes.stdout).number).toBe(100);
  });
});
