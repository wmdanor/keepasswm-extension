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

/**
 * Extracts a conservative registrable base domain (eTLD+1 approximation)
 * so subdomains like accounts.github.com and github.com are treated as matching,
 * while unrelated domains or common multi-part public suffixes (.co.uk, .com.au) stay distinct.
 */
const TWO_PART_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'gov.uk',
  'ac.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.nz',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.br',
  'com.mx',
  'com.cn',
  'com.tw',
  'com.hk',
  'com.sg',
  'co.in',
  'co.za',
  'co.kr',
  'com.tr',
  'com.ar',
  'com.ua',
  'com.pl',
]);

function isIpAddress(host: string): boolean {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':');
}

export function getBaseDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || isIpAddress(host)) return host;

  const parts = host.split('.');
  if (parts.length <= 2) return host;

  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (TWO_PART_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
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

  const sameSite =
    entryHost === activeHost || getBaseDomain(entryHost) === getBaseDomain(activeHost);

  if (!sameSite) {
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
