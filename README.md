# KeePassWM browser extension

This extension for Firefox and Chromium-based browsers (Chrome, Chromium, Brave, Brave Origin, Edge and Vivaldi) fills logins, one-time codes and passkeys from the [KeePassWM desktop app](https://github.com/wmdanor/keepasswm-desktop). It also offers to save new logins, generates passwords and lets you search your vault from the toolbar.

Your passwords stay in the KeePass database that the desktop app opens. The extension asks the app for them, so the app must be running with the database unlocked.

The extension was **written from scratch**, with a design inspired by 1Password. It is not a fork of KeePassXC-Browser, but it uses the browser protocol of [KeePassXC](https://keepassxc.org), which the desktop app is a fork of. KeePassWM is unofficial, and is not made or endorsed by the KeePassXC team.

## The KeePassWM apps

| App | What it does |
| :--- | :--- |
| **KeePassWM browser extension** (this repository) | Fills logins, one-time codes and passkeys in Firefox and Chromium-based browsers on the computer. |
| [KeePassWM for Linux](https://github.com/wmdanor/keepasswm-desktop) | Manages your database on the computer. The extension needs it. A fork of KeePassXC. |
| [KeePassWM for Android](https://github.com/wmdanor/keepasswm-android) | Opens the same database on your phone, with its own autofill. A fork of Keepass2Android. |

## What it does differently

- **Self-healing, auto-wake connection**: Single-flight NaCl handshake (`change-public-keys` → `get-databasehash` → `test-associate`), exponential backoff reconnect, periodic health probes, real-time `database-locked`/`database-unlocked` handling, and automatic wake on popup open, tab focus, window focus, or login field focus.
- **100% async, non-blocking UI**: Instant popup cold-start, live connection diagnostics, optimistic/progressive loading, never freezes on dead native ports.
- **Smart form & SPA detection**: Works across traditional `<form>`s, React/Vue/Angular/Svelte SPAs, multi-step logins, Shadow DOM inputs, and TOTP fields, with framework-safe value filling.
- **1Password-style Shadow DOM overlays**: Inline field icon, floating autofill popover with keyboard navigation (`↑`/`↓`/`Enter`/`Esc`), inline password generator for signup/change-password flows, and non-intrusive Save/Update login cards.
- **Passkeys (WebAuthn)**: Page-world `navigator.credentials` bridge to KeePassWM (`passkeys-get` / `passkeys-register`) with automatic fallback to browser/hardware authenticators.

## Security model

- The desktop app decides which entries match a site. The background script only looks up the origin the browser reports for a page, never one the page claims.
- A login goes only to frames on the site shown in the popup, never to embedded third-party frames, and only if the tab is still on that site.
- Web pages cannot reach the vault list, settings or pairings. Those are limited to the popup and options pages.
- Saved logins are dropped from open tabs and the popup when the vault locks, and copied secrets are cleared from the clipboard after 30 seconds (configurable).

Found a vulnerability? Please report it privately to the maintainer instead of opening a public issue.

## Moving from KeePassXC Modern

Firefox treats this as a new extension, so settings and pairings from KeePassXC Modern do not carry over. Install KeePassWM, run `install-native-host.sh`, pair it with your database, then remove the old extension. The renamed extension needs the new native messaging host. If you use the AppImage, it needs KeePassWM 2.8.0-wm.10 or later, because older AppImages do not recognise the new extension ID.

## Installation

Requires Firefox 128 or later, or a browser based on Chromium 148 or later. For Chromium-based browsers, see [Chrome, Chromium, Brave, Edge and Vivaldi](#chrome-chromium-brave-edge-and-vivaldi).

### Option 1: Install from GitHub Releases (Recommended)
Every release (and every post-merge build on `main` via the rolling **Nightly** prerelease) publishes a ready-to-install `.xpi` for Firefox, a `.zip` for Chromium-based browsers, `SHA256SUMS.txt`, and `install-native-host.sh` on the [Releases page](https://github.com/wmdanor/keepasswm-extension/releases).

1. Download `keepasswm-firefox-*.xpi` and `install-native-host.sh` from the latest release.
2. Register the Firefox native messaging host once so Firefox allows `keepasswm@wmdanor.dev` to talk to `keepassxc-proxy`:
   ```bash
   chmod +x install-native-host.sh
   ./install-native-host.sh
   # Or specify a custom side-by-side KeePassWM build:
   ./install-native-host.sh --proxy /path/to/keepassxc-proxy
   ```
3. Install the `.xpi` in Firefox:
   - **Firefox Developer Edition / Nightly / LibreWolf / Waterfox (persistent install)**:
     Set `xpinstall.signatures.required = false` in `about:config`, then open `about:addons` → gear icon → **Install Add-on From File…** → select the `.xpi`.
   - **Firefox from Fedora's own packages (persistent install)**:
     Download `install-unsigned.sh` into the same folder, then run it as your normal user:
     ```bash
     bash install-unsigned.sh --xpi keepasswm-firefox-*.xpi
     ```
     It also does step 2 if needed; add `--proxy /path/to/keepassxc-proxy` for a custom build. See [Unsigned install on Linux](#unsigned-install-on-linux).
   - **Standard Firefox Release (temporary load)**:
     Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select the `.xpi` (or `dist/firefox/manifest.json` when building from source).

### Option 2: One Command from a Clone
```bash
git clone https://github.com/wmdanor/keepasswm-extension.git
keepasswm-extension/scripts/install.sh
```
Run the same script again to update. It pulls the current branch, builds the extension (needs Node.js with npm, and `zip`), finds KeePassWM and installs the extension in Firefox, so it also works as an alias:
```bash
alias keepasswm-firefox='/path/to/keepasswm-extension/scripts/install.sh'
```
In Fedora's Firefox the extension stays installed. In other builds the script ends with the steps to load it by hand. It finds KeePassWM in the usual places, including AppImages in `~/Programs/AppImages`, `~/Applications` and `~/Downloads`. Pass `--proxy /path/to/keepassxc-proxy` for anything else.

On Linux, it also sets up Chromium-based browsers, which then [update the extension by themselves](#chrome-chromium-brave-edge-and-vivaldi).

Ensure **Enable browser integration** is enabled in KeePassWM's settings.

### Chrome, Chromium, Brave, Edge and Vivaldi
On Linux, the browser downloads the extension from this repository's releases and updates it by itself, every few hours.

1. Start the browser once, so that its settings folder exists.
2. Download `install-native-host.sh` from the latest release and run it as your normal user:
   ```bash
   bash install-native-host.sh --browser chromium --extension
   ```
   It connects the extension to KeePassWM and tells every Chromium-based browser it finds, except Google Chrome, to install the extension. Add `--proxy /path/to/keepassxc-proxy` if KeePassWM is not in one of the usual places. `scripts/install.sh` does the same from a clone.
3. If you loaded an unpacked copy of the extension before, remove it in `chrome://extensions`. It takes the place of the installed one and does not update itself.
4. Restart the browser. In Google Chrome, or if the extension does not appear, download `keepasswm-chromium-*.crx` from the release, open `chrome://extensions`, turn on **Developer mode** and drag the file onto the page. It updates itself in the same way.
5. Reload the tabs that were already open.

- **Remove:** run the script with `--browser chromium --uninstall`. If you remove the extension in the browser instead, the browser will not install it from the script again.
- **Windows and macOS:** browsers there only install extensions from their stores. Unzip `keepasswm-chromium-*.zip` and load it with **Load unpacked** in `chrome://extensions`; it does not update itself.
- **Flatpak and Snap browsers** are not supported.

### Unsigned install on Linux
`install-unsigned.sh` copies the `.xpi` into `/usr/share/mozilla/extensions`, where Firefox does not require a signature. Only root can write there, and it leaves signature checks on for everything else.

- **Works with** Firefox builds that allow system-wide extensions, such as Fedora's `firefox` package. The script checks this first and stops if yours does not. Mozilla's own release build, Flatpak and image-based systems with a read-only `/usr` are not supported.
- **Applies to** every user and Firefox profile on the computer.
- **Update:** run the script again with the newer `.xpi`, then restart Firefox. This build does not update itself.
- **Remove:** run `install-unsigned.sh --uninstall`, then restart Firefox. Do this before installing a signed version.

## Recommended KeePassWM Settings

In **KeePassWM → Settings → Browser Integration → Advanced**:
- **Allow limited access to all entries in connected databases** — enables browsing and searching the **Vault** tab.
- **Never ask before accessing credentials** — avoids per-entry confirmation popups and prevents KeePassWM from modifying your `.kdbx` file on every autofill.

## Linux Wayland — Raising KeePassWM Window

Wayland compositors block background apps from stealing focus over the browser, which can cause **Open in KeePassWM** and **Unlock KeePassWM** to only highlight the taskbar entry.

### KDE Plasma (Wayland / X11)
1. Open **System Settings → Window Management → Window Rules → Add New…**
2. Match **Window class (application)**: `keepasswm` (Substring match, or use **Detect Window Properties**).
3. Click **Add Property…** → **Focus stealing prevention** → **Force** → **None**, then **Apply**.

### GNOME (Wayland)
Install the **Grand Theft Focus** or **Window Is Ready - Notification Remover** GNOME Shell extension.

## Keyboard Shortcuts

- `Alt+Shift+K`: Open KeePassWM popup
- `Alt+Shift+L`: Trigger inline autofill on the active page
- `Alt+Shift+G`: Open inline password generator

## Development & Tests

```bash
npm run typecheck
npm test
npm run build:watch
```

Firefox and Chromium share all source code. `npm run build` writes `dist/firefox` and `dist/chromium`, which differ only in the manifest and one small page that clears the clipboard in Chromium. To try your own build there, remove the installed extension, open `chrome://extensions`, turn on **Developer mode** and load `dist/chromium` with **Load unpacked**.

### Testing Pull Requests
Every passing same-repo pull request (excluding fork PRs and `dependabot[bot]` PRs) publishes unsigned preview packages (`keepasswm-chromium-pr<N>.zip`, `keepasswm-firefox-pr<N>.xpi`, and `SHA256SUMS.txt`) as a temporary `pr-<N>` prerelease that is deleted automatically when the PR closes or merges. Pull request builds are never signed with the release key.

For open, non-draft same-repo PRs by the maintainer, once both CI and the transparent security audit (`security-audit/transparent-review`) pass, the workflow also signs a side-by-side **KeePassWM Preview** `.crx` (extension ID `niboalddkefeefggmblpkhnkijcfmmoa`) with a separate preview key and publishes it to both `pr-<N>` (`keepasswm-chromium-preview-pr<N>.crx`) and the rolling `preview` prerelease (`updates.xml`). Preview builds use a fixed monotonic channel version (`0.0.0.<build>`) so Chromium always accepts updates across base-version changes, while the real extension version, PR number, and short commit SHA appear in `version_name` (and in `brave://extensions`).

> **Manual dispatch exception:** `workflow_dispatch` on `main` allows the maintainer to sign a PR preview build even before `security-audit/transparent-review` passes. Such builds are explicitly labeled **`UNAUDITED (manual maintainer dispatch)`** in `version_name`, release notes, and the sticky PR comment. Because automated agents share the `wmdanor` GitHub account, consider configuring a required human reviewer on the `preview` GitHub environment if you want stricter separation.

#### Chromium / Brave — Side-by-Side **KeePassWM Preview** (Recommended)
One-time setup on Linux (Chromium, Brave, Brave Origin, Edge, Vivaldi):

> **Required temporary Desktop workaround (companion KeePassWM Desktop update not yet released):** Current KeePassWM Desktop builds rewrite `io.github.wmdanor.keepasswm.json` with only the stable extension origin on startup and whenever you click **OK** in Browser Integration settings. Until the companion Desktop update ships, follow these steps in order:

1. In KeePassWM Desktop, open **Settings → Browser Integration → Advanced**, uncheck **Update native messaging manifest files at startup**, and click **OK**. *(Trade-off: if you later move the AppImage or `keepassxc-proxy` binary, update the manifest manually or re-run the script below.)*
2. Run:
   ```bash
   bash scripts/install-native-host.sh --browser chromium --preview-extension
   ```
   *(If you later click **OK** in KeePassWM Desktop's Browser Integration settings, Desktop rewrites the manifest back to the stable origin only — re-run this command afterwards until the companion Desktop update ships.)*
3. Restart the browser and pair **KeePassWM Preview** with KeePassWM once. (In Google Chrome, drag `keepasswm-chromium-preview-*.crx` from the PR comment or `preview` release onto `chrome://extensions` with **Developer mode** enabled; it updates itself after that.)

To test any audited PR:
1. Open `brave://extensions` (or `chrome://extensions`).
2. Toggle **KeePassWM** off and toggle **KeePassWM Preview** on.
3. With **Developer mode** enabled, click **Update** to pull the latest signed preview build.

To remove only **KeePassWM Preview** without touching stable **KeePassWM**:

```bash
bash scripts/install-native-host.sh --browser chromium --uninstall-preview
```

#### Optional Fallback — Isolated Profile (`preview-pr.sh`)
To test an unsigned PR build side-by-side in an isolated **KeePassWM Dev** Brave/Chromium profile without touching your main profile or installed release:

```bash
./scripts/preview-pr.sh <PR#>          # Downloads and verifies pr-<N> (fails if no preview exists)
./scripts/preview-pr.sh <PR#> --local  # Builds refs/pull/<N>/head in a temporary git worktree
./scripts/preview-pr.sh --head         # Builds your current local working tree
./scripts/preview-pr.sh --clean        # Removes cached preview files (--clean-all removes the dev profile too)
```

> **Note:** Fork PRs and `dependabot[bot]` PRs do not publish CI prereleases. Running `--local` runs the PR's build scripts on this computer with your user account's permissions, so review the PR changes before building locally.

For Firefox, download `keepasswm-firefox-pr<N>.xpi` from the PR comment and load it via `about:debugging` → **Load Temporary Add-on**, Developer Edition / Nightly, or `install-unsigned.sh --xpi`.

### Releasing
Merging a pull request titled `Release <version>` publishes that version. Other merges only update the nightly prerelease, and CI refuses a version change in any other pull request.

In the release pull request:
1. Run `npm version <version> --no-git-tag-version`, and set the same version in `manifest.json`.
2. Replace the text in `RELEASE_NOTES.md` with what is new in this version.

After the merge, the workflow signs the Chromium extension and publishes the release with its tag, and browsers pick up the update. If that fails, run the **Build & Release** workflow by hand on `main` to try again.

The signing key comes from `scripts/generate-signing-key.sh`. Keep a backup, because installed copies only accept updates signed with the same key.

## Credits

The extension relies on the browser protocol designed by the [KeePassXC team](https://github.com/keepassxreboot/keepassxc), and on [Preact](https://preactjs.com) and [TweetNaCl.js](https://tweetnacl.js.org).

## License

Licensed under the [GNU General Public License v3.0](LICENSE).
