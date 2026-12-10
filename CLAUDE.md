# Enamel — Claude context

Hydroxyapatite crystal wall + ion solution (H⁺, OH⁻, Ca²⁺, PO₄³⁻): the crystal grows or dissolves
with the ion concentrations. Started from glass v4's Particles tab (ghostoutfit/glass `85d6922`);
the running app is `src/enamel/`.

**Read `ARCHITECTURE.md` first.** It is the map of the code: folders, import rules, what runs
each frame, where state lives, and known leftovers.

- **Build plan + status:** see the table at the top of `ARCHITECTURE.md`. Update it as steps land.
- **No framework, no build.** Plain ES modules. Don't add React, Vite or npm dependencies. The
  UI is built once with `ui/dom.js` and updated through setters.
- **Run:** `python3 -m http.server` here, then open http://localhost:8000/.
- **Lint:** `npx -y oxlint src` (clean today; keep it that way).
- **Deploy:** GitHub Pages publishes the folder as-is (`.github/workflows/deploy.yml`) on push to
  `main`. Keep every path relative, so it works at `/` locally and `/enamel/` on Pages.
- **Dev panel:** type "dev" on the page. Sliders there change `src/enamel/knobs.js` live. Bake
  settled values into the defaults. Console: `window._enamel` is the whole sim state;
  `window.perfReport()` shows quality and frame cost.
