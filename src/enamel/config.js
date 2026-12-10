// config.js — the simulation box and timing. World units are "px" at scale 1; the renderer fits the
// box to the canvas.
//
//   x = 0 ……… crystal wall ……… | surface |  ……… solution ……… | reservoir strip | x = SIM_W
//   y wraps top ↔ bottom (the wall and the solution continue above and below the view).

export const R          = 45                 // hexagon circumradius (= edge length) of one crystal cell
export const CELL_W     = Math.sqrt(3) * R   // pointy-top hexagon width (≈ 77.9)
// The box is a 200% close-up: atoms, cells and force ranges keep their world size, the box is half as
// wide and high (was 800 × 540, 8 rows, 3 + 4 columns), so there are ¼ as many ions and sites.
export const ROWS       = 4                  // cell rows; must be even so the offset pattern tiles in y
export const SIM_H      = ROWS * 1.5 * R     // 270 — exactly one y-period of the lattice
export const SIM_W      = 400
export const WALL_COLS  = 2                  // crystal cells per row at the start (wall thickness)
export const GROW_COLS  = 2                  // empty cell columns to the right of the wall that growth can fill
export const RES_W      = 50                 // reservoir strip at the right edge: ions are added / removed here

// Time: the solution advances STEPS_PER_SEC steps per wall-clock second (at most MAX_STEPS_PER_FRAME
// in one frame, so a slow machine lags instead of spiralling).
export const STEPS_PER_SEC       = 60
export const MAX_STEPS_PER_FRAME = 4
export const MAX_FRAME_DT        = 0.1       // s

// Motion: no random kicks — ions travel in straight lines until a collision or a charge pulls or
// pushes them. SUBSTEPS integration substeps per step keep fast ions from skipping through others.
export const SUBSTEPS = 2
// Temperature: the mean kinetic energy per ion (½mv², in mass·(px/step)²) at knobs.speed = 1. A slow,
// smooth whole-solution rescale holds it there (THERMOSTAT_TAU steps) without bending any path.
export const KT             = 12
export const THERMOSTAT_TAU = 120
export const V_MAX          = 6      // px / step safety cap
// Charge interaction (screened by the water): force between charges qa·qb, zero beyond RANGE px.
//   U(r) = coupling · qa·qb · (RANGE/3) · (1 − r/RANGE)³ ,  F = −dU/dr = coupling · qa·qb · (1 − r/RANGE)²
// Opposite charges attract, like charges repel; the hard-sphere collision stops them at contact.
export const RANGE = 28
// Crystal "bonds" drawn as grey field lenses: Ca sites to neighbouring PO₄ / OH sites within this distance.
export const BOND_REACH = 25

// Reservoir: per species, at most one ion is added or removed every RES_EVERY steps (≈ 30 / s).
export const RES_EVERY = 2
