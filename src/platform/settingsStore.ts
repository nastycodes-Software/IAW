import { normalizeSettings, type Settings } from '../shared/settings';

/** Non-secret configuration in chrome.storage.local (readable by all extension contexts). */
const KEY = 'settings';

export async function loadSettings(): Promise<Settings> {
  const raw = await chrome.storage.local.get(KEY);
  return normalizeSettings(raw[KEY]);
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  const normalized = normalizeSettings(settings);
  await chrome.storage.local.set({ [KEY]: normalized });
  return normalized;
}

export async function updateSettings(mutate: (s: Settings) => Settings | void): Promise<Settings> {
  const current = await loadSettings();
  const draft = structuredClone(current);
  const next = mutate(draft) ?? draft;
  return saveSettings(next);
}

export function onSettingsChanged(cb: (s: Settings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[KEY]) cb(normalizeSettings(changes[KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
