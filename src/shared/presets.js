// Compositions (the preset buttons) and the run-level temperatures every tab agrees on.
// nGrains is the Bulk tab's grain count for that composition (the Particles grid is fixed 5×4).

export const PRESETS = [
  { id: 'pure', label: 'Pure SiO₂', sio2: 100, na2o: 0,  cao: 0, nGrains: 1800 },
  { id: 'soda', label: 'Na₂O + SiO₂', sio2: 70,  na2o: 30, cao: 0, nGrains: 2250 },
]

export const COOL_MIN_TEMP = 1500   // Slow/Fast Cool only engage from a full melt


// Reset temperatures. Composition buttons and Reset Cold start at MELT_START_TEMP; Reset Hot at
// MELT_HOT_TEMP (the heating ceiling), fully melted.
export const MELT_START_TEMP = 0      // page-load / Reset Cold start temp — same for every preset (incl. Pure SiO₂)
export const MELT_HOT_TEMP   = 1800   // Reset Hot start temp (the heating ceiling)
