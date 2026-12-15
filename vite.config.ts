import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import serviceWorker from './tools/vite-plugin-sw';

// base: './' so the site works from any GitHub Pages subpath (https://johndawalrus.github.io/Champion-Tools/ (or any subpath))
export default defineConfig({
  base: './',
  plugins: [react(), serviceWorker()],
  worker: { format: 'es' },
  build: { target: 'es2020', chunkSizeWarningLimit: 4000, sourcemap: false },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx,js,jsx}', 'tests/unit/**/*.test.{ts,tsx,js}'],
    testTimeout: 120000,
    setupFiles: ['./tests/setup.ts'],
  },
} as any);
