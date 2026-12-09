// meltKnobs.js — Particles physics: live-tunable parameters (the dev panel's sliders).
//
// Every `_name` below is a module-level value read by the physics on every step. Each has a
// setter (`setName`) — the dev panel (GlassViewer) and the console (CompositionView's window.*
// helpers) call those; nothing else assigns them. Other modules import the values directly
// (ES module imports are live bindings, so they always see the current setting).
// Defaults here are the shipped values; GlassViewer's dev-panel useState defaults mirror them.
//
// `_win` is window (or {} in Node / the worker): some knobs are read straight off window
// (window._slowCrystBoost, _crystLockTemp, _angleBendK, …) for console-only tuning.

import { T as GT } from '../shared/glassTemps.js'
import { PAIR_TABLE, PREFERRED } from './meltConfig.js'

export let _sioHotMult     = 1.07   // T ≥ SIO_FADE_HIGH — wider capture window helps freed Si re-bond
export let _freeAttractSiOMult = 1.0  // scale factor for attract force on freed Si-O pairs
export let _sioExclMult    = 1.4    // XPBD exclusion multiplier for freed Si-O pairs (vs FREE_EXCL=2.0 for all others)
export let _crystJiggleMult = 1.0   // kick multiplier for crystAnchor/naAnchor atoms (vs base kickSigma)
export let _breakStrain     = 0.04  // strain threshold for bond breaking: bond breaks when (d−r₀)/r₀ > _breakStrain
export let _reformStrain    = 0.0   // strain threshold for bond reform: bond reforms when (d−r₀)/r₀ ≤ _reformStrain
export let _bondFreezeTemp  = 400   // °C: below this target temp, intact bonds can't break (kills cold break/reform jitter)
export let _crystAnchorK    = 0.06  // crystAnchor spring constant for SiO2 network atoms
export let _liberateFrac    = 0.5   // liberation fraction for SiO2 atoms (1.0 = all broken, 0.5 = majority broken)
export let _naAnchorK       = 0.06  // naAnchor spring constant for Na2O atoms (independent of _crystAnchorK)
export let _naLiberateFrac  = 0.5   // liberation fraction for Na2O atoms
export let _naBreakStrain   = 0.02  // break strain for Na-O bonds (independent of Si-O _breakStrain)
export let _breakStrainSpread = 0.15 // per-bond random ± factor drawn at buildRigidBondMap; 0 = uniform
export let _useEmaStrain     = false // true = EMA-smoothed strain for break check; false = instantaneous
// Slow-cool crystal template: during slow cool the melt re-grows the ORIGINAL sand honeycomb (same
// global lattice and orientation the grains were built on). See buildCrystTemplate / assignTemplate.
export let _crystTemplate    = true
export let _templK           = 0.05   // pull strength toward the assigned lattice site (per substep)
export let _templHi          = GT.CRYST_LOCK   // °C (1050): template starts ramping in (slow cool only) — no net bonds form above the crystallisation lock
export let _templLo          = 700    // °C: full strength
export let _templReint       = 300    // °C: slow+template — re-integration (bond locking) waits until atoms have reached their sites
// Cooling bond lock: at _bondLockTemp during a fast/slow cool every bond present is locked in as a
// rigid bond (measured length), melted Na gets 2–3 bonds to nearby O, and nothing breaks/forms
// after — no flashing bonds or jitter in the cooled solid. Released if T rises 50 °C above it.
export let _bondLockTemp     = 400
// Drawn-bond hysteresis: a dynamic bond appears inside the normal capture distance but, once drawn,
// persists until its atoms are this much further apart — kills on/off flicker at the cutoff.
export let _bondHyst         = 1.10
// Cooling bond count (from a melt): without these the Si-O count fell ~17% between 1800 and
// ~1150 °C before bonds started forming, then climbed back.
export let _coolStrainScaled = true   // break/reform strain measured against the "longer cooled bonds" rest length (r0 × scale), not the original r0 — else the +10% rest length itself read as 10% strain and snapped bonds
export let _coolHoldBonds    = true   // cooling above CRYST_LOCK: intact bonds can't strain-break (reform is already off there, so the hot break/reform flicker only drained the count)
export let _grainFeedback    = true // Si-O break feedback per GRAIN (true) vs global (false) — see bond breaking
export let _sevTriggerDist   = 13   // px — freed modifier ion must be within this distance of a Si or O to sever the Si-O bond

export let _feedbackGainMult = 40          // scalar multiplier on GAIN — dial up/down feedback ramp speed
export let _latticeSpeedMult = 1.0  // kick-sigma multiplier for bonded (non-freed) atoms
export let _freedSpeedMult   = 5    // kick-sigma multiplier for freed atoms
export let _reintBondN       = 2    // min intact bonds to count toward re-integration
export let _reintFrameM      = 30   // consecutive frames with ≥N bonds before cleared

export let _sevCooldown       = 60    // steps a severed Si-O bond can't reform (counts down only once the ion has left)
export let _sevPullK          = 0.01  // ion→O pull strength after severance (0 = off)
export let _freedTau          = 0.01  // Langevin coupling for freed atoms; lower = longer straight runs, same temperature
export let _bondStiffMult     = 1.0   // multiplier on intact rigid-bond restoring spring (above projection cutoff)
export let _coolBondScale     = 1.0   // "Longer cooled bonds": scales rigid-bond rest length during cooling (1.0→1.1 over 300°C), latched. Set from CompositionView; reset to 1 on reheat.
export let _motifStrength    = 0.004 // max motif-bias spring k at full cooling ramp (see applyMotifBias)
export let _motifAlign       = 0.85  // slow cool: fraction of the neighbour-orientation offset each Si's slots adopt (0–1). Higher = domains spread into a bigger hex crystal. (fast cool passes align=0)
// Console-tunable knobs (crystallinity tuning). Guarded so headless Node (meltStructure after a
// slow cool) doesn't throw on a missing `window`; defaults apply when unset.
export const _win = typeof window !== 'undefined' ? window : {}
export const setSioHotMult         = v => { _sioHotMult = v }
export const setFreeAttractSiOMult  = v => { _freeAttractSiOMult = v }
export const setSioExclMult        = v => { _sioExclMult = v }
export const setCrystJiggleMult    = v => { _crystJiggleMult = v }
export const setBreakStrain        = v => { _breakStrain = v }
export const setReformStrain       = v => { _reformStrain = v }
export const setBondFreezeTemp     = v => { _bondFreezeTemp = v }
export const setCrystAnchorK       = v => { _crystAnchorK = v }
export const setLiberateFrac       = v => { _liberateFrac = v }
export const setNaAnchorK          = v => { _naAnchorK = v }
export const setNaLiberateFrac     = v => { _naLiberateFrac = v }
export const setNaBreakStrain      = v => { _naBreakStrain = v }
export const setBreakStrainSpread  = v => { _breakStrainSpread = v }
export const setUseEmaStrain       = v => { _useEmaStrain = v }
export const setSevTriggerDist     = v => { _sevTriggerDist = v }
export const setGrainFeedback      = v => { _grainFeedback = !!v }
export const setCoolStrainScaled   = v => { _coolStrainScaled = !!v }
export const setCoolHoldBonds      = v => { _coolHoldBonds = !!v }
export const setBondLockTemp       = v => { _bondLockTemp = v }
export const setBondHyst          = v => { _bondHyst = v }
export const setCrystTemplate      = v => { _crystTemplate = !!v }
export const setTemplK             = v => { _templK = v }
export const setTemplHi            = v => { _templHi = v }
export const setTemplLo            = v => { _templLo = v }
export const setTemplReint         = v => { _templReint = v }

export const setFeedbackGainMult   = v => { _feedbackGainMult = v }
export const setLatticeSpeedMult   = v => { _latticeSpeedMult = v }
export const setFreedSpeedMult     = v => { _freedSpeedMult = v }
export const setReintBondN         = v => { _reintBondN = v }
export const setReintFrameM        = v => { _reintFrameM = v }
export const setSevCooldown        = v => { _sevCooldown = v }
export const setSevPullK           = v => { _sevPullK = v }
export const setFreedTau           = v => { _freedTau = v }
export const setBondStiffMult      = v => { _bondStiffMult = v }
export const setCoolBondScale      = v => { _coolBondScale = v }
export const setMotifStrength      = v => { _motifStrength = v }
export const setMotifAlign         = v => { _motifAlign = v }
export const setSiSiRepR0          = v => { PAIR_TABLE[0][0].r0 = v }
export const getSiSiRepR0          = () => PAIR_TABLE[0][0].r0
export const setNaNaRepR0          = v => { PAIR_TABLE[2][2].r0 = v }
export const setSioK               = v => { PREFERRED['O-Si'].k = v }
export const setNaOK               = v => { PREFERRED['Na-O'].k = v }

// ── Runtime parameter updates ────────────────────────────────────────────────
// Mutates the shared PREFERRED entry so PAIR_TABLE and the force
// loop all pick up the new value immediately without rebuilding the module.
export function setSiOr0(r0) {
  PREFERRED['O-Si'].r0 = r0
}
