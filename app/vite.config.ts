import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    host: true,
    port: 5174,
    strictPort: true,
    // Same-origin in development: the app calls /api/*, Vite forwards to the bot server.
    proxy: { '/api': 'http://localhost:8787' },
  },
  build: { target: 'esnext' },
})
