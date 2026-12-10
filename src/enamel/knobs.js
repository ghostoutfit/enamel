// knobs.js — live-tunable values for dialing in the look and the interactions (dev panel: type
// "dev"). Read every step, so changes apply immediately. Once a value is settled, bake it in here.
export const knobs = {
  speed:    1.6,   // × typical ion speed (sets the temperature: mean kinetic energy ∝ speed²). 1.6 roughly doubles
                   // attach / detach traffic over 1.0, for a visibly reversible surface
  coupling: 1.0,   // charge attraction / repulsion between free ions (was 2; loosened so pairs break up)
  wall:     2.0,   // charge attraction between an ion and the crystal's sites (independent of coupling)
  capture: 12.0,   // px: an ion this close to an open site of its kind can attach (growth)
  stick:    1.0,   // chance an ion attaches, rolled once per visit to an open site (sets the growth rate)
  hop:      28,    // px (max 28): an ion touching the crystal can hop to an open site of its kind this close (surface diffusion)
  settle:   24,    // steps an attaching ion takes to glide into its site (drawing only; 0 = snap)
  acid:     1.0,   // chance an H⁺ protonates an exposed OH⁻ / PO₄³⁻ site, rolled once per visit (dissolution)
  detach:   0.17,  // chance per step that an exposed site with no bonds lets go (dissolution in plain water)
  bondHold: 0.12,   // × per filled bond: an exposed site with n bonds lets go with chance detach × bondHold^n
  protBoost: 50,   // × detach chance for a protonated surface site (HPO₄²⁻ / H₂O hold their calcium weakly)
  hBond:    0.175, // strength of the H–phosphate bond, 0 (breaks in ≈ 0.3 s) … 1 (≈ an hour: effectively never). See deprotRate
  protonate: 0.2,  // chance per step of contact that an H⁺ neutralizes a free OH⁻ (→ H₂O) or protonates a free PO₄³⁻ (→ HPO₄²⁻)
  showWater:    false, // draw the water the model treats implicitly (visual only; toolbar checkbox)
  showHydration: false, // with showWater: draw the water–ion (hydration) interactions as field lenses
  // Water (prototype): explicit H₂O molecules in the solution
  water:        false, // on / off (dev panel)
  waterDensity: 0.35,  // fraction of the free solution area the molecules cover
  hydration:    1.0,   // pull between a water molecule and an ion, × |charge| (0 = water only jostles)
}
// Chance per step that an H bonded to a phosphate (HPO₄²⁻, on the surface or free) breaks off and goes
// back into the solution. Logarithmic in knobs.hBond: 0.05 at 0 (mean hold ≈ 0.33 s) down to 5e-6 at 1
// (≈ 55 min). The default (≈ 0.175) is 0.01 per step, ≈ 1.7 s.
export const deprotRate = (hBond = knobs.hBond) => 0.05 * 10 ** (-4 * hBond)
