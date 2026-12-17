import { useEffect, useState } from 'preact/hooks';
import {
  DEFAULT_SETTINGS,
  type BgRequest,
  type BgResponse,
  type ConnectionStatus,
  type ExtensionSettings,
  type ThemePreference,
} from '@shared/types';

async function rpc<T>(req: BgRequest): Promise<T> {
  const res = (await browser.runtime.sendMessage(req)) as BgResponse<T>;
  if (!res || !res.ok) {
    throw new Error(res?.error || 'Request failed');
  }
  return res.data;
}

export function OptionsApp() {
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([
      rpc<ExtensionSettings>({ type: 'GET_SETTINGS' }),
      rpc<ConnectionStatus>({ type: 'GET_STATUS' }),
    ]).then(([cfg, st]) => {
      setSettings(cfg);
      setStatus(st);
      document.documentElement.setAttribute('data-theme', cfg.theme);
    });
  }, []);

  const update = async (patch: Partial<ExtensionSettings>) => {
    setSaving(true);
    try {
      const next = await rpc<ExtensionSettings>({ type: 'UPDATE_SETTINGS', patch });
      setSettings(next);
      document.documentElement.setAttribute('data-theme', next.theme);
      setNotice('Settings saved');
      setTimeout(() => setNotice(null), 1600);
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async () => {
    setSaving(true);
    try {
      const st = await rpc<ConnectionStatus>({ type: 'WAKE', triggerUnlock: false });
      setStatus(st);
      setNotice(`Status: ${st.phase}`);
      setTimeout(() => setNotice(null), 2000);
    } finally {
      setSaving(false);
    }
  };

  const resetPairings = async () => {
    setSaving(true);
    try {
      const st = await rpc<ConnectionStatus>({ type: 'CLEAR_ASSOCIATIONS' });
      setStatus(st);
      setNotice('Cleared stored database pairings');
      setTimeout(() => setNotice(null), 2000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div class="options-shell">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '20px', letterSpacing: '-0.02em' }}>
            KeePassXC Modern Settings
          </h1>
          <div style={{ color: 'var(--kp-text-info)', marginTop: '4px', fontSize: '12.5px' }}>
            Firefox extension · Self-healing native messaging &amp; ModernTheme UI
          </div>
        </div>
        {notice && <span class="strength-pill" style={{ background: 'var(--kp-accent-soft)', color: 'var(--kp-accent)' }}>{notice}</span>}
      </div>

      {/* Connection Card */}
      <section class="card">
        <div class="site-header">Connection &amp; Native Host</div>
        <div class="setting-row">
          <div>
            <div class="setting-title">Connection Status</div>
            <div class="setting-desc">
              Phase: <strong>{status?.phase ?? 'unknown'}</strong>
              {status?.keepassxcVersion ? ` · KeePassXC ${status.keepassxcVersion}` : ''}
              {status?.latencyMs !== null && status?.latencyMs !== undefined ? ` · ${status.latencyMs}ms` : ''}
            </div>
            {status?.lastError && (
              <div style={{ color: 'var(--kp-danger)', fontSize: '12px', marginTop: '4px' }}>
                {status.lastError}
              </div>
            )}
          </div>
          <button type="button" class="btn btn-primary" disabled={saving} onClick={() => void testConnection()}>
            Wake &amp; Test
          </button>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Native Messaging Host Name</div>
            <div class="setting-desc">
              Default is <code class="mono">org.keepassxc.keepassxc_modern</code> (auto-falls back to{' '}
              <code class="mono">org.keepassxc.keepassxc_browser</code>).
            </div>
          </div>
          <input
            type="text"
            class="text-input mono"
            style={{ width: '250px' }}
            value={settings.nativeHostName}
            onChange={(e) =>
              void update({ nativeHostName: (e.target as HTMLInputElement).value.trim() || DEFAULT_SETTINGS.nativeHostName })
            }
          />
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Database Pairings</div>
            <div class="setting-desc">
              Clear stored NaCl pairing keys if you want to re-associate with KeePassXC from scratch.
            </div>
          </div>
          <button type="button" class="btn btn-danger" disabled={saving} onClick={() => void resetPairings()}>
            Clear Pairings
          </button>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Tip: Avoid Per-Entry Approval Popups &amp; Extra Vault Syncs</div>
            <div class="setting-desc">
              In KeePassXC, open <strong>Settings → Browser Integration → Advanced</strong> and enable{' '}
              <strong>"Never ask before accessing credentials"</strong> so autofill and Vault lookup never
              prompt or mutate your <code>.kdbx</code> file.
            </div>
          </div>
        </div>
      </section>

      {/* Appearance & Behavior */}
      <section class="card">
        <div class="site-header">Appearance &amp; Autofill</div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Theme</div>
            <div class="setting-desc">Matches KeePassXC Modern GUI Light &amp; Dark palettes.</div>
          </div>
          <select
            class="select-input"
            value={settings.theme}
            onChange={(e) =>
              void update({ theme: (e.target as HTMLSelectElement).value as ThemePreference })
            }
          >
            <option value="system">Follow System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Auto-Wake on Input Focus</div>
            <div class="setting-desc">
              Automatically reconnect to KeePassXC when focusing a login field if the connection dropped.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.autoWakeOnFocus}
            onChange={(e) => void update({ autoWakeOnFocus: (e.target as HTMLInputElement).checked })}
          />
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Inline Field Icon</div>
            <div class="setting-desc">Show the KeePassXC shield button inside detected login inputs.</div>
          </div>
          <input
            type="checkbox"
            checked={settings.showInlineIcon}
            onChange={(e) => void update({ showInlineIcon: (e.target as HTMLInputElement).checked })}
          />
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Save &amp; Update Login Prompts</div>
            <div class="setting-desc">
              Show a non-intrusive card when you sign in with new or changed credentials.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showSavePrompt}
            onChange={(e) => void update({ showSavePrompt: (e.target as HTMLInputElement).checked })}
          />
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Passkeys (WebAuthn)</div>
            <div class="setting-desc">
              Use KeePassXC for Passkey sign-in and registration, falling back to browser/hardware keys automatically.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.enablePasskeys}
            onChange={(e) => void update({ enablePasskeys: (e.target as HTMLInputElement).checked })}
          />
        </div>
      </section>

      {/* Password Generator Defaults */}
      <section class="card">
        <div class="site-header">Password Generator Defaults</div>
        <div class="setting-row">
          <div>
            <div class="setting-title">Default Length</div>
            <div class="setting-desc">Used by inline password suggestions and the popup generator.</div>
          </div>
          <input
            type="number"
            class="text-input mono"
            style={{ width: '80px' }}
            min={8}
            max={128}
            value={settings.defaultPasswordLength}
            onChange={(e) =>
              void update({
                defaultPasswordLength: Math.max(
                  8,
                  Math.min(128, Number((e.target as HTMLInputElement).value) || 20),
                ),
              })
            }
          />
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Exclude Ambiguous Characters</div>
            <div class="setting-desc">Skip easily confused characters (0, O, o, 1, l, I, |).</div>
          </div>
          <input
            type="checkbox"
            checked={settings.excludeAmbiguous}
            onChange={(e) =>
              void update({ excludeAmbiguous: (e.target as HTMLInputElement).checked })
            }
          />
        </div>
      </section>

      {/* Desktop & Wayland Integration Guide */}
      <section class="card">
        <div class="site-header">KeePassXC &amp; Desktop Setup</div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Recommended KeePassXC Settings</div>
            <div class="setting-desc">
              In <strong>KeePassXC → Settings → Browser Integration → Advanced</strong>:
              <br />• Enable <strong>"Allow limited access to all entries in connected databases"</strong> to browse &amp; search the Vault tab.
              <br />• Enable <strong>"Never ask before accessing credentials"</strong> to stop per-entry approval popups and unnecessary <code>.kdbx</code> syncs.
            </div>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">KDE Plasma (Wayland) — Allow Window Raise</div>
            <div class="setting-desc">
              Wayland blocks background apps from raising over Firefox. To make{' '}
              <strong>Open in KeePassXC</strong> and <strong>Unlock</strong> pop to the front on KDE
              Plasma, add a Window Rule (<em>System Settings → Window Management → Window Rules</em>:
              match <code>keepassxc</code>, set <strong>Focus stealing prevention → Force → None</strong>)
              or run the one-line setup command.
            </div>
          </div>
          <button
            type="button"
            class="btn"
            style={{ flexShrink: 0 }}
            onClick={() => {
              const cmd = [
                `python3 - <<'EOF'`,
                `import configparser, os, uuid`,
                `p = os.path.expanduser("~/.config/kwinrulesrc")`,
                `c = configparser.RawConfigParser(); c.optionxform = str`,
                `if os.path.exists(p): c.read(p)`,
                `if not c.has_section("General"): c.add_section("General")`,
                `rules = [r for r in c.get("General", "rules", fallback="").split(",") if r]`,
                `rid = next((r for r in rules if c.has_section(r) and c.get(r, "Description", fallback="") == "Allow KeePassXC to raise"), None)`,
                `if not rid: rid = str(uuid.uuid4()); rules.append(rid); c.add_section(rid)`,
                `for k, v in [("Description","Allow KeePassXC to raise"),("wmclass","keepassxc"),("wmclasscomplete","false"),("wmclassmatch","2"),("fsplevel","0"),("fsplevelrule","2")]: c.set(rid, k, v)`,
                `c.set("General", "rules", ",".join(rules)); c.set("General", "count", str(len(rules)))`,
                `with open(p, "w") as f: c.write(f, space_around_delimiters=False)`,
                `EOF`,
                `dbus-send --session --dest=org.kde.KWin --type=method_call /KWin org.kde.KWin.reconfigure`,
              ].join('\n');
              void navigator.clipboard.writeText(cmd).then(() => {
                setNotice('Copied KDE Plasma command');
                setTimeout(() => setNotice(null), 2000);
              });
            }}
          >
            Copy KDE Command
          </button>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">GNOME (Wayland) — Allow Window Raise</div>
            <div class="setting-desc">
              Install the <strong>Grand Theft Focus</strong> or{' '}
              <strong>Window Is Ready - Notification Remover</strong> GNOME Shell extension so
              background activation requests raise KeePassXC immediately.
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
