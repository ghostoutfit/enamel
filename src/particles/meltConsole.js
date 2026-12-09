// meltConsole.js — console helpers for the Particles tab (window.meltDebug(), getFreedStats(), …).
//
// installMeltConsole is called from CompositionView's build effect every time the melt is
// (re)built; each helper reads the live state through the refs at call time. Diagnostics only —
// none of these run unless typed in the browser console. Other window.* helpers set up next to
// it in CompositionView: _meltPhys, measureStrain95, meltStructure, verifyHashPairs, setMeltHash,
// setSimSpeed.
import { computeKE, computeBondedKE, ENERGY_UNIT,
         setSioExclMult, setBreakStrain, setReformStrain, setCrystAnchorK, setLiberateFrac, setSioK, setNaOK,
         setNaAnchorK, setNaLiberateFrac, setNaBreakStrain, setLatticeSpeedMult, setFreedSpeedMult,
         resetLibStats, getLibStats } from './meltPhysics.js'

export function installMeltConsole({ physRef, energyValRef, replayRef, histRef }) {
  window.bondAudit = () => {
    const phys = physRef.current
    if (!phys) return console.log('no physics state')
    const p = phys.particles, lf = phys.latticeFreed
    const rows = phys.bonds
      .filter(b => lf?.[b.i] && lf?.[b.j])
      .map(b => {
        const r0s = Math.hypot(p[b.j].x0 - p[b.i].x0, p[b.j].y0 - p[b.i].y0)
        const actualD = Math.hypot(p[b.j].x - p[b.i].x, p[b.j].y - p[b.i].y)
        // Both atoms are freed (filter above guarantees this), so renderer uses bond.strain
        // directly — the r0s path is bypassed by the iFreed && jFreed guard in renderer.js.
        return {
          pair: `${p[b.i].type}-${p[b.j].type}`,
          r0s_orig: Math.round(r0s),
          actualD: Math.round(actualD),
          bondStrain: b.strain?.toFixed(3),
          renderedStrain: b.strain?.toFixed(3),
        }
      })
      .sort((a, b) => b.r0s_orig - a.r0s_orig)
    console.log(`── freed-pair bonds (${rows.length}) ──`)
    console.table(rows.slice(0, 20))
    console.log('renderedStrain = bondStrain for all rows (both-freed guard active in renderer)')
  }
  window.setMeltTemp    = (tempC) => { energyValRef.current = tempC }
  window.replayLength   = () => replayRef.current.frames.length   // history frames recorded this run
  window.graphHistory   = () => histRef.current                   // graph points {e, t, s}
  window.setSioExclMult = (v)    => setSioExclMult(v)
  window.setBreakStrain  = (v)   => setBreakStrain(v)
  window.setReformStrain = (v)   => setReformStrain(v)
  window.setCrystAnchorK = (v)   => setCrystAnchorK(v)
  window.setLiberateFrac = (v)   => setLiberateFrac(v)
  window.setSioK         = (v)   => setSioK(v)
  window.setNaOK         = (v)   => setNaOK(v)
  window.getDisplacementStats = () => {
    const phys = physRef.current
    if (!phys?.particles) return null
    const { particles, n } = phys
    let sum = 0, max = 0, over9 = 0
    for (let i = 0; i < n; i++) {
      const p = particles[i]
      const d = Math.hypot(p.x - p.x0, p.y - p.y0)
      sum += d
      if (d > max) max = d
      if (d > 9) over9++
    }
    return { mean: +(sum / n).toFixed(3), max: +max.toFixed(3), over9pct: +(over9 / n * 100).toFixed(1) }
  }
  window.getFreedStats = () => {
    const phys = physRef.current
    if (!phys?.particles || !phys?.latticeFreed) return null
    const { particles, n, latticeFreed } = phys
    let sioTotal = 0, sioFreed = 0, naTotal = 0, naFreed = 0
    for (let i = 0; i < n; i++) {
      const ct = particles[i].cellType
      if (ct === 'SiO2') { sioTotal++; if (latticeFreed[i]) sioFreed++ }
      else if (ct === 'Na2O') { naTotal++; if (latticeFreed[i]) naFreed++ }
    }
    return {
      sioFreedPct: sioTotal ? +(sioFreed / sioTotal * 100).toFixed(1) : 0,
      naFreedPct:  naTotal  ? +(naFreed  / naTotal  * 100).toFixed(1) : 0,
      sioFreed, sioTotal, naFreed, naTotal,
    }
  }
  window.getBreakStats = () => {
    const phys = physRef.current
    if (!phys?.particles) return null
    const totalKE = computeKE(phys)   // total KE of all atoms
    return {
      breakKERemoved:  phys.breakKERemoved  ?? 0,
      breakKEReturned: phys.breakKEReturned ?? 0,
      netDrain:        (phys.breakKERemoved ?? 0) - (phys.breakKEReturned ?? 0),
      totalKE,
      // gross fraction of total KE drained per step by bond breaking (before reforms)
      breakPEoverKE: totalKE > 0 ? (phys.breakKERemoved ?? 0) / totalKE : 0,
      latticeTemp: phys.latticeTemp ?? null,
    }
  }
  window.setNaAnchorK         = v => setNaAnchorK(v)
  window.setNaLiberateFrac    = v => setNaLiberateFrac(v)
  window.setNaBreakStrain     = v => setNaBreakStrain(v)
  window.setLatticeSpeedMult  = v => setLatticeSpeedMult(v)
  window.setFreedSpeedMult    = v => setFreedSpeedMult(v)
  window.resetLibStats   = () => resetLibStats()
  window.getLibStats     = () => getLibStats()
  window.getStrainStats = () => {
    const phys = physRef.current
    if (!phys?.rigidBonds) return null
    const { particles, rigidBonds } = phys
    const strains = []
    for (const rb of rigidBonds) {
      if (rb.broken) continue
      const pi = particles[rb.i], pj = particles[rb.j]
      const d = Math.hypot(pj.x - pi.x, pj.y - pi.y)
      strains.push((d - rb.r0) / rb.r0)
    }
    if (!strains.length) return { n: 0 }
    strains.sort((a, b) => a - b)
    const mean = strains.reduce((s, v) => s + v, 0) / strains.length
    const p95  = strains[Math.floor(strains.length * 0.95)]
    const p99  = strains[Math.floor(strains.length * 0.99)]
    const max  = strains[strains.length - 1]
    return { n: strains.length, mean: +mean.toFixed(4), p95: +p95.toFixed(4), p99: +p99.toFixed(4), max: +max.toFixed(4) }
  }
  window.resetLifetimes = () => {
    const phys = physRef.current
    if (!phys?.lifetimeTotal) return
    phys.lifetimeTotal.fill(0)
    phys.lifetimeBreaks.fill(0)
    phys.currentIntact.fill(0)
    const rb = phys.rigidBonds
    if (rb) for (let i = 0; i < rb.length; i++) phys.wasIntact[i] = rb[i].broken ? 0 : 1
  }
  window.getKERatio = () => {
    const phys = physRef.current
    if (!phys) return null
    const n = phys.n
    const ke = computeKE(phys)
    const d  = phys.dbg || {}
    if (d.totalEnergy == null) return null
    const targetKE = (d.totalEnergy + 273) * ENERGY_UNIT * n
    return { ke, targetKE, ratio: ke / targetKE, tempC: Math.round(ke / (n * ENERGY_UNIT) - 273) }
  }
  window.getSioStats = () => {
    const phys = physRef.current
    if (!phys || !phys.rigidBonds) return null
    const { particles, rigidBonds, latticeFreed, n } = phys
    const isBonded = new Uint8Array(n)
    for (const b of (phys.bonds ?? [])) { if (!b.broken) { isBonded[b.i] = 1; isBonded[b.j] = 1 } }
    const idxs = []
    for (let i = 0; i < n; i++) if (particles[i].cellType === 'SiO2') idxs.push(i)
    if (!idxs.length) return null
    const nBonded = idxs.filter(i => isBonded[i]).length
    let ltTotal = 0, ltBreaks = 0
    for (let bi = 0; bi < rigidBonds.length; bi++) {
      if (particles[rigidBonds[bi].i].cellType === 'SiO2') {
        ltTotal  += phys.lifetimeTotal?.[bi]  ?? 0
        ltBreaks += phys.lifetimeBreaks?.[bi] ?? 0
      }
    }
    return {
      bondedPct:  Math.round(nBonded / idxs.length * 100),
      meanLifeFr: ltBreaks > 0 ? Math.round(ltTotal / ltBreaks) : null,
    }
  }
  window.meltDebug = () => {
    const phys = physRef.current
    if (!phys) return console.log('no physics state')
    const { particles, rigidBonds, latticeFreed, chunks } = phys
    const n = phys.n
    const d = phys.dbg || {}

    // ── System ─────────────────────────────────────────────────────────
    const ke              = computeKE(phys)
    const { ke: bonKE }  = computeBondedKE(phys)
    const bpe   = phys.bondBreakPE  ?? 0
    const cumKE = phys.cumulativeKE ?? 0
    const totE  = phys.totalEnergyAdded ?? 0
    const targetKE = d.totalEnergy != null ? (d.totalEnergy + 273) * ENERGY_UNIT * n : null
    const keRatio  = targetKE ? (ke / targetKE).toFixed(4) : '—'
    console.log('── system ──────────────────────────────────────────────')
    console.table({
      'tempC (target)':   d.totalEnergy ?? Math.round(ke / (n * ENERGY_UNIT) - 273),
      'tempC (total KE)': Math.round(ke / (n * ENERGY_UNIT) - 273),
      'KE/target ratio':  keRatio,
      KE:               ke.toExponential(3),
      bondedKE:         bonKE.toExponential(3),
      'KE/bondedKE':    bonKE > 0 ? (ke / bonKE).toFixed(3) : '—',
      bondBreakPE:      bpe.toExponential(3),
      cumulativeKE:     cumKE.toExponential(3),
      'breakPE/cumKE':  cumKE > 0 ? (bpe / cumKE).toFixed(4) : '—',
      totalEnergyAdded: totE.toExponential(3),
      hasBeenMelted:    d.hasBeenMelted ?? '?',
      anchorStr:        d.anchorStr     ?? '?',
    })

    if (!rigidBonds || !phys.everBroken) {
      console.log('bond bookkeeping not yet initialized')
      return
    }

    // Atoms with at least one live bond (rigid or dynamic, not broken)
    const isBonded = new Uint8Array(n)
    for (const b of (phys.bonds ?? [])) { if (!b.broken) { isBonded[b.i] = 1; isBonded[b.j] = 1 } }

    // Intra-unit bond: both atoms share chunkIdx in original rigid bond map
    const isIntraUnit = new Uint8Array(rigidBonds.length)
    for (let bi = 0; bi < rigidBonds.length; bi++) {
      const { i, j } = rigidBonds[bi]
      if (particles[i].chunkIdx === particles[j].chunkIdx) isIntraUnit[bi] = 1
    }

    // ── Per-species stats ───────────────────────────────────────────────
    // whole% = cation atoms (Si/Na/Ca) with no ever-broken intra-grain bonds / total cations
    const CATION_TYPE = { SiO2: 0, Na2O: 2, CaO: 3 }
    console.log('── per species ─────────────────────────────────────────')
    const specRows = {}
    for (const species of ['SiO2', 'Na2O', 'CaO']) {
      const specAtomIdxs = []
      for (let i = 0; i < n; i++) if (particles[i].cellType === species) specAtomIdxs.push(i)
      if (!specAtomIdxs.length) continue

      const cationTid = CATION_TYPE[species]
      const cationIdxs = specAtomIdxs.filter(i => particles[i].typeId === cationTid)
      const nAtoms      = specAtomIdxs.length
      const nCations    = cationIdxs.length
      const nBonded     = specAtomIdxs.filter(i => isBonded[i]).length
      const nLiberated  = specAtomIdxs.filter(i => latticeFreed?.[i]).length
      const nWhole   = cationIdxs.filter(i => {
        const ub = phys.unitBonds?.[i]
        return !ub?.length || ub.every(bi => !phys.everBroken[bi])
      }).length

      let ltTotal = 0, ltBreaks = 0
      for (let bi = 0; bi < rigidBonds.length; bi++) {
        const pi = particles[rigidBonds[bi].i]
        if (pi.cellType === species) {
          ltTotal  += phys.lifetimeTotal[bi]
          ltBreaks += phys.lifetimeBreaks[bi]
        }
      }

      specRows[species] = {
        atoms:        nAtoms,
        'bonded%':    Math.round(nBonded / nAtoms * 100) + '%',
        'free%':      Math.round((nAtoms - nBonded) / nAtoms * 100) + '%',
        'liberated%': Math.round(nLiberated / nAtoms * 100) + '%',
        cations:      nCations,
        'whole%':   nCations > 0 ? Math.round(nWhole / nCations * 100) + '%' : '—',
        meanLifeFr: ltBreaks > 0 ? Math.round(ltTotal / ltBreaks) : '∞',
      }
    }
    console.table(specRows)

    // ── Bond break stats (intra-unit vs inter-unit) ─────────────────────
    if (d.bonds) {
      const rows = {}
      for (const [key, s] of Object.entries(d.bonds)) {
        rows[key] = {
          total: s.total, broken: s.broken,
          'broken%': Math.round(s.broken / s.total * 100),
        }
      }
      console.log('── bond break stats ────────────────────────────────────')
      console.table(rows)

      // Intra vs inter breakdown from phys.bonds (all live bonds, broken excluded).
      // intra = both atoms share chunkIdx (same original grain).
      // inter = atoms from different grains — only possible for dynamic bonds formed in the melt.
      const intra = { total: 0 }
      const inter = { total: 0 }
      for (const b of (phys.bonds ?? [])) {
        if (b.broken) continue
        const ci = particles[b.i].chunkIdx, cj = particles[b.j].chunkIdx
        if (ci === cj) intra.total++
        else           inter.total++
      }
      const bondTotal = intra.total + inter.total
      console.log('── intra-grain vs inter-grain (live bonds, phys.bonds) ──')
      console.table({
        'intra-grain': { ...intra, '%': bondTotal ? Math.round(intra.total / bondTotal * 100) : '—' },
        'inter-grain': { ...inter, '%': bondTotal ? Math.round(inter.total / bondTotal * 100) : '—' },
      })
    }
  }
}
