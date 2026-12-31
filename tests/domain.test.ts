import { describe, expect, it } from 'vitest';
import { checkDomainMatch, parseEntryUrl, mayRevealToPage } from '@shared/domain';

describe('shared/domain', () => {
  it('matches the entry host and its subdomains', () => {
    expect(checkDomainMatch('https://github.com/login', 'https://github.com/settings').matches).toBe(true);
    expect(checkDomainMatch('https://github.com', 'https://gist.github.com/').matches).toBe(true);
    expect(checkDomainMatch('example.com', 'https://www.example.com/').matches).toBe(true);
  });

  it('rejects unrelated domains and tenants of a shared domain', () => {
    const diff = checkDomainMatch('https://github.com', 'https://gitlab.com/users/sign_in');
    expect(diff.matches).toBe(false);
    expect(diff.reason).toBe('different-domain');

    const uk = checkDomainMatch('https://bank.co.uk', 'https://evil.co.uk');
    expect(uk.matches).toBe(false);

    for (const [entry, page] of [
      ['https://victim.github.io', 'https://evil.github.io'],
      ['https://shop.co.il', 'https://evil.co.il'],
      ['https://accounts.google.com', 'https://sites.google.com'],
      ['https://github.com', 'https://notgithub.com'],
      ['https://www.gov.uk', 'https://other.gov.uk'],
      ['https://10.0.0.1', 'https://1.10.0.0.1.example'],
    ]) {
      expect(checkDomainMatch(entry, page).reason).toBe('different-domain');
    }
  });

  it('flags HTTPS to HTTP scheme downgrade on non-localhost', () => {
    const res = checkDomainMatch('https://example.com', 'http://example.com/login');
    expect(res.matches).toBe(false);
    expect(res.reason).toBe('scheme-downgrade');

    const local = checkDomainMatch('https://localhost:3000', 'http://localhost:3000');
    expect(local.matches).toBe(true);
  });

  it('reveals captured passwords only to the origin they were typed on', () => {
    expect(mayRevealToPage('https://example.com', 'https://example.com/home')).toBe(true);
    expect(mayRevealToPage('https://example.com', 'https://app.example.com/')).toBe(false);
    expect(mayRevealToPage('https://example.com', 'http://example.com/')).toBe(false);
    expect(mayRevealToPage('https://a.github.io', 'https://b.github.io/')).toBe(false);
    expect(mayRevealToPage('https://example.com', 'https://other.test/')).toBe(false);
  });

  it('keeps services on different ports apart when the entry names one', () => {
    const other = checkDomainMatch('https://192.168.1.1:8443', 'https://192.168.1.1:9443/');
    expect(other).toMatchObject({
      reason: 'different-port',
      entryHost: '192.168.1.1:8443',
      activeHost: '192.168.1.1:9443',
    });
    expect(checkDomainMatch('localhost:3000', 'http://localhost:3000/').matches).toBe(true);
    expect(checkDomainMatch('https://nas.example', 'https://nas.example:5001/').matches).toBe(true);
    expect(mayRevealToPage('https://localhost:3000', 'https://localhost:4000/')).toBe(false);
  });

  it('flags missing entry URL', () => {
    const res = checkDomainMatch(undefined, 'https://example.com');
    expect(res.matches).toBe(false);
    expect(res.reason).toBe('no-entry-url');
  });

  it('reads entry URLs with and without a scheme and rejects non-web opaque schemes', () => {
    expect(parseEntryUrl('example.com')?.href).toBe('https://example.com/');
    expect(parseEntryUrl('example.com:8080/x')?.href).toBe('https://example.com:8080/x');
    expect(parseEntryUrl('localhost:3000')?.href).toBe('https://localhost:3000/');
    expect(parseEntryUrl('192.168.1.1:8443')?.href).toBe('https://192.168.1.1:8443/');
    expect(parseEntryUrl('[::1]:8080')?.href).toBe('https://[::1]:8080/');
    expect(parseEntryUrl('ftp://files.example.com')?.protocol).toBe('ftp:');
    expect(parseEntryUrl('ftp://files.example.com')?.hostname).toBe('files.example.com');
    for (const bad of [
      'mailto:user@example.com',
      'javascript:alert(1)',
      'javascript:80',
      'ssh:host',
      'ftp:host',
      'data:text/html,<script>',
      'tel:12345',
      'about:blank',
      'file:/etc/passwd',
      'http:example.com',
      'https:example.com',
      'example.com:99999',
      ' ',
    ]) {
      expect(parseEntryUrl(bad), bad).toBeNull();
    }
  });

  it('rejects non-web entry URLs and non-http active tabs in checkDomainMatch and mayRevealToPage', () => {
    expect(checkDomainMatch('ftp://files.example.com', 'https://files.example.com/')).toMatchObject({
      matches: false,
      reason: 'no-entry-url',
    });
    expect(checkDomainMatch('ssh://host.example', 'https://host.example/')).toMatchObject({
      matches: false,
      reason: 'no-entry-url',
    });
    expect(checkDomainMatch('mailto:user@example.com', 'https://example.com/')).toMatchObject({
      matches: false,
      reason: 'no-entry-url',
    });
    expect(checkDomainMatch('https://example.com', 'example.com')).toMatchObject({
      matches: false,
      reason: 'non-http-tab',
    });
    expect(checkDomainMatch('ftp://files.example.com', 'ftp://files.example.com/')).toMatchObject({
      matches: false,
      reason: 'non-http-tab',
    });
    expect(mayRevealToPage('ftp://files.example.com', 'ftp://files.example.com/')).toBe(false);
    expect(mayRevealToPage('file:///tmp/a', 'file:///tmp/a')).toBe(false);
    expect(mayRevealToPage('mailto:a@b.c', 'mailto:a@b.c')).toBe(false);
    expect(mayRevealToPage('null', 'null')).toBe(false);
  });
});
