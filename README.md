# KeePassWM — Firefox Extension

A ground-up, modern Firefox Manifest V3 extension for the [KeePassWM](https://github.com/wmdanor/keepassxc) desktop app, inspired by 1Password's clean UX.

KeePassWM is an independent fork of [KeePassXC](https://keepassxc.org) and speaks the KeePassXC browser protocol. It is not made or endorsed by the KeePassXC team.

## Why from scratch?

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

Requires Firefox 128 or later.

### Option 1: Install from GitHub Releases (Recommended)
Every release (and every post-merge build on `main` via the rolling **Nightly** prerelease) publishes a ready-to-install `.xpi`, `SHA256SUMS.txt`, and `install-native-host.sh` on the [Releases page](https://github.com/wmdanor/keepassxc-firefox-extension/releases).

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
     Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select the `.xpi` (or `dist/manifest.json` when building from source).

### Option 2: One Command from a Clone
```bash
git clone https://github.com/wmdanor/keepassxc-firefox-extension.git
keepassxc-firefox-extension/scripts/install.sh
```
Run the same script again to update. It pulls the current branch, builds the extension (needs Node.js with npm), finds KeePassWM and installs the extension, so it also works as an alias:
```bash
alias keepasswm-firefox='/path/to/keepassxc-firefox-extension/scripts/install.sh'
```
In Fedora's Firefox the extension stays installed. In other builds the script ends with the steps to load it by hand. It finds KeePassWM in the usual places, including AppImages in `~/Programs/AppImages`, `~/Applications` and `~/Downloads`. Pass `--proxy /path/to/keepassxc-proxy` for anything else.

Ensure **Enable browser integration** is enabled in KeePassWM's settings.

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

Wayland compositors block background apps from stealing focus over Firefox, which can cause **Open in KeePassWM** and **Unlock KeePassWM** to only highlight the taskbar entry.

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

## License

Licensed under the [GNU General Public License v3.0](LICENSE).
