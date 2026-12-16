// Applies branding/ (tab title, app name, icon) to the build. Runs before dev/build.
// branding/icon.png (if present) wins over branding/icon.svg; with neither, the generated default icon stays.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const b = (f) => path.join(root, 'branding', f);
const pub = (f) => path.join(root, 'public', f);
const defaults = { tabTitle: 'Pokémon Champions Optimizer + Coach', appName: 'Pokémon Champions Optimizer + Coach', homeScreenName: 'ChampionsLab', themeColor: '#6e62a8' };
let site = { ...defaults };
try { site = { ...defaults, ...JSON.parse(fs.readFileSync(b('site.json'), 'utf8')) }; }
catch (e) { if (fs.existsSync(b('site.json'))) console.warn(`branding/site.json could not be read (${e.message}); using the default name.`); }
const hasPng = fs.existsSync(b('icon.png'));
const hasSvg = fs.existsSync(b('icon.svg'));
if (hasPng) for (const n of ['icon-180.png', 'icon-192.png', 'icon-512.png', 'favicon.png']) fs.copyFileSync(b('icon.png'), pub(n));
if (hasSvg) fs.copyFileSync(b('icon.svg'), pub('icon.svg'));
const icons = [
  { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
  { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
];
if (!hasPng) icons.push({ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' });
const manifest = { name: site.appName, short_name: site.homeScreenName, start_url: './', scope: './', display: 'standalone',
  background_color: '#f4f1fe', theme_color: site.themeColor, icons };
fs.writeFileSync(pub('manifest.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'branding', '.resolved.json'), JSON.stringify({ ...site, icon: hasPng ? 'png' : 'svg' }));
console.log(`branding: "${site.tabTitle}", icon = ${hasPng ? 'branding/icon.png' : hasSvg ? 'branding/icon.svg' : 'default'}`);
