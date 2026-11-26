import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    host: true,
    port: 5174,
    strictPort: true,
    // Same-origin in development: the app calls /api/*, Vite forwards to the bot server.
    proxy: { '/api': 'http://127.0.0.1:8788', '/guard': 'http://127.0.0.1:8789' },
  },
  build: { target: 'esnext' },
})
