import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fillInputValue, isSideButton, scanDocumentForFields } from '@content/form-detector';

function mockVisibleRect(el: HTMLElement, width = 220, height = 34): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    width,
    height,
    top: 100,
    left: 100,
    right: 100 + width,
    bottom: 100 + height,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  });
}

describe('content/form-detector', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('detects classic login form username + password while ignoring search bars', () => {
    document.body.innerHTML = `
      <header>
        <input type="search" name="q" placeholder="Search docs" />
        <input type="text" role="searchbox" name="site_search" />
      </header>
      <form id="login-form">
        <label for="user">Email address</label>
        <input id="user" type="email" name="email" autocomplete="username" />
        <label for="pass">Password</label>
        <input id="pass" type="password" name="password" autocomplete="current-password" />
        <button type="submit">Sign in</button>
      </form>
    `;

    document.querySelectorAll('input').forEach((el) => mockVisibleRect(el));

    const fields = scanDocumentForFields(document);
    expect(fields.map((f) => [f.input.id, f.kind])).toEqual([
      ['user', 'username'],
      ['pass', 'password'],
    ]);
  });

  it('detects signup / change-password flows as new-password', () => {
    document.body.innerHTML = `
      <div role="dialog">
        <input id="u" type="text" autocomplete="username" />
        <input id="p1" type="password" autocomplete="new-password" />
        <input id="p2" type="password" placeholder="Confirm password" />
      </div>
    `;
    document.querySelectorAll('input').forEach((el) => mockVisibleRect(el));

    const fields = scanDocumentForFields(document);
    expect(fields.find((f) => f.input.id === 'p1')?.kind).toBe('new-password');
    expect(fields.find((f) => f.input.id === 'p2')?.kind).toBe('new-password');
  });

  it('detects standalone TOTP / one-time-code fields', () => {
    document.body.innerHTML = `
      <form>
        <input id="otp" type="text" autocomplete="one-time-code" maxlength="6" />
      </form>
    `;
    document.querySelectorAll('input').forEach((el) => mockVisibleRect(el));

    const fields = scanDocumentForFields(document);
    expect(fields).toHaveLength(1);
    expect(fields[0]?.kind).toBe('totp');
  });

  it('fills values using native setter and dispatches input and change events', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);

    const onInput = vi.fn();
    const onChange = vi.fn();
    input.addEventListener('input', onInput);
    input.addEventListener('change', onChange);

    fillInputValue(input, 's3cr3t-value');
    expect(input.value).toBe('s3cr3t-value');
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('finds login fields inside closed shadow roots', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = '<form><input type="password"></form>';
    mockVisibleRect(shadow.querySelector('input')!);
    expect(scanDocumentForFields(document)).toHaveLength(0);

    // Firefox gives content scripts this property
    Object.defineProperty(host, 'openOrClosedShadowRoot', { value: shadow });
    expect(scanDocumentForFields(document)).toHaveLength(1);
  });

  it('tells side buttons from the ones that send a login', () => {
    document.body.innerHTML = `
      <form><button type="button" id="eye"></button><button id="go"></button></form>
      <form><button type="button" id="script-login"></button></form>
      <button type="button" id="no-form"></button>`;
    const isSide = (id: string) => isSideButton(document.getElementById(id) as HTMLButtonElement);
    expect(isSide('eye')).toBe(true);
    expect(isSide('go')).toBe(false);
    expect(isSide('script-login')).toBe(false);
    expect(isSide('no-form')).toBe(false);
  });
});
