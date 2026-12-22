import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const api = process.env.API_URL ?? 'http://localhost:8080';
const web = (p: string) => resolve(import.meta.dirname, 'web', p);

export default defineConfig({
  root: web('.'),
  plugins: [react()],
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        sing: web('index.html'), display: web('display/index.html'), admin: web('admin/index.html'), poster: web('poster/index.html'),
      },
    },
  },
  server: { port: 5173, proxy: { '/api': { target: api, changeOrigin: false } } },
});
