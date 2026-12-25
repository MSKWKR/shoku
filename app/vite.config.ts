import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

/** Build only: the dev server needs inline scripts and a websocket that this policy would block. */
function csp(): Plugin {
  const policy = [
    "default-src 'self'",
    "connect-src 'self'",
    "img-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
  return {
    name: 'shoku-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
        injectTo: 'head-prepend',
      },
    ],
  }
}

/** The public test page: its own name, and not for search engines. */
function demo(): Plugin {
  return {
    name: 'shoku-demo',
    transformIndexHtml: (html) => ({
      html: html.replaceAll('買菜清單', DEMO_NAME),
      tags: [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex' }, injectTo: 'head' }],
    }),
  }
}

const DEMO_NAME = '測試清單'

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    csp(),
    mode === 'demo' && demo(),
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: mode === 'demo' ? DEMO_NAME : '買菜清單',
        short_name: mode === 'demo' ? DEMO_NAME : '買菜清單',
        lang: 'zh-Hant-TW',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#c8b2f3',
        background_color: '#c8b2f3',
        icons: [
          { src: 'icon-180.png', sizes: '180x180', type: 'image/png' },
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,webmanifest}', 'icon-*.png', 'fonts/core.woff2'],
        navigateFallbackDenylist: [/^\/(api\/|health$)/],
        // Rare characters: 4 MB in small files, each kept once it has been needed.
        runtimeCaching: [
          {
            urlPattern: /\/fonts\/.*\.woff2$/,
            handler: 'CacheFirst',
            options: { cacheName: 'fonts' },
          },
        ],
      },
    }),
  ],
  server: {
    // The app calls its own address; in development that is passed on to the API server.
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
  test: {
    include: ['src/**/*.test.ts'],
    setupFiles: ['fake-indexeddb/auto'],
    env: { TZ: 'Asia/Taipei' },
  },
}))
