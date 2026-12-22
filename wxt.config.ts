import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react', '@wxt-dev/auto-icons'],
  manifest: {
    name: 'Second Brain',
    description: 'Moteur de mémoire personnelle augmentée',
    version: '3.0.0',
    permissions: [
      'storage',
      'sidePanel',
      'contextMenus',
      'activeTab',
      'offscreen',
      'alarms',
      'notifications',
    ],
    host_permissions: ['<all_urls>'],
    commands: {
      'capture-current-page': {
        suggested_key: {
          default: 'Alt+Shift+S',
        },
        description: 'Mémoriser la page actuelle',
      },
    },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
  },
  vite: () => ({
    optimizeDeps: {
      exclude: ['@electric-sql/pglite'],
    },
  }),
});
