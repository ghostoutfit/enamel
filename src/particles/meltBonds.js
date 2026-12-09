// meltBonds.js — Particles physics: the rigid-bond list (phys.rigidBonds) and the cooled-solid lock.
//
//   · buildRigidBondMap — snapshot the starting solid's bonds (called once after initPhysics)
//   · promoteBonds      — turn an atom's live bonds into rigid ones when it re-joins the lattice
//   · lockCooledBonds   — at the bond-lock temperature on a cool, freeze the bond network
//   · rebuildBonds      — recompute phys.bonds (the drawn bonds) from positions alone

import { PAIR_TABLE, SIO_COLD_MULT, miDx, miDy, sioProjCutoff } from './meltConfig.js'
import { _breakStrain, _breakStrainSpread, _crystTemplate, _naBreakStrain } from './meltKnobs.js'
import { crystTemplate } from './meltCrystal.js'

// ── Rigid bond map ───────────────────────────────────────────────────────────
// Snapshot the bond structure after init-time settling.  Each recorded bond
// is applied every substep with NO distance cutoff — atoms are always pulled
// back toward their initial bonded partners regardless of how far they drift.
// The spring is bilateral (attractive AND repulsive), so atoms can't pass
// through r0 and get stuck in the dead zone.
// Call this once after initPhysics + warm-up steps, before the first render.
// To break a bond later: remove it from phys.rigidBonds.
export function buildRigidBondMap(phys) {
  const ps      = phys.particles
  const n       = phys.n
  const sioMult = phys.sioMult ?? SIO_COLD_MULT
  const sioCut  = sioProjCutoff(phys.sio2Pct ?? 70)
  const bonds   = []

  for (let i = 0; i < n; i++) {
    const pi   = ps[i]
    for (let j = i + 1; j < n; j++) {
      const pj   = ps[j]
      const spec = PAIR_TABLE[pi.typeId][pj.typeId]
      if (!spec) continue
      const effMult = (spec === PAIR_TABLE[0][1]) ? sioMult : spec.mult
      const dx = pj.x - pi.x, dy = pj.y - pi.y
      const d  = Math.hypot(dx, dy)
      if (!spec.repOnly && d < spec.r0 * effMult && (!spec.oneSided || d >= spec.r0 * 0.9)) {
        const isSiO  = spec === PAIR_TABLE[0][1]
        const factor = 1 + (Math.random() * 2 - 1) * _breakStrainSpread
        bonds.push({
          i, j, r0: d,
          broken: false,
          breakable: true,
          isSiO,
          specMult: isSiO ? null : spec.mult,
          bondDepth: 0.5 * spec.k * (d * (spec.mult - 1)) ** 2,
          breakStrain:      (isSiO ? _breakStrain : _naBreakStrain) * factor,
          projectionCutoff: isSiO ? sioCut : 650 + 480 * Math.random(),  // Na-O/Ca-O uniform over the 650-1130 melt window → broken% ramps linearly with T; Si-O exact
          avgStrain:        0,
        })
      }
    }
  }
  phys.rigidBonds = bonds
  // Count original bond count per atom for the majority-bond liberation threshold.
  const origCount = new Uint8Array(phys.n)
  for (const rb of bonds) { origCount[rb.i]++; origCount[rb.j]++ }
  phys.originalBondCount = origCount
  // Reset latticeFreed: settling steps before this call ran with no rigidBonds, causing
  // all atoms to be spuriously freed (intactCount was 0 for everyone). Clear that now.
  phys.latticeFreed      = new Uint8Array(phys.n)
  phys.stableBondFrames  = new Int16Array(phys.n)
  phys.reintRampFrames   = new Int16Array(phys.n)
}

// Promote atom i's live dynamic bonds to rigid bonds (on re-integration during cooling)
// so XPBD projection + strain breaking hold the new solid. r0 = spec.r0 (not current d).
export function promoteBonds(phys, i) {
  const { particles, n } = phys
  const sioCut = sioProjCutoff(phys.sio2Pct ?? 70)
  if (!phys.rigidKeys) phys.rigidKeys = new Set(phys.rigidBonds.map(rb => rb.i * n + rb.j))
  for (const b of (phys.bonds ?? [])) {
    if (b.broken || (b.i !== i && b.j !== i)) continue
    const a = Math.min(b.i, b.j), c = Math.max(b.i, b.j)
    if (phys.rigidKeys.has(a * n + c)) continue
    const spec = PAIR_TABLE[particles[a].typeId][particles[c].typeId]
    if (!spec || spec.repOnly) continue
    const isSiO  = spec === PAIR_TABLE[0][1]
    const factor = 1 + (Math.random() * 2 - 1) * _breakStrainSpread
    phys.rigidBonds.push({
      i: a, j: c, r0: spec.r0,
      broken: false,
      breakable: true,
      isSiO,
      specMult: isSiO ? null : spec.mult,
      bondDepth: 0.5 * spec.k * (spec.r0 * (spec.mult - 1)) ** 2,
      breakStrain:      (isSiO ? _breakStrain : _naBreakStrain) * factor,
      projectionCutoff: isSiO ? sioCut : 650 + 480 * Math.random(),  // Na-O/Ca-O uniform over the 650-1130 melt window → broken% ramps linearly with T; Si-O exact
      avgStrain:        0,
      promoted:         true,
    })
    phys.rigidKeys.add(a * n + c)
  }
}

// Build the cooled-solid bond lock (see _bondLockTemp). Called once, when a cool crosses the lock
// temperature. Locked set = every intact rigid bond + every currently-drawn dynamic bond, except
// melted Na's: each melted Na instead bonds to its 2–3 nearest O within 17 px, preferring
// non-bridging O (one Si) — where Na sits in a silicate — with each O taking at most 2 Na. New
// bonds become rigid at their MEASURED length (no snap). Every atom re-joins the lattice anchored
// where it is (or at its crystal-template site), so the cold-motion render ramp calms it too.
export function lockCooledBonds(phys, coolingMode) {
  const P = phys.particles, n = P.length, ef = phys.everFreed ?? new Uint8Array(n)
  const key = (a, b) => Math.min(a, b) * n + Math.max(a, b)
  const meltedNa = i => P[i].typeId === 2 && ef[i]
  const locked = new Map()   // key → {i, j}
  for (const b of phys.bonds ?? []) {
    if (b.broken) continue
    if (meltedNa(b.i) || meltedNa(b.j)) continue
    locked.set(key(b.i, b.j), { i: Math.min(b.i, b.j), j: Math.max(b.i, b.j) })
  }
  // Na → 2–3 O
  const siOf = new Int32Array(n), naOf = new Int32Array(n)
  for (const { i, j } of locked.values()) if (P[i].typeId + P[j].typeId === 1) { siOf[i]++; siOf[j]++ }
  // Pass 1: up to 3 O within 17 px (each O ≤ 2 Na). Pass 2, for Na still under 2 bonds: reach
  // 24 px, O ≤ 3 Na, and those bonds lock slightly SHORT (≤14 px) so the lonely Na eases in.
  const shortR0 = new Map()
  const naBonds = new Int32Array(n)
  const pick = (a, R, oCap, want, shortCap) => {
    const c = []
    for (let o = 0; o < n; o++) {
      if (P[o].typeId !== 1 || naOf[o] >= oCap || locked.has(key(a, o))) continue
      const dx = miDx(P[o].x - P[a].x); if (dx > R || dx < -R) continue
      const d = Math.hypot(dx, miDy(P[o].y - P[a].y)); if (d > R) continue
      c.push([d + (siOf[o] >= 2 ? 3 : 0), o, d])
    }
    c.sort((p, q) => p[0] - q[0])
    for (let k = 0; k < c.length && naBonds[a] < want; k++) {
      const o = c[k][1]; naOf[o]++; naBonds[a]++
      locked.set(key(a, o), { i: Math.min(a, o), j: Math.max(a, o) })
      if (shortCap && c[k][2] > shortCap) shortR0.set(key(a, o), shortCap)
    }
  }
  for (let a = 0; a < n; a++) if (meltedNa(a)) pick(a, 17, 2, 3, 0)
  for (let a = 0; a < n; a++) if (meltedNa(a) && naBonds[a] < 2) pick(a, 24, 3, 2, 14)
  // Rigid-bond list: keep existing rigid bonds that are in the locked set (intact); everything
  // else rigid is broken and blocked. Add rigid bonds for new locked pairs at measured length.
  const have = new Set()
  for (const rb of phys.rigidBonds) {
    const k = key(rb.i, rb.j)
    if (locked.has(k)) { rb.broken = false; have.add(k) }
    else { rb.broken = true }
    rb.lockOut = !locked.has(k)
  }
  for (const [k, { i, j }] of locked) {
    if (have.has(k)) continue
    const spec = PAIR_TABLE[P[i].typeId][P[j].typeId]
    if (!spec || spec.repOnly) { locked.delete(k); continue }
    const d = shortR0.get(k) ?? Math.hypot(miDx(P[j].x - P[i].x), miDy(P[j].y - P[i].y))
    phys.rigidBonds.push({ i, j, r0: d, broken: false, breakable: true, isSiO: spec === PAIR_TABLE[0][1],
      specMult: spec.mult, bondDepth: 0, breakStrain: 1, projectionCutoff: 9999, avgStrain: 0, promoted: true, lockIn: true })
  }
  phys.rigidKeys = new Set(phys.rigidBonds.map(rb => key(rb.i, rb.j)))
  phys.lockedBonds = [...locked.values()]
  // Everyone re-joins the lattice, anchored in place (or at its template site).
  const tg = (coolingMode === 'slow' && _crystTemplate) ? phys._templTgt : null, T = tg ? crystTemplate() : null
  for (let i = 0; i < n; i++) {
    const p = P[i]
    p.x0 = p.x; p.y0 = p.y
    if (tg && T && tg[i] >= 0) { const t = p.typeId, s = t === 0 ? T.si[tg[i]] : t === 1 ? T.oSite[tg[i]] : t === 2 ? T.ctr[tg[i]] : null; if (s && Math.hypot(miDx(s[0] - p.x), miDy(s[1] - p.y)) < 3) { p.x0 = p.x + miDx(s[0] - p.x); p.y0 = p.y + miDy(s[1] - p.y) } }   // nearest periodic image — the anchor spring isn't wrap-aware
    phys.latticeFreed[i] = 0
  }
  phys.bondLock = true
}

// Rebuild phys.bonds from current particle positions — used by replay to
// reconstruct bond display from a stored position snapshot.
export function rebuildBonds(phys) {
  const { particles } = phys
  const n = particles.length
  const sm = phys.sioMult ?? SIO_COLD_MULT
  const bonds = []
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const spec = PAIR_TABLE[particles[i].typeId][particles[j].typeId]
      if (!spec) continue
      const effMult = (spec === PAIR_TABLE[0][1]) ? sm : spec.mult
      const dx = particles[j].x - particles[i].x
      if (Math.abs(dx) > spec.r0 * effMult) continue
      const d = Math.hypot(dx, particles[j].y - particles[i].y)
      if (d > spec.r0 * effMult) continue
      bonds.push({ i, j, spec, strain: (d - spec.r0) / spec.r0, currentBreakStrain: effMult - 1, broken: false })
    }
  }
  phys.bonds = bonds
}
