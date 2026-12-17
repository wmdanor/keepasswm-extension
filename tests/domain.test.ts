import { describe, expect, it } from 'vitest';
import { checkDomainMatch, getBaseDomain } from '@shared/domain';

describe('shared/domain', () => {
  it('matches exact domains and sibling subdomains', () => {
    expect(checkDomainMatch('https://github.com/login', 'https://github.com/settings').matches).toBe(true);
    expect(checkDomainMatch('https://github.com', 'https://gist.github.com/').matches).toBe(true);
    expect(checkDomainMatch('accounts.google.com', 'https://mail.google.com/').matches).toBe(true);
  });

  it('rejects unrelated domains and respects multi-part public suffixes', () => {
    const diff = checkDomainMatch('https://github.com', 'https://gitlab.com/users/sign_in');
    expect(diff.matches).toBe(false);
    expect(diff.reason).toBe('different-domain');

    const uk = checkDomainMatch('https://bank.co.uk', 'https://evil.co.uk');
    expect(uk.matches).toBe(false);
    expect(getBaseDomain('login.bank.co.uk')).toBe('bank.co.uk');
  });

  it('flags HTTPS to HTTP scheme downgrade on non-localhost', () => {
    const res = checkDomainMatch('https://example.com', 'http://example.com/login');
    expect(res.matches).toBe(false);
    expect(res.reason).toBe('scheme-downgrade');

    const local = checkDomainMatch('https://localhost:3000', 'http://localhost:3000');
    expect(local.matches).toBe(true);
  });

  it('flags missing entry URL', () => {
    const res = checkDomainMatch(undefined, 'https://example.com');
    expect(res.matches).toBe(false);
    expect(res.reason).toBe('no-entry-url');
  });
});
