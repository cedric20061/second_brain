// mobile/src/config.ts
// Configuration publique de la Landing Page & de la PWA Second Brain.
// Dès que Google valide la fiche Chrome Web Store (Non répertorié / Unlisted),
// colle le lien ici OU ajoute VITE_CHROME_WEBSTORE_URL dans les variables Vercel :
export const CHROME_WEBSTORE_URL: string =
  (import.meta.env.VITE_CHROME_WEBSTORE_URL as string | undefined)?.trim() || '';

export const EXTENSION_VERSION = '3.2.0';
export const CONTACT_EMAIL = 'cedricguidi735@gmail.com';
export const GITHUB_REPO_URL = 'https://github.com/cedric20061/second_brain';
