// meltPhysics.js — Particles physics: KMT hard-sphere + charge-based pairwise interaction.
//
// The Particles tab's simulation. This file is the ENTRY POINT: it owns the two functions that
// drive everything — initPhysics (build the atom state) and stepPhysics (advance one step) — and
// re-exports the public API of its helper modules, so callers import from here only:
//
//   meltConfig.js       constants, pair springs (PREFERRED, PAIR_TABLE), box size, ENERGY_UNIT
//   meltKnobs.js        live-tunable parameters + their setters (dev panel / console)
//   meltHash.js         spatial hash that feeds the pair loops
//   meltCrystal.js      cooling geometry: hex slots, motif bias, angle bending, crystal template
//   meltBonds.js        rigid-bond list: build, promote, cooled-solid lock, rebuild drawn bonds
//   meltDiagnostics.js  KE / PE sums, liberation counters, strain + structure console reports
//
// State: everything lives on the `phys` object returned by initPhysics (particles, rigidBonds,
// bonds, latticeFreed, …). The only module-level state is the knobs (meltKnobs.js), the hash
// grid (meltHash.js) and the template cache (meltCrystal.js).

import { T as GT } from '../shared/glassTemps.js'
import { ANCHOR_FADE_TEMP, ANCHOR_K, ANCHOR_MELT_TEMP, ATTRACT_RANGE, COLLIDE_CUTOFF, COORD_TARGET, ENERGY_UNIT, FEEDBACK_GAIN_SILICA, FEEDBACK_GAIN_SODA, FORCE_CUTOFF, PAIR_TABLE, PREFERRED, REINT_RAMP_FRAMES, REP_K, REP_MULT, SIM_H, SIM_W, SIO_COLD_MULT, SIO_FADE_HIGH, SIO_FADE_LOW, SUBSTEPS, THERMOSTAT_TAU, TYPE_ID, miDx, miDy, sioProjCutoff } from './meltConfig.js'
import { _bondFreezeTemp, _bondHyst, _bondLockTemp, _bondStiffMult, _coolBondScale, _coolHoldBonds, _coolStrainScaled, _crystAnchorK, _crystJiggleMult, _crystTemplate, _feedbackGainMult, _freeAttractSiOMult, _freedSpeedMult, _freedTau, _grainFeedback, _latticeSpeedMult, _liberateFrac, _motifAlign, _motifStrength, _naAnchorK, _naLiberateFrac, _reformStrain, _reintBondN, _reintFrameM, _sevCooldown, _sevPullK, _sevTriggerDist, _sioExclMult, _sioHotMult, _templHi, _templK, _templLo, _templReint, _useEmaStrain, _win } from './meltKnobs.js'
import { _useMeltHash, allocMeltGrid, eachMeltPair } from './meltHash.js'
import { applyAngleBend, applyMotifForces, assignTemplate, buildMotif, crystTemplate, idealHexAngle } from './meltCrystal.js'
import { lockCooledBonds, promoteBonds } from './meltBonds.js'
import { _libStats, computeBondedKE, computeKE, computePE } from './meltDiagnostics.js'

// ── Public API re-exported from the helper modules (import everything from meltPhysics.js) ──
export { PHYSICS_START_TEMP, SIM_W, SIM_H, THERMAL_SPEED, ENERGY_UNIT, COORD_TARGET } from './meltConfig.js'
export {
  setSioHotMult, setFreeAttractSiOMult, setSioExclMult, setCrystJiggleMult, setBreakStrain, setReformStrain,
  setBondFreezeTemp, setCrystAnchorK, setLiberateFrac, setNaAnchorK, setNaLiberateFrac, setNaBreakStrain,
  setBreakStrainSpread, setUseEmaStrain, setSevTriggerDist, setGrainFeedback, setCoolStrainScaled, setCoolHoldBonds,
  setBondLockTemp, setBondHyst, setCrystTemplate, setTemplK, setTemplHi, setTemplLo, setTemplReint,
  setFeedbackGainMult, setLatticeSpeedMult, setFreedSpeedMult, setReintBondN, setReintFrameM, setSevCooldown,
  setSevPullK, setFreedTau, setBondStiffMult, setCoolBondScale, setMotifStrength, setMotifAlign,
  setSiSiRepR0, getSiSiRepR0, setNaNaRepR0, setSioK, setNaOK, setSiOr0,
} from './meltKnobs.js'
export { setMeltHash, verifyHashPairs } from './meltHash.js'
export { getTemplateDebug } from './meltCrystal.js'
export { buildRigidBondMap, rebuildBonds } from './meltBonds.js'
export { resetLibStats, getLibStats, computeKE, computeBondedKE, computePE, measureStrain95, meltStructure } from './meltDiagnostics.js'

// Latent-heat helpers: adjust a particle's KE when a bond changes state.
// Returns actual energy removed (may be less than `amount` if atom doesn't have enough).
function _removeKE(p, amount) {
  const ke = 0.5 * (p.vx * p.vx + p.vy * p.vy)
  if (ke < 1e-14) return 0
  const newKE = Math.max(0, ke - amount)
  const scale = Math.sqrt(newKE / ke)
  p.vx *= scale; p.vy *= scale
  return ke - newKE
}
// Inject `amount` KE into particle p, directed outward along (nx, ny).
// Scales if atom has existing velocity; injects along (nx,ny) if at rest.
function _addKE(p, amount, nx, ny) {
  const ke = 0.5 * (p.vx * p.vx + p.vy * p.vy)
  if (ke < 1e-14) {
    const v = Math.sqrt(2 * amount)
    p.vx += nx * v; p.vy += ny * v
  } else {
    const scale = Math.sqrt(1 + amount / ke)
    p.vx *= scale; p.vy *= scale
  }
}

// ── Init ─────────────────────────────────────────────────────────────────────
export function initPhysics(cellData) {
  const particles = []
  const posMap    = new Map()

  for (const { atoms, type, idx } of cellData) {
    for (const atom of atoms) {
      const key = `${Math.round(atom.x * 2)},${Math.round(atom.y * 2)}`
      if (posMap.has(key)) continue
      posMap.set(key, particles.length)
      particles.push({
        x0: atom.x, y0: atom.y,
        x:  atom.x, y:  atom.y,
        px: atom.x, py: atom.y,   // previous-step positions for lerp
        vx: 0,      vy: 0,
        type: atom.type, typeId: TYPE_ID[atom.type] ?? 0, r: atom.r,
        cellType: type,
        chunkIdx: idx,
      })
    }
  }

  const n = particles.length

  // Resolve initial overlaps: push particles apart (position only, no velocities).
  // Needed because chunk polygons overlap, so cross-chunk atom pairs can start coincident.
  for (let pass = 0; pass < 120; pass++) {
    let moved = false
    for (let i = 0; i < n; i++) {
      const pi = particles[i]
      for (let j = i + 1; j < n; j++) {
        const pj   = particles[j]
        const dx   = pj.x - pi.x, dy = pj.y - pi.y
        const minD = pi.r + pj.r
        const d2   = dx * dx + dy * dy
        if (d2 >= minD * minD || d2 < 1e-6) continue
        moved = true
        const d    = Math.sqrt(d2)
        const nx   = dx / d, ny = dy / d
        const half = (minD - d) * 0.55  // slight overshoot aids convergence
        pi.x -= nx * half; pi.y -= ny * half
        pj.x += nx * half; pj.y += ny * half
      }
    }
    if (!moved) break
  }
  // Snap Si-O pairs that landed in the dead zone (r_sum < d < r0) after overlap
  // resolution. In that zone neither hard-sphere nor spring acts, so those atoms
  // float freely forever. Push them just past r0 so the attractive spring grabs them.
  const SIO_R0   = PREFERRED['O-Si'].r0
  const SIO_RSUM = 3.2 + 2.3   // Si radius + O radius
  for (let i = 0; i < n; i++) {
    const pi = particles[i]
    if (pi.type !== 'Si' && pi.type !== 'O') continue
    for (let j = i + 1; j < n; j++) {
      const pj = particles[j]
      if (!((pi.type === 'Si' && pj.type === 'O') ||
            (pi.type === 'O'  && pj.type === 'Si'))) continue
      const dx = pj.x - pi.x, dy = pj.y - pi.y
      const d2 = dx * dx + dy * dy
      if (d2 < SIO_RSUM * SIO_RSUM || d2 >= SIO_R0 * SIO_R0) continue
      // Pair is in dead zone — nudge outward to r0 + 0.2
      const d  = Math.sqrt(d2)
      const nx = dx / d, ny = dy / d
      const half = (SIO_R0 + 0.2 - d) * 0.5
      pi.x -= nx * half; pi.y -= ny * half
      pj.x += nx * half; pj.y += ny * half
    }
  }

  // Sync all position references so lerp and spread calculations use corrected start
  for (const p of particles) { p.x0 = p.x; p.y0 = p.y; p.px = p.x; p.py = p.y }

  // Per-chunk metadata for outline tracing
  const chunks = cellData.map(({ idx, type, pts, bg, bdr }) => {
    const pIdxs = []
    for (let i = 0; i < particles.length; i++) {
      if (particles[i].chunkIdx === idx) pIdxs.push(i)
    }
    let origCx = 0, origCy = 0
    for (const i of pIdxs) { origCx += particles[i].x0; origCy += particles[i].y0 }
    if (pIdxs.length) { origCx /= pIdxs.length; origCy /= pIdxs.length }
    let origSpread = 0
    for (const i of pIdxs) {
      origSpread += Math.hypot(particles[i].x0 - origCx, particles[i].y0 - origCy)
    }
    origSpread = pIdxs.length ? origSpread / pIdxs.length : 1
    return { idx, type, pts, bg, bdr, origCx, origCy, origSpread: Math.max(origSpread, 4), pIdxs }
  })

  allocMeltGrid(n)   // spatial hash sized to this composition's atom count

  return {
    particles,
    bonds: [],   // rebuilt dynamically each step for rendering
    chunks,
    n,
    fx: new Float32Array(n),
    fy: new Float32Array(n),
    hasBeenMelted: false,  // anchor active; fades above ANCHOR_FADE_TEMP
    sioMult: SIO_COLD_MULT,  // current effective Si-O capture mult; updated each stepPhysics
  }
}

// ── Step ──────────────────────────────────────────────────────────────────────
// ePerParticle: total energy target per particle (KE + PE). vTarget is derived
//   by subtracting current PE so the thermostat chases KE = ePerParticle − PE/n.
// coolingFactor: 1.0 = thermostat mode
// attractK:     subtle pull strength, active only when coolingMode !== null
// coolingMode:  null | 'fast' | 'slow' | 'fastHeat' | 'slowHeat'
//
// One call = one sim step (SUBSTEPS integration substeps). It reads and writes `phys` only, plus
// the knobs. The phases, in order (each has a ── banner below):
//   1. Per-step setup — target temperature, Si-O capture range, anchor strength, bond lock
//      engage/release, anchor sets, live bond counts, cooling geometry (motif / template /
//      angle bend), and the per-pair closures forcePair / collidePair / freedExclPair
//   2. Substep loop ×SUBSTEPS — forces (template, motif, angle bend, Na rejection / attraction,
//      severance pull, pair forces, rigid-bond spring, cooling attraction, anchors) → integrate
//      → rigid-bond projection → collisions → freed-ion exclusion → thermostat → speed cap
//   3. Bond breaking / reforming — strain vs a threshold that rises with the broken fraction;
//      latent heat in/out
//   4. Liberation — atoms that lost most bonds are freed; freed atoms re-integrate after holding
//      bonds long enough (cooling)
//   5. Liberation by contact, then Si-O severance by free Na / Ca ions
//   6. Displacement clamp for still-bonded atoms
//   7. Bond detection for rendering → phys.bonds (what the renderer draws)
//   8. Debug snapshot → phys.dbg (window.meltDebug())
export function stepPhysics(phys, ePerParticle, coolingFactor = 1.0, attractK = 0, coolingMode = null, speedMult = 1, attractFalloff = 1) {
  const { particles, n, fx, fy } = phys

  // Langevin thermostat targets KE directly — do not subtract PE.
  // Subtracting PE would make the steady-state temperature track ePerParticle/2
  // (because <PE> ≈ <KE> via the virial theorem), leaving T: stuck at 0 for the
  // first ~273 E units. PE is still computed for the bar graph.
  const peNow       = computePE(phys)
  const keTarget    = Math.max(ENERGY_UNIT * 10, ePerParticle)
  const vTarget     = Math.sqrt(2 * keTarget) * speedMult
  phys.latticeTemp  = keTarget / ENERGY_UNIT - 273

  // Derive current kinetic temperature for physics gates (attract modifier threshold)
  const keNow       = computeKE(phys)
  const derivedTempC = Math.max(-273, keNow / (n * ENERGY_UNIT) - 273)

  // Bond-breaking uses the TARGET temperature (from ePerParticle) so it responds to
  // the user's energy input directly, not to the lagging measured KE temperature.
  const totalEnergy = ePerParticle / ENERGY_UNIT - 273
  phys.stepTargetC = totalEnergy   // diagnostic: the temperature this step actually ran at (incl. heat lead)

  // Temperature-dependent Si-O capture range (see SIO_COLD_MULT / SIO_HOT_MULT constants).
  // Computed once per step from measured KE temperature, stored for rebuildBonds.
  const sioMultFrac = Math.max(0, Math.min(1, (derivedTempC - SIO_FADE_LOW) / (SIO_FADE_HIGH - SIO_FADE_LOW)))
  const sioMult = SIO_COLD_MULT + (_sioHotMult - SIO_COLD_MULT) * sioMultFrac
  phys.sioMult = sioMult

  if (!phys.hasBeenMelted && totalEnergy >= ANCHOR_MELT_TEMP) phys.hasBeenMelted = true
  const anchorStr = phys.hasBeenMelted ? 0
    : ANCHOR_K * Math.max(0, 1 - totalEnergy / ANCHOR_FADE_TEMP)

  // Si-O network anchor set — used for crystal anchor spring (see below).
  // All Si atoms are always part of the SiO2 network (Si-O breaks only above 1700°C),
  // so anchor every Si regardless of bond state. O atoms bonded to Si are included via
  // the rigid bond loop. This covers edge Si atoms that lost their O neighbor during
  // warm-up and therefore have no rigid bond entry.
  const crystAnchor = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const p = particles[i]
    // All Si, plus all O atoms that live in a SiO2 grain — covers edge/loose atoms
    // that drifted outside the rigid-bond capture range during warm-up.
    if (p.typeId === 0 || (p.typeId === 1 && p.cellType === 'SiO2')) crystAnchor[i] = 1
  }

  // latticeFreed: persistent flag set when a SiO2 atom is liberated by contact with a
  // freed Na2O atom (or a SiO2 atom that has already drifted from its site).
  // Freed atoms lose the crystAnchor spring and the tight wander clamp.
  if (!phys.latticeFreed) phys.latticeFreed = new Uint8Array(n)
  const latticeFreed = phys.latticeFreed
  // everFreed: atoms that have EVER left the lattice this run (latticeFreed is cleared again on
  // re-integration). "Longer cooled bonds" applies only to bonds touching such atoms, or bonds
  // formed during cooling (promoted) — i.e. to re-solidifying melt. A grain that never came apart
  // keeps its true bond lengths and just cools; stretching ALL bonds 10% tore intact pure-SiO₂
  // grains apart on cooling (180–375 bonds broken).
  const everFreed = phys.everFreed ??= new Uint8Array(n)
  for (let i = 0; i < n; i++) if (latticeFreed[i]) everFreed[i] = 1
  // Cooling bond lock: engage once when a cool crosses _bondLockTemp; release on reheating.
  if (phys.bondLock && totalEnergy > _bondLockTemp + 50) {
    phys.bondLock = false; phys.lockedBonds = null
    for (const rb of phys.rigidBonds ?? []) rb.lockOut = false
  }
  if (!phys.bondLock && (coolingMode === 'fast' || coolingMode === 'slow') && totalEnergy <= _bondLockTemp && phys.rigidBonds && phys.bonds) {
    lockCooledBonds(phys, coolingMode)
  }
  const bondLock = !!phys.bondLock
  const coolScaleOf = rb => (!rb.lockIn && !(_crystTemplate && coolingMode === 'slow') && (rb.promoted || everFreed[rb.i] || everFreed[rb.j])) ? _coolBondScale : 1
  if (phys.rigidBonds) {
    for (const rb of phys.rigidBonds) {
      if (!rb.broken && !rb.breakable) { crystAnchor[rb.i] = 1; crystAnchor[rb.j] = 1 }
    }
  }

  // Na2O grain anchor set — same soft-spring treatment as crystAnchor but conditional:
  // only applied when the atom is still bonded (prevIntact > 0) so freed Na/O atoms
  // can roam freely once their bonds break above 650°C.
  const naAnchor = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (particles[i].cellType === 'Na2O') naAnchor[i] = 1
  }
  // Fade the Na2O anchor spring from full at 650°C to zero at 1150°C, matching the
  // Na-O bond-breaking window. Structure dissolves progressively rather than all at once.
  const naAnchorFrac = 1 - Math.max(0, Math.min(1, (totalEnergy - 650) / 500))

  // Per-atom opposite-charge bond counts and (for slow cool) Si bond-angle maps.
  // Both built from last frame's bond snapshot — one frame stale, acceptable.
  // Broken rigid bonds stay in phys.bonds (for the pink fade) until 40px apart — they
  // must not count toward coordination, or freshly-broken atoms look saturated.
  const liveCount = new Int32Array(n)   // live opposite-charge bonds per atom
  const siOCount  = new Int32Array(n)   // Si: bonded O; O: bonded Si
  const siOPairs  = new Set()           // live Si-O pairs, key = min·n + max
  for (const b of (phys.bonds ?? [])) {
    if (b.broken) continue
    liveCount[b.i]++; liveCount[b.j]++
    if (particles[b.i].typeId + particles[b.j].typeId === 1) {
      siOCount[b.i]++; siOCount[b.j]++
      siOPairs.add(b.i < b.j ? b.i * n + b.j : b.j * n + b.i)
    }
  }
  const doAttract = attractK > 0 && coolingMode !== null
  const bondCount = doAttract ? liveCount : null

  // For slow cool: map each Si → array of current O-bond angles so idealHexAngle()
  // can direct incoming O toward the correct 120° slot rather than Si's center.
  const siBondAngles = (doAttract && coolingMode === 'slow') ? new Map() : null
  if (siBondAngles) {
    for (const b of (phys.bonds ?? [])) {
      if (b.broken) continue
      const { i, j } = b
      const ti = particles[i].typeId, tj = particles[j].typeId
      let si, oi
      if      (ti === 0 && tj === 1) { si = i; oi = j }
      else if (ti === 1 && tj === 0) { si = j; oi = i }
      else continue
      if (!siBondAngles.has(si)) siBondAngles.set(si, [])
      siBondAngles.get(si).push(
        Math.atan2(particles[oi].y - particles[si].y, particles[oi].x - particles[si].x)
      )
    }
  }

  // Motif bias during cooling: ramps 0 → _motifStrength as target T falls 1500 → 600°C.
  // Fast: half strength, no orientation alignment → amorphous. Slow: full + alignment → crystal.
  const isCooling = coolingMode === 'fast' || coolingMode === 'slow'
  // Slow-cool crystal template (see buildCrystTemplate). While active it supersedes the motif
  // bias (which only re-angles bonds and can't fix ring topology) and the longer-cooled-bonds.
  const templActive = _crystTemplate && coolingMode === 'slow' && totalEnergy < _templHi && !phys.bondLock
  const templKEff   = templActive ? _templK * Math.max(0, Math.min(1, (_templHi - totalEnergy) / Math.max(1, _templHi - _templLo))) : 0
  if (templActive) {
    phys._templStep = (phys._templStep ?? 0) + 1
    if (!phys._templTgt || phys._templStep % 8 === 1) assignTemplate(phys)
  }
  const motifRamp = isCooling ? Math.max(0, Math.min(1, (1500 - totalEnergy) / 900)) : 0
  // Slow cool drives the Si hex motif harder than fast (× slowBoost vs × 0.5) so clean
  // 6-ring crystal domains actually form instead of a slightly-tidier melt. Live-tunable via
  // window._slowCrystBoost; lock the value here once dialed in.
  const slowBoost = coolingMode === 'slow' ? (_win._slowCrystBoost ?? 4.0) : 0.5
  const motifK    = templActive ? 0 : motifRamp * _motifStrength * slowBoost
  let motif = null
  let orderedSi = null
  let crystalO = null   // O atoms belonging to the ordered Si network — the negative sites Na seeks
  let siOMap = null   // Si → bonded-O list, reused by the slow-cool angle-bend
  if (motifK > 0) {
    const siO = new Map(), oSi = new Map()
    for (const key of siOPairs) {
      const a = Math.floor(key / n), b = key % n
      const [s, o] = particles[a].typeId === 0 ? [a, b] : [b, a]
      if (!siO.has(s)) siO.set(s, []); siO.get(s).push(o)
      if (!oSi.has(o)) oSi.set(o, []); oSi.get(o).push(s)
    }
    motif = buildMotif(particles, siO, oSi, coolingMode === 'slow' ? _motifAlign : 0)
    // Si atoms that belong to an ordered motif site — the crystallising network that rejects Na.
    orderedSi = motif.sites.map(st => st.s)
    // The O atoms of that ordered network — the negatively-charged crystal sites Na is drawn to.
    const crO = new Set()
    for (const st of motif.sites) for (const o of st.os) crO.add(o)
    crystalO = Array.from(crO)
    siOMap = siO
  }
  phys.motifK = motifK
  // Crystallisation lock temperature (°C): above it, no net bonds form (see reform/re-integration
  // gates below) so the melt stays mobile; below it bonds form and the geometry builds.
  const CRYST_LOCK = _win._crystLockTemp ?? GT.CRYST_LOCK
  // O–Si–O angle-bending stiffness for slow cool: zero above CRYST_LOCK, ramping to full by
  // 650°C — the rigid hex geometry builds inside the mobile 1050→650 window and is set by 650.
  // Live-tunable via window._angleBendK.
  const geoRamp    = Math.max(0, Math.min(1, (CRYST_LOCK - totalEnergy) / (CRYST_LOCK - 650)))
  const angleBendK = coolingMode === 'slow' ? (_win._angleBendK ?? 0.3) * geoRamp : 0
  // Na-Na repulsion (normally r0=35, spreads Na through the melt) fades as the melt cools, so
  // Na can cluster together against the crystal boundaries instead of staying apart. Scales the
  // Na-Na repulsive force from full (hot, ≥CRYST_LOCK) down to _naNaCoolFloor (default 0) by
  // ~500°C. Slow cool only. Live-tunable via window._naNaCoolFloor.
  const naNaFloor  = _win._naNaCoolFloor ?? 0.0
  const naNaScale  = coolingMode === 'slow'
    ? naNaFloor + (1 - naNaFloor) * Math.max(0, Math.min(1, (totalEnergy - 500) / (CRYST_LOCK - 500)))
    : 1
  // Freed atoms' extra thermal kick fades to lattice level as cooling passes 1300 → 600°C,
  // otherwise freed atoms run ~12× hotter than the target and can never freeze.
  const coolFrac     = isCooling ? Math.max(0, Math.min(1, (1300 - totalEnergy) / 700)) : 0
  const freedMultEff = _freedSpeedMult + (_latticeSpeedMult - _freedSpeedMult) * coolFrac

  // Per-pair interaction force (the body of the old O(n²) force loop, verbatim), hoisted so
  // the same code runs whether pairs come from the brute-force sweep or the spatial hash.
  // Defined once per step: everything it closes over (fx/fy, latticeFreed, siOPairs/siOCount,
  // sioMult, coolingMode) is stable across substeps; fx/fy are the same arrays, zeroed each
  // substep. Its own gate makes the hash's superset of neighbour pairs yield an identical set.
  const forcePair = (i, j) => {
    const pi = particles[i], pj = particles[j]
    const dx = miDx(pj.x - pi.x)
    if (dx > FORCE_CUTOFF || dx < -FORCE_CUTOFF) return
    const dy = miDy(pj.y - pi.y)
    if (dy > FORCE_CUTOFF || dy < -FORCE_CUTOFF) return
    const d2 = dx * dx + dy * dy
    if (d2 < 0.01) return
    const d  = Math.sqrt(d2)
    const nx = dx / d, ny = dy / d
    const spec = PAIR_TABLE[pi.typeId][pj.typeId]

    if (spec) {
      const isSiOSpec  = spec === PAIR_TABLE[0][1]
      const isFreedPair = latticeFreed[i] && latticeFreed[j]
      // Si-O is one-sided (attractive only, d > r0) to avoid spring kicks in the crystal.
      // For freed pairs, lift this in all phases — liquid or solid — so freed Si-O can
      // form a stable well at r0=9px, matching Na-O capture behaviour.
      const effOneSided = spec.oneSided && !(isSiOSpec && isFreedPair)
      const effMult = isSiOSpec ? sioMult : spec.mult
      // Coordination cap (Si ≤ 3 O, O ≤ 2 Si): a freed Si-O pair that isn't already
      // bonded gets no spring/attract if either side is full. Without this ~6 O pack
      // around each Si and the melt goes denser than the crystal.
      const siOSat = isSiOSpec && isFreedPair && !siOPairs.has(i * n + j) &&
        (siOCount[i] >= COORD_TARGET[pi.typeId] || siOCount[j] >= COORD_TARGET[pj.typeId])
      if (!siOSat && d < spec.r0 * effMult && (!effOneSided || d > spec.r0) && (!spec.repOnly || d < spec.r0)) {
        // Freed-freed: skip the attractive part for non-Si-O pairs while hot so dissolved
        // Na/Ca ions disperse. Gate on coolingMode so ions can re-bond during cooling.
        // Si-O is always exempt — freed Si must be able to re-bond with freed O.
        if (!(isFreedPair && d >= spec.r0 && !isSiOSpec && coolingMode === null)) {
          // Na-Na repulsion fades on cooling (naNaScale) so Na can cluster near the crystal.
          const naNaMul = (spec.repOnly && pi.typeId === 2 && pj.typeId === 2) ? naNaScale : 1
          const f = spec.k * (d - spec.r0) * naNaMul
          fx[i] += f * nx;  fy[i] += f * ny
          fx[j] -= f * nx;  fy[j] -= f * ny
        }
      }
      // Hard short-range floor for freed opposite-charge pairs (Na-O, Ca-O):
      // prevents tight ionic pairs from forming regardless of temperature.
      if (spec.freeRepR0 && latticeFreed[i] && latticeFreed[j] && d < spec.freeRepR0) {
        const f = spec.freeRepK * (d - spec.freeRepR0)  // always repulsive here
        fx[i] += f * nx;  fy[i] += f * ny
        fx[j] -= f * nx;  fy[j] -= f * ny
      }
      // Long-range attract for freed Si-O — runs always, not gated on coolingMode.
      // This is the only mechanism that brings freed Si toward freed O in the hot
      // liquid; the spring only fires once they're already within ~9.6px.
      // Saturated pair: plain repulsion inside r0 so extra O can't pack in around a full Si.
      if (siOSat && d < spec.r0) {
        const f = spec.k * (d - spec.r0)   // negative → push apart
        fx[i] += f * nx;  fy[i] += f * ny
        fx[j] -= f * nx;  fy[j] -= f * ny
      }
      if (isSiOSpec && isFreedPair && !siOSat && _freeAttractSiOMult > 0 && d > spec.r0 * effMult && d < ATTRACT_RANGE) {
        const f = _freeAttractSiOMult * 0.004 * spec.r0 / d
        fx[i] += f * nx;  fy[i] += f * ny
        fx[j] -= f * nx;  fy[j] -= f * ny
      }
    } else {
      const repM = REP_MULT
      const cutoff = (pi.r + pj.r) * repM
      if (d < cutoff) {
        const f = -REP_K * (cutoff - d)
        fx[i] += f * nx;  fy[i] += f * ny
        fx[j] -= f * nx;  fy[j] -= f * ny
      }
    }
  }

  // Hard-sphere collision resolution for one pair (body of the old O(n²) collision loop,
  // verbatim). Position-mutating Gauss-Seidel, like the sand solver — routing it through the
  // hash changes the sweep ORDER (so it diverges from the brute path the same way the sand
  // solver's own order affects it), but each pair is resolved identically for a given state.
  // Gate COLLIDE_CUTOFF (10) ≤ cell size (20), so the ±1 scan is a safe superset.
  const collidePair = (i, j) => {
    const pi = particles[i], pj = particles[j]
    const dx = miDx(pj.x - pi.x)
    if (dx > COLLIDE_CUTOFF || dx < -COLLIDE_CUTOFF) return
    const dy   = miDy(pj.y - pi.y)
    const minD = pi.r + pj.r
    const d2   = dx * dx + dy * dy
    if (d2 >= minD * minD || d2 < 1e-6) return
    const d    = Math.sqrt(d2)
    const nx   = dx / d, ny = dy / d
    const half = (minD - d) * 0.5
    pi.x -= nx * half;  pi.y -= ny * half
    pj.x += nx * half;  pj.y += ny * half
    const dvn = (pi.vx - pj.vx) * nx + (pi.vy - pj.vy) * ny
    if (dvn > 0) {
      pi.vx -= dvn * nx;  pi.vy -= dvn * ny
      pj.vx += dvn * nx;  pj.vy += dvn * ny
    }
  }

  // Freed-ion exclusion for one pair (body of the old O(n²) freed-excl loop, verbatim).
  // Only freed-freed pairs act; gate FORCE_CUTOFF (20) == cell size. Also position-mutating.
  const FREE_EXCL = 2.0   // exclusion = 2× contact radius (~10-11 px for Na+O)
  const freedExclPair = (i, j) => {
    if (!latticeFreed[i] || !latticeFreed[j]) return
    const pi = particles[i], pj = particles[j]
    const dx = miDx(pj.x - pi.x)
    if (dx > FORCE_CUTOFF || dx < -FORCE_CUTOFF) return
    const dy   = miDy(pj.y - pi.y)
    const isSiOPair = pi.typeId + pj.typeId === 1  // Si(0)+O(1) uniquely sums to 1
    let minD = (pi.r + pj.r) * (isSiOPair ? _sioExclMult : FREE_EXCL)
    // During cooling, opposite-charge modifier pairs (Na-O, Ca-O) may close to 0.9·r0 so
    // they can actually bond — FREE_EXCL alone puts Ca-O's floor (13.6px) past r0 (12px).
    if (isCooling && !isSiOPair) {
      const xs = PAIR_TABLE[pi.typeId][pj.typeId]
      if (xs && !xs.repOnly) minD = Math.min(minD, xs.r0 * 0.9)
    }
    const d2   = dx * dx + dy * dy
    if (d2 >= minD * minD || d2 < 1e-6) return
    const d    = Math.sqrt(d2)
    const nx   = dx / d, ny = dy / d
    const half = (minD - d) * 0.5
    // Push apart and wrap
    let ax = pi.x - nx * half, ay = pi.y - ny * half
    let bx = pj.x + nx * half, by = pj.y + ny * half
    if (ax <  0) ax += SIM_W; if (ax >= SIM_W) ax -= SIM_W
    if (ay <  0) ay += SIM_H; if (ay >= SIM_H) ay -= SIM_H
    if (bx <  0) bx += SIM_W; if (bx >= SIM_W) bx -= SIM_W
    if (by <  0) by += SIM_H; if (by >= SIM_H) by -= SIM_H
    pi.x = ax; pi.y = ay; pj.x = bx; pj.y = by
    // Elastic velocity correction
    const dvn = (pi.vx - pj.vx) * nx + (pi.vy - pj.vy) * ny
    if (dvn > 0) {
      pi.vx -= dvn * nx;  pi.vy -= dvn * ny
      pj.vx += dvn * nx;  pj.vy += dvn * ny
    }
  }

  for (let sub = 0; sub < SUBSTEPS; sub++) {
    fx.fill(0); fy.fill(0)
    if (motif) applyMotifForces(particles, motif, motifK, PREFERRED['O-Si'].r0, fx, fy)
    if (templKEff > 0 && phys._templTgt) {
      const T = crystTemplate(), tg = phys._templTgt
      for (let i = 0; i < n; i++) {
        const k = tg[i]
        if (k < 0 || !everFreed[i]) continue   // never-melted atoms are already on the lattice (anchored at x0)
        const tid = particles[i].typeId
        const site = tid === 0 ? T.si[k] : tid === 1 ? T.oSite[k] : tid === 2 ? T.ctr[k] : null
        if (!site) continue
        // spring toward the site, capped at a 6 px stretch so far-off atoms drift in, not fly
        let dx = miDx(site[0] - particles[i].x), dy = miDy(site[1] - particles[i].y)
        const d = Math.hypot(dx, dy); if (d > 6) { dx *= 6 / d; dy *= 6 / d }
        fx[i] += templKEff * dx
        fy[i] += templKEff * dy
      }
    }
    if (angleBendK > 0 && siOMap) applyAngleBend(particles, siOMap, angleBendK, fx, fy)

    // ── Na rejection (slow cool) ──────────────────────────────────
    // A growing silica crystal expels the Na modifier, which doesn't fit the hex lattice.
    // Each freed Na is pushed away from nearby ORDERED Si (motif-site Si) so it migrates to
    // grain boundaries while the hex rings form. The push RAMPS DOWN as the melt cools (full
    // near CRYST_LOCK, zero by ~500°C) so that once the Si crystal is built, Na is free to
    // drift back in and grab onto the crystal's edge O atoms — the structure tightens up as it
    // cools instead of Na being held off forever. Live-tunable via window._naRejectK / _naRejectRange.
    if (coolingMode === 'slow' && orderedSi && orderedSi.length) {
      const rejectRamp = Math.max(0, Math.min(1, (totalEnergy - 500) / (CRYST_LOCK - 500)))
      const kR    = (_win._naRejectK ?? 0.08) * rejectRamp
      const range = _win._naRejectRange ?? 26
      if (kR > 0) {
        for (let a = 0; a < n; a++) {
          const pa = particles[a]
          if (pa.typeId !== 2 || !latticeFreed[a]) continue   // freed Na only
          for (let s = 0; s < orderedSi.length; s++) {
            const j = orderedSi[s], pj = particles[j]
            const dx = miDx(pa.x - pj.x)
            if (dx > range || dx < -range) continue
            const dy = miDy(pa.y - pj.y)
            if (dy > range || dy < -range) continue
            const d2 = dx * dx + dy * dy
            if (d2 >= range * range || d2 < 1e-6) continue
            const d  = Math.sqrt(d2), nx = dx / d, ny = dy / d
            const f  = kR * (range - d) / range   // push Na out, equal-opposite on Si
            fx[a] += f * nx;  fy[a] += f * ny
            fx[j] -= f * nx;  fy[j] -= f * ny
          }
        }
      }
    }

    // ── Na → crystal-O attraction (slow cool) ─────────────────────
    // Na⁺ is drawn to the negatively-charged O of the already-formed crystal (charge balance at
    // the non-bridging oxygens). This grows as the melt cools (zero near CRYST_LOCK, full by
    // ~500°C — the inverse of the rejection above), so once the Si hex is built Na migrates in
    // and decorates the crystal's O sites. Longer range than the plain Na-O spring so Na can
    // actually find the crystal. Live-tunable via window._naAttractK / window._naAttractRange.
    if (coolingMode === 'slow' && crystalO && crystalO.length) {
      const attrRamp = Math.max(0, Math.min(1, (CRYST_LOCK - totalEnergy) / (CRYST_LOCK - 500)))
      const kA    = (_win._naAttractK ?? 0.03) * attrRamp
      const rangeA = _win._naAttractRange ?? 32
      if (kA > 0) {
        for (let a = 0; a < n; a++) {
          const pa = particles[a]
          if (pa.typeId !== 2 || !latticeFreed[a]) continue   // freed Na only
          for (let s = 0; s < crystalO.length; s++) {
            const j = crystalO[s], pj = particles[j]
            const dx = miDx(pj.x - pa.x)   // toward the O
            if (dx > rangeA || dx < -rangeA) continue
            const dy = miDy(pj.y - pa.y)
            if (dy > rangeA || dy < -rangeA) continue
            const d2 = dx * dx + dy * dy
            if (d2 >= rangeA * rangeA || d2 < 1e-6) continue
            const d  = Math.sqrt(d2), nx = dx / d, ny = dy / d
            const f  = kA * (rangeA - d) / rangeA   // pull Na toward crystal O
            fx[a] += f * nx;  fy[a] += f * ny
            fx[j] -= f * nx;  fy[j] -= f * ny
          }
        }
      }
    }
    // Severance pull-off: the ion that severed a Si-O bond drags that bond's O out of the
    // network (Na⁺/Ca²⁺ grabbing a non-bridging O). Stops once they're at ion-O bond length.
    if (_sevPullK > 0 && phys.sevPulls?.size) {
      for (const [o, pull] of phys.sevPulls) {
        const po = particles[o], pk = particles[pull.ion]
        const dx = miDx(pk.x - po.x), dy = miDy(pk.y - po.y)
        const d  = Math.hypot(dx, dy)
        const spec = PAIR_TABLE[pk.typeId][1]
        if (!spec || d <= spec.r0 || d > ATTRACT_RANGE) continue
        const f = _sevPullK, nx = dx / d, ny = dy / d
        fx[o] += f * nx;  fy[o] += f * ny
        fx[pull.ion] -= f * nx;  fy[pull.ion] -= f * ny
      }
    }

    // ── Pairwise interaction forces ──────────────────────────────
    // Fast early-reject on single axis before computing full distance.
    // The per-pair body is `forcePair`, driven either by the O(n²) sweep or the spatial
    // hash (both visit each unordered pair once, i < j). The body keeps its own gate, so
    // the hash's superset of neighbour pairs yields an identical result set.
    if (_useMeltHash) eachMeltPair(particles, n, forcePair)
    else for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) forcePair(i, j)

    // ── Intact rigid-bond restoring spring (above XPBD projection cutoff) ────
    // The pair spring only acts inside the capture range (r0·mult ≈ +3–7%), so an intact
    // bond stretched past it had NO restoring force and drifted apart while still "intact".
    // This spring extends the pair spring (same k × _bondStiffMult) out to any stretch, so an
    // intact bond is always pulled back toward r0 and only breaks when a fluctuation beats
    // effThreshold. Inside the capture range the pair spring already supplies 1×k.
    if (phys.rigidBonds) {
      for (const rb of phys.rigidBonds) {
        if (rb.broken || totalEnergy <= rb.projectionCutoff) continue
        const pi = particles[rb.i], pj = particles[rb.j]
        const spec = PAIR_TABLE[pi.typeId][pj.typeId]
        if (!spec) continue
        const cs  = coolScaleOf(rb)
        const r0e = rb.r0 * cs   // "Longer cooled bonds" lengthens the rest length (melted bonds only)
        const dx = miDx(pj.x - pi.x), dy = miDy(pj.y - pi.y)
        const d  = Math.hypot(dx, dy)
        if (d <= r0e || d < 0.01) continue   // stretch only; compression handled by hard-sphere
        const stiff   = _bondStiffMult
        const capture = spec.r0 * cs * (spec === PAIR_TABLE[0][1] ? sioMult : spec.mult)
        const kEff    = d < capture ? spec.k * Math.max(0, stiff - 1) : spec.k * stiff
        const f = kEff * (d - r0e)
        const nx = dx / d, ny = dy / d
        fx[rb.i] += f * nx;  fy[rb.i] += f * ny
        fx[rb.j] -= f * nx;  fy[rb.j] -= f * ny
      }
    }

    // ── Cooling attraction — coordination-driven assembly ───────────────────
    // slow: hex-directed Si-O via idealHexAngle → consistent 120° angles → crystalline.
    // fast: isotropic Si-O → random angles → amorphous.
    // Na/Ca attract throughout — COORD_TARGET[Na]=1 means each Na stops after one O.
    if (bondCount) {
      for (let i = 0; i < n; i++) {
        if (bondCount[i] >= COORD_TARGET[particles[i].typeId]) continue
        const pi = particles[i]
        for (let j = i + 1; j < n; j++) {
          if (bondCount[j] >= COORD_TARGET[particles[j].typeId]) continue
          const pj   = particles[j]
          const spec = PAIR_TABLE[pi.typeId][pj.typeId]
          if (!spec) continue
          // Freed-freed pairs must not attract while hot — they're dissolved ions that
          // should disperse. During cooling, allow attraction so Na/Ca can re-bond.
          // Si-O is always allowed — freed Si network requires freed O capture.
          const isSiO = spec === PAIR_TABLE[0][1]
          if (latticeFreed[i] && latticeFreed[j] && !isSiO && coolingMode === null) continue


          const dx = miDx(pj.x - pi.x)
          if (dx > ATTRACT_RANGE || dx < -ATTRACT_RANGE) continue
          const dy = miDy(pj.y - pi.y)
          if (dy > ATTRACT_RANGE || dy < -ATTRACT_RANGE) continue
          const d2 = dx * dx + dy * dy
          if (d2 >= ATTRACT_RANGE * ATTRACT_RANGE) continue
          const bondCutSq = (spec.r0 * spec.mult) ** 2
          if (d2 <= bondCutSq) continue   // inside bond range: spring already handles it
          const d = Math.sqrt(d2)
          const isFreedSiO = isSiO && latticeFreed[i] && latticeFreed[j]
          const f = attractK * spec.r0 / Math.pow(d, attractFalloff) * (isFreedSiO ? _freeAttractSiOMult : 1)

          if (coolingMode === 'slow' && isSiO) {
            // Hex-directed: aim O at the ideal 120° slot on Si, not at Si's center
            const isSi_i = pi.typeId === 0
            const siIdx  = isSi_i ? i : j
            const oIdx   = isSi_i ? j : i
            const si = particles[siIdx], o = particles[oIdx]
            const θ  = idealHexAngle(
              siBondAngles.get(siIdx) ?? [],
              Math.atan2(o.y - si.y, o.x - si.x)
            )
            const tx = si.x + spec.r0 * Math.cos(θ) - o.x
            const ty = si.y + spec.r0 * Math.sin(θ) - o.y
            const tlen = Math.hypot(tx, ty)
            if (tlen < 0.5) continue
            const tnx = tx / tlen, tny = ty / tlen
            fx[oIdx]  += f * tnx;  fy[oIdx]  += f * tny   // O toward ideal slot
            fx[siIdx] -= f * tnx;  fy[siIdx] -= f * tny   // Si reacts
          } else {
            // Fast cool (all pairs) or slow cool modifier (below 250°C): isotropic
            const nx = dx / d, ny = dy / d
            fx[i] += f * nx;  fy[i] += f * ny
            fx[j] -= f * nx;  fy[j] -= f * ny
          }
        }
      }
    }

    // ── Lattice anchor: tethers each atom to its initial grain position ──
    // Skip SiO2 and Na2O atoms — they have their own soft anchor springs (below).
    // Applying this strong anchor to them below 600°C blocks the thermal jiggle.
    if (anchorStr > 0) {
      for (let i = 0; i < n; i++) {
        if (crystAnchor[i] || naAnchor[i]) continue
        const p = particles[i]
        fx[i] -= anchorStr * miDx(p.x - p.x0)   // wrap-aware: an atom that crosses the box edge
        fy[i] -= anchorStr * miDy(p.y - p.y0)   // must not be yanked back across the whole box
      }
    }

    // ── Crystal network anchor ───────────────────────────────────
    // Si-O bonded atoms are pulled toward their initial lattice site by a spring.
    // This simulates bonds to the crystal structure beyond the grain edge, preventing
    // edge atoms (which have bonds on only one side) from drifting freely outward.
    // Interior atoms are already constrained symmetrically by their three bonds;
    // the extra force is negligible for them.
    // Freed atoms (latticeFreed=1) are excluded so they can drift once all bonds break.
    for (let i = 0; i < n; i++) {
      if (!crystAnchor[i] || latticeFreed[i]) continue
      fx[i] -= _crystAnchorK * miDx(particles[i].x - particles[i].x0)
      fy[i] -= _crystAnchorK * miDy(particles[i].y - particles[i].y0)
    }

    // Na2O anchor: fades from full at 650°C to zero at 1150°C so structure dissolves
    // progressively. Freed atoms (latticeFreed=1) skip the spring so they can roam.
    if (naAnchorFrac > 0) {
      const naK = _naAnchorK * naAnchorFrac
      for (let i = 0; i < n; i++) {
        if (!naAnchor[i] || latticeFreed[i]) continue
        fx[i] -= naK * miDx(particles[i].x - particles[i].x0)
        fy[i] -= naK * miDy(particles[i].y - particles[i].y0)
      }
    }

    // (walls removed — toroidal wrap applied after integration)

    // ── Integrate ───────────────────────────────────────────────
    for (let i = 0; i < n; i++) {
      const p = particles[i]
      p.vx += fx[i];  p.vy += fy[i]
      p.x  += p.vx;   p.y  += p.vy
      // Toroidal wrap
      if (p.x <  0)     p.x += SIM_W
      if (p.x >= SIM_W) p.x -= SIM_W
      if (p.y <  0)     p.y += SIM_H
      if (p.y >= SIM_H) p.y -= SIM_H
    }

    // ── Rigid bond projection (XPBD-style, unconditionally stable) ──
    // Directly corrects bond lengths rather than applying spring forces.
    // Zeroing the relative velocity along the bond axis prevents energy pump.
    // Si-O: XPBD enforced up to 1700 °C (network former, stays rigid longer).
    // Na-O / Ca-O: XPBD enforced up to 650 °C (modifiers release earlier).
    // Distance guard (> 3×r0) prevents rubber-banding original partners that
    // have drifted far apart during melt back together on cooling.
    if (phys.rigidBonds) {
      for (const rb of phys.rigidBonds) {
        if (rb.broken) continue
        if (totalEnergy > rb.projectionCutoff) continue
        const pi = particles[rb.i], pj = particles[rb.j]
        const r0e = rb.r0 * coolScaleOf(rb)   // "Longer cooled bonds" (melted bonds only)
        const dx = miDx(pj.x - pi.x), dy = miDy(pj.y - pi.y)
        const d  = Math.hypot(dx, dy)
        if (d < 0.01 || d > r0e * 3) continue
        const nx   = dx / d,       ny   = dy / d
        const half = (d - r0e) * 0.5
        pi.x += nx * half;  pi.y += ny * half
        pj.x -= nx * half;  pj.y -= ny * half
        const dvn = (pi.vx - pj.vx) * nx + (pi.vy - pj.vy) * ny
        const imp = dvn * 0.5
        pi.vx -= imp * nx;  pi.vy -= imp * ny
        pj.vx += imp * nx;  pj.vy += imp * ny
      }
    }

    // ── Elastic hard-sphere collision resolution ─────────────────
    if (_useMeltHash) eachMeltPair(particles, n, collidePair)
    else for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) collidePair(i, j)

    // ── Freed-ion exclusion zone (XPBD position correction) ──────
    // Force-based springs can be overpowered at high velocities. Position
    // correction is unconditionally stable: freed ions are pushed apart
    // to minD = (r_i + r_j) * FREE_EXCL regardless of velocity or force.
    // Si-O uses _sioExclMult (default 1.4, tunable via dev slider) so that
    // freed Si-O can reach r0=9px and settle there (1.4×5.5=7.7px < r0=9px < capture=9.63px).
    // Values 1.5–1.7 place the floor inside the capture window but above r0, creating a
    // resonance band that inflates KE to ~3.8× target; values ≥1.8 exceed the capture radius.
    if (_useMeltHash) eachMeltPair(particles, n, freedExclPair)
    else for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) freedExclPair(i, j)

    // ── Thermostat or cooling ────────────────────────────────────
    if (coolingFactor < 1.0 - 1e-6) {
      // Cooling mode: apply per-substep damping (nth root of the per-step factor)
      const sf = Math.pow(coolingFactor, 1 / SUBSTEPS)
      for (let i = 0; i < n; i++) { particles[i].vx *= sf; particles[i].vy *= sf }
    } else {
      // Langevin thermostat: per-substep damping + Gaussian kick, applied to all atoms.
      // The damping factor (DAMP per substep) bleeds off velocity from spring-force oscillations,
      // keeping edge atoms (fewer bond constraints) as tightly held as interior ones.
      // Without damping, edge atoms accumulate velocity between thermostat events and oscillate
      // more than interior atoms — visually appearing "looser."
      const DAMP              = 1 - THERMOSTAT_TAU
      const kickSigma         = vTarget * Math.sqrt(THERMOSTAT_TAU)
      // crystAnchor/naAnchor atoms get _crystJiggleMult × larger kicks (default 3.3).
      // Higher values keep edge atoms as tight as interior ones; lower values bring
      // measured KE closer to the thermostat target.
      const kickSigmaCryst    = kickSigma * _crystJiggleMult
      // Freed atoms use their own coupling: v_rms is τ-independent, but the distance an atom
      // travels before its direction is randomised scales ~1/τ.
      const DAMP_F            = 1 - _freedTau
      const kickSigmaF        = vTarget * Math.sqrt(_freedTau)
      for (let i = 0; i < n; i++) {
        const isFreed = latticeFreed[i]
        const rampFrames = phys.reintRampFrames?.[i] ?? 0
        const kickMult = rampFrames > 0
          ? _latticeSpeedMult + (rampFrames / REINT_RAMP_FRAMES) * (freedMultEff - _latticeSpeedMult)
          : (isFreed ? freedMultEff : _latticeSpeedMult)
        const baseSigma = isFreed ? kickSigmaF : (crystAnchor[i] || naAnchor[i]) ? kickSigmaCryst : kickSigma
        const damp      = isFreed ? DAMP_F : DAMP
        const ks = baseSigma * kickMult
        const u1 = Math.random() || 1e-10
        const r  = Math.sqrt(-2 * Math.log(u1)) * ks
        const a  = Math.random() * Math.PI * 2
        particles[i].vx = particles[i].vx * damp + r * Math.cos(a)
        particles[i].vy = particles[i].vy * damp + r * Math.sin(a)
      }
    }
    // Speed cap — clamps all particles (including freed KMT bodies) so no particle
    // accumulates insane velocity from repeated spring forces or wall interactions.
    const maxSpeed = vTarget * 5
    for (let i = 0; i < n; i++) {
      const spd = Math.hypot(particles[i].vx, particles[i].vy)
      if (spd > maxSpeed) {
        const sf = maxSpeed / spd
        particles[i].vx *= sf
        particles[i].vy *= sf
      }
    }
  }

  // ── Bond breaking / reforming (strain-based, with feedback) ─────────────────
  // Effective threshold = rb.breakStrain × (1 + GAIN × fBroken).
  // As bonds break, thresholds rise, slowing further breaking until equilibrium.
  // EMA strain (α=0.1) prevents rare fluctuations from trickling bonds forever.
  // Feedback fraction is computed PER bond population (Si-O vs Na-O/Ca-O). A single global
  // fBroken is diluted by the ~550 always-intact Si-O bonds below the projection cutoff, so a
  // Na-O break barely moves it and the Na-O threshold never rises — bonds creep forever.
  // Per-type fBroken lets each type's threshold respond to its own broken fraction and halt.
  let brokeSiO = 0, totSiO = 0, brokeMod = 0, totMod = 0
  if (phys.rigidBonds) {
    for (const rb of phys.rigidBonds) {
      if (!rb.breakable) continue
      if (rb.isSiO) { totSiO++; if (rb.broken) brokeSiO++ }
      else          { totMod++; if (rb.broken) brokeMod++ }
    }
  }
  const fBrokenSiO = totSiO > 0 ? brokeSiO / totSiO : 0
  const fBrokenMod = totMod > 0 ? brokeMod / totMod : 0
  // Si-O feedback per GRAIN (default; dev-panel checkbox "Per-grain Si-O feedback"). With a
  // global fraction, grains that broke early raise the threshold for everyone, so a grain that
  // lags (the bottom-left one, no Na₂O neighbours) was shielded: 2% broken at 1800 vs 24–56%
  // elsewhere. Per grain, each threshold rises only with its OWN breakage → 24–36% across all
  // grains at 1800, same 30% overall.
  let gBroke = null, gTot = null
  if (_grainFeedback && phys.rigidBonds) {
    const nc = phys._nChunks ??= 1 + particles.reduce((m, p) => Math.max(m, p.chunkIdx ?? 0), 0)
    gBroke = new Float64Array(nc); gTot = new Float64Array(nc)
    for (const rb of phys.rigidBonds) {
      if (!rb.breakable || !rb.isSiO) continue
      const c = particles[rb.i].chunkIdx ?? 0
      gTot[c]++; if (rb.broken) gBroke[c]++
    }
  }
  const fBroken    = (brokeSiO + brokeMod) / Math.max(1, totSiO + totMod)   // HUD only
  const sio2Pct    = phys.sio2Pct ?? 70
  const GAIN       = FEEDBACK_GAIN_SILICA + (FEEDBACK_GAIN_SODA - FEEDBACK_GAIN_SILICA) * Math.max(0, Math.min(1, (100 - sio2Pct) / 30))
  phys.fBroken     = fBroken   // expose for HUD

  let breakKERemoved = 0, breakKEReturned = 0
  let strainSum = 0, thrSum = 0, strainCount = 0, maxAvgStrain = 0
  // Below the freeze temp, a bond that is currently intact can't break — once the melt has cooled
  // this far the network is solid, and letting thermal jitter trip the strain threshold only to
  // reform the same bond next step produces a visible flicker. Freezing the break (reform still
  // runs, so broken bonds can still heal) holds the structure steady. Gated on the target temp
  // (totalEnergy) like every other threshold, so it responds to the slider immediately.
  const bondsFrozen = totalEnergy < (_win._bondFreezeTemp ?? _bondFreezeTemp)
  const coolHold = _coolHoldBonds && isCooling && totalEnergy >= CRYST_LOCK
  if (phys.rigidBonds) {
    for (const rb of phys.rigidBonds) {
      if (!rb.breakable) continue
      const dx = miDx(particles[rb.j].x - particles[rb.i].x)
      const dy = miDy(particles[rb.j].y - particles[rb.i].y)
      const d  = Math.hypot(dx, dy)
      const r0b = rb.r0 * (_coolStrainScaled ? coolScaleOf(rb) : 1)
      const strain = (d - r0b) / r0b
      rb.avgStrain  = _useEmaStrain ? rb.avgStrain * 0.9 + strain * 0.1 : strain
      let fSelf = rb.isSiO ? fBrokenSiO : fBrokenMod
      if (gBroke && rb.isSiO) { const c = particles[rb.i].chunkIdx ?? 0; fSelf = gTot[c] > 0 ? gBroke[c] / gTot[c] : 0 }
      const effThreshold = rb.breakStrain * (1 + GAIN * _feedbackGainMult * fSelf)
      rb.effThreshold = effThreshold
      if (!rb.broken) {
        strainSum += rb.avgStrain; thrSum += effThreshold; strainCount++
        if (rb.avgStrain > maxAvgStrain) maxAvgStrain = rb.avgStrain
      }
      const wasBroken = rb.broken
      if (!rb.broken) {
        if (!bondsFrozen && !bondLock && !coolHold && rb.avgStrain > effThreshold) rb.broken = true
      } else {
        // No net bond formation above the crystallisation lock temperature during cooling —
        // keeps the melt mobile until it is cool enough to crystallise (see CRYST_LOCK).
        const allowReform = (coolingMode === null || totalEnergy < CRYST_LOCK) && !bondLock && !rb.lockOut
        if (allowReform && strain <= _reformStrain && !(rb.severFrames > 0) && !rb.templConflict) rb.broken = false
      }
      if (rb.broken !== wasBroken) {
        const half = (rb.bondDepth ?? 0) / 2
        const nx = d > 1e-6 ? dx / d : 1, ny = d > 1e-6 ? dy / d : 0
        const pi = particles[rb.i], pj = particles[rb.j]
        if (rb.broken) {
          // Bond just broke: drain half-depth from each atom's KE.
          // If an atom can't pay the full half, clamp to zero (thermostat restores over ~2 steps).
          breakKERemoved += _removeKE(pi, half)
          breakKERemoved += _removeKE(pj, half)
        } else {
          // Bond just reformed: inject half-depth outward along bond axis (latent heat release).
          _addKE(pi, half, -nx, -ny)
          _addKE(pj, half,  nx,  ny)
          breakKEReturned += rb.bondDepth ?? 0
        }
      }
    }
  }
  phys.breakKERemoved  = breakKERemoved
  phys.breakKEReturned = breakKEReturned
  phys.maxAvgStrain    = maxAvgStrain
  phys.meanAvgStrain   = strainCount > 0 ? strainSum / strainCount : 0
  phys.meanEffThreshold = strainCount > 0 ? thrSum   / strainCount : 0

  // Count intact bonds per atom.
  const intactCount  = new Int32Array(n)
  const hasSiOBond   = new Uint8Array(n)
  if (phys.rigidBonds) {
    for (const rb of phys.rigidBonds) {
      if (!rb.broken) {
        intactCount[rb.i]++; intactCount[rb.j]++
        if (!rb.breakable) { hasSiOBond[rb.i] = 1; hasSiOBond[rb.j] = 1 }
      }
    }
  }
  phys.intactCount = intactCount  // used by next step's thermostat for freed-atom speed boost

  // Auto-free: any atom that just lost all bonds becomes a KMT body immediately.
  // Without this, the crystal anchor spring still pulls it toward x0 for one more step
  // (because the substep loop reads latticeFreed from last step), causing a visible snap.
  // Gate on rigidBonds existing: before buildRigidBondMap all intactCounts are 0 and
  // every atom would be freed spuriously, permanently disabling the crystal anchor spring.
  if (phys.latticeFreed && phys.rigidBonds && !bondLock) {
    const origCount = phys.originalBondCount
    for (let i = 0; i < n; i++) {
      if (phys.latticeFreed[i]) continue
      // Below melt temp, skip crystAnchor atoms — edge atoms can have intactCount=0
      // without their bonds having broken (they just never formed rigid bonds).
      if (crystAnchor[i] && totalEnergy < 1300) continue
      // Na2O atoms use _naLiberateFrac; SiO2 atoms use _liberateFrac.
      const orig = origCount ? origCount[i] : 0
      const frac = naAnchor[i] ? _naLiberateFrac : _liberateFrac
      const threshold = Math.floor(orig * (1 - frac))
      if (intactCount[i] <= threshold) { phys.latticeFreed[i] = 1; _libStats.strainFires++ }
    }
  }

  // Re-integration: freed atoms that hold ≥N bonds for ≥M consecutive frames are
  // cleared from latticeFreed, their anchor rebased, and their thermostat speed
  // ramped down from _freedSpeedMult to _latticeSpeedMult over REINT_RAMP_FRAMES.
  // Runs during cooling, and at any hold below the Si-O melt cutoff. Without the latter, a hold
  // ratchets freed-atom count upward forever: every transient full-break frees an atom permanently
  // (latticeFreed is sticky) with no path back. The ≥N-bonds-for-M-frames test self-regulates —
  // genuinely molten atoms never hold N bonds that long, so they stay freed above the cutoff.
  // Re-integration (locking atoms into the solid) is gated to the crystallisation window: during
  // cooling it only fires below CRYST_LOCK, so atoms stay mobile above it and don't freeze the
  // scrambled melt layout at high T (the bug that made slow look like fast).
  const reintGate = coolingMode === 'slow' && _crystTemplate ? Math.min(CRYST_LOCK, _templReint)
                  : coolingMode !== null ? CRYST_LOCK : sioProjCutoff(phys.sio2Pct ?? 70)
  const reintActive = totalEnergy < reintGate && !bondLock
  if (phys.latticeFreed && phys.rigidBonds && phys.stableBondFrames && reintActive) {
    const sbf = phys.stableBondFrames
    const rrf = phys.reintRampFrames
    for (let i = 0; i < n; i++) {
      if (rrf[i] > 0) rrf[i]--
      if (!phys.latticeFreed[i]) continue
      // Live bonds (rigid or dynamic) — rigid bonds only reform with original partners,
      // which are long gone after a melt, so intactCount alone never re-integrates anyone.
      // Slow cool demands FULL coordination before an atom locks (Si needs its 3rd O, not
      // just 2), so rings actually close into hexagons instead of freezing under-coordinated.
      // Other modes keep _reintBondN. Live-tunable via window._slowReintBondN.
      const reintN = coolingMode === 'slow' ? (_win._slowReintBondN ?? 3) : _reintBondN
      const need = Math.min(reintN, COORD_TARGET[particles[i].typeId])
      if (liveCount[i] >= need) {
        sbf[i]++
        if (sbf[i] >= _reintFrameM) {
          phys.latticeFreed[i] = 0
          sbf[i] = 0
          rrf[i] = REINT_RAMP_FRAMES
          const p = particles[i]
          p.x0 = p.x; p.y0 = p.y
          // Slow + template: anchor to the assigned lattice site, so the anchor reinforces the
          // crystal instead of freezing wherever the atom happened to be.
          const tk = (coolingMode === 'slow' && _crystTemplate && phys._templTgt) ? phys._templTgt[i] : -1
          if (tk >= 0) {
            const TC = crystTemplate(), tid = p.typeId, site = tid === 0 ? TC.si[tk] : tid === 1 ? TC.oSite[tk] : tid === 2 ? TC.ctr[tk] : null
            if (site) { p.x0 = p.x + miDx(site[0] - p.x); p.y0 = p.y + miDy(site[1] - p.y) }   // nearest periodic image (anchor spring isn't wrap-aware)
          }
          promoteBonds(phys, i)
        }
      } else {
        sbf[i] = 0
      }
    }
  }

  // Temperature is now derived from actual KE so latent heat transactions appear directly.
  // breakKERemoved/Returned track per-step latent heat for diagnostics.
  phys.bondBreakPE = breakKERemoved - breakKEReturned   // net KE drained this step
  let keSum2 = 0, keCount2 = 0
  for (let i = 0; i < n; i++) {
    if (intactCount[i] > 0) {
      keSum2 += particles[i].vx * particles[i].vx + particles[i].vy * particles[i].vy; keCount2++
    }
  }
  phys.latticeTemp = Math.max(-273, keCount2 > 0
    ? (keSum2 * 0.5 / keCount2) / ENERGY_UNIT - 273
    : ePerParticle / ENERGY_UNIT - 273)

  // ── SiO2 lattice liberation by contact ───────────────────────────────────
  // Liberators: freed Na2O atoms, or latticeFreed SiO2 atoms that have drifted > FREED_DRIFT_MIN.
  // When j is liberated we also free its immediate Si-O rigid-bond partners so the whole
  // bonded cluster can move — without this j stays trapped by its still-anchored neighbors.
  // A small outward velocity kick starts the motion.
  const FREED_DRIFT_MIN = 4   // px drift before a freed SiO2 atom can liberate others
  const LIBERATE_KICK   = 0.12  // px/substep kick given to a newly freed atom
  for (let i = 0; i < n; i++) {
    const pi = particles[i]
    const isFreedNa2O = naAnchor[i] && intactCount[i] === 0
    const isFreedSiO2 = crystAnchor[i] && latticeFreed[i] &&
      Math.hypot(miDx(pi.x - pi.x0), miDy(pi.y - pi.y0)) > FREED_DRIFT_MIN
    if (bondLock || (!isFreedNa2O && !isFreedSiO2)) continue
    // Measure liberator's distance to its nearest own-bond partner (for Na2O: its O bond).
    let dLiberatorBond = -1
    if (isFreedNa2O && phys.rigidBonds) {
      let nearest = Infinity
      for (const rb of phys.rigidBonds) {
        const partner = rb.i === i ? rb.j : rb.j === i ? rb.i : -1
        if (partner < 0) continue
        const pp = particles[partner]
        const bd = Math.hypot(miDx(pp.x - pi.x), miDy(pp.y - pi.y))
        if (bd < nearest) nearest = bd
      }
      dLiberatorBond = nearest === Infinity ? -1 : +nearest.toFixed(2)
    }
    for (let j = 0; j < n; j++) {
      if (j === i || !crystAnchor[j] || latticeFreed[j]) continue
      const pj = particles[j]
      const dx = miDx(pj.x - pi.x), dy = miDy(pj.y - pi.y)
      const d2 = dx * dx + dy * dy
      if (d2 < (pi.r + pj.r + 1) ** 2) {
        _libStats.contactFires++
        if (_libStats.contactSeps.length < 200) {
          _libStats.contactSeps.push({
            liberatorType: isFreedNa2O ? 'Na2O' : 'SiO2',
            dToJ: +Math.sqrt(d2).toFixed(2),
            dLiberatorBond,
          })
        }
        latticeFreed[j] = 1
        // Kick j away from i
        const d = Math.sqrt(d2) || 1
        pj.vx += (dx / d) * LIBERATE_KICK
        pj.vy += (dy / d) * LIBERATE_KICK
        // Free j's immediate Si-O bond partners so the cluster drifts together.
        // Without this, j stays trapped by still-anchored neighbors via XPBD.
        if (phys.rigidBonds) {
          for (const rb of phys.rigidBonds) {
            if (rb.broken || rb.breakable) continue   // Si-O only
            const partner = rb.i === j ? rb.j : rb.j === j ? rb.i : -1
            if (partner >= 0 && crystAnchor[partner] && !latticeFreed[partner]) {
              latticeFreed[partner] = 1
              particles[partner].vx += (dx / d) * LIBERATE_KICK * 0.5
              particles[partner].vy += (dy / d) * LIBERATE_KICK * 0.5
            }
          }
        }
      }
    }
  }

  // ── Si-O bond severance by modifier ion contact ──────────────────────────
  // A freed Na⁺ or Ca²⁺ within _sevTriggerDist px of either endpoint of an intact Si-O bond severs it.
  let sevFiresThisStep = 0
  if (phys.rigidBonds && !bondLock) {
    for (const rb of phys.rigidBonds) {
      if (!rb.isSiO || rb.broken) continue
      const pi = particles[rb.i], pj = particles[rb.j]
      for (let k = 0; k < n; k++) {
        const pk = particles[k]
        if (pk.typeId !== 2 && pk.typeId !== 3) continue  // Na, Ca only
        if (intactCount[k] > 0) continue                  // must be a freed ion
        // Each freed modifier ion depolymerises only up to its coordination capacity (Na→1 O,
        // Ca→2). Once it holds that many O (liveCount), it's saturated and severs no more —
        // otherwise a few lingering ions eat an entire grain, creeping forever at a hold.
        if (liveCount[k] >= COORD_TARGET[pk.typeId]) continue
        if (Math.hypot(pk.x - pi.x, pk.y - pi.y) < _sevTriggerDist ||
            Math.hypot(pk.x - pj.x, pk.y - pj.y) < _sevTriggerDist) {
          rb.broken = true
          rb.severFrames = _sevCooldown
          rb.severIon = k
          const o = pi.typeId === 1 ? rb.i : rb.j
          if (!phys.sevPulls) phys.sevPulls = new Map()
          if (!phys.sevPulls.has(o)) phys.sevPulls.set(o, { ion: k, frames: _sevCooldown })
          sevFiresThisStep++
          break
        }
      }
    }
    // Cooldown: a severed bond can't reform while its ion is still within trigger distance;
    // once the ion leaves, it counts down _sevCooldown steps before reform is allowed.
    for (const rb of phys.rigidBonds) {
      if (!(rb.severFrames > 0)) continue
      const pk = particles[rb.severIon]
      const near = Math.hypot(miDx(pk.x - particles[rb.i].x), miDy(pk.y - particles[rb.i].y)) < _sevTriggerDist ||
                   Math.hypot(miDx(pk.x - particles[rb.j].x), miDy(pk.y - particles[rb.j].y)) < _sevTriggerDist
      if (near) rb.severFrames = _sevCooldown
      else rb.severFrames--
    }
  }
  if (phys.sevPulls) {
    for (const [o, pull] of phys.sevPulls) if (--pull.frames <= 0) phys.sevPulls.delete(o)
  }
  phys._sevFireEma = (phys._sevFireEma ?? 0) * 0.95 + sevFiresThisStep * 0.05
  phys.sevFireRate = phys._sevFireEma * 60  // fires/sec assuming ~60 steps/sec

  // ── Displacement clamp ────────────────────────────────────────────────────
  // Si-O bonded atoms: tight 5px unless freed from lattice by contact, then LOOSE_WANDER.
  // Other bonded atoms (Na-O, Ca-O): loose clamp that grows with temperature so
  //   KE can accumulate into the bond-breaking range (3px → 12px at E:=1200).
  // Freed atoms (intactCount=0): no clamp — roam freely under anchor + walls.
  const LOOSE_WANDER = 3 + Math.max(0, totalEnergy) * 9 / 1200
  for (let i = 0; i < n; i++) {
    if (intactCount[i] === 0) continue
    if (latticeFreed[i]) continue   // freed SiO2: no positional clamp, rigid bonds constrain it
    const limit = hasSiOBond[i] ? 5 : LOOSE_WANDER
    const p = particles[i]
    const dx = miDx(p.x - p.x0), dy = miDy(p.y - p.y0)
    const d2 = dx * dx + dy * dy
    if (d2 > limit * limit) {
      const d  = Math.sqrt(d2)
      const nx = dx / d, ny = dy / d
      let wx = p.x0 + nx * limit, wy = p.y0 + ny * limit
      if (wx <  0)     wx += SIM_W
      if (wx >= SIM_W) wx -= SIM_W
      if (wy <  0)     wy += SIM_H
      if (wy >= SIM_H) wy -= SIM_H
      p.x = wx; p.y = wy
      const vout = p.vx * nx + p.vy * ny
      if (vout > 0) { p.vx -= vout * nx; p.vy -= vout * ny }
    }
  }

  // ── Bond detection for rendering ─────────────────────────────────────────
  // Bond lock: draw exactly the locked set — no per-frame detection, so nothing flashes.
  if (bondLock && phys.lockedBonds) {
    phys.bonds = phys.lockedBonds.map(({ i, j }) => {
      const d = Math.hypot(miDx(particles[j].x - particles[i].x), miDy(particles[j].y - particles[i].y))
      const spec = PAIR_TABLE[particles[i].typeId][particles[j].typeId]
      return { i, j, strain: spec ? (d - spec.r0) / spec.r0 : 0, currentBreakStrain: 0.25, broken: false }
    })
  } else {
  // All rigid bonds render until atoms separate past the alpha-fade range (40 px).
  // Broken bonds stay in the list so atoms visibly stretch pink then fade — not snap off.
  // All rigid pairs are excluded from the dynamic scan to prevent double-counting.
  const bonds = []
  const rigidPairSet = new Set()
  if (phys.rigidBonds) {
    for (const rb of phys.rigidBonds) {
      rigidPairSet.add(rb.i * n + rb.j)
      const pi = particles[rb.i], pj = particles[rb.j]
      const d  = Math.hypot(miDx(pj.x - pi.x), miDy(pj.y - pi.y))
      if (d >= 40) continue
      bonds.push({ i: rb.i, j: rb.j, strain: (d - rb.r0) / rb.r0, currentBreakStrain: rb.breakStrain, broken: rb.broken, avgStrain: rb.avgStrain, effThreshold: rb.effThreshold })
    }
  }
  // Dynamic soft bonds: opposite-charge pairs not already in rigidBonds.
  // Si-O candidates are accepted nearest-first under the coordination cap (Si ≤ 3, O ≤ 2,
  // counting intact rigid Si-O first) so the bond list never shows over-coordination.
  const sioCoord = new Int32Array(n)
  for (const b of bonds) {
    if (!b.broken && particles[b.i].typeId + particles[b.j].typeId === 1) { sioCoord[b.i]++; sioCoord[b.j]++ }
  }
  const sioCands = []
  // One candidate pair for the dynamic-bond scan (body of the old O(n²) loop, verbatim).
  // Gate is spec.r0·renderMult ≤ 15.6px (Na-O) < cell size 20, so the hash is a safe superset.
  // The result set is visitation-order-independent: Si-O candidates are sorted by distance
  // and accepted nearest-first below, and non-Si-O bonds are a set regardless of push order.
  // Hysteresis: pairs drawn last step keep their bond out to _bondHyst × the capture distance.
  const prevDyn = phys._prevDyn ?? new Set(), nextDyn = new Set()
  const bondScanPair = (i, j) => {
    if (rigidPairSet.has(i * n + j)) return
    const pi = particles[i], pj = particles[j]
    const spec = PAIR_TABLE[pi.typeId][pj.typeId]
    if (!spec || spec.repOnly) return
    const isSiO      = spec === PAIR_TABLE[0][1]
    const effMult    = isSiO ? sioMult : spec.mult
    const renderMult = spec.viewMult ?? effMult
    const had   = prevDyn.has(i * n + j)
    const reach = spec.r0 * renderMult * (had ? _bondHyst : 1)
    const dx = miDx(pj.x - pi.x)
    if (dx > reach || dx < -reach) return
    const d = Math.hypot(dx, miDy(pj.y - pi.y))
    if (d > reach) return
    const b = { i, j, strain: (d - spec.r0) / spec.r0, currentBreakStrain: 0.25, broken: false }
    if (isSiO) { b.d = had ? d / _bondHyst : d; sioCands.push(b) }   // incumbents win ties for the coordination cap
    else { bonds.push(b); nextDyn.add(i * n + j) }
  }
  if (_useMeltHash) eachMeltPair(particles, n, bondScanPair)
  else for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) bondScanPair(i, j)
  sioCands.sort((a, b) => a.d - b.d)
  for (const b of sioCands) {
    if (sioCoord[b.i] >= COORD_TARGET[particles[b.i].typeId]) continue
    if (sioCoord[b.j] >= COORD_TARGET[particles[b.j].typeId]) continue
    sioCoord[b.i]++; sioCoord[b.j]++
    delete b.d
    bonds.push(b)
    nextDyn.add(b.i * n + b.j)
  }
  phys._prevDyn = nextDyn
  phys.bonds = bonds
  }

  // ── Debug snapshot (read via window.meltDebug()) ──────────────────────────
  if (!phys.dbg) phys.dbg = {}
  const dbg = phys.dbg
  const { ke: bKE, n: bN } = computeBondedKE(phys)
  dbg.totalEnergy   = Math.round(totalEnergy)
  dbg.derivedTempC  = Math.round(bKE / (bN * ENERGY_UNIT) - 273)
  dbg.hasBeenMelted = phys.hasBeenMelted
  dbg.anchorStr     = phys.hasBeenMelted ? 0
    : +(ANCHOR_K * Math.max(0, 1 - totalEnergy / ANCHOR_FADE_TEMP)).toFixed(3)
  dbg.wanderLimit   = +(3 + Math.max(0, totalEnergy) * 9 / 1200).toFixed(1)
  dbg.freeAtoms     = Array.from(intactCount).filter(c => c === 0).length
  if (phys.rigidBonds) {
    const bstats = {}
    for (const rb of phys.rigidBonds) {
      const pi = particles[rb.i], pj = particles[rb.j]
      const key = `${pi.type}-${pj.type}`
      if (!bstats[key]) bstats[key] = { total: 0, broken: 0 }
      bstats[key].total++
      if (rb.broken) bstats[key].broken++
    }
    dbg.bonds = bstats
  }
}

// ── Candidate-state snapshots (melt tab) ──────────────────────────────────────
// Capture/restore the melt physics so precomputed crystalline / amorphous / partially-melted
// states can be loaded instantly for cross-tab catch-up. Static per-atom fields (type, r,
// chunk) are left in place; only the dynamic physics is written. Transient per-step data
// (phys.bonds, intactCount) rebuilds on the next step.
export function snapshotMelt(phys) {
  const P = phys.particles
  return {
    n: phys.n,
    pos: P.map(p => [p.x, p.y, p.vx, p.vy, p.x0, p.y0, p.px, p.py]),
    latticeFreed:      Array.from(phys.latticeFreed ?? []),
    stableBondFrames:  Array.from(phys.stableBondFrames ?? []),
    reintRampFrames:   Array.from(phys.reintRampFrames ?? []),
    originalBondCount: Array.from(phys.originalBondCount ?? []),
    rigidBonds: (phys.rigidBonds ?? []).map(b => ({ ...b })),
    hasBeenMelted: phys.hasBeenMelted, sioMult: phys.sioMult,
  }
}
// Restore a snapshot into an existing phys of the SAME composition (static fields already match).
export function restoreMelt(phys, snap) {
  const P = phys.particles
  for (let i = 0; i < P.length && i < snap.pos.length; i++) {
    const a = snap.pos[i], p = P[i]
    p.x = a[0]; p.y = a[1]; p.vx = a[2]; p.vy = a[3]; p.x0 = a[4]; p.y0 = a[5]; p.px = a[6]; p.py = a[7]
  }
  phys.latticeFreed      = Uint8Array.from(snap.latticeFreed)
  phys.stableBondFrames  = Int16Array.from(snap.stableBondFrames)
  phys.reintRampFrames   = Int16Array.from(snap.reintRampFrames)
  phys.originalBondCount = Uint8Array.from(snap.originalBondCount)
  phys.rigidBonds = snap.rigidBonds.map(b => ({ ...b }))
  phys.rigidKeys  = new Set(phys.rigidBonds.map(b => b.i * phys.n + b.j))
  phys.hasBeenMelted = snap.hasBeenMelted
  phys.sioMult = snap.sioMult
  phys.bonds = []   // rebuilt on the next step
}
