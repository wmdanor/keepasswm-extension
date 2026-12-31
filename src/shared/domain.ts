export interface DomainMatchResult {
  matches: boolean;
  entryHost: string;
  activeHost: string;
  reason?: 'different-domain' | 'different-port' | 'no-entry-url' | 'scheme-downgrade' | 'non-http-tab';
}

function isHttpProtocol(protocol: string): boolean {
  return protocol === 'http:' || protocol === 'https:';
}

function parseHttpTabUrl(raw?: string): URL | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    return isHttpProtocol(parsed.protocol) ? parsed : null;
  } catch {
    return null;
  }
}

/** Reads the URL field of an entry, where people often leave out the scheme. */
export function parseEntryUrl(raw?: string): URL | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  try {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
      return new URL(trimmed);
    }
    let direct: URL | null = null;
    try {
      direct = new URL(trimmed);
    } catch {
      direct = null;
    }
    if (direct) {
      // WHATWG URL parsed `<scheme>:<rest>` without `://`. Only treat explicit `localhost:<port>`
      // or dotted `<host>:<port>` web hosts as schemeless URLs, never non-web schemes.
      const colonIdx = trimmed.indexOf(':');
      const hostLike = colonIdx > 0 ? trimmed.slice(0, colonIdx).toLowerCase() : '';
      const rest = colonIdx > 0 ? trimmed.slice(colonIdx + 1) : '';
      const portMatch = rest.match(/^(\d{1,5})(?:[/?#]|$)/);
      const portNum = portMatch ? Number(portMatch[1]) : 0;
      const isSchemelessHostPort =
        (hostLike === 'localhost' || hostLike.includes('.')) &&
        portNum >= 1 &&
        portNum <= 65535;
      if (!isSchemelessHostPort) return null;
    }
    return new URL(`https://${trimmed}`);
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
    const source = new URL(sourceOrigin);
    const page = new URL(pageUrl);
    return (
      isHttpProtocol(source.protocol) &&
      isHttpProtocol(page.protocol) &&
      source.origin !== 'null' &&
      page.origin !== 'null' &&
      source.origin === page.origin
    );
  } catch {
    return false;
  }
}

export function checkDomainMatch(entryUrl: string | undefined, activeUrl: string | undefined): DomainMatchResult {
  let rawActive: URL | null = null;
  if (activeUrl && activeUrl.trim()) {
    try {
      rawActive = new URL(activeUrl.trim());
    } catch {
      rawActive = null;
    }
  }
  const activeParsed = parseHttpTabUrl(activeUrl);
  const activeHost = activeParsed?.hostname ?? rawActive?.hostname ?? '';

  if (!activeParsed) {
    return {
      matches: false,
      entryHost: parseEntryUrl(entryUrl)?.hostname ?? '',
      activeHost,
      reason: 'non-http-tab',
    };
  }

  const entryParsed = parseEntryUrl(entryUrl);
  const isWebEntry = entryParsed !== null && isHttpProtocol(entryParsed.protocol);
  const entryHost = entryParsed?.hostname ?? '';

  if (!entryParsed || !isWebEntry || !entryHost) {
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
