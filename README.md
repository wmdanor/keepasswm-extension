# KeePassXC Modern — Firefox Extension

A ground-up, modern Firefox Manifest V3 extension for [KeePassXC](https://github.com/wmdanor/keepassxc) inspired by 1Password's clean UX and `wmdanor/keepassxc`'s `ModernTheme` design system.

## Why from scratch?

- **Self-healing, auto-wake connection**: Single-flight NaCl handshake (`change-public-keys` → `get-databasehash` → `test-associate`), exponential backoff reconnect, periodic health probes, real-time `database-locked`/`database-unlocked` handling, and automatic wake on popup open, tab focus, window focus, or login field focus.
- **100% async, non-blocking UI**: Instant popup cold-start, live connection diagnostics, optimistic/progressive loading, never freezes on dead native ports.
- **Smart form & SPA detection**: Works across traditional `<form>`s, React/Vue/Angular/Svelte SPAs, multi-step logins, Shadow DOM inputs, and TOTP fields, with framework-safe value filling.
- **1Password-style Shadow DOM overlays**: Inline field icon, floating autofill popover with keyboard navigation (`↑`/`↓`/`Enter`/`Esc`), inline password generator for signup/change-password flows, and non-intrusive Save/Update login cards.
- **Passkeys (WebAuthn)**: Page-world `navigator.credentials` bridge to KeePassXC (`passkeys-get` / `passkeys-register`) with automatic fallback to browser/hardware authenticators.

## Quick Start

### 1. Build the extension

```bash
npm install
npm run build
```

This produces a ready-to-load Firefox extension in `dist/`.

### 2. Register the Firefox native messaging host

Because this extension uses its own clean ID (`keepassxc-modern@wmdanor.dev`), register a native messaging manifest pointing to your `keepassxc-proxy` binary:

```bash
chmod +x scripts/install-native-host.sh
./scripts/install-native-host.sh
```

If you built `wmdanor/keepassxc` side-by-side in a custom location, pass `--proxy`:

```bash
./scripts/install-native-host.sh --proxy /path/to/keepassxc-proxy
```

Ensure **Enable browser integration** is enabled in KeePassXC's settings.

### 3. Load in Firefox

- For development: open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select `dist/manifest.json`.
- For packaging: run `npm run package` to generate `keepassxc-modern-firefox.xpi`.

## Recommended KeePassXC Settings

In **KeePassXC → Settings → Browser Integration → Advanced**:
- **Allow limited access to all entries in connected databases** — enables browsing and searching the **Vault** tab.
- **Never ask before accessing credentials** — avoids per-entry confirmation popups and prevents KeePassXC from modifying your `.kdbx` file on every autofill.

## Linux Wayland — Raising KeePassXC Window

Wayland compositors block background apps from stealing focus over Firefox, which can cause **Open in KeePassXC** and **Unlock KeePassXC** to only highlight the taskbar entry.

### KDE Plasma (Wayland / X11)
Add a KWin Window Rule (**System Settings → Window Management → Window Rules** → match `keepassxc` → **Focus stealing prevention → Force → None**), or run:

```bash
python3 - <<'EOF'
import configparser, os, uuid
p = os.path.expanduser("~/.config/kwinrulesrc")
c = configparser.RawConfigParser(); c.optionxform = str
if os.path.exists(p): c.read(p)
if not c.has_section("General"): c.add_section("General")
rules = [r for r in c.get("General", "rules", fallback="").split(",") if r]
rid = next((r for r in rules if c.has_section(r) and c.get(r, "Description", fallback="") == "Allow KeePassXC to raise"), None)
if not rid: rid = str(uuid.uuid4()); rules.append(rid); c.add_section(rid)
for k, v in [("Description","Allow KeePassXC to raise"),("wmclass","keepassxc"),("wmclasscomplete","false"),("wmclassmatch","2"),("fsplevel","0"),("fsplevelrule","2")]: c.set(rid, k, v)
c.set("General", "rules", ",".join(rules)); c.set("General", "count", str(len(rules)))
with open(p, "w") as f: c.write(f, space_around_delimiters=False)
EOF
dbus-send --session --dest=org.kde.KWin --type=method_call /KWin org.kde.KWin.reconfigure
```

### GNOME (Wayland)
Install the **Grand Theft Focus** or **Window Is Ready - Notification Remover** GNOME Shell extension.

## Keyboard Shortcuts

- `Alt+Shift+K`: Open KeePassXC Modern popup
- `Alt+Shift+L`: Trigger inline autofill on the active page
- `Alt+Shift+G`: Open inline password generator

## Development & Tests

```bash
npm run typecheck
npm test
npm run build:watch
```
