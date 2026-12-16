import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The browser app. In development Vite proxies API and media calls to the server.
export default defineConfig({
  root: 'src/client',
  plugins: [react()],
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:4748',
      '/media': 'http://127.0.0.1:4748',
    },
  },
});
