// species.js — the ions in the solution and the kinds of crystal site.
//
// Ions (in solution): H⁺, OH⁻, Ca²⁺, PO₄³⁻. Water is not modelled yet — it is the background, and its
// screening of charges is why the electric attraction / repulsion only reaches RANGE px (config.js).
//   charge  in units of e; drives attraction (opposite) / repulsion (like) — see solution.js
//   r       drawn + collision radius (world px) — a proportioned cartoon, not to scale
//   mass    relative. All ions share the same average kinetic energy, so lighter ions move faster.
//           H⁺ is heavier here than in reality (1) so it doesn't streak across the box.
// Colours follow the glass sim's flat palette (O red, Ca blue, Na→Ca(I) green) + purple phosphate.
export const SPECIES = {
  H:   { key: 'H',   label: 'H⁺',    name: 'Hydrogen ion', charge: +1, r: 3.0, mass: 6,  color: '#ffe14a' },
  OH:  { key: 'OH',  label: 'OH⁻',   name: 'Hydroxide',    charge: -1, r: 5.0, mass: 17, color: '#cc3a3a' },
  Ca:  { key: 'Ca',  label: 'Ca²⁺',  name: 'Calcium',      charge: +2, r: 4.6, mass: 40, color: '#4a96be' },
  PO4: { key: 'PO4', label: 'PO₄³⁻', name: 'Phosphate',    charge: -3, r: 6.5, mass: 95, color: '#9b6dd6' },
}
export const SPECIES_ORDER = ['H', 'OH', 'Ca', 'PO4']
// Water (prototype, off unless knobs.water): neutral, but a dipole — O (δ−) turns toward cations, the
// H side (δ+) toward anions, and it is pulled weakly toward any ion (hydration). Not in SPECIES_ORDER:
// it has no slider; the reservoir keeps it at knobs.waterDensity of the free area.
SPECIES.W = { key: 'W', label: 'H₂O', name: 'Water', charge: 0, r: 3.0, mass: 18, color: '#cc3a3a' }   // colour = the O (H drawn white)

// Crystal sites (see hapLattice.js). `species` is the ion that fills the site; its charge is that ion's.
//   OH    the hydroxyl column at each cell centre
//   CaII  inner calcium: six around each OH
//   PO4   phosphate: six per cell, between the Ca(II) ring and the cell edge
//   CaI   outer calcium at the hexagon corners, shared by the three cells that meet there
export const SITE_KINDS = {
  OH:   { kind: 'OH',   species: 'OH',  label: 'OH⁻',    name: 'Hydroxyl (cell centre)', r: 5.0, color: '#cc3a3a' },
  CaII: { kind: 'CaII', species: 'Ca',  label: 'Ca(II)', name: 'Inner calcium',          r: 4.2, color: '#4a96be' },
  PO4:  { kind: 'PO4',  species: 'PO4', label: 'PO₄³⁻',  name: 'Phosphate',              r: 6.5, color: '#9b6dd6' },
  CaI:  { kind: 'CaI',  species: 'Ca',  label: 'Ca(I)',  name: 'Outer calcium (shared)', r: 5.6, color: '#4aaa60' },
}
export const chargeOf = speciesKey => SPECIES[speciesKey].charge

// Number of each ion kept in the solution. The toolbar has two sliders: H⁺ (a count, 0–H_MAX) and
// "other ions", a multiplier on OTHER_BASE that moves Ca²⁺, PO₄³⁻ and OH⁻ together (5 : 3 : 2).
// The box is ¼ of its old area, so the base is ¼ of the old counts (Ca 20, PO4 12, OH 8): same
// concentration.
export const H_DEFAULT     = 10
export const H_MAX         = 60
export const OTHER_BASE    = { Ca: 5, PO4: 3, OH: 2 }
export const OTHER_DEFAULT = 6
export const OTHER_MAX     = 10
export const otherTargets  = m => Object.fromEntries(Object.entries(OTHER_BASE).map(([sp, n]) => [sp, Math.round(n * m)]))
export const DEFAULT_TARGETS = { H: H_DEFAULT, ...otherTargets(OTHER_DEFAULT) }
