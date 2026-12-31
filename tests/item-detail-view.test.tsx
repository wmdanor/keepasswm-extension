import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeePassErrorCode } from '@protocol/errors';
import type { BgRequest, BgResponse, LoginEntry, VaultEntrySummary } from '@shared/types';
import { ItemDetailView, type InspectTarget } from '../src/ui/popup/ItemDetailView';

const BASE_ENTRY: LoginEntry = {
  uuid: 'entry-uuid-1',
  name: 'Portal Account',
  login: 'alice@example.test',
  password: 'S3cur3-Test-Password!',
  group: 'Work',
  stringFields: [
    { 'Account ID': 'ACCT-42' },
    { 'Empty Field': '' },
    { 'Recovery Hint': 'synthetic-hint' },
  ],
};

const VAULT_ITEM: VaultEntrySummary = {
  uuid: 'entry-uuid-1',
  title: 'Portal Account',
  url: 'https://portal.example.test/login',
  login: 'alice@example.test',
  group: 'Work',
};

let root: HTMLElement;
let sendMessageMock: ReturnType<typeof vi.fn<(req: BgRequest) => Promise<BgResponse>>>;
let tabsCreateMock: ReturnType<typeof vi.fn<(opts: { url: string }) => Promise<unknown>>>;

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
}

function fieldButtons(labelText: string): HTMLButtonElement[] {
  const item = [...root.querySelectorAll('.field-item')].find(
    (el) => el.querySelector('.field-label')?.textContent?.trim() === labelText,
  );
  return item ? [...item.querySelectorAll('button')] : [];
}

function mountDetail(overrides: {
  target?: InspectTarget;
  activeUrl?: string;
  secondsLeft?: number;
  onBack?: () => void;
  onCopy?: (value: string, label: string) => Promise<void>;
  onFill?: (entry: LoginEntry, mode: 'credentials' | 'username' | 'password' | 'totp') => Promise<void>;
} = {}) {
  const props = {
    target: overrides.target ?? {
      kind: 'login' as const,
      entry: BASE_ENTRY,
      url: 'https://portal.example.test/login',
    },
    activeUrl: overrides.activeUrl ?? 'https://portal.example.test/login',
    secondsLeft: overrides.secondsLeft ?? 22,
    onBack: overrides.onBack ?? vi.fn(),
    onCopy: overrides.onCopy ?? vi.fn(async () => {}),
    onFill: overrides.onFill ?? vi.fn(async () => {}),
  };
  act(() => {
    render(null, root);
    render(<ItemDetailView {...props} />, root);
  });
  return props;
}

describe('ItemDetailView', () => {
  beforeEach(() => {
    sendMessageMock = vi.fn(async (req: BgRequest): Promise<BgResponse> => {
      switch (req.type) {
        case 'GET_TOTP':
          return { ok: true, data: null };
        case 'GET_LOGINS':
          return { ok: true, data: [BASE_ENTRY] };
        case 'OPEN_ENTRY':
          return { ok: true, data: true };
        default:
          return { ok: true, data: null };
      }
    });
    tabsCreateMock = vi.fn(async () => ({}));
    vi.stubGlobal('browser', {
      runtime: { sendMessage: sendMessageMock },
      tabs: { create: tabsCreateMock },
    });
    root = document.body.appendChild(document.createElement('div'));
  });

  afterEach(() => {
    render(null, root);
    root.remove();
    vi.unstubAllGlobals();
  });

  it('renders login entry details, toggles password visibility, and wires copy/fill/navigation actions', async () => {
    const props = mountDetail();

    expect(root.querySelector('.detail-avatar')?.textContent).toBe('P');
    expect(root.querySelector('.detail-title')?.textContent).toBe('Portal Account');
    expect(root.querySelector('.detail-sub')?.textContent).toBe('portal.example.test');
    expect(root.textContent).toContain('Work');
    expect(root.textContent).toContain('alice@example.test');
    expect(root.textContent).toContain('••••••••••••');
    expect(root.textContent).not.toContain(BASE_ENTRY.password);

    // Custom string fields: non-empty shown, empty omitted
    expect(root.textContent).toContain('Account ID');
    expect(root.textContent).toContain('ACCT-42');
    expect(root.textContent).toContain('Recovery Hint');
    expect(root.textContent).not.toContain('Empty Field');

    // Reveal & re-hide password
    const pwButtons = fieldButtons('Password');
    const toggleBtn = pwButtons.find((b) => b.textContent?.trim() === 'Show');
    expect(toggleBtn).toBeDefined();
    toggleBtn!.click();
    await vi.waitFor(() => expect(root.textContent).toContain(BASE_ENTRY.password));
    expect(fieldButtons('Password').find((b) => b.textContent?.trim() === 'Hide')).toBeDefined();
    fieldButtons('Password').find((b) => b.textContent?.trim() === 'Hide')!.click();
    await vi.waitFor(() => expect(root.textContent).not.toContain(BASE_ENTRY.password));

    // Copy buttons (username, password, website, custom field)
    fieldButtons('Username').find((b) => b.textContent?.trim() === 'Copy')!.click();
    expect(props.onCopy).toHaveBeenCalledWith('alice@example.test', 'username');

    fieldButtons('Password').find((b) => b.textContent?.trim() === 'Copy')!.click();
    expect(props.onCopy).toHaveBeenCalledWith(BASE_ENTRY.password, 'password');

    fieldButtons('Website').find((b) => b.textContent?.trim() === 'Copy')!.click();
    expect(props.onCopy).toHaveBeenCalledWith('https://portal.example.test/login', 'URL');

    fieldButtons('Account ID').find((b) => b.textContent?.trim() === 'Copy')!.click();
    expect(props.onCopy).toHaveBeenCalledWith('ACCT-42', 'Account ID');

    // Direct fill buttons (no cross-site prompt for kind === 'login')
    buttonByText('Fill in Current Tab')!.click();
    expect(props.onFill).toHaveBeenCalledWith(BASE_ENTRY, 'credentials');

    fieldButtons('Username').find((b) => b.textContent?.trim() === 'Fill')!.click();
    expect(props.onFill).toHaveBeenCalledWith(BASE_ENTRY, 'username');

    fieldButtons('Password').find((b) => b.textContent?.trim() === 'Fill')!.click();
    expect(props.onFill).toHaveBeenCalledWith(BASE_ENTRY, 'password');

    // Open Site & Back
    buttonByText('Open Site')!.click();
    expect(tabsCreateMock).toHaveBeenCalledWith({ url: 'https://portal.example.test/login' });

    root.querySelector<HTMLButtonElement>('.detail-back')!.click();
    expect(props.onBack).toHaveBeenCalledTimes(1);
  });

  it.each([
    'javascript:alert(1)',
    'javascript:80',
    'mailto:user@example.com',
    'ssh:host',
    'ftp://files.example.com',
  ])('refuses to render Open Site, Website link, or query GET_LOGINS for %s', async (badUrl) => {
    sendMessageMock.mockClear();
    mountDetail({
      target: {
        kind: 'vault',
        item: { ...VAULT_ITEM, url: badUrl },
      },
    });

    await vi.waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith({ type: 'GET_TOTP', uuid: 'entry-uuid-1' }));
    expect(sendMessageMock.mock.calls.some(([req]) => req.type === 'GET_LOGINS')).toBe(false);
    expect(buttonByText('Open Site')).toBeUndefined();
    expect(fieldButtons('Website')).toHaveLength(0);
  });

  it('fetches live TOTP, formats 6-digit codes, updates countdown styling, and refreshes on 30s rollover', async () => {
    let totpCalls = 0;
    sendMessageMock.mockImplementation(async (req: BgRequest): Promise<BgResponse> => {
      if (req.type === 'GET_TOTP') {
        totpCalls++;
        return { ok: true, data: totpCalls === 1 ? '482910' : '991122' };
      }
      return { ok: true, data: null };
    });

    const props = mountDetail({ secondsLeft: 18 });
    await vi.waitFor(() => expect(root.querySelector('.totp-code')?.textContent).toBe('482 910'));

    const ring = root.querySelector('svg[aria-label="18s remaining"]');
    expect(ring).not.toBeNull();
    expect(ring!.querySelectorAll('circle')[1]?.getAttribute('stroke')).toBe('var(--kp-accent)');

    // Copy & Fill 2FA actions
    fieldButtons('One-Time Password (2FA)').find((b) => b.textContent?.trim() === 'Copy')!.click();
    expect(props.onCopy).toHaveBeenCalledWith('482910', '2FA code');

    fieldButtons('One-Time Password (2FA)').find((b) => b.textContent?.trim() === 'Fill')!.click();
    expect(props.onFill).toHaveBeenCalledWith(expect.objectContaining({ totp: '482910' }), 'totp');

    // Low countdown switches stroke to warning/bad color
    act(() => {
      render(<ItemDetailView {...props} secondsLeft={4} />, root);
    });
    const lowRing = root.querySelector('svg[aria-label="4s remaining"]');
    expect(lowRing?.querySelectorAll('circle')[1]?.getAttribute('stroke')).toBe('var(--kp-strength-bad)');

    // Rollover at secondsLeft === 30 triggers a fresh GET_TOTP fetch
    act(() => {
      render(<ItemDetailView {...props} secondsLeft={30} />, root);
    });
    await vi.waitFor(() => expect(root.querySelector('.totp-code')?.textContent).toBe('991 122'));
    expect(totpCalls).toBe(2);
  });

  it('loads vault target credentials asynchronously and handles missing or failed credential lookups', async () => {
    let resolveLogins!: (res: BgResponse) => void;
    sendMessageMock.mockImplementation(async (req: BgRequest): Promise<BgResponse> => {
      if (req.type === 'GET_LOGINS') {
        return new Promise((resolve) => {
          resolveLogins = resolve;
        });
      }
      return { ok: true, data: null };
    });

    mountDetail({
      target: { kind: 'vault', item: VAULT_ITEM },
      activeUrl: 'https://portal.example.test/dashboard',
    });

    // Skeleton shown while GET_LOGINS is in flight
    expect(root.querySelectorAll('.skeleton-line').length).toBeGreaterThan(0);

    resolveLogins({ ok: true, data: [BASE_ENTRY] });
    await vi.waitFor(() => expect(root.querySelectorAll('.skeleton-line')).toHaveLength(0));
    expect(root.textContent).toContain('alice@example.test');
    expect(buttonByText('Fill in Current Tab')).toBeDefined();

    // Missing UUID in GET_LOGINS response shows explanatory note
    sendMessageMock.mockImplementation(async (req: BgRequest): Promise<BgResponse> => {
      if (req.type === 'GET_LOGINS') return { ok: true, data: [] };
      return { ok: true, data: null };
    });
    mountDetail({
      target: {
        kind: 'vault',
        item: { ...VAULT_ITEM, uuid: 'missing-uuid', title: 'Expired Entry' },
      },
      activeUrl: 'https://portal.example.test/',
    });
    await vi.waitFor(() =>
      expect(root.textContent).toContain('KeePassWM did not return credentials for this URL'),
    );

    // Failed GET_LOGINS shows error message
    sendMessageMock.mockImplementation(async (req: BgRequest): Promise<BgResponse> => {
      if (req.type === 'GET_LOGINS') return { ok: false, error: 'Database locked' };
      return { ok: true, data: null };
    });
    mountDetail({
      target: {
        kind: 'vault',
        item: { ...VAULT_ITEM, uuid: 'err-uuid', title: 'Error Entry' },
      },
      activeUrl: 'https://portal.example.test/',
    });
    await vi.waitFor(() => expect(root.textContent).toContain('Database locked'));
  });

  it('supports vault items without a website URL when a 2FA code is available', async () => {
    sendMessageMock.mockImplementation(async (req: BgRequest): Promise<BgResponse> => {
      if (req.type === 'GET_TOTP') return { ok: true, data: '12345678' };
      return { ok: true, data: null };
    });

    const props = mountDetail({
      target: {
        kind: 'vault',
        item: { uuid: 'totp-only-uuid', title: 'Hardware Token', group: '2FA' },
      },
      activeUrl: 'https://app.example.test/mfa',
    });

    await vi.waitFor(() => expect(root.querySelector('.totp-code')?.textContent).toBe('12345678'));
    expect(root.textContent).toContain('This entry has no website address');
    expect(buttonByText('Open Site')).toBeUndefined();
    expect(buttonByText('Fill 2FA in Tab')).toBeDefined();

    // Filling a URL-less vault item requires confirmation
    buttonByText('Fill 2FA in Tab')!.click();
    await vi.waitFor(() => expect(root.querySelector('[role="alertdialog"]')).not.toBeNull());
    expect(root.textContent).toContain('No website saved on this item');
    expect(props.onFill).not.toHaveBeenCalled();

    buttonByText('Fill Anyway')!.click();
    expect(props.onFill).toHaveBeenCalledWith(
      expect.objectContaining({ uuid: 'totp-only-uuid', totp: '12345678' }),
      'totp',
    );
  });

  it('requires confirmation before cross-site or HTTP-downgrade fills for vault items', async () => {
    // 1. Mismatched domain -> Cancel blocks fill, Fill Anyway proceeds
    const mismatchProps = mountDetail({
      target: { kind: 'vault', item: VAULT_ITEM },
      activeUrl: 'https://other.example.test/login',
    });
    await vi.waitFor(() => expect(buttonByText('Fill in Current Tab')).toBeDefined());

    buttonByText('Fill in Current Tab')!.click();
    await vi.waitFor(() => expect(root.querySelector('[role="alertdialog"]')).not.toBeNull());
    expect(root.textContent).toContain("Website doesn't match");
    expect(root.textContent).toContain('portal.example.test');
    expect(root.textContent).toContain('other.example.test');
    expect(mismatchProps.onFill).not.toHaveBeenCalled();

    buttonByText('Cancel')!.click();
    await vi.waitFor(() => expect(root.querySelector('[role="alertdialog"]')).toBeNull());
    expect(mismatchProps.onFill).not.toHaveBeenCalled();

    fieldButtons('Password').find((b) => b.textContent?.trim() === 'Fill')!.click();
    await vi.waitFor(() => expect(root.querySelector('[role="alertdialog"]')).not.toBeNull());
    buttonByText('Fill Anyway')!.click();
    expect(mismatchProps.onFill).toHaveBeenCalledWith(BASE_ENTRY, 'password');

    // 2. HTTPS -> HTTP scheme downgrade on the same host
    const downgradeProps = mountDetail({
      target: { kind: 'vault', item: VAULT_ITEM },
      activeUrl: 'http://portal.example.test/login',
    });
    await vi.waitFor(() => expect(buttonByText('Fill in Current Tab')).toBeDefined());
    buttonByText('Fill in Current Tab')!.click();
    await vi.waitFor(() => expect(root.querySelector('[role="alertdialog"]')).not.toBeNull());
    expect(root.textContent).toContain('Insecure HTTP connection');
    expect(downgradeProps.onFill).not.toHaveBeenCalled();

    // 3. Matching domain fills immediately with no dialog
    const matchProps = mountDetail({
      target: { kind: 'vault', item: VAULT_ITEM },
      activeUrl: 'https://sub.portal.example.test/signin',
    });
    await vi.waitFor(() => expect(buttonByText('Fill in Current Tab')).toBeDefined());
    buttonByText('Fill in Current Tab')!.click();
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    expect(matchProps.onFill).toHaveBeenCalledWith(BASE_ENTRY, 'credentials');
  });

  it('handles Open in KeePassWM success, unsupported action error, and generic error', async () => {
    mountDetail();
    buttonByText('Open in KeePassWM')!.click();
    expect(sendMessageMock).toHaveBeenCalledWith({ type: 'OPEN_ENTRY', uuid: 'entry-uuid-1' });

    // Unsupported desktop action error shows tailored guidance
    sendMessageMock.mockImplementationOnce(async () => ({
      ok: false,
      error: 'Incorrect action',
      errorCode: KeePassErrorCode.INCORRECT_ACTION,
    }));
    buttonByText('Open in KeePassWM')!.click();
    await vi.waitFor(() =>
      expect(root.textContent).toContain('does not support "open-entry" yet'),
    );

    // Generic error displays the returned error message
    sendMessageMock.mockImplementationOnce(async () => ({
      ok: false,
      error: 'Desktop window unavailable',
    }));
    buttonByText('Open in KeePassWM')!.click();
    await vi.waitFor(() => expect(root.textContent).toContain('Desktop window unavailable'));
  });
});
