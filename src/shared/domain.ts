export interface DomainMatchResult {
  matches: boolean;
  entryHost: string;
  activeHost: string;
  reason?: 'different-domain' | 'no-entry-url' | 'scheme-downgrade' | 'non-http-tab';
}

function parseUrlLoose(raw?: string): URL | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  try {
    const normalized = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    return new URL(normalized);
  } catch {
    return null;
  }
}

function isIpAddress(host: string): boolean {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':');
}

/**
 * True when `host` is `parent` or one of its subdomains, the same rule KeePassXC applies to entry
 * URLs. Sibling subdomains do not match: on shared hosts such as github.io they belong to
 * different people.
 */
export function isSameHostOrSubdomain(host: string, parent: string): boolean {
  const child = host.toLowerCase().replace(/\.$/, '');
  const base = parent.toLowerCase().replace(/\.$/, '').replace(/^www\.(?=.+\.)/, '');
  if (!child || !base) return false;
  if (child === base) return true;
  return base.includes('.') && !isIpAddress(base) && child.endsWith(`.${base}`);
}

/** Whether a page may be shown a password that was typed on `sourceOrigin`. */
export function mayRevealToPage(sourceOrigin: string, pageUrl: string): boolean {
  try {
    const source = new URL(sourceOrigin);
    const page = new URL(pageUrl);
    if (source.origin === page.origin) return true;
    if (source.protocol === 'https:' && page.protocol !== 'https:') return false;
    return isSameHostOrSubdomain(page.hostname, source.hostname);
  } catch {
    return false;
  }
}

export function checkDomainMatch(entryUrl: string | undefined, activeUrl: string | undefined): DomainMatchResult {
  const activeParsed = parseUrlLoose(activeUrl);
  const activeHost = activeParsed?.hostname.toLowerCase() ?? '';

  if (!activeParsed || (activeParsed.protocol !== 'http:' && activeParsed.protocol !== 'https:')) {
    return {
      matches: false,
      entryHost: parseUrlLoose(entryUrl)?.hostname.toLowerCase() ?? '',
      activeHost,
      reason: 'non-http-tab',
    };
  }

  const entryParsed = parseUrlLoose(entryUrl);
  const entryHost = entryParsed?.hostname.toLowerCase() ?? '';

  if (!entryParsed || !entryHost) {
    return {
      matches: false,
      entryHost: '',
      activeHost,
      reason: 'no-entry-url',
    };
  }

  if (!isSameHostOrSubdomain(activeHost, entryHost)) {
    return {
      matches: false,
      entryHost,
      activeHost,
      reason: 'different-domain',
    };
  }

  // Flag HTTPS -> HTTP downgrade on non-localhost sites
  if (
    entryParsed.protocol === 'https:' &&
    activeParsed.protocol === 'http:' &&
    activeHost !== 'localhost' &&
    activeHost !== '127.0.0.1'
  ) {
    return {
      matches: false,
      entryHost,
      activeHost,
      reason: 'scheme-downgrade',
    };
  }

  return {
    matches: true,
    entryHost,
    activeHost,
  };
}
