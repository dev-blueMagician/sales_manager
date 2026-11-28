import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development the API runs on 5180 (npm run dev:server) and Vite serves the app on 5173, passing /api through.
// 127.0.0.1 rather than localhost, because Node 18 resolves localhost to ::1 first and the server listens on IPv4.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:5180', changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
});
