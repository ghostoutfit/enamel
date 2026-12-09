// meltCrystal.js — Particles physics: crystal geometry used while COOLING.
//
//   · idealHexAngle    — 120° bond slot for the next O on a Si (slow-cool hex-directed attraction)
//   · motif bias       — buildMotif / applyMotifForces: soft springs toward 120° Si-O slots and
//                        straight Si-O-Si bridges (fast cool: amorphous; slow cool: aligned domains)
//   · angle bending    — applyAngleBend: O-Si-O → 120° (slow cool)
//   · crystal template — buildCrystTemplate / assignTemplate: slow cool re-grows the ORIGINAL sand
//                        honeycomb; melted atoms are pulled onto its sites
// All of it is called from stepPhysics (meltPhysics.js); fitPhi / wrapPi are also used by the
// meltStructure() console diagnostic.

import { PREFERRED, SIM_H, SIM_W, miDx, miDy } from './meltConfig.js'

// ── Hex-directed attraction helper ───────────────────────────────────────────
// Returns the ideal 120°-spaced bond slot for the next O on a Si atom.
// existingAngles: angles of Si's current O bonds.
// candidateAngle: current direction from Si to the O being considered.
// Strategy: anchor three canonical positions to the first existing bond, drop any
// slot within 60° of an existing bond (each bond claims exactly one slot), return
// the remaining free slot closest to candidateAngle.
export function idealHexAngle(existingAngles, candidateAngle) {
  if (existingAngles.length === 0) return candidateAngle   // first bond: no preference
  const PI2  = Math.PI * 2
  const STEP = PI2 / 3            // 120° between slots
  const TOL  = Math.PI / 3        // 60° — half the inter-slot gap; each bond claims one slot
  const wrap = a => ((a % PI2) + PI2) % PI2
  const diff = (a, b) => { let d = Math.abs(wrap(a) - wrap(b)); return d > Math.PI ? PI2 - d : d }

  const base  = wrap(existingAngles[0])
  const slots = [base, wrap(base + STEP), wrap(base - STEP)]

  const free = slots.filter(s => existingAngles.every(ea => diff(s, ea) > TOL))
  if (free.length === 0) return candidateAngle   // Si already satisfied
  return free.reduce((best, s) =>
    diff(s, candidateAngle) < diff(best, candidateAngle) ? s : best
  )
}

// ── Motif bias (cooling) ─────────────────────────────────────────────────────
// Relative targets instead of absolute positions: each Si prefers its bonded O at
// 120° slots (distance r0), each 2-coordinated O prefers its two Si roughly opposite.
// Slots are fixed once per step from step-start positions; forces are momentum-
// conserving springs so the thermostat keeps temperature honest.
const PI2 = Math.PI * 2
export const wrapPi = a => { a = ((a + Math.PI) % PI2 + PI2) % PI2; return a - Math.PI }
const PERMS3 = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]

// Best-fit 3-fold orientation φ (mod 120°) of a set of bond angles.
export function fitPhi(angles) {
  let c = 0, sn = 0
  for (const t of angles) { c += Math.cos(3 * t); sn += Math.sin(3 * t) }
  return Math.atan2(sn, c) / 3
}

// Builds per-step motif data. align=0 → each Si only regularises its own angles
// (amorphous). align>0 → each Si's φ is pulled toward its Si neighbours' orientation
// mod 60° (both honeycomb sublattices share φ mod 60°), so domains spread (crystal).
export function buildMotif(particles, siO, oSi, align) {
  const phiOwn = new Map()
  for (const [s, os] of siO) {
    if (os.length < 2 || os.length > 3) continue   // >3 only via uncapped rigid bonds; no 3-slot motif fits
    const ps = particles[s]
    phiOwn.set(s, fitPhi(os.map(o => Math.atan2(miDy(particles[o].y - ps.y), miDx(particles[o].x - ps.x)))))
  }
  const sites = []
  for (const [s, os] of siO) {
    if (!phiOwn.has(s)) continue
    let phi = phiOwn.get(s)
    if (align > 0) {
      let c = 0, sn = 0
      for (const o of os) for (const s2 of (oSi.get(o) ?? [])) {
        if (s2 === s || !phiOwn.has(s2)) continue
        c += Math.cos(6 * phiOwn.get(s2)); sn += Math.sin(6 * phiOwn.get(s2))
      }
      if (c !== 0 || sn !== 0) {
        const dom = Math.atan2(sn, c) / 6
        const off = ((dom - phi) % (Math.PI / 3) + Math.PI / 3 * 1.5) % (Math.PI / 3) - Math.PI / 6  // wrap ±30°
        phi += align * off
      }
    }
    // Assign O to unique slots minimising total angular error
    const ps = particles[s]
    const ang = os.map(o => Math.atan2(miDy(particles[o].y - ps.y), miDx(particles[o].x - ps.x)))
    const slots = [phi, phi + PI2 / 3, phi - PI2 / 3]
    let best = null, bestErr = Infinity
    for (const perm of PERMS3) {
      let err = 0
      for (let k = 0; k < os.length; k++) { const e = wrapPi(ang[k] - slots[perm[k]]); err += e * e }
      if (err < bestErr) { bestErr = err; best = perm }
    }
    sites.push({ s, os, slotAng: os.map((_, k) => slots[best[k]]) })
  }
  const bridges = []
  for (const [o, ss] of oSi) if (ss.length === 2) bridges.push([o, ss[0], ss[1]])
  return { sites, bridges }
}

export function applyMotifForces(particles, motif, k, r0, fx, fy) {
  for (const { s, os, slotAng } of motif.sites) {
    const ps = particles[s]
    for (let m = 0; m < os.length; m++) {
      const o = os[m], po = particles[o]
      const tx = r0 * Math.cos(slotAng[m]) - miDx(po.x - ps.x)
      const ty = r0 * Math.sin(slotAng[m]) - miDy(po.y - ps.y)
      fx[o] += k * tx;  fy[o] += k * ty
      fx[s] -= k * tx;  fy[s] -= k * ty
    }
  }
  // O bridge: pull O toward the midpoint of its two Si → straightens Si-O-Si toward 180°
  const kb = k * 0.5
  for (const [o, s1, s2] of motif.bridges) {
    const po = particles[o], p1 = particles[s1]
    const mx = miDx(p1.x - po.x) + miDx(particles[s2].x - p1.x) * 0.5
    const my = miDy(p1.y - po.y) + miDy(particles[s2].y - p1.y) * 0.5
    fx[o]  += kb * mx;        fy[o]  += kb * my
    fx[s1] -= kb * mx * 0.5;  fy[s1] -= kb * my * 0.5
    fx[s2] -= kb * mx * 0.5;  fy[s2] -= kb * my * 0.5
  }
}

// Harmonic O–Si–O angle-bending toward 120° (the trigonal unit that tiles into the hex
// network). Applied on slow cool with a stiffness that ramps up as the melt cools, so the
// bonds progressively "lock" to crystal angles and hexagons emerge — the direct geometric
// constraint the soft orientation motif only approximates. Standard angle force (forces on the
// two O plus an equal-and-opposite reaction on the Si, so momentum and the thermostat stay
// honest). `siO` maps each Si → its bonded O list. theta0 = 120°.
const ANGLE_120 = (2 * Math.PI) / 3
export function applyAngleBend(particles, siO, k, fx, fy) {
  for (const [s, os] of siO) {
    if (os.length < 2) continue
    const ps = particles[s]
    for (let i = 0; i < os.length; i++) {
      for (let j = i + 1; j < os.length; j++) {
        const a = os[i], b = os[j]
        const ax = miDx(particles[a].x - ps.x), ay = miDy(particles[a].y - ps.y)
        const bx = miDx(particles[b].x - ps.x), by = miDy(particles[b].y - ps.y)
        const l1 = Math.hypot(ax, ay), l2 = Math.hypot(bx, by)
        if (l1 < 1e-4 || l2 < 1e-4) continue
        const inv1 = 1 / l1, inv2 = 1 / l2
        const u1x = ax * inv1, u1y = ay * inv1, u2x = bx * inv2, u2y = by * inv2
        let c = u1x * u2x + u1y * u2y
        if (c > 1) c = 1; else if (c < -1) c = -1
        const sinT = Math.max(1e-3, Math.sqrt(1 - c * c))
        const theta = Math.acos(c)
        const coef = k * (theta - ANGLE_120) / sinT   // → pushes theta toward 120°
        const fax = coef * inv1 * (u2x - c * u1x), fay = coef * inv1 * (u2y - c * u1y)
        const fbx = coef * inv2 * (u1x - c * u2x), fby = coef * inv2 * (u1y - c * u2y)
        fx[a] += fax;  fy[a] += fay
        fx[b] += fbx;  fy[b] += fby
        fx[s] -= fax + fbx;  fy[s] -= fay + fby
      }
    }
  }
}

// ── Slow-cool crystal template ────────────────────────────────────────────
// The global honeycomb every SiO₂ grain was cut from (meltGrid.buildHexLayer, a = 2·Si-O r0):
// Si sites, O sites at nearest-neighbour midpoints, and ring centres (cages, 6 Si at distance a).
let _templCache = null
// The template is deterministic (depends only on a), so readers build it on demand: a restored
// slow-cool state (Particles catch-up after a cool that started while the tab was hidden) carries
// _templTgt indices without this thread ever having run assignTemplate.
export const crystTemplate = () => buildCrystTemplate(2 * PREFERRED['O-Si'].r0)
function buildCrystTemplate(a) {
  if (_templCache && _templCache.a === a) return _templCache
  const a1x = a * Math.sqrt(3), a2x = a * Math.sqrt(3) / 2, a2y = a * 1.5
  const bDx = a * Math.sqrt(3) / 2, bDy = a * 0.5
  const ni = Math.ceil(SIM_W / a1x) + 2, nj = Math.ceil(SIM_H / a2y) + 2
  const si = [], ctr = []
  for (let i = -Math.ceil(nj / 2) - 2; i <= ni; i++) for (let j = -1; j <= nj; j++) {
    for (const [dx, dy] of [[0, 0], [bDx, bDy]]) {
      const x = i * a1x + j * a2x + dx, y = j * a2y + dy
      if (x >= 0 && x < SIM_W && y >= 0 && y < SIM_H) si.push([x, y])
    }
    const cx = i * a1x + j * a2x + bDx, cy = j * a2y - bDy
    if (cx >= 0 && cx < SIM_W && cy >= 0 && cy < SIM_H) ctr.push([cx, cy])
  }
  const nn2 = (a * 1.05) ** 2
  const oSite = [], oEnds = []
  for (let u = 0; u < si.length; u++) for (let v = u + 1; v < si.length; v++) {
    const dx = si[v][0] - si[u][0], dy = si[v][1] - si[u][1]
    if (dx * dx + dy * dy < nn2) { oSite.push([(si[u][0] + si[v][0]) / 2, (si[u][1] + si[v][1]) / 2]); oEnds.push([u, v]) }
  }
  const ctrSi = ctr.map(([cx, cy]) => si.map((q, k) => [k, (q[0] - cx) ** 2 + (q[1] - cy) ** 2]).filter(e => e[1] < nn2).map(e => e[0]))
  // bucket grid (cell = a) for nearest-site queries
  const bucket = pts => { const g = new Map(); pts.forEach((q, k) => { const key = Math.floor(q[0] / a) + ',' + Math.floor(q[1] / a); (g.get(key) ?? g.set(key, []).get(key)).push(k) }); return g }
  _templCache = { a, si, oSite, oEnds, ctr, ctrSi, gSi: bucket(si), gO: bucket(oSite), gC: bucket(ctr) }
  return _templCache
}
function _nearSites(g, pts, x, y, a, maxD) {
  const out = [], bx = Math.floor(x / a), by = Math.floor(y / a), r = Math.ceil(maxD / a)
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    for (const k of g.get((bx + dx) + ',' + (by + dy)) ?? []) {
      const d = Math.hypot(pts[k][0] - x, pts[k][1] - y)
      if (d < maxD) out.push([d, k])
    }
  }
  return out
}
// Assignment, recomputed every few steps while the template is active:
//  1. CHOOSE a compact set of Si sites, one per Si atom: the sites where the melt's Si is densest
//     (Gaussian-smoothed count), then a couple of cellular-automaton passes that drop sites with
//     <2 chosen neighbours and add the best-scoring sites with ≥2 — so the crystal grows as solid
//     patches instead of a perforated sheet spread over the whole box.
//  2. Greedy nearest-exclusive: Si → chosen sites, O → O sites between chosen sites (bridging
//     preferred, then non-bridging), Na → ring centres whose ring is (mostly) chosen.
export function assignTemplate(phys) {
  const P = phys.particles, n = P.length, T = buildCrystTemplate(2 * PREFERRED['O-Si'].r0), a = T.a
  const tgt = phys._templTgt ?? (phys._templTgt = new Int32Array(n))
  tgt.fill(-1)
  const siIdx = [], oIdx = [], naIdx = []
  for (let i = 0; i < n; i++) { const t = P[i].typeId; if (t === 0) siIdx.push(i); else if (t === 1) oIdx.push(i); else if (t === 2) naIdx.push(i) }
  // 1. density score per Si site (toroidal)
  const nS = T.si.length, score = new Float64Array(nS), sig2 = 2 * (a * 1.3) ** 2, cut2 = (a * 3.5) ** 2
  for (let k = 0; k < nS; k++) {
    const [sx, sy] = T.si[k]
    let sc = 0
    for (const i of siIdx) { const dx = miDx(P[i].x - sx), dy = miDy(P[i].y - sy), d2 = dx * dx + dy * dy; if (d2 < cut2) sc += Math.exp(-d2 / sig2) }
    score[k] = sc
  }
  T.siNbr ??= T.si.map((_, k) => T.oEnds.flatMap(([u, v]) => u === k ? [v] : v === k ? [u] : []))
  const chosen = new Uint8Array(nS)
  const order = [...Array(nS).keys()].sort((p, q) => score[q] - score[p])
  const nPick = Math.min(nS, siIdx.length)
  for (let r = 0; r < nPick; r++) chosen[order[r]] = 1
  for (let pass = 0; pass < 3; pass++) {
    const cn = k => T.siNbr[k].reduce((c, v) => c + chosen[v], 0)
    const drop = order.filter(k => chosen[k] && cn(k) < 2).reverse()          // weakest first
    const add  = order.filter(k => !chosen[k] && cn(k) >= 2)                    // best first
    const m = Math.min(drop.length, add.length)
    for (let r = 0; r < m; r++) { chosen[drop[r]] = 0; chosen[add[r]] = 1 }
    if (!m) break
  }
  const greedy = (cands, nSites) => {
    cands.sort((p, q) => p[0] - q[0])
    const taken = new Uint8Array(nSites)
    for (const [, i, k] of cands) if (tgt[i] < 0 && !taken[k]) { tgt[i] = k; taken[k] = 1 }
    return taken
  }
  // 2. Si → chosen sites (reach 3a: atoms migrate in from the sparse melt)
  const siC = []
  for (const i of siIdx) for (const [d, k] of _nearSites(T.gSi, T.si, P[i].x, P[i].y, a, a * 3)) if (chosen[k]) siC.push([d, i, k])
  greedy(siC, nS)
  const oC = []
  for (const i of oIdx) for (const [d, k] of _nearSites(T.gO, T.oSite, P[i].x, P[i].y, a, a * 2)) {
    const [u, v] = T.oEnds[k], occ = chosen[u] + chosen[v]
    if (occ > 0) oC.push([d + (occ === 2 ? 0 : 8), i, k])
  }
  greedy(oC, T.oSite.length)
  const naC = []
  for (const i of naIdx) for (const [d, k] of _nearSites(T.gC, T.ctr, P[i].x, P[i].y, a, a * 2)) {
    let occ = 0; for (const u of T.ctrSi[k]) occ += chosen[u]
    if (occ >= 4) naC.push([d + (6 - occ) * 4, i, k])
  }
  greedy(naC, T.ctr.length)
  phys._templChosen = chosen
  // Recrystallisation rearranges bonds: an intact rigid bond whose two atoms are assigned to
  // sites that aren't neighbours (e.g. a rotated leftover fragment) would fight the lattice, so
  // it breaks and is blocked from reforming while the conflict lasts (rb.templConflict).
  const siteOf = i => { const k = tgt[i], t = P[i].typeId; return k < 0 ? null : t === 0 ? T.si[k] : t === 1 ? T.oSite[k] : t === 2 ? T.ctr[k] : null }
  if (phys.rigidBonds) for (const rb of phys.rigidBonds) {
    const si = siteOf(rb.i), sj = siteOf(rb.j)
    const conflict = !!(si && sj && Math.hypot(si[0] - sj[0], si[1] - sj[1]) > rb.r0 + 5)
    rb.templConflict = conflict
    if (conflict && !rb.broken) rb.broken = true
  }
}

export const getTemplateDebug      = () => _templCache
