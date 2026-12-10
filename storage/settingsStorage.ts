// storage/settingsStorage.ts
import {
  DEFAULT_SETTINGS,
  normalizeDomainPattern,
  type CaptureSettings,
} from '../core/settings';

const STORAGE_KEY = 'sb_capture_settings';

export async function getSettings(): Promise<CaptureSettings> {
  try {
    const result = await browser.storage.sync.get(STORAGE_KEY);
    const stored = result[STORAGE_KEY] as Partial<CaptureSettings> | undefined;
    if (!stored) return { ...DEFAULT_SETTINGS, blacklist: [...DEFAULT_SETTINGS.blacklist] };

    return {
      ...DEFAULT_SETTINGS,
      ...stored,
      blacklist: Array.isArray(stored.blacklist)
        ? stored.blacklist
        : [...DEFAULT_SETTINGS.blacklist],
    };
  } catch {
    return { ...DEFAULT_SETTINGS, blacklist: [...DEFAULT_SETTINGS.blacklist] };
  }
}

export async function saveSettings(
  partial: Partial<CaptureSettings>,
): Promise<CaptureSettings> {
  const current = await getSettings();
  const next: CaptureSettings = {
    ...current,
    ...partial,
    minWordCount: Math.max(0, Math.round(partial.minWordCount ?? current.minWordCount)),
    minReadTimeSeconds: Math.max(0, Math.round(partial.minReadTimeSeconds ?? current.minReadTimeSeconds)),
    minScrollPercent: Math.min(100, Math.max(0, Math.round(partial.minScrollPercent ?? current.minScrollPercent))),
    retentionDays: Math.max(0, Math.round(partial.retentionDays ?? current.retentionDays)),
    blacklist: partial.blacklist
      ? [...new Set(partial.blacklist.map(normalizeDomainPattern).filter(Boolean))]
      : current.blacklist,
  };

  await browser.storage.sync.set({ [STORAGE_KEY]: next });
  return next;
}

export async function addDomainToBlacklist(input: string): Promise<CaptureSettings> {
  const pattern = normalizeDomainPattern(input);
  const current = await getSettings();
  if (!pattern || current.blacklist.includes(pattern)) return current;
  return saveSettings({ blacklist: [...current.blacklist, pattern] });
}

export async function removeDomainFromBlacklist(input: string): Promise<CaptureSettings> {
  const pattern = normalizeDomainPattern(input);
  const current = await getSettings();
  return saveSettings({ blacklist: current.blacklist.filter((d) => d !== pattern) });
}

export function onSettingsChanged(
  callback: (settings: CaptureSettings) => void,
): () => void {
  const listener = (
    changes: Record<string, { newValue?: unknown }>,
    areaName: string,
  ) => {
    if (areaName !== 'sync' || !changes[STORAGE_KEY]) return;
    const raw = changes[STORAGE_KEY].newValue as Partial<CaptureSettings> | undefined;
    callback({
      ...DEFAULT_SETTINGS,
      ...raw,
      blacklist: Array.isArray(raw?.blacklist)
        ? raw.blacklist
        : [...DEFAULT_SETTINGS.blacklist],
    });
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
