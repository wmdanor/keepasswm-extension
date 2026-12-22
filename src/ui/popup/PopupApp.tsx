import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  generateLocalPassword,
  passwordEntropyBits,
  rateEntropy,
} from '@shared/password';
import { parseEntryUrl } from '@shared/domain';
import { generatePassphrase, passphraseEntropyBits } from '@shared/passphrase';
import {
  DEFAULT_SETTINGS,
  type BroadcastEvent,
  type ConnectionStatus,
  type ExtensionSettings,
  type LoginEntry,
  type PasswordStrengthQuality,
  type VaultEntrySummary,
} from '@shared/types';
import { sendBg as rpc } from '@shared/rpc';
import { ItemDetailView, type InspectTarget } from './ItemDetailView';

type PopupTab = 'suggestions' | 'vault' | 'generator';

function phaseLabel(phase: ConnectionStatus['phase']): string {
  switch (phase) {
    case 'ready':
      return 'Connected';
    case 'locked':
      return 'Locked';
    case 'unassociated':
      return 'Not Paired';
    case 'connecting':
    case 'handshaking':
      return 'Connecting…';
    case 'disconnected':
    case 'error':
      return 'Offline';
  }
}

function strengthColorVar(quality: PasswordStrengthQuality): string {
  switch (quality) {
    case 'bad':
    case 'poor':
      return 'var(--kp-strength-bad)';
    case 'weak':
      return 'var(--kp-strength-weak)';
    case 'good':
      return 'var(--kp-strength-good)';
    case 'excellent':
      return 'var(--kp-strength-excellent)';
    default:
      return 'var(--kp-text-info)';
  }
}

function TotpRing({ secondsLeft }: { secondsLeft: number }) {
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - secondsLeft / 30);
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-label={`${secondsLeft}s remaining`}>
      <circle
        cx="11"
        cy="11"
        r={radius}
        fill="none"
        stroke="var(--kp-pill-bg)"
        stroke-width="2.5"
      />
      <circle
        cx="11"
        cy="11"
        r={radius}
        fill="none"
        stroke={secondsLeft <= 5 ? 'var(--kp-strength-bad)' : 'var(--kp-accent)'}
        stroke-width="2.5"
        stroke-dasharray={circumference}
        stroke-dashoffset={offset}
        stroke-linecap="round"
        transform="rotate(-90 11 11)"
      />
    </svg>
  );
}

export function PopupApp() {
  const [tab, setTab] = useState<PopupTab>('suggestions');
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [activeUrl, setActiveUrl] = useState<string>('');
  const [activeTabId, setActiveTabId] = useState<number | null>(null);
  const [activeHost, setActiveHost] = useState<string>('');
  const [entries, setEntries] = useState<LoginEntry[]>([]);
  const [vaultEntries, setVaultEntries] = useState<VaultEntrySummary[]>([]);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [siteLoading, setSiteLoading] = useState<boolean>(true);
  const [siteError, setSiteError] = useState<string | null>(null);
  const [vaultLoading, setVaultLoading] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const [query, setQuery] = useState<string>('');
  const [showDiag, setShowDiag] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);
  const [totpCache, setTotpCache] = useState<Record<string, string>>({});
  const [selectedTarget, setSelectedTarget] = useState<InspectTarget | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(() => 30 - (Math.floor(Date.now() / 1000) % 30));

  // Generator state
  const [genMode, setGenMode] = useState<'password' | 'passphrase'>('password');
  const [genLength, setGenLength] = useState<number>(DEFAULT_SETTINGS.defaultPasswordLength);
  const [genUpper, setGenUpper] = useState<boolean>(true);
  const [genLower, setGenLower] = useState<boolean>(true);
  const [genDigits, setGenDigits] = useState<boolean>(true);
  const [genSymbols, setGenSymbols] = useState<boolean>(true);
  const [genWords, setGenWords] = useState<number>(5);
  const [generatedPw, setGeneratedPw] = useState<string>(() =>
    generateLocalPassword({
      length: DEFAULT_SETTINGS.defaultPasswordLength,
      uppercase: true,
      lowercase: true,
      digits: true,
      symbols: true,
      excludeAmbiguous: false,
    }),
  );

  const searchRef = useRef<HTMLInputElement | null>(null);
  /** The active page, for the message listener, which only sees the state of the first render. */
  const siteUrlRef = useRef<string>('');
  const siteRequestRef = useRef<number>(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 1800);
  };

  const copySecret = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showToast(`Copied ${label}`);
      if (label !== 'username' && label !== 'URL') {
        void rpc({ type: 'SECRET_COPIED', value }).catch(() => {});
      }
    } catch {
      showToast('Clipboard write failed');
    }
  };

  const loadSiteEntries = async () => {
    const url = siteUrlRef.current;
    const request = ++siteRequestRef.current;
    setSiteError(null);
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      setEntries([]);
      setSiteLoading(false);
      return;
    }
    setSiteLoading(true);
    let list: LoginEntry[] = [];
    let error: string | null = null;
    try {
      list = await rpc<LoginEntry[]>({ type: 'GET_LOGINS', url });
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    // A reconnect or a lock in the meantime makes this answer out of date
    if (request !== siteRequestRef.current) return;
    setEntries(list);
    setSiteError(error);
    setSiteLoading(false);
  };

  const forgetSiteEntries = () => {
    siteRequestRef.current++;
    setEntries([]);
    setSiteError(null);
    setSiteLoading(false);
  };

  const loadAllVaultEntries = async () => {
    setVaultError(null);
    setVaultLoading(true);
    try {
      const list = await rpc<VaultEntrySummary[]>({ type: 'GET_ALL_ENTRIES' });
      setVaultEntries(list);
    } catch (err) {
      setVaultEntries([]);
      setVaultError(err instanceof Error ? err.message : String(err));
    } finally {
      setVaultLoading(false);
    }
  };

  useEffect(() => {
    searchRef.current?.focus();

    void (async () => {
      try {
        const [st, cfg, tabs] = await Promise.all([
          rpc<ConnectionStatus>({ type: 'GET_STATUS' }),
          rpc<ExtensionSettings>({ type: 'GET_SETTINGS' }),
          browser.tabs.query({ active: true, currentWindow: true }),
        ]);

        setSettings(cfg);
        setGenLength(cfg.defaultPasswordLength);
        document.documentElement.setAttribute('data-theme', cfg.theme);
        setStatus(st);

        const url = tabs[0]?.url ?? '';
        siteUrlRef.current = url;
        setActiveUrl(url);
        setActiveTabId(tabs[0]?.id ?? null);
        try {
          setActiveHost(url ? new URL(url).hostname : '');
        } catch {
          setActiveHost('');
        }

        // Non-blocking auto-wake when popup opens if offline
        if (st.phase === 'disconnected' || st.phase === 'error') {
          const woken = await rpc<ConnectionStatus>({ type: 'WAKE', triggerUnlock: false });
          setStatus(woken);
          if (woken.phase === 'ready') {
            await loadSiteEntries();
          } else {
            setSiteLoading(false);
          }
        } else if (st.phase === 'ready') {
          await loadSiteEntries();
        } else {
          setSiteLoading(false);
        }
      } catch {
        setSiteLoading(false);
      }
    })();

    const onMsg = (msg: unknown) => {
      if (!msg || typeof msg !== 'object' || !('type' in msg)) return;
      const ev = msg as BroadcastEvent;
      if (ev.type === 'STATUS_CHANGED') {
        setStatus(ev.status);
        if (ev.status.phase === 'ready' && siteUrlRef.current) {
          void loadSiteEntries();
        }
        if (['locked', 'unassociated', 'disconnected', 'error'].includes(ev.status.phase)) {
          forgetSiteEntries();
          setVaultEntries([]);
          setTotpCache({});
          setSelectedTarget(null);
        }
      } else if (ev.type === 'SETTINGS_CHANGED') {
        setSettings(ev.settings);
        document.documentElement.setAttribute('data-theme', ev.settings.theme);
      }
    };
    browser.runtime.onMessage.addListener(onMsg);

    const tick = setInterval(() => {
      const rem = 30 - (Math.floor(Date.now() / 1000) % 30);
      setSecondsLeft(rem);
      if (rem === 30) {
        // Refresh any active TOTP codes at boundary
        setTotpCache({});
      }
    }, 1000);

    return () => {
      browser.runtime.onMessage.removeListener(onMsg);
      clearInterval(tick);
    };
  }, []);

  useEffect(() => {
    if (tab === 'vault' && status?.phase === 'ready' && vaultEntries.length === 0 && !vaultError) {
      void loadAllVaultEntries();
    }
  }, [tab, status?.phase]);

  const generatorOptions = {
    length: genLength,
    uppercase: genUpper,
    lowercase: genLower,
    digits: genDigits,
    symbols: genSymbols,
    excludeAmbiguous: settings.excludeAmbiguous,
  };

  const regenerate = () => {
    setGeneratedPw(
      genMode === 'passphrase'
        ? generatePassphrase(genWords)
        : generateLocalPassword(generatorOptions),
    );
  };

  useEffect(() => {
    regenerate();
  }, [genMode, genLength, genUpper, genLower, genDigits, genSymbols, genWords]);

  const strength = rateEntropy(
    genMode === 'passphrase'
      ? passphraseEntropyBits(genWords)
      : passwordEntropyBits(generatorOptions),
  );

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) => e.name.toLowerCase().includes(q) || e.login.toLowerCase().includes(q),
    );
  }, [entries, query]);

  const filteredVault = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return [...vaultEntries]
        .sort((a, b) => (a.title || a.url || '').localeCompare(b.title || b.url || ''))
        .slice(0, 100);
    }
    const matches = vaultEntries.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        (e.login ?? '').toLowerCase().includes(q) ||
        (e.group ?? '').toLowerCase().includes(q) ||
        (e.url ?? '').toLowerCase().includes(q),
    );
    matches.sort((a, b) => {
      const aStart = a.title.toLowerCase().startsWith(q) ? 0 : 1;
      const bStart = b.title.toLowerCase().startsWith(q) ? 0 : 1;
      if (aStart !== bStart) return aStart - bStart;
      return a.title.localeCompare(b.title);
    });
    return matches.slice(0, 100);
  }, [vaultEntries, query]);

  const handleWake = async (triggerUnlock: boolean) => {
    setBusyAction(true);
    try {
      const next = await rpc<ConnectionStatus>({ type: 'WAKE', triggerUnlock });
      setStatus(next);
      if (next.phase === 'ready' && activeUrl) {
        await loadSiteEntries();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Wake failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAssociate = async () => {
    setBusyAction(true);
    try {
      const next = await rpc<ConnectionStatus>({ type: 'ASSOCIATE' });
      setStatus(next);
      showToast('Paired with KeePassXC');
      if (next.phase === 'ready' && activeUrl) {
        await loadSiteEntries();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Pairing failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleLock = async () => {
    setBusyAction(true);
    try {
      const next = await rpc<ConnectionStatus>({ type: 'LOCK_DATABASE' });
      setStatus(next);
      forgetSiteEntries();
      setVaultEntries([]);
      showToast('Database locked');
    } finally {
      setBusyAction(false);
    }
  };

  const handleFill = async (
    entry: LoginEntry,
    mode: 'credentials' | 'username' | 'password' | 'totp' = 'credentials',
  ) => {
    try {
      if (activeTabId === null || !activeUrl) throw new Error('Could not fill on this page');
      const filled = await rpc<boolean>({
        type: 'FILL_IN_TAB',
        tabId: activeTabId,
        expectedOrigin: new URL(activeUrl).origin,
        entry,
        mode,
      });
      if (!filled) throw new Error('No matching field found on this page');
      showToast(mode === 'credentials' ? 'Filled login' : `Filled ${mode}`);
      window.close();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not fill on this page');
    }
  };

  const fetchTotpForEntry = async (entry: LoginEntry) => {
    try {
      const code = await rpc<string | null>({ type: 'GET_TOTP', uuid: entry.uuid });
      if (code) {
        setTotpCache((prev) => ({ ...prev, [entry.uuid]: code }));
        await copySecret(code, '2FA code');
      } else {
        showToast('No TOTP configured');
      }
    } catch {
      showToast('Failed to fetch TOTP');
    }
  };

  const phase = status?.phase ?? 'connecting';

  return (
    <div class="popup-shell">
      {/* Header */}
      <header class="topbar">
        <div class="brand-group">
          <div class="brand-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 2.5L4.5 5.8v5.6c0 4.9 3.2 9.3 7.5 10.6 4.3-1.3 7.5-5.7 7.5-10.6V5.8L12 2.5z"
                stroke="currentColor"
                stroke-width="2"
                stroke-linejoin="round"
              />
              <circle cx="12" cy="10.5" r="2.2" stroke="currentColor" stroke-width="1.8" />
              <path d="M12 12.7v3.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </svg>
          </div>
          <span class="brand-title">KeePassXC</span>
          <button
            type="button"
            class="status-pill"
            title="Toggle connection diagnostics"
            onClick={() => setShowDiag((v) => !v)}
          >
            <span class="status-dot" data-phase={phase} />
            <span>{phaseLabel(phase)}</span>
          </button>
        </div>

        <div class="topbar-actions">
          {phase === 'ready' && (
            <button
              type="button"
              class="icon-btn"
              title="Lock KeePassXC database"
              disabled={busyAction}
              onClick={() => void handleLock()}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
                <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" stroke-width="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
              </svg>
            </button>
          )}
          <button
            type="button"
            class="icon-btn"
            title="Reconnect / Refresh"
            disabled={busyAction}
            onClick={() => void handleWake(false)}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
              <path
                d="M21 12a9 9 0 1 1-2.64-6.36L21 8m0-5v5h-5"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            class="icon-btn"
            title="Extension settings"
            onClick={() => void browser.runtime.openOptionsPage()}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="2" />
              <path
                d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
                stroke="currentColor"
                stroke-width="1.6"
              />
            </svg>
          </button>
        </div>
      </header>

      {/* Diagnostics drawer */}
      {showDiag && status && (
        <div class="diag-drawer">
          <div>
            <strong>Host:</strong> <span class="mono">{status.nativeHost}</span>
          </div>
          <div>
            <strong>KeePassXC:</strong> {status.keepassxcVersion || '—'}
            {status.latencyMs !== null ? ` · ${status.latencyMs}ms` : ''}
          </div>
          {status.associationId && (
            <div>
              <strong>Pairing:</strong> {status.associationId}
            </div>
          )}
          {status.lastError && (
            <div style={{ color: 'var(--kp-danger)' }}>
              <strong>Last error:</strong> {status.lastError}
            </div>
          )}
        </div>
      )}

      {/* Search & Segmented Navigation */}
      {!selectedTarget && (
        <div class="search-section">
          <div class="search-input-wrap">
            <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none">
              <circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2" />
              <path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            </svg>
            <input
              ref={searchRef}
              type="search"
              class="search-input"
              placeholder={tab === 'vault' ? 'Search entire vault…' : 'Filter logins…'}
              value={query}
              onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query.length > 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery('');
                  return;
                }
                if (e.key === 'Enter') {
                  if (tab === 'vault' && filteredVault[0]) {
                    setSelectedTarget({ kind: 'vault', item: filteredVault[0] });
                  } else if (tab === 'suggestions' && filteredEntries[0]) {
                    void handleFill(filteredEntries[0], 'credentials');
                  }
                }
              }}
            />
            {query.length > 0 && (
              <button
                type="button"
                class="search-clear"
                aria-label="Clear search"
                title="Clear search (Esc)"
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M18 6L6 18M6 6l12 12"
                    stroke="currentColor"
                    stroke-width="2.2"
                    stroke-linecap="round"
                  />
                </svg>
              </button>
            )}
          </div>

          <div class="segmented" role="tablist">
            <button
              type="button"
              class="seg-btn"
              role="tab"
              data-active={tab === 'suggestions' ? 'true' : 'false'}
              onClick={() => setTab('suggestions')}
            >
              Suggestions {entries.length > 0 ? `(${entries.length})` : ''}
            </button>
            <button
              type="button"
              class="seg-btn"
              role="tab"
              data-active={tab === 'vault' ? 'true' : 'false'}
              onClick={() => setTab('vault')}
            >
              Vault
            </button>
            <button
              type="button"
              class="seg-btn"
              role="tab"
              data-active={tab === 'generator' ? 'true' : 'false'}
              onClick={() => setTab('generator')}
            >
              Generator
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main class="main-scroll">
        {selectedTarget ? (
          <ItemDetailView
            target={selectedTarget}
            activeUrl={activeUrl}
            secondsLeft={secondsLeft}
            onBack={() => setSelectedTarget(null)}
            onCopy={copySecret}
            onFill={handleFill}
          />
        ) : tab === 'generator' ? (
          <div class="card" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div class="segmented" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <button
                type="button"
                class="seg-btn"
                data-active={genMode === 'password' ? 'true' : 'false'}
                onClick={() => setGenMode('password')}
              >
                Password
              </button>
              <button
                type="button"
                class="seg-btn"
                data-active={genMode === 'passphrase' ? 'true' : 'false'}
                onClick={() => setGenMode('passphrase')}
              >
                Passphrase
              </button>
            </div>

            <div
              class="mono"
              style={{
                padding: '10px',
                borderRadius: 'var(--kp-radius-control)',
                background: 'var(--kp-window-bg)',
                border: '1px solid var(--kp-card-border)',
                fontSize: '14px',
                wordBreak: 'break-all',
                lineHeight: 1.45,
              }}
            >
              {generatedPw}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <div class="strength-track" style={{ flex: 1 }}>
                <div
                  class="strength-fill"
                  style={{
                    width: `${strength.score}%`,
                    background: strengthColorVar(strength.quality),
                  }}
                />
              </div>
              <span
                class="strength-pill"
                style={{
                  color: strengthColorVar(strength.quality),
                  background: 'var(--kp-pill-bg)',
                }}
              >
                {strength.label} · {strength.entropyBits}b
              </span>
            </div>

            {genMode === 'password' ? (
              <>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                    <span>Length</span>
                    <strong class="mono">{genLength}</strong>
                  </div>
                  <input
                    type="range"
                    min={8}
                    max={64}
                    value={genLength}
                    onInput={(e) => setGenLength(Number((e.target as HTMLInputElement).value))}
                  />
                </label>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', fontSize: '12px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <input
                      type="checkbox"
                      checked={genUpper}
                      onChange={(e) => setGenUpper((e.target as HTMLInputElement).checked)}
                    />
                    Uppercase (A-Z)
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <input
                      type="checkbox"
                      checked={genLower}
                      onChange={(e) => setGenLower((e.target as HTMLInputElement).checked)}
                    />
                    Lowercase (a-z)
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <input
                      type="checkbox"
                      checked={genDigits}
                      onChange={(e) => setGenDigits((e.target as HTMLInputElement).checked)}
                    />
                    Numbers (0-9)
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <input
                      type="checkbox"
                      checked={genSymbols}
                      onChange={(e) => setGenSymbols((e.target as HTMLInputElement).checked)}
                    />
                    Symbols (!@#)
                  </label>
                </div>
              </>
            ) : (
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                  <span>Words</span>
                  <strong class="mono">{genWords}</strong>
                </div>
                <input
                  type="range"
                  min={3}
                  max={9}
                  value={genWords}
                  onInput={(e) => setGenWords(Number((e.target as HTMLInputElement).value))}
                />
              </label>
            )}

            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                class="btn btn-primary"
                style={{ flex: 1 }}
                onClick={() => void copySecret(generatedPw, 'password')}
              >
                Copy Password
              </button>
              <button type="button" class="btn" onClick={() => regenerate()}>
                Regenerate
              </button>
            </div>
          </div>
        ) : phase === 'locked' ? (
          <div class="card state-card">
            <div class="state-title">KeePassXC is Locked</div>
            <div class="state-desc">
              Unlock your database in KeePassXC to autofill credentials, 2FA codes, and passkeys.
            </div>
            <button
              type="button"
              class="btn btn-primary"
              disabled={busyAction}
              onClick={() => void handleWake(true)}
            >
              {busyAction ? 'Waiting for KeePassXC…' : 'Unlock KeePassXC'}
            </button>
          </div>
        ) : phase === 'unassociated' ? (
          <div class="card state-card">
            <div class="state-title">Pair with KeePassXC</div>
            <div class="state-desc">
              KeePassXC is open and ready. Approve the connection prompt in KeePassXC to pair this
              database.
            </div>
            <button
              type="button"
              class="btn btn-primary"
              disabled={busyAction}
              onClick={() => void handleAssociate()}
            >
              {busyAction ? 'Waiting for approval…' : 'Connect Database'}
            </button>
          </div>
        ) : phase === 'disconnected' || phase === 'error' ? (
          <div class="card state-card">
            <div class="state-title">KeePassXC Not Reachable</div>
            <div class="state-desc">
              {status?.lastError ||
                'Make sure KeePassXC is running with Browser Integration enabled and the native messaging host is installed.'}
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                class="btn btn-primary"
                disabled={busyAction}
                onClick={() => void handleWake(false)}
              >
                {busyAction ? 'Reconnecting…' : 'Wake & Reconnect'}
              </button>
              <button
                type="button"
                class="btn"
                onClick={() => void browser.runtime.openOptionsPage()}
              >
                Setup
              </button>
            </div>
          </div>
        ) : tab === 'suggestions' ? (
          <>
            <div class="site-header">
              <span>{activeHost || 'Current Tab'}</span>
              <span>{filteredEntries.length} matched</span>
            </div>

            {siteLoading || phase === 'connecting' || phase === 'handshaking' ? (
              <div class="card state-card">
                <div class="state-desc">Loading matching logins…</div>
              </div>
            ) : siteError ? (
              <div class="card state-card">
                <div class="state-title">Could Not Load Logins</div>
                <div class="state-desc">{siteError}</div>
                <button type="button" class="btn" onClick={() => void loadSiteEntries()}>
                  Retry
                </button>
              </div>
            ) : filteredEntries.length === 0 ? (
              <div class="card state-card">
                <div class="state-title">No Matching Logins</div>
                <div class="state-desc">
                  No KeePassXC entries matched {activeHost || 'this page'}.
                </div>
              </div>
            ) : (
              filteredEntries.map((entry) => {
                const initial = (entry.name || entry.login || '?')[0]!.toUpperCase();
                const liveTotp = totpCache[entry.uuid] || entry.totp || null;
                return (
                  <div key={entry.uuid} class="entry-card">
                    <div
                      class="entry-top"
                      onClick={() => void handleFill(entry, 'credentials')}
                      title="Click to autofill"
                    >
                      <div class="entry-avatar">{initial}</div>
                      <div class="entry-meta">
                        <div class="entry-title">{entry.name || 'Untitled'}</div>
                        <div class="entry-sub">{entry.login || 'No username'}</div>
                      </div>
                      <button
                        type="button"
                        class="btn btn-primary btn-xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleFill(entry, 'credentials');
                        }}
                      >
                        Fill
                      </button>
                    </div>

                    {liveTotp && (
                      <div class="totp-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <TotpRing secondsLeft={secondsLeft} />
                          <span class="mono totp-code">
                            {liveTotp.length === 6
                              ? `${liveTotp.slice(0, 3)} ${liveTotp.slice(3)}`
                              : liveTotp}
                          </span>
                        </div>
                        <button
                          type="button"
                          class="btn btn-xs"
                          onClick={() => void copySecret(liveTotp, '2FA code')}
                        >
                          Copy 2FA
                        </button>
                      </div>
                    )}

                    <div class="entry-actions">
                      <button
                        type="button"
                        class="btn btn-xs"
                        onClick={() => void copySecret(entry.login, 'username')}
                      >
                        Copy User
                      </button>
                      <button
                        type="button"
                        class="btn btn-xs"
                        onClick={() => void copySecret(entry.password, 'password')}
                      >
                        Copy Pass
                      </button>
                      <button
                        type="button"
                        class="btn btn-xs"
                        onClick={() => void fetchTotpForEntry(entry)}
                      >
                        2FA
                      </button>
                      <button
                        type="button"
                        class="btn btn-xs"
                        style={{ marginLeft: 'auto' }}
                        onClick={() =>
                          setSelectedTarget({ kind: 'login', entry, url: activeUrl })
                        }
                      >
                        Details ›
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </>
        ) : (
          <>
            <div class="site-header">
              <span>Vault Items</span>
              <span>
                {query.trim()
                  ? `${filteredVault.length} of ${vaultEntries.length}`
                  : `${vaultEntries.length} total`}
              </span>
            </div>

            {vaultError ? (
              <div class="card state-card">
                <div class="state-title">Vault Browse Disabled</div>
                <div class="state-desc">{vaultError}</div>
                <button
                  type="button"
                  class="btn"
                  onClick={() => void loadAllVaultEntries()}
                >
                  Retry
                </button>
              </div>
            ) : vaultLoading ? (
              <div class="card state-card">
                <div class="state-desc">Loading vault items…</div>
              </div>
            ) : filteredVault.length === 0 ? (
              <div class="card state-card">
                <div class="state-desc">No matching vault entries.</div>
              </div>
            ) : (
              filteredVault.map((item) => {
                const displayHost = parseEntryUrl(item.url)?.hostname || item.url || '';
                const displayTitle = item.title || displayHost || 'Untitled';
                const subtitle = [item.login, displayHost, item.group].filter(Boolean).join(' · ');
                const initial = (displayTitle[0] ?? '?').toUpperCase();
                return (
                  <button
                    key={item.uuid}
                    type="button"
                    class="vault-row"
                    onClick={() => setSelectedTarget({ kind: 'vault', item })}
                  >
                    <div class="entry-avatar">{initial}</div>
                    <div class="entry-meta">
                      <div class="entry-title">{displayTitle}</div>
                      {subtitle && <div class="entry-sub">{subtitle}</div>}
                    </div>
                    <svg
                      class="chevron"
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M9 18l6-6-6-6"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      />
                    </svg>
                  </button>
                );
              })
            )}
          </>
        )}
      </main>

      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}
