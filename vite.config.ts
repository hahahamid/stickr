import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from 'vite'
import { handleFetch } from './server/relay.ts'

// Mounts the link relay at /api/fetch on the dev and preview servers.
const mountRelay = (server: ViteDevServer | PreviewServer) => {
  server.middlewares.use('/api/fetch', (req, res) => void handleFetch(req, res))
}
const relay = (): Plugin => ({ name: 'stickr-relay', configureServer: mountRelay, configurePreviewServer: mountRelay })

// `npm run phone` serves over HTTPS on your Wi-Fi: phones only allow
// share-to-WhatsApp and clipboard on secure pages.
const phone = process.env.STICKR_PHONE === '1'

export default defineConfig({
  plugins: [react(), relay(), ...(phone ? [basicSsl()] : [])],
  server: { host: phone ? true : 'localhost' },
  optimizeDeps: { exclude: ['wasm-webp'] },
  worker: { format: 'es' },
})
