import solid from '@solidjs/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import solidV2 from 'eslint-plugin-solid/configs/v2'
import { fileRoutes } from 'filesystem-routing/vite'
import { defineConfig, type Plugin } from 'vite-plus'
import { VitePWA } from 'vite-plugin-pwa'
import { qrcode } from 'vite-plugin-qrcode'

const pwa = VitePWA({
  // Start mode builds the client into dist/client; the plugin would
  // otherwise use the top-level outDir (dist).
  outDir: 'dist/client',
  registerType: 'autoUpdate',
  // src/client-setup.ts calls registerAppUpdates() in src/lib/app-update.ts to
  // register the worker: start mode has no authored index.html to inject a
  // script into, and plain registration avoids the workbox-window dependency.
  injectRegister: false,
  includeAssets: ['favicon.svg', 'icon.svg'],
  workbox: {
    // registerType 'autoUpdate' only sets these when the plugin injects the
    // registration; src/lib/app-update.ts registers it instead. Without them
    // a new worker waits until every window of the app is closed.
    skipWaiting: true,
    clientsClaim: true,
    // The OAuth callback is a client page, so every navigation can fall back
    // to the shell. Server routes and well-known discovery documents are only
    // ever fetched, never navigated to.
    navigateFallbackDenylist: [/^\/api\//, /^\/_server/, /^\/\.well-known\//],
  },
  manifest: {
    name: 'Pile of Todos',
    short_name: 'Pile of Todos',
    start_url: '/',
    display: 'standalone',
    background_color: '#0c0e10',
    theme_color: '#0c0e10',
    share_target: {
      action: '/backlog',
      method: 'GET',
      params: { title: 'share_title', text: 'share_text', url: 'share_url' },
    },
    shortcuts: [
      {
        name: 'Add task',
        short_name: 'Add task',
        description: 'Capture a new todo',
        url: '/current?add=1',
      },
    ],
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
    ],
  },
})

// Only the browser bundle gets a manifest and service worker, not the
// server build.
for (const plugin of pwa.flat()) {
  ;(plugin as Plugin).applyToEnvironment = (environment) => environment.name === 'client'
}

/**
 * Start mode prerenders `dist/client/index.html` in a post `buildApp` hook,
 * after vite-plugin-pwa has already written `sw.js`. Without this step the
 * shell is missing from the precache while the navigation fallback points at
 * it, and the service worker fails to install. Regenerate the worker once the
 * shell exists. Must stay after `solid()` in the plugin list.
 */
function serviceWorkerAfterShell(): Plugin {
  return {
    name: 'pile-of-todos:service-worker-after-shell',
    apply: 'build',
    buildApp: {
      order: 'post',
      async handler() {
        const api = pwa
          .flat()
          .map((plugin) => (plugin as Plugin & { api?: { generateSW(): Promise<void> } }).api)
          .find((candidate) => candidate !== undefined)

        if (!api) {
          throw new Error('vite-plugin-pwa API not found')
        }

        await api.generateSW()
      },
    },
  }
}

export default defineConfig({
  server: {
    watch: {
      ignored: ['**/browser-data/**', '**/data/**'],
    },
  },
  staged: {
    '*': 'vp check --fix',
  },
  lint: {
    plugins: ['unicorn', 'typescript', 'oxc', 'vitest'],
    jsPlugins: ['eslint-plugin-solid'],
    settings: solidV2.settings,
    rules: solidV2.rules,
    ignorePatterns: [
      '.agents/**',
      '.opencode/**',
      'docs/**',
      'drizzle/**',
      '*.gen.d.ts',
      'solid-env.d.ts',
    ],
    categories: {
      correctness: 'error',
    },
    options: { typeAware: true, typeCheck: true },
  },
  fmt: {
    ignorePatterns: [
      '.agents/**',
      '.opencode/**',
      'docs/**',
      'drizzle/**',
      '*.gen.d.ts',
      'solid-env.d.ts',
    ],
    singleQuote: true,
    semi: false,
    experimentalTailwindcss: {
      stylesheet: './src/style.css',
      attributes: ['class'],
    },
  },
  plugins: [
    solid({
      // Client start mode: a prerendered shell rendered in the browser, plus
      // a Node server for server functions and API routes.
      ssr: false,
      start: {
        middleware: './src/middleware.ts',
        clientSetup: './src/client-setup.ts',
        nodeServer: true,
      },
      serverFunctions: true,
      // Also compile the `?pick=` route modules emitted by fileRoutes.
      extensions: ['.jsx', '.tsx'],
    }),
    fileRoutes({ httpMethods: true, types: 'src/file-routes.gen.d.ts' }),
    tailwindcss(),
    pwa,
    serviceWorkerAfterShell(),
    qrcode(),
  ],
  resolve: {
    alias: {
      '@': new URL('./src', import.meta.url).pathname,
    },
  },
  build: {
    target: 'esnext',
  },
  test: {
    // The Solid plugin compiles for the environment: server code and the
    // store run under Node, components in a browser-like DOM.
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'dom',
          include: ['src/**/*.test.tsx'],
          environment: './src/test/happy-dom-environment.ts',
          setupFiles: ['./src/test/solid-diagnostics.ts'],
        },
      },
    ],
  },
})
