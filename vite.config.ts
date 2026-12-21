import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: true,
    port: 8765,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
  },
});
