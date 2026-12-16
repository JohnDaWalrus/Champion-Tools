import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import serviceWorker from './tools/vite-plugin-sw';
import fs from 'node:fs';

// Tab title / icon / theme colour come from branding/ (see branding/README.md); tools/apply-branding.mjs resolves them.
function branding() {
  const read = () => { try { return JSON.parse(fs.readFileSync('branding/.resolved.json', 'utf8')); } catch { return null; } };
  const esc = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  return {
    name: 'branding',
    transformIndexHtml(html: string) {
      const b = read();
      if (!b) return html;
      html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(b.tabTitle)}</title>`);
      html = html.replace(/<meta name="theme-color" content="[^"]*"/, `<meta name="theme-color" content="${esc(b.themeColor)}"`);
      if (b.icon === 'png') html = html.replace(/<link rel="icon" href="[^"]*" type="image\/svg\+xml" \/>/, '<link rel="icon" href="./favicon.png" type="image/png" />');
      return html;
    },
  };
}

// base: './' so the site works from any GitHub Pages subpath (https://johndawalrus.github.io/Champion-Tools/ (or any subpath))
export default defineConfig({
  base: './',
  plugins: [react(), branding(), serviceWorker()],
  worker: { format: 'es' },
  build: { target: 'es2020', chunkSizeWarningLimit: 4000, sourcemap: false },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx,js,jsx}', 'tests/unit/**/*.test.{ts,tsx,js}'],
    testTimeout: 120000,
    setupFiles: ['./tests/setup.ts'],
  },
} as any);
