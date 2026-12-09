// meltDiagnostics.js — Particles physics: energy sums and console diagnostics.
//
//   · computeKE / computeBondedKE / computePE — used by stepPhysics and the readouts
//   · liberation counters (_libStats, getLibStats, resetLibStats) — window.getLibStats()
//   · measureStrain95 / meltStructure — window.measureStrain95() / window.meltStructure()
// No physics effect.

import { PAIR_TABLE, PREFERRED, miDx, miDy } from './meltConfig.js'
import { fitPhi, wrapPi } from './meltCrystal.js'

// Liberation instrumentation — counts fires per path and records separations at fire time.
export const _libStats = {
  contactFires: 0,      // times contact liberation set latticeFreed[j]=1
  strainFires:  0,      // times strain-based loop set latticeFreed[i]=1
  contactSeps:  [],     // [{liberatorType, dToJ, dLiberatorToOwnBond}] at each contact fire (capped 200)
}
export const resetLibStats = () => {
  _libStats.contactFires = 0
  _libStats.strainFires  = 0
  _libStats.contactSeps  = []
}
export const getLibStats   = () => ({ ..._libStats, contactSeps: [..._libStats.contactSeps] })

// ── Energy diagnostics ────────────────────────────────────────────────────────
export function computeKE(phys) {
  const { particles, n } = phys
  let ke = 0
  for (let i = 0; i < n; i++) { ke += particles[i].vx ** 2 + particles[i].vy ** 2 }
  return ke * 0.5
}

// KE of bonded atoms only — excludes freed atoms running at boosted thermal speed,
// giving an accurate lattice temperature for the T: readout.
export function computeBondedKE(phys) {
  const { particles, n, intactCount } = phys
  if (!intactCount) return computeKE(phys)
  let ke = 0, count = 0
  for (let i = 0; i < n; i++) {
    if (intactCount[i] > 0) { ke += particles[i].vx ** 2 + particles[i].vy ** 2; count++ }
  }
  return count > 0 ? { ke: ke * 0.5, n: count } : { ke: 0, n: 1 }
}

// PE from bond springs: ½k(d−r0)² for each bond currently in range.
// Si-O is one-sided (no compression spring), so skip ext < 0 for those.
export function computePE(phys) {
  const { particles, bonds } = phys
  let pe = 0
  for (const b of bonds) {
    const spec = PAIR_TABLE[particles[b.i].typeId][particles[b.j].typeId]
    if (!spec) continue
    const ext = b.strain * spec.r0   // d − r0
    if (spec.oneSided && ext < 0) continue
    pe += 0.5 * spec.k * ext * ext
  }
  return pe
}

// ── Calibration helper ────────────────────────────────────────────────────────
// Call from browser console: measureStrain95()
// Hold sim at a target temperature, let it settle, then call to read the
// 95th-percentile strain across intact rigid bonds — use as BASE for that preset.
export function measureStrain95(phys) {
  if (!phys?.rigidBonds || !phys?.particles) { console.warn('no phys'); return }
  const ps = phys.particles
  const strains = []
  for (const rb of phys.rigidBonds) {
    if (!rb.breakable || rb.broken) continue
    const d = Math.hypot(miDx(ps[rb.j].x - ps[rb.i].x), miDy(ps[rb.j].y - ps[rb.i].y))
    strains.push(Math.abs((d - rb.r0) / rb.r0))
  }
  if (!strains.length) { console.warn('no intact bonds'); return }
  strains.sort((a, b) => a - b)
  const idx50 = Math.floor(strains.length * 0.50)
  const idx95 = Math.floor(strains.length * 0.95)
  console.table({
    'intact bonds': { value: strains.length },
    'p50 strain':   { value: strains[idx50].toFixed(5) },
    'p95 strain':   { value: strains[idx95].toFixed(5) },
    'fBroken':      { value: (phys.fBroken ?? 0).toFixed(3) },
  })
  return { p50: strains[idx50], p95: strains[idx95] }
}

// ── Structure diagnostic ──────────────────────────────────────────────────────
// Call from browser console: meltStructure()
// Run at startup (crystal reference) and in the melt; a melt denser than the crystal
// shows up as higher Si coord / more close Si-Si pairs / higher local density.
export function meltStructure(phys) {
  if (!phys?.particles || !phys?.bonds) { console.warn('no phys'); return }
  const ps = phys.particles, n = ps.length
  const siSiR0 = PAIR_TABLE[0][0].r0
  const coord = new Int32Array(n)
  for (const b of phys.bonds) {
    if (b.broken) continue
    if (ps[b.i].typeId + ps[b.j].typeId === 1) { coord[b.i]++; coord[b.j]++ }
  }
  const si = [], o = []
  for (let i = 0; i < n; i++) {
    if (ps[i].typeId === 0) si.push(i)
    else if (ps[i].typeId === 1 && ps[i].cellType === 'SiO2') o.push(i)
  }
  if (!si.length) { console.warn('no Si'); return }
  const mean = arr => arr.reduce((s, i) => s + coord[i], 0) / (arr.length || 1)
  let close = 0, pairs = 0, nbrSum = 0, nnSum = 0
  for (const a of si) {
    let nn = Infinity
    for (let j = 0; j < n; j++) {
      if (j === a) continue
      const d = Math.hypot(miDx(ps[j].x - ps[a].x), miDy(ps[j].y - ps[a].y))
      if (d < 20) nbrSum++
      if (ps[j].typeId === 0) {
        if (d < nn) nn = d
        if (j > a) { pairs++; if (d < siSiR0) close++ }
      }
    }
    if (nn < Infinity) nnSum += nn
  }
  // Orientational order: |⟨e^{6iφ}⟩| over Si with exactly 3 O (φ = best-fit 3-fold angle).
  // ~1 = one shared crystal orientation (all grains start aligned), ~0 = random (amorphous).
  const siONbr = new Map()
  for (const b of phys.bonds) {
    if (b.broken || ps[b.i].typeId + ps[b.j].typeId !== 1) continue
    const [s, o] = ps[b.i].typeId === 0 ? [b.i, b.j] : [b.j, b.i]
    if (!siONbr.has(s)) siONbr.set(s, []); siONbr.get(s).push(o)
  }
  let oc = 0, os = 0, on = 0, angErr = 0
  for (const [s, nb] of siONbr) {
    if (nb.length !== 3) continue
    const ang = nb.map(o => Math.atan2(miDy(ps[o].y - ps[s].y), miDx(ps[o].x - ps[s].x)))
    const phi = fitPhi(ang)
    oc += Math.cos(6 * phi); os += Math.sin(6 * phi); on++
    for (const a of ang) { const e = wrapPi(3 * (a - phi)) / 3; angErr += e * e }
  }
  // Local order: mean cos(6Δφ) between 3-coordinated Si that share an O (domain coherence).
  const phiOf = new Map()
  for (const [s, nb] of siONbr) {
    if (nb.length === 3) phiOf.set(s, fitPhi(nb.map(o => Math.atan2(miDy(ps[o].y - ps[s].y), miDx(ps[o].x - ps[s].x)))))
  }
  const oToSi = new Map()
  for (const [s, nb] of siONbr) for (const o of nb) { if (!oToSi.has(o)) oToSi.set(o, []); oToSi.get(o).push(s) }
  let loc = 0, locN = 0
  for (const ss of oToSi.values()) {
    if (ss.length !== 2 || !phiOf.has(ss[0]) || !phiOf.has(ss[1])) continue
    loc += Math.cos(6 * (phiOf.get(ss[0]) - phiOf.get(ss[1]))); locN++
  }
  const T = phys.dbg?.totalEnergy ?? '—'
  const row = {
    'T target °C':            T,
    'Si count':               si.length,
    'mean Si coord (O)':      +mean(si).toFixed(2),
    'mean O coord (Si)':      +mean(o).toFixed(2),
    '% Si with >3 O':         +(100 * si.filter(i => coord[i] > 3).length / si.length).toFixed(1),
    '% Si with <3 O':         +(100 * si.filter(i => coord[i] < 3).length / si.length).toFixed(1),
    'Si-Si pairs < r0':       close,
    'mean Si-Si nearest px':  +(nnSum / si.length).toFixed(2),
    'atoms within 20px / Si': +(nbrSum / si.length).toFixed(2),
    'hex order ψ6 (0–1)':     on ? +(Math.hypot(oc, os) / on).toFixed(2) : '—',
    'local order (0–1)':      locN ? +(loc / locN).toFixed(2) : '—',
    'O-Si-O rms err °':       on ? +(Math.sqrt(angErr / (3 * on)) * 180 / Math.PI).toFixed(1) : '—',
    'Si-Si rep r0 px':        siSiR0,
    'Si-O r0 px':             PREFERRED['O-Si'].r0,
    'motif k':                +(phys.motifK ?? 0).toExponential(2),
  }
  console.table(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, { value: v }])))
  return row
}
