import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { localDjPlugin, readLocalDjCatalog } from './scripts/localDjPlugin.mjs'

// Avoid localhost resolution edge-cases by defaulting to IPv4 loopback.
const proxyTarget = process.env.VITE_PROXY_TARGET || process.env.PROXY_TARGET || 'http://127.0.0.1:3001'

// https://vite.dev/config/
export default defineConfig(async ({ command, mode, isPreview }) => {
  const root = fileURLToPath(new URL('.', import.meta.url))
  const env = loadEnv(mode, root, '')
  const localDj = command === 'serve' && !isPreview && mode !== 'production'
    && process.env.NODE_ENV !== 'production' && env.SPECTRA_LOCAL_DJ === '1'
  const catalog = localDj ? await readLocalDjCatalog(root) : null
  return {
  plugins: [localDjPlugin(root, { enabled: localDj, command, mode, catalog }), react()],
  server: {
    host: localDj ? '127.0.0.1' : '0.0.0.0',
    port: 5173,
    strictPort: true,
    proxy: {
      // API proxy — Last.fm + Spotify enrichment/discovery (credentials stay server-side).
      '/api': {
        target: proxyTarget,
        changeOrigin: true,
      },
    },
  }
  }
})
