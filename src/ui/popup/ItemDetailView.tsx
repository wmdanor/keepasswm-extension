import { useEffect, useMemo, useState } from 'preact/hooks';
import { checkDomainMatch } from '@shared/domain';
import { evaluatePasswordStrength } from '@shared/password';
import type {
  BgRequest,
  BgResponse,
  LoginEntry,
  PasswordStrengthQuality,
  VaultEntrySummary,
} from '@shared/types';

export type InspectTarget =
  | { kind: 'vault'; item: VaultEntrySummary }
  | { kind: 'login'; entry: LoginEntry; url?: string };

type FillMode = 'credentials' | 'username' | 'password' | 'totp';

interface PendingFillConfirm {
  entry: LoginEntry;
  mode: FillMode;
}

interface ItemDetailViewProps {
  target: InspectTarget;
  activeUrl: string;
  secondsLeft: number;
  onBack: () => void;
  onCopy: (value: string, label: string) => Promise<void>;
  onFill: (entry: LoginEntry, mode: FillMode) => Promise<void>;
}

async function rpc<T>(req: BgRequest): Promise<T> {
  const res = (await browser.runtime.sendMessage(req)) as BgResponse<T>;
  if (!res || !res.ok) {
    throw new Error(res?.error || 'Request failed');
  }
  return res.data;
}

function normalizeUrl(raw?: string): { href: string; host: string } {
  if (!raw) return { href: '', host: '' };
  try {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const parsed = new URL(withScheme);
    return { href: parsed.href, host: parsed.hostname };
  } catch {
    return { href: '', host: raw };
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

export function ItemDetailView({
  target,
  activeUrl,
  secondsLeft,
  onBack,
  onCopy,
  onFill,
}: ItemDetailViewProps) {
  const initialEntry = target.kind === 'login' ? target.entry : null;
  const rawUrl = target.kind === 'vault' ? target.item.url : target.url;
  const uuid = target.kind === 'vault' ? target.item.uuid : target.entry.uuid;
  const { href: openHref, host: displayHost } = useMemo(() => normalizeUrl(rawUrl), [rawUrl]);
  const domainMatch = useMemo(
    () => checkDomainMatch(rawUrl, activeUrl),
    [rawUrl, activeUrl],
  );

  const [entry, setEntry] = useState<LoginEntry | null>(initialEntry);
  const [loadingCreds, setLoadingCreds] = useState<boolean>(target.kind === 'vault');
  const [credsNote, setCredsNote] = useState<string | null>(null);
  const [totp, setTotp] = useState<string | null>(initialEntry?.totp ?? null);
  const [revealPassword, setRevealPassword] = useState<boolean>(false);
  const [pendingFill, setPendingFill] = useState<PendingFillConfirm | null>(null);

  const requestFill = (targetEntry: LoginEntry, mode: FillMode) => {
    if (target.kind === 'login' || domainMatch.matches) {
      void onFill(targetEntry, mode);
      return;
    }
    setPendingFill({ entry: targetEntry, mode });
  };

  // Fetch full credentials (for vault items with a URL) and live TOTP asynchronously
  useEffect(() => {
    let cancelled = false;
    setRevealPassword(false);
    setCredsNote(null);
    setPendingFill(null);

    const loadDetails = async () => {
      const tasks: Promise<void>[] = [];

      if (target.kind === 'vault') {
        if (openHref) {
          setLoadingCreds(true);
          tasks.push(
            rpc<LoginEntry[]>({ type: 'GET_LOGINS', url: openHref })
              .then((list) => {
                if (cancelled) return;
                const exact =
                  list.find((e) => e.uuid === target.item.uuid) ??
                  list.find(
                    (e) =>
                      target.item.title &&
                      e.name.toLowerCase() === target.item.title.toLowerCase(),
                  ) ??
                  list[0] ??
                  null;
                setEntry(exact);
                if (!exact) {
                  setCredsNote(
                    'KeePassXC did not return credentials for this URL (it may be expired, excluded from browser access, or require confirmation).',
                  );
                }
              })
              .catch((err) => {
                if (cancelled) return;
                setEntry(null);
                setCredsNote(
                  err instanceof Error ? err.message : 'Could not load credentials from KeePassXC.',
                );
              })
              .finally(() => {
                if (!cancelled) setLoadingCreds(false);
              }),
          );
        } else {
          setEntry(null);
          setLoadingCreds(false);
          setCredsNote(
            'This entry has no URL. KeePassXC browser integration only exposes username/password for entries with a URL — 2FA codes still work below if configured.',
          );
        }
      }

      if (uuid) {
        tasks.push(
          rpc<string | null>({ type: 'GET_TOTP', uuid })
            .then((code) => {
              if (!cancelled && code) setTotp(code);
            })
            .catch(() => {}),
        );
      }

      await Promise.all(tasks);
    };

    void loadDetails();
    return () => {
      cancelled = true;
    };
  }, [uuid, openHref, target.kind]);

  // Refresh TOTP automatically when the 30s window rolls over
  useEffect(() => {
    if (secondsLeft !== 30 || !uuid || !totp) return;
    void rpc<string | null>({ type: 'GET_TOTP', uuid })
      .then((code) => {
        if (code) setTotp(code);
      })
      .catch(() => {});
  }, [secondsLeft, uuid]);

  const title =
    entry?.name ||
    (target.kind === 'vault' ? target.item.title : target.entry.name) ||
    displayHost ||
    'Untitled';
  const initial = (title[0] ?? '?').toUpperCase();
  const groupName = entry?.group || (target.kind === 'vault' ? target.item.group : undefined);
  const strength = useMemo(
    () => (entry?.password ? evaluatePasswordStrength(entry.password) : null),
    [entry?.password],
  );

  const customFields = useMemo(() => {
    if (!entry?.stringFields || !Array.isArray(entry.stringFields)) return [];
    const out: Array<{ key: string; value: string }> = [];
    for (const obj of entry.stringFields) {
      for (const [k, v] of Object.entries(obj)) {
        if (v) out.push({ key: k, value: v });
      }
    }
    return out;
  }, [entry?.stringFields]);

  const fillableEntry: LoginEntry | null =
    entry ??
    (totp
      ? {
          uuid,
          name: title,
          login: '',
          password: '',
          totp,
        }
      : null);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {/* Top back bar */}
      <div class="detail-bar">
        <button type="button" class="detail-back" onClick={onBack}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M15 18l-6-6 6-6"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span>Back</span>
        </button>
        {groupName && (
          <span class="strength-pill" style={{ background: 'var(--kp-pill-bg)', color: 'var(--kp-text-label)' }}>
            {groupName}
          </span>
        )}
      </div>

      {/* Hero header */}
      <div class="detail-hero">
        <div class="detail-avatar">{initial}</div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div class="detail-title">{title}</div>
          {displayHost && <div class="detail-sub">{displayHost}</div>}
        </div>
      </div>

      {/* 1Password-style cross-domain fill confirmation */}
      {pendingFill && (
        <div class="warn-card" role="alertdialog" aria-label="Confirm cross-site autofill">
          <div class="warn-title">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M12 3L2.5 20h19L12 3z"
                stroke="currentColor"
                stroke-width="2"
                stroke-linejoin="round"
              />
              <path d="M12 9.5v4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
              <circle cx="12" cy="17" r="1" fill="currentColor" />
            </svg>
            <span>
              {domainMatch.reason === 'scheme-downgrade'
                ? 'Insecure HTTP connection'
                : domainMatch.reason === 'no-entry-url'
                  ? 'No website saved on this item'
                  : "Website doesn't match"}
            </span>
          </div>
          <div class="warn-desc">
            {domainMatch.reason === 'scheme-downgrade' ? (
              <>
                This login is saved for <strong>https://{domainMatch.entryHost}</strong>, but the
                current page is using unencrypted <strong>http://</strong>. Fill anyway?
              </>
            ) : domainMatch.reason === 'no-entry-url' ? (
              <>
                This item has no saved website. Are you sure you want to fill it on{' '}
                <strong>{domainMatch.activeHost || 'this page'}</strong>?
              </>
            ) : (
              <>
                This item is saved for <strong>{domainMatch.entryHost}</strong>, but you are
                currently on <strong>{domainMatch.activeHost || 'another page'}</strong>. Are you
                sure you want to fill it here?
              </>
            )}
          </div>
          <div class="detail-cta-row">
            <button
              type="button"
              class="btn"
              style={{ flex: 1 }}
              onClick={() => setPendingFill(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              class="btn btn-warn"
              style={{ flex: 1 }}
              onClick={() => {
                const confirmed = pendingFill;
                setPendingFill(null);
                void onFill(confirmed.entry, confirmed.mode);
              }}
            >
              Fill Anyway
            </button>
          </div>
        </div>
      )}

      {/* Primary action buttons */}
      <div class="detail-cta-row">
        {fillableEntry && (
          <button
            type="button"
            class="btn btn-primary"
            style={{ flex: 1 }}
            onClick={() =>
              requestFill(fillableEntry, entry ? 'credentials' : 'totp')
            }
          >
            {entry ? 'Fill in Current Tab' : 'Fill 2FA in Tab'}
          </button>
        )}
        {openHref && (
          <button
            type="button"
            class="btn"
            style={{ flex: fillableEntry ? undefined : 1 }}
            onClick={() => void browser.tabs.create({ url: openHref })}
          >
            Open Site
          </button>
        )}
      </div>

      {uuid && (
        <button
          type="button"
          class="btn"
          style={{ width: '100%' }}
          onClick={() => {
            void rpc({ type: 'OPEN_ENTRY', uuid }).catch((err) => {
              const msg = err instanceof Error ? err.message : String(err);
              setCredsNote(
                msg.includes('12') || msg.toLowerCase().includes('incorrect')
                  ? 'Your current KeePassXC desktop build does not support "open-entry" yet. Add the open-entry handler in wmdanor/keepassxc to jump straight to this item.'
                  : msg,
              );
            });
          }}
        >
          Open in KeePassXC
        </button>
      )}

      {/* Loading skeleton */}
      {loadingCreds && (
        <div class="field-group">
          <div class="field-item">
            <div class="skeleton-line" style={{ width: '32%' }} />
            <div class="skeleton-line" style={{ width: '70%', marginTop: '4px' }} />
          </div>
          <div class="field-item">
            <div class="skeleton-line" style={{ width: '28%' }} />
            <div class="skeleton-line" style={{ width: '58%', marginTop: '4px' }} />
          </div>
        </div>
      )}

      {/* Credential fields */}
      {!loadingCreds && (entry || totp || openHref) && (
        <div class="field-group">
          {entry?.login && (
            <div class="field-item">
              <div class="field-label">Username</div>
              <div class="field-value-row">
                <div class="field-value">{entry.login}</div>
                <div class="field-actions">
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => requestFill(entry, 'username')}
                  >
                    Fill
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => void onCopy(entry.login, 'username')}
                  >
                    Copy
                  </button>
                </div>
              </div>
            </div>
          )}

          {entry?.password && (
            <div class="field-item">
              <div class="field-head">
                <span class="field-label">Password</span>
                {strength && (
                  <span
                    class="strength-pill"
                    style={{
                      color: strengthColorVar(strength.quality),
                      background: 'var(--kp-pill-bg)',
                    }}
                  >
                    {strength.label}
                  </span>
                )}
              </div>
              <div class="field-value-row">
                <div class="field-value mono">
                  {revealPassword ? entry.password : '••••••••••••'}
                </div>
                <div class="field-actions">
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => setRevealPassword((v) => !v)}
                  >
                    {revealPassword ? 'Hide' : 'Show'}
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => requestFill(entry, 'password')}
                  >
                    Fill
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => void onCopy(entry.password, 'password')}
                  >
                    Copy
                  </button>
                </div>
              </div>
            </div>
          )}

          {totp && (
            <div class="field-item">
              <div class="field-label">One-Time Password (2FA)</div>
              <div class="field-value-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <TotpRing secondsLeft={secondsLeft} />
                  <span class="mono totp-code">
                    {totp.length === 6 ? `${totp.slice(0, 3)} ${totp.slice(3)}` : totp}
                  </span>
                </div>
                <div class="field-actions">
                  {fillableEntry && (
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => requestFill({ ...fillableEntry, totp }, 'totp')}
                    >
                      Fill
                    </button>
                  )}
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => void onCopy(totp, '2FA code')}
                  >
                    Copy
                  </button>
                </div>
              </div>
            </div>
          )}

          {openHref && (
            <div class="field-item">
              <div class="field-label">Website</div>
              <div class="field-value-row">
                <div class="field-value" style={{ fontSize: '12px', color: 'var(--kp-link)' }}>
                  {rawUrl}
                </div>
                <div class="field-actions">
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => void onCopy(openHref, 'URL')}
                  >
                    Copy
                  </button>
                </div>
              </div>
            </div>
          )}

          {customFields.map((field) => (
            <div key={field.key} class="field-item">
              <div class="field-label">{field.key}</div>
              <div class="field-value-row">
                <div class="field-value">{field.value}</div>
                <div class="field-actions">
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => void onCopy(field.value, field.key)}
                  >
                    Copy
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {!loadingCreds && credsNote && (
        <div class="card" style={{ fontSize: '12px', color: 'var(--kp-text-info)', lineHeight: 1.45 }}>
          {credsNote}
        </div>
      )}
    </div>
  );
}
