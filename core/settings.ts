// core/settings.ts
export type CaptureMode = 'hybrid' | 'auto' | 'manual';

export interface CaptureSettings {
  captureMode: CaptureMode;
  blacklist: string[];
  enableSystemExclusions: boolean;
  minWordCount: number;
  minReadTimeSeconds: number;
  minScrollPercent: number;
  retentionDays: number; // 0 = désactivé
}

export const DEFAULT_SETTINGS: CaptureSettings = {
  captureMode: 'hybrid',
  blacklist: ['sharemycode.fr'],
  enableSystemExclusions: true,
  minWordCount: 300,
  minReadTimeSeconds: 30,
  minScrollPercent: 30,
  retentionDays: 90,
};

/**
 * Normalise une entrée utilisateur (URL complète ou domaine) en motif de domaine propre.
 * Ex: "https://www.ShareMyCode.fr/abc" → "sharemycode.fr"
 */
export function normalizeDomainPattern(input: string): string {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return '';

  // Conserve un motif wildcard explicite (ex: "*.intranet.ecole.fr")
  if (trimmed.startsWith('*.')) {
    return trimmed.replace(/\/.*$/, '');
  }

  try {
    const withProtocol = /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProtocol);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return trimmed.replace(/^www\./, '').replace(/\/.*$/, '');
  }
}
