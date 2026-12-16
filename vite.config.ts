import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  build: { outDir: 'dist/web', sourcemap: false, chunkSizeWarningLimit: 900 },
  server: {
    port: 5273,
    proxy: { '/api': 'http://localhost:3001' },
  },
});
