// display.js — screen-level display settings shared by every canvas and readout (both tabs + UI):
//   · the device-pixel-ratio cap (quality tier → setMaxDpr; everything sizing a canvas uses effectiveDpr)
//   · the ENERGY / TEMP quantity colours and the kJ display scale (toolbar LCDs, graph axes)

// ── Device-pixel-ratio cap ──────────────────────────────────────────────────
// A canvas backing store is sized at devicePixelRatio, so fill cost scales with
// its SQUARE: a dpr-2 panel is 4x the pixels of dpr-1. Measured on the melt tab,
// dpr 1 -> 2 costs 2.2x per frame (52 -> 113 ms on a fast machine; 259 -> 612 ms
// at 4x CPU throttle). It is the single largest render lever in this project.
//
// devicePixelRatio ALSO tracks browser zoom, so a student at 125% zoom silently
// pays ~1.56x fill with no other change — a likely source of the machine-to-machine
// variance seen in field testing versus a dev machine at 100%.
//
// Everything that sizes a canvas or maps pointer coordinates MUST use effectiveDpr(),
// never window.devicePixelRatio directly, or the melt tab's click-to-inspect mapping
// desyncs from what was actually drawn.
let _maxDpr = 2
export const setMaxDpr   = v => { _maxDpr = Math.max(0.5, v) }
export const getMaxDpr   = () => _maxDpr
export const effectiveDpr = () => Math.min(window.devicePixelRatio || 1, _maxDpr)

// Quantity colours shared by the toolbar readout labels (ENERGY / TEMP) and the graph axes, so the
// label above each LCD matches its axis. Muted on purpose — a subtle cue, not a highlight.
// Display scale for the kJ readout: energy content (°C·heat-capacity units) × this → "kJ".
// Shared by the toolbar LCD (GlassViewer) and the graph's kJ axis/readouts (CompositionView).
export const ENERGY_KJ_MULT = 0.2

export const QTY_COLORS = {
  energy: { light: 'rgba(40,100,150,0.88)', dark: '#86b6dc' },   // x-axis: energy added
  temp:   { light: 'rgba(165,72,40,0.88)',  dark: '#e3967a' },   // y-axis: temperature
}
