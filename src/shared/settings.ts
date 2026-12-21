import { DEFAULT_SETTINGS, type ExtensionSettings } from './types';

const NATIVE_HOST_NAME = /^\w+(\.\w+)*$/;

function isValidSetting(key: keyof ExtensionSettings, value: unknown): boolean {
  if (typeof value !== typeof DEFAULT_SETTINGS[key]) return false;
  switch (key) {
    case 'theme':
      return value === 'system' || value === 'light' || value === 'dark';
    case 'nativeHostName':
      return NATIVE_HOST_NAME.test(value as string);
    case 'clipboardClearSeconds':
      return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 600;
    case 'defaultPasswordLength':
      return Number.isInteger(value) && (value as number) >= 8 && (value as number) <= 128;
    default:
      return true;
  }
}

/** Keeps only known settings with valid values. */
export function sanitizeSettings(raw: unknown): Partial<ExtensionSettings> {
  if (!raw || typeof raw !== 'object') return {};
  const source = raw as Record<string, unknown>;
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_SETTINGS) as Array<keyof ExtensionSettings>) {
    if (Object.hasOwn(source, key) && isValidSetting(key, source[key])) {
      clean[key] = source[key];
    }
  }
  return clean as Partial<ExtensionSettings>;
}
