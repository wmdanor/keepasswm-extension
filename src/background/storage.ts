import {
  DEFAULT_SETTINGS,
  type AssociationRecord,
  type ExtensionSettings,
} from '@shared/types';

const KEY_ASSOCIATIONS = 'kpxc_associations_v1';
const KEY_SETTINGS = 'kpxc_settings_v1';

export async function loadAssociations(): Promise<Record<string, AssociationRecord>> {
  const res = await browser.storage.local.get(KEY_ASSOCIATIONS);
  const raw = res[KEY_ASSOCIATIONS];
  if (raw && typeof raw === 'object') {
    return raw as Record<string, AssociationRecord>;
  }
  return {};
}

export async function saveAssociation(record: AssociationRecord): Promise<void> {
  const current = await loadAssociations();
  current[record.hash] = record;
  await browser.storage.local.set({ [KEY_ASSOCIATIONS]: current });
}

export async function clearAssociations(): Promise<void> {
  await browser.storage.local.remove(KEY_ASSOCIATIONS);
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const res = await browser.storage.local.get(KEY_SETTINGS);
  const raw = res[KEY_SETTINGS];
  if (raw && typeof raw === 'object') {
    return { ...DEFAULT_SETTINGS, ...(raw as Partial<ExtensionSettings>) };
  }
  return { ...DEFAULT_SETTINGS };
}

export async function saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const current = await loadSettings();
  const next: ExtensionSettings = { ...current, ...patch };
  await browser.storage.local.set({ [KEY_SETTINGS]: next });
  return next;
}
