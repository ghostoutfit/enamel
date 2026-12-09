# Enamel — Claude context

Particle simulation built from the Particles tab of glass v4 (ghostoutfit/glass `85d6922`).
**Read `ARCHITECTURE.md` first.** It is the map of the code: folders, import rules, what runs
each frame, where state lives, and known leftovers.

- **Physics background:** model, constants, tuning history and measurements are in
  `../glass/CLAUDE.md` (glass repo). Its `v4/<file>` paths map to `src/particles/<file>` here.
  If enamel's physics diverges from glass, document the difference here.
- **Build and verify:** `npm run dev`, `npm run build`, `npm run lint` (oxlint: warnings only;
  don't add new ones).
- **Deploy:** GitHub Pages via `.github/workflows/deploy.yml` on push to `main`. The Vite
  `base` is `/enamel/`.
- **Dev panel:** type "dev" on the page. Console helpers: `window.meltDebug()`,
  `meltStructure()`, `perfReport()`, … (see `particles/meltConsole.js`).
