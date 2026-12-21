import { describe, expect, it } from 'vitest';
import { checkDomainMatch, mayRevealToPage } from '@shared/domain';

describe('shared/domain', () => {
  it('matches the entry host and its subdomains', () => {
    expect(checkDomainMatch('https://github.com/login', 'https://github.com/settings').matches).toBe(true);
    expect(checkDomainMatch('https://github.com', 'https://gist.github.com/').matches).toBe(true);
    expect(checkDomainMatch('www.example.com', 'https://login.example.com/').matches).toBe(true);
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

  it('reveals captured passwords only to the same site over an equally secure connection', () => {
    expect(mayRevealToPage('https://example.com', 'https://example.com/home')).toBe(true);
    expect(mayRevealToPage('https://example.com', 'https://app.example.com/')).toBe(true);
    expect(mayRevealToPage('https://example.com', 'http://example.com/')).toBe(false);
    expect(mayRevealToPage('https://a.github.io', 'https://b.github.io/')).toBe(false);
    expect(mayRevealToPage('https://example.com', 'https://other.test/')).toBe(false);
  });

  it('flags missing entry URL', () => {
    const res = checkDomainMatch(undefined, 'https://example.com');
    expect(res.matches).toBe(false);
    expect(res.reason).toBe('no-entry-url');
  });
});
