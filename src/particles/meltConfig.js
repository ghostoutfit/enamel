// meltConfig.js — Particles physics: fixed constants and the pair-interaction tables.
//
// Nothing in here changes at runtime except through the setters in meltKnobs.js, which mutate
// PREFERRED / PAIR_TABLE entries in place (Si-O r0 and k, Na-O k, Si-Si and Na-Na repulsion r0).
// Contents, in order:
//   · simulation box (SIM_W × SIM_H, toroidal — miDx / miDy give the minimum-image offset)
//   · thermal scale: THERMAL_SPEED and ENERGY_UNIT (°C ↔ per-particle energy: e = (T + 273) · ENERGY_UNIT)
//   · PREFERRED: opposite-charge pair springs (Si-O, Na-O, Ca-O) and the Si-O capture-range fade
//   · bond-breaking feedback gains and the Si-O projection cutoff
//   · same-charge repulsion, type ids, loop cut-offs, PAIR_TABLE (the 4×4 lookup the loops use)
//   · lattice-anchor constants, cooling attraction range, coordination targets (Si 3, O 2, Na 1, Ca 2)

import { T as GT } from '../shared/glassTemps.js'

export const PHYSICS_START_TEMP = 0
export const SIM_W = 600
export const SIM_H = 350   // grid area only

export const SUBSTEPS       = 6      // more substeps → fewer tunnelling events at high T
export const THERMAL_SPEED      = 0.0018  // v_rms = THERMAL_SPEED × √T  (px/substep per √°C); 2× previous 0.0009
export const ENERGY_UNIT    = THERMAL_SPEED * THERMAL_SPEED * 0.5  // = 1.125e-6; ePerParticle = (sliderVal+273)*ENERGY_UNIT
export const THERMOSTAT_TAU = 0.10   // Berendsen coupling: fraction of (v_target/v_rms − 1) per substep
// Minimum image helpers for toroidal (asteroids) boundary
export const miDx = dx => dx >  SIM_W * 0.5 ? dx - SIM_W : dx < -SIM_W * 0.5 ? dx + SIM_W : dx
export const miDy = dy => dy >  SIM_H * 0.5 ? dy - SIM_H : dy < -SIM_H * 0.5 ? dy + SIM_H : dy

// Opposite-charge pairs: preferred distance, spring constant, cutoff multiplier.
// Each species sits on its own hex lattice scaled so O midpoints match r0 exactly:
//   Si: lattice a=18px → O at 9px  = r0_SiO
//   Na: lattice a=32px → O at 16px = r0_NaO
//   Ca: lattice a=24px → O at 12px = r0_CaO
//
// Cutoff (mult) calibrated so escape energy ½·k·(r0·(mult-1))² = KE at T_escape,
// with THERMAL_SPEED=0.005: KE(T) = ½·(0.005·√T)² = 1.25e-5·T
//   Si-O: escapes ~1200°C  (KE=0.015)  →  ½·0.42·(9·0.03)²  = 0.0153 ✓
//   Ca-O: escapes  ~700°C  (KE=0.00875)→  ½·0.28·(12·0.02)² = 0.0081 ✓
//   Na-O: escapes  ~460°C  (KE=0.00575)→  ½·0.20·(16·0.02)² = 0.0064 ✓
export const PREFERRED = {
  // oneSided: no spring repulsion for d < r0 — hard-sphere collision is the only
  // close-range repulsion.  After any collision the atoms coast to d = r0 where the
  // attractive spring captures them; bonds therefore form wherever particles meet at
  // low enough temperature rather than being blown apart by a spring kick.
  'O-Si': { r0: 9,  k: 0.061, mult: 1.03, oneSided: true  },
  'Na-O': { r0: 12, k: 0.042, mult: 1.05, viewMult: 1.30, oneSided: false, freeRepR0: 7, freeRepK: 0.50 },
  'Ca-O': { r0: 12, k: 0.28, mult: 1.02, oneSided: false, freeRepR0: 8, freeRepK: 0.55 },
}

// Temperature-dependent Si-O capture range.
// The Si-O spring is one-sided (attractive only, d > r0). Its static mult=1.03
// gives only 0.27px of capture range — room-temperature vibrations regularly
// exceed this, causing bonds to visually flicker out.
// Fix: widen the capture range at cold temperatures so escaped atoms are always
// pulled back. The spring constant k is unchanged, so the FORCE at any given
// extension is identical; only the outer cutoff distance changes.
// Hot-end mult=1.03 preserves the ~1200°C escape calibration.
// Cold-end mult=1.15 means bonds are essentially unbreakable below ~800°C in practice;
// escape probability at 700°C (default page-load temp) is exp(-13.4) ≈ 0.
// The fade extends to SIO_FADE_HIGH=1100°C so the wide range persists through the
// working temperature range, with visible bond breaking starting above ~1000°C.
export const SIO_COLD_MULT = 1.15   // T ≤ SIO_FADE_LOW  — wide recapture range

export const SIO_FADE_LOW  = 200    // °C below which full cold mult applies
export const SIO_FADE_HIGH = 1100   // °C above which full hot mult applies

// Feedback loop calibration: GAIN interpolated on sio2Pct between soda (70%) and silica (100%)
export const FEEDBACK_GAIN_SODA   = 0.437  // 70% SiO2 / 30% Na2O: f=0 at 500°C, f=1 at 1322°C
// Si-O XPBD projection holds grains rigid up to this temperature. Pure sand (100% SiO₂) is set
// above the model's reach so it never melts; any modifier content drops it so grains dissolve.
export const sioProjCutoff = sio2Pct => sio2Pct >= 100 ? 1800 : GT.MELT_FULL
export const FEEDBACK_GAIN_SILICA = 0.112  // 100% SiO2:             f=0 at 1500°C, f=1 at 1920°C

export const REINT_RAMP_FRAMES = 10  // frames to ramp speed mult from freed→lattice after re-integration

// Same-charge pairs — soft-sphere repulsion only (positive ions repel each other; O repels O)
export const REP_K    = 0.28
export const REP_MULT = 1.8   // repulsion applies within (r_i + r_j) × REP_MULT

// Fast type-pair lookup: integer IDs → avoid string allocation in the inner loop
export const TYPE_ID = { Si: 0, O: 1, Na: 2, Ca: 3 }
// Max interaction cutoff per type pair (px); null = same-charge repulsion only
// Max attraction: Na-O at r0=16, mult=1.02 → 16.3px; max repulsion: Ca-Ca at (5+5)*1.8=18px
export const FORCE_CUTOFF    = 20   // early-reject pairs farther than this in x or y
export const COLLIDE_CUTOFF  = 10   // early-reject collision pairs (max r_i + r_j = Ca+Ca = 10)

// 4×4 pair-spec table indexed by [typeIdA][typeIdB]
export const PAIR_TABLE = Array.from({ length: 4 }, () => new Array(4).fill(null))
PAIR_TABLE[0][1] = PAIR_TABLE[1][0] = PREFERRED['O-Si']
PAIR_TABLE[2][1] = PAIR_TABLE[1][2] = PREFERRED['Na-O']
PAIR_TABLE[3][1] = PAIR_TABLE[1][3] = PREFERRED['Ca-O']
// Like-charge repulsion: same-sign ions push each other away.
// repOnly:true means force only fires at d < r0 (pure repulsion, never attractive).
// freeRepR0/freeRepK: extra floor repulsion when both atoms are freed (not in original crystal).
// Si-Si r0 15.6: with Si-O r0=9 this keeps Si-O-Si ≥ ~120°, so the melt can't fold denser
// than the crystal (Si-Si = 18px there, unaffected). Tunable via setSiSiRepR0 dev slider.
PAIR_TABLE[0][0] = { r0: 15.6, k: 0.22, mult: 1, repOnly: true }                                             // Si-Si  (Si⁴⁺)
PAIR_TABLE[1][1] = { r0:  8, k: 0.32, mult: 1, repOnly: true, freeRepR0: 6, freeRepK: 0.3 }                 // O-O    (O²⁻; extra push when freed)
// Na-Na r0 16 (was 8): spreads Na through the melt instead of clumping; crystal Na-Na = 24px, unaffected.
PAIR_TABLE[2][2] = { r0: 35, k: 0.45, mult: 1, repOnly: true }                                               // Na-Na  (Na⁺)
PAIR_TABLE[3][3] = { r0: 10, k: 0.50, mult: 1, repOnly: true }                                               // Ca-Ca  (Ca²⁺)
PAIR_TABLE[2][3] = PAIR_TABLE[3][2] = { r0:  9, k: 0.38, mult: 1, repOnly: true }                           // Na-Ca

// Lattice anchor: each atom is tethered to its initial position by a gentle spring.
// Prevents center-of-mass drift/rotation of grain clusters while leaving thermal
// vibration visible.  Fades out linearly as T→ANCHOR_FADE_TEMP, and is permanently
// disabled once the simulation has ever reached ANCHOR_MELT_TEMP so it never fights
// a re-solidified (crystallized) network that has moved from the original grain layout.
export const ANCHOR_K         = 1.6   // strong home-pull; keeps atoms near x0/y0
export const ANCHOR_FADE_TEMP = 800   // anchor → 0 at this °C
export const ANCHOR_MELT_TEMP = 600   // once T exceeds this, anchor disabled forever

// Gentle long-range attraction between unsatisfied opposite-charge pairs, active
// only during cooling.  Bond-count-aware: stops pulling once an atom reaches its
// coordination target so the network forms naturally without over-bonding.
//   Si  → 3 O  (triangular network former in 2-D)
//   O   → 2 cations  (bridging O bonds 2 Si; non-bridging bonds 1 Si + 1 modifier)
//   Na  → 1 O  (monovalent modifier — each Na⁺ breaks one bridge, takes 1 NBO)
//   Ca  → 2 O  (divalent modifier — each Ca²⁺ claims 2 NBOs)
// Slow/fast outcome: slow uses hex-directed Si-O attract → 120° angles → crystalline;
// fast uses isotropic → random angles → amorphous.
export const ATTRACT_RANGE  = 40
export const COORD_TARGET   = [3, 2, 1, 2]   // Si, O, Na, Ca (typeId order)
