// mobile/src/config.ts
// Configuration publique de la Landing Page & de la PWA Second Brain.
export const DEFAULT_CHROME_WEBSTORE_URL =
  'https://chromewebstore.google.com/detail/second-brain/inedlabanmjagjcnhhbaaeohbhoadnhp';

export const CHROME_WEBSTORE_URL: string =
  (import.meta.env.VITE_CHROME_WEBSTORE_URL as string | undefined)?.trim() ||
  DEFAULT_CHROME_WEBSTORE_URL;

export const EXTENSION_VERSION = '3.2.0';
export const CONTACT_EMAIL = 'cedricguidi735@gmail.com';
export const GITHUB_REPO_URL = 'https://github.com/cedric20061/second_brain';
