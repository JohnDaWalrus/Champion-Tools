# ChampionsLab: Pokémon Champions Team Optimizer + AI Battle Coach (web version)

**Live site:** https://johndawalrus.github.io/Champion-Tools/

One website with two tools that run **entirely in your browser**. There's no server and nothing to install, and once the site has loaded once it also works offline.

- **Team Optimizer** evolves your team with thousands of real Pokémon Showdown battles against the current ladder meta (Reg M-D by default). It includes a 6-step wizard (game plan, must-stay Pokémon, locks, allowed replacements, star Pokémon, run), accept/deny for each change, analysis, usage %, the meta, a Play tab against meta teams, and "AI plays like me".
- **Battle Coach** lets you recreate a battle and press ANALYZE to get the best action from Monte Carlo battle simulations. It also has best/expected/worst-case cards, a damage calc, an opponent belief model, What-If, replay import and history.
- **My data** lets you export or import a backup of everything saved in this browser.

Teams move between the two tabs with **Send to Coach** and **Send to Optimizer**.

## How it works
- Battles run on **Pokémon Showdown** (master build with the Champions mods), compiled for the browser by `tools/build-showdown.mjs`. They run inside a pool of Web Workers, one per spare CPU thread (at most 4 on phones).
- Data comes from a built-in snapshot under `public/data/`. **Refresh data** can re-download Showdown's Champions data and Reg M-D replay usage straight from the browser. Smogon's monthly usage stats block browser downloads (no CORS), so that part only updates when the site is rebuilt.
- Everything you save (teams, past evolutions, playstyle, coach history) lives in IndexedDB on your device.
- A service worker caches the site and any sprites you've already seen, so it works offline.

Phones pause background tabs, so keep the screen on during long evolutions; the site asks to hold a wake lock. Big runs are much faster on a desktop.

## Develop
```
npm ci
npm run dev           # http://localhost:5173
npx vitest run        # tests
npm run build         # static site in dist/
npm run build:engine  # rebuild the Showdown browser bundle from engine/showdown/dist
```
`src/engine/showdown.bundle.js` is committed (pre-built). To update Showdown: `tools/fetch-showdown.sh` (clones the pinned commit into `engine/showdown/dist`, which is not committed) and then `npm run build:engine`. App icons (PNG) are generated at build time by `tools/make-icons.mjs`, since the repo is text-only. `npm run push-list` lists the files to commit and checks the limits.

## Deploy to GitHub Pages
Push to `main`. The workflow `.github/workflows/deploy.yml` tests, builds and publishes `dist/`. In the repo, go to Settings → Pages → Source and choose **GitHub Actions**. Paths are relative (Vite `base: './'`), so the site works at https://johndawalrus.github.io/Champion-Tools/ (repo `JohnDaWalrus/Champion-Tools`) or under any other repo name.

## Credits & licenses
- [Pokémon Showdown](https://github.com/smogon/pokemon-showdown): MIT License, © Guangcong Luo and contributors (see `engine/showdown/LICENSE`).
- [@smogon/calc](https://github.com/smogon/damage-calc): MIT License.
- Usage data comes from Smogon (smogon.com/stats) and public Pokémon Showdown replays. Sprites are served by Pokémon Showdown.
- This is a fan project. It is not affiliated with or endorsed by Nintendo, Game Freak, Creatures or The Pokémon Company. Pokémon and all related names are trademarks of their respective owners.
