# Enamel — architecture map

Enamel started on 2026-12-09 as a copy of the Particles tab of glass v4 (ghostoutfit/glass, commit
`85d6922`). The Bulk Material tab and everything only it used were removed. It is one simulation,
the particle view, plus the shared toolbar and side panel. Stack: React + Vite. GitHub Pages serves
it at base `/enamel/`.

## Folders

```
index.html, vite.config.js      entry page (loads src/main.jsx); base '/enamel/'
public/                         toolbar icons (Turtle, Rabbit, Stopwatch) + favicon (still glass's)
src/
  main.jsx, index.css, App.css  React root + styles
  App.jsx          app shell: all app-level state, the heat integrator, run handlers, layout

  shared/          imports nothing from the other folders
    glassTemps.js     landmark temperatures (T) + cooling band (bonds fade pink → grey)
    presets.js        compositions (Pure SiO₂, Na₂O + SiO₂), reset temperatures, COOL_MIN_TEMP
    heatCapacity.js   heat capacity for the integrator and the kJ readout
    display.js        device-pixel-ratio cap (effectiveDpr), ENERGY / TEMP readout colours
    quality.js        speed test, quality tiers, useAdaptiveQuality hook

  particles/       the simulation; imports only particles/ + shared/
    CompositionView.jsx   React component: build → RAF loop → step → draw, catch-up worker
    meltPhysics.js        ENTRY POINT: initPhysics, stepPhysics, + re-exports of the modules below
      meltConfig.js       constants, pair springs (PREFERRED, PAIR_TABLE), box size, ENERGY_UNIT
      meltKnobs.js        live-tunable parameters + setters (dev panel / console)
      meltHash.js         spatial hash for the pair loops
      meltCrystal.js      cooling geometry: hex slots, motif bias, angle bend, crystal template
      meltBonds.js        rigid-bond list: build, promote, cooled-solid lock, rebuild drawn bonds
      meltDiagnostics.js  KE / PE sums, liberation counters, strain / structure reports
    meltGrid.js           the 5×4 grain grid and atom placement for a composition
    meltRamp.js           heat / cool ramps in energy units (heat capacity, latent-heat shelf)
    meltTrack.js          full-state snapshots + catch-up along the standard runs
    meltTrackWorker.js    Web Worker running meltTrack in the background
    renderer.js           draws atoms, bonds, strain field, grain outlines, HUD (drawScene)
    energyGraph.js        draws the temperature graph (drawTEGraph)
    meltConsole.js        window.meltDebug(), getFreedStats(), … console helpers

  ui/              React views; all state comes in as props
    Toolbar.jsx           presets, Reset Cold / Hot, title tab, heat / cool, LCDs, replay, pause,
                          scrubber, Visuals toggles, quality menu, day / night
    SidePanel.jsx         ParticleKey, StrainLegend, BondCountTable, GraphPanel
    DevPanel.jsx          hidden dev panel (type "dev")
    ScrubSlider.jsx       the history scrubber
    GlassAtomIcon.jsx     an atom as a CSS disc
```

Import rules: `shared/` imports nothing. `particles/` imports only `particles/` and `shared/`. `ui/`
imports `shared/`, `ui/` and (for the graph layout and the dev sliders) `particles/`.

## What runs each frame

1. **Heat integrator** (App.jsx, "Heat integrator"). Slow Heat, Fast Heat and GO set
   `meltSimRef.energyInput`. Each frame this turns energy into temperature through
   `shared/heatCapacity.js`, stopping at 0 or 1800 °C, or at the GO target. The result goes to
   `meltLocalTemp`, which is passed to CompositionView as `meltTemp`.
2. **Particle loop** (CompositionView). Wall-clock pacing decides how many sim steps run, then:
   - The energy target is computed: the cool ramp, or the integrator's temperature.
   - The graph history is recorded and drawn.
   - `stepPhysics` → `drawScene`, then the readouts, the replay (DVR) recording and the bond counts.

   **During a cool, this loop drives the temperature** and reports it back through `onTempUpdate`.
3. **meltTrackWorker.** On load and each composition change, it precomputes states along the
   standard runs: Fast Heat to 1800 °C, then Fast and Slow Cool. **Reset Hot** starts from its
   1800 °C state. The catch-up path that glass used after a tab switch is still there, but with
   only one view it only runs for Reset Hot.

## Where state lives

| What | Where |
|---|---|
| Particle state | the `phys` object from `initPhysics`, held in CompositionView's `physRef` |
| Physics tuning values | module-level knobs in `particles/meltKnobs.js`, changed by their setters |
| Render-only tuning | `particles/renderer.js` (visual scale, cold motion) |
| Cooling band | `COOL_BAND` in `shared/glassTemps.js` |
| Temperature, modes, run locks, replay, pause, toggles | React state in App.jsx (refs mirror what the loops read) |

`stepPhysics` (in `particles/meltPhysics.js`) begins with a numbered map of its phases.

## Leftovers from glass (harmless, flagged)

- **Bulk-only fields still in shared files:**
  - `PRESETS[].nGrains` (presets.js).
  - The quality caps `physBudgetMs`, `sandGrainScale` and `blobGlowBlur` (quality.js).
  - Comments in `glassTemps.js` and the cooling-band slider text that mention the Bulk tab.
- **The title button and stale comments in Toolbar.jsx.** The "Particles and Fields" title is a
  tab button with no other tab. Some Toolbar comments still describe the two-tab layout.
- **The right spacer column in App.jsx** was there to match glass's mini blob preview.
- **Dead code carried over from glass:**
  - `energyGraph.js`: `fmtE`, `drawBarGraph`.
  - `CompositionView.jsx`: `LegendDot`, `graphBarRef`, `lastHoverIdxRef`.
  - `meltPhysics.js`: the unused `peNow`.
- **The heat-capacity curve exists twice**, in `shared/heatCapacity.js` (°C units) and
  `particles/meltRamp.js` (energy units). Same shape: change both together.

## Background

The physics model, its tuning history and its measurements are documented in the glass repo's
`CLAUDE.md`. In that file, read `v4/meltPhysics.js` as `src/particles/meltPhysics.js` here, and
likewise for the other files.
