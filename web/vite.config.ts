import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [react(), tailwind(), VitePWA({
    registerType: 'prompt',
    includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
    manifest: {
      name: 'HomeNOC', short_name: 'HomeNOC', description: 'Home network operations and monitoring', id: '/', start_url: '/', scope: '/',
      display: 'standalone', display_override: ['standalone'], orientation: 'any', launch_handler: { client_mode: 'navigate-existing' }, background_color: '#050910', theme_color: '#050910', categories: ['utilities', 'productivity'],
      icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
      shortcuts: [{ name: 'Topology', url: '/topology' }, { name: 'Devices', url: '/devices' }, { name: 'Alerts', url: '/alerts' }],
    },
    // Only the app shell is cached. Monitoring data is never served from the service worker, so it cannot look live when it is old.
    workbox: { globPatterns: ['**/*.{js,css,html,svg,woff2}'], navigateFallback: '/index.html', importScripts: ['push-sw.js'], globIgnores: ['push-sw.js'], cleanupOutdatedCaches: true },
  })],
  // Fonts stay separate files: the Content-Security-Policy in vercel.json blocks fonts inlined as data: URLs.
  build: { chunkSizeWarningLimit: 700, assetsInlineLimit: file => /\.woff2?$/.test(file) ? false : undefined },
  test: { include: ['test/**/*.test.ts'] },
})
