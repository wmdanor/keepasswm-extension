export interface DomainMatchResult {
  matches: boolean;
  entryHost: string;
  activeHost: string;
  reason?: 'different-domain' | 'different-port' | 'no-entry-url' | 'scheme-downgrade' | 'non-http-tab';
}

/** Reads the URL field of an entry, where people often leave out the scheme. */
export function parseEntryUrl(raw?: string): URL | null {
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

/**
 * True when `host` is `parent` or one of its subdomains. `www.` is kept, as KeePassXC does by
 * default: the sites next to www.gov.uk belong to other organisations. Both must come from `URL`.
 */
function isSameHostOrSubdomain(host: string, parent: string): boolean {
  return host === parent || (parent.includes('.') && host.endsWith(`.${parent}`));
}

/** Whether a page may be shown a password that was typed on `sourceOrigin`. */
export function mayRevealToPage(sourceOrigin: string, pageUrl: string): boolean {
  try {
    return new URL(sourceOrigin).origin === new URL(pageUrl).origin;
  } catch {
    return false;
  }
}

export function checkDomainMatch(entryUrl: string | undefined, activeUrl: string | undefined): DomainMatchResult {
  const activeParsed = parseEntryUrl(activeUrl);
  const activeHost = activeParsed?.hostname ?? '';

  if (!activeParsed || (activeParsed.protocol !== 'http:' && activeParsed.protocol !== 'https:')) {
    return {
      matches: false,
      entryHost: parseEntryUrl(entryUrl)?.hostname ?? '',
      activeHost,
      reason: 'non-http-tab',
    };
  }

  const entryParsed = parseEntryUrl(entryUrl);
  const entryHost = entryParsed?.hostname ?? '';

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

  // An entry saved with a port is for that service only, as in KeePassXC
  if (entryParsed.port && entryParsed.port !== activeParsed.port) {
    return {
      matches: false,
      entryHost: entryParsed.host,
      activeHost: activeParsed.host,
      reason: 'different-port',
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
