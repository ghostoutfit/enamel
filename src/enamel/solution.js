// solution.js — the ions in the water next to the crystal wall.
//
// No random (Brownian) kicks: every ion moves in a straight line until something acts on it.
// Each step runs SUBSTEPS substeps of:
//   1. forces — screened charge interaction (config.js RANGE): ion ↔ ion, and ion ↔ filled crystal
//      sites at the surface. Opposite charges attract, like charges repel. Separate strengths:
//      knobs.coupling between free ions, knobs.wall between an ion and the crystal.
//   2. move (v += F/m, x += v); y wraps; the right edge and the wall surface reflect
//   3. hard-sphere collisions with filled crystal sites, then between ions (mass-weighted, elastic)
// then, once per step:
//   4. thermostat — a slow, smooth rescale of every velocity toward the target temperature (KT ×
//      knobs.speed²). It replaces the energy collisions and attractions shuffle around without
//      changing any ion's direction, so paths stay straight between interactions.
//   4b. solution acid — an H⁺ touching a free OH⁻ neutralizes it (H⁺ + OH⁻ → H₂O: both vanish; a fading
//      water molecule is drawn there, S.flashes, or a real one appears with the water prototype on).
//      An H⁺ touching a free PO₄³⁻ protonates it to HPO₄²⁻ (p.prot, charge −2; drawn with a yellow H).
//      Both at chance knobs.protonate per step of contact. HPO₄²⁻ gives the H⁺ back to the solution at
//      deprotRate() per step (knobs.hBond), so H⁺ ⇌ HPO₄²⁻ is an equilibrium: more H⁺ ties up more of the phosphate.
//      HPO₄²⁻ can't fill a phosphate site, so acid starves growth as well as dissolving the surface.
//   5. growth — an ion within knobs.capture px of an open site of its species (hapLattice.js isOpen:
//      empty, in a cell touching the solid wall, every nearby site on the wall side filled; plus the
//      site's packing slack, hapLattice.js) — or, if it is touching the crystal, within knobs.hop
//      px (surface diffusion: reaches pockets that neighbouring sites have sealed off) — may
//      attach: it leaves the solution and fills the site. The chance is rolled once per visit (when
//      the ion first comes in range of that site; p.visit), not every step, so knobs.stick sets
//      the rate directly. S.attached counts attachments per species. The site is filled at once;
//      S.settling holds { id, sp, x, y, t0 } so the renderer can glide the ion into place over
//      knobs.settle steps (drawing only).
//   6. dissolution (hapLattice.js isExposed: filled, not bedrock, an empty site near it)
//      · acid: an H⁺ actually touching (ACID_CONTACT) an exposed, unprotonated OH⁻ or PO₄³⁻ site reacts
//        with it (chance knobs.acid, once per visit); the H⁺ leaves the solution.
//        OH⁻ + H⁺ → H₂O: neutral water isn't held by the calcium, so the site empties at once (a fading
//        water molecule, or a real one with the water prototype on).
//        PO₄³⁻ + H⁺ → HPO₄²⁻: the phosphate stays in the surface, protonated (site.prot; a yellow H on
//        the side the H⁺ came from), holding its calcium weakly: it detaches knobs.protBoost × as often,
//        and leaves as an ion still carrying its H (p.prot), which can't fill a phosphate site until it
//        gives the H⁺ back (deprotRate() per step, knobs.hBond). Protonation is reversible on the surface too: a
//        surface HPO₄²⁻ gives its H⁺ back to the solution at the same rate, so a fully bonded face
//        phosphate sheds its H instead of wearing it for minutes.
//      · detach: every exposed site lets go with chance knobs.detach × knobs.bondHold^n per step
//        (× knobs.protBoost if protonated), n = its filled bonded neighbours, and drifts off as an ion. Tips and corners (few bonds) leave
//        often, sites in a flat face rarely. With attachment ∝ concentration this makes the crystal
//        reversible: both directions run all the time, and the net is set by the concentrations
//        (and acid). It also frees the Ca²⁺ once acid has taken its anions.
//      S.dissolved counts sites lost per site species; S.acid counts H⁺ used.
//      Turning a slider DOWN removes that share of the species at once, at random across the whole
//      solution (thinOut), so the screen thins evenly; turning it UP still feeds ions in at the right.
//   7. reservoir — in the strip at the right edge, add / remove ions so each species' count moves
//      toward its target: the slider value × S.areaScale (free solution area now / at the start).
//      That holds the concentration, not the count, as the crystal grows into the solution or
//      dissolves out of it; ions that attach are replaced from the right edge, and ions released
//      by dissolution (and H⁺ used up) are evened out the same way.
// Water (prototype, knobs.water): H₂O molecules are particles too (sp 'W', charge 0). They collide
// with everything, which turns the ions' straight paths into random walks. Each has a dipole angle
// p.ang that turns toward the local field of nearby ions (O toward cations, H toward anions), and it
// and the ion pull together within HYD_RANGE (knobs.hydration × |q|): hydration shells. The solution
// is filled with water when it is switched on, emptied when off, and the reservoir keeps the count
// at knobs.waterDensity of the free area.
// Visible water (knobs.showWater, drawing only): the model treats water implicitly (the short reach of
// the charge forces, and Detach — ions pulled into solution). S.vwater is a layer of molecules that
// shows it: they jiggle like a liquid, stay outside the crystal (the H⁺ wall: same radius), move
// aside for ions and turn O toward a nearby cation / H toward a nearby anion (hydration shells) — free
// ions and the exposed ions of the crystal surface alike, which is the pull behind Detach — and drift
// into contact with it, so shells and a surface layer pack in. Each remembers what it is shelling
// (w.ion: an ion or a surface site, w.gap, w.q) so the Water–ion option can draw that interaction.
// They never push or slow an ion, so the chemistry is the same with them on or off.
// For drawing, S.links lists this step's attracting pairs — { a, b, u } ion–ion or { a, site, u }
// ion–site, u = how deep in each other's attraction they are (energy) — the field lenses.
//
// Two wall profiles (per integer y, rebuilt when the lattice changes): S.surface is the right edge of
// the solid cells, which ions can't cross; S.front is the furthest-right filled site within RANGE in
// y. Filled sites of half-built cells sit in the solution, so S.front decides which ions to check.
import { SIM_W, SIM_H, RES_W, RES_EVERY, SUBSTEPS, KT, THERMOSTAT_TAU, V_MAX, RANGE, BOND_REACH } from './config.js'
import { SPECIES, SPECIES_ORDER, SITE_KINDS, chargeOf } from './species.js'
import { computeSurface, surfaceAt, wrapY, isOpen, fillSite, isExposed, emptySite, filledNbrs } from './hapLattice.js'
import { knobs, deprotRate } from './knobs.js'

const wrapDy = dy => dy > SIM_H / 2 ? dy - SIM_H : dy < -SIM_H / 2 ? dy + SIM_H : dy
function gauss(rand) { let u = 0; while (u === 0) u = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand()) }
const kT = () => KT * knobs.speed * knobs.speed
// Pair force and energy for charges qq at distance r (see config.js). Beyond RANGE both are 0.
const pairF = (k, qq, r) => { const u = 1 - r / RANGE; return u > 0 ? k * qq * u * u : 0 }
const HYD_RANGE = 14   // px: reach of the water–ion pull (about one shell of water around an ion)
const pairU = (k, qq, r) => { const u = 1 - r / RANGE; return u > 0 ? k * qq * (RANGE / 3) * u * u * u : 0 }

// ── Static grid of crystal sites (rebuilt when the lattice changes) ─────────────────────────────
const SG = RANGE   // cell size ≥ the interaction range, so ±1 cell finds every site in reach
function buildSiteGrid(lattice) {
  const cols = Math.ceil(SIM_W / SG) + 2, rows = Math.floor(SIM_H / SG)
  const grid = Array.from({ length: cols * rows }, () => [])
  for (const s of lattice.sites) {
    const gx = Math.floor(s.x / SG) + 1
    if (gx < 0 || gx >= cols) continue
    grid[Math.min(rows - 1, Math.floor(s.y / (SIM_H / rows))) * cols + gx].push(s)
  }
  return { grid, cols, rows }
}
// Growth front: for each y, the right edge (x + radius) of the furthest filled site within RANGE in y,
// and never left of the solid surface.
function computeFront(lattice, surface) {
  const front = Float32Array.from(surface)
  for (const s of lattice.sites) {
    if (!s.filled) continue
    const xr = s.x + SITE_KINDS[s.kind].r
    for (let y = Math.floor(s.y - RANGE); y <= Math.ceil(s.y + RANGE); y++) {
      const yi = Math.round(wrapY(y)) % SIM_H
      if (xr > front[yi]) front[yi] = xr
    }
  }
  return front
}
// H⁺ wall: for each y, the furthest x an H⁺ centre can reach from the right without overlapping a
// filled site — the outline of the filled atoms padded by the H⁺ radius (never left of the solid
// surface). H⁺ is small and fast and would otherwise slip between the atoms of half-built cells
// and react deep inside the crystal; this keeps acid on the outer layer.
function computeHFront(lattice, surface) {
  const rH = SPECIES.H.r, out = Float32Array.from(surface, x => x + rH)
  for (const s of lattice.sites) {
    if (!s.filled) continue
    const R = SITE_KINDS[s.kind].r + rH
    for (let y = Math.ceil(s.y - R); y <= Math.floor(s.y + R); y++) {
      const dy = y - s.y, xr = s.x + Math.sqrt(Math.max(0, R * R - dy * dy))
      const yi = Math.round(wrapY(y)) % SIM_H
      if (xr > out[yi]) out[yi] = xr
    }
  }
  return out
}
function refreshLattice(S) {
  S.surface = computeSurface(S.lattice); S.front = computeFront(S.lattice, S.surface); S.hFront = computeHFront(S.lattice, S.surface)
  S.siteGrid = buildSiteGrid(S.lattice); S.latticeVersion = S.lattice.version
  let area = 0; for (const x of S.surface) area += Math.max(0, SIM_W - Math.max(0, x))   // free solution area
  S.freeArea = area
  S.startArea ??= area
  S.areaScale = area / S.startArea
}
// Ions of a species the solution should hold now: the slider value scaled to the free area.
export const targetCount = (S, targets, sp) => Math.round((targets[sp] ?? 0) * S.areaScale)

// ── Construction ────────────────────────────────────────────────────────────────────────────────
export function makeSolution(lattice, targets, rand = Math.random) {
  const S = { lattice, ions: [], links: [], settling: [], settleKey: 0, step: 0, rand, attached: { H: 0, OH: 0, Ca: 0, PO4: 0 }, dissolved: { OH: 0, Ca: 0, PO4: 0 }, acid: 0,
    neutralized: 0, protonated: 0, flashes: [], newWater: [] }
  refreshLattice(S)
  // Start at the targets, spread evenly over the free solution (no fill-up transient, no chance clumps).
  // Best-candidate sampling: each ion takes the farthest-from-the-rest of 20 random free spots; species
  // are shuffled so they interleave.
  const order = []
  for (const sp of SPECIES_ORDER) for (let k = 0; k < targetCount(S, targets, sp); k++) order.push(sp)
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]] }
  for (const sp of order) placeSpread(S, sp, 20)
  if (knobs.water) fillWater(S)
  return S
}
// Place one ion of species sp at a random free spot in the solution (up to `tries` attempts).
function scatter(S, sp, tries) {
  const r = SPECIES[sp].r
  for (let t = 0; t < tries; t++) {
    const y = S.rand() * SIM_H
    const x0 = surfaceAt(S.surface, y) + r + 4
    const x = x0 + S.rand() * (SIM_W - r - x0)
    if (!overlapsIon(S, x, y, r + 1)) { S.ions.push(newIon(sp, x, y, S.rand)); return }
  }
}
function placeSpread(S, sp, candidates) {
  const r = SPECIES[sp].r
  let best = null, bestD = -1
  for (let c = 0; c < candidates; c++) {
    const y = S.rand() * SIM_H, x0 = surfaceAt(S.surface, y) + r + 4
    const x = x0 + S.rand() * (SIM_W - r - x0)
    let dmin = Infinity
    for (const o of S.ions) { const dx = o.x - x, dy = wrapDy(o.y - y); dmin = Math.min(dmin, Math.hypot(dx, dy) - o.r - r) }
    if (dmin > bestD) { bestD = dmin; best = { x, y } }
  }
  if (best && bestD > 1) S.ions.push(newIon(sp, best.x, best.y, S.rand))
  else scatter(S, sp, 20)
}
const waterTarget = S => knobs.water ? Math.round(knobs.waterDensity * S.freeArea / (Math.PI * SPECIES.W.r ** 2)) : 0
function fillWater(S) { for (let k = waterTarget(S); k > 0; k--) scatter(S, 'W', 30) }
function newIon(sp, x, y, rand) {   // thermal velocity: ½m⟨v²⟩ = kT in 2-D → per-axis variance kT/m
  const d = SPECIES[sp], s = Math.sqrt(kT() / d.mass)
  const p = { sp, x, y, vx: gauss(rand) * s, vy: gauss(rand) * s, r: d.r, m: d.mass, q: d.charge, fx: 0, fy: 0, visit: -1 }
  if (sp === 'W') { p.ang = rand() * 2 * Math.PI; p.spin = gauss(rand) * 0.05; p.ex = 0; p.ey = 0 }
  return p
}
function overlapsIon(S, x, y, r) {
  for (const o of S.ions) { const dx = o.x - x, dy = wrapDy(o.y - y); if (dx * dx + dy * dy < (o.r + r) ** 2) return true }
  return false
}

// ── Uniform grid over the ions (cell ≥ RANGE) ───────────────────────────────────────────────────
const IG = RANGE
function ionGrid(S) {
  const ions = S.ions, gc = Math.ceil(SIM_W / IG), gr = Math.floor(SIM_H / IG), ch = SIM_H / gr
  const head = S._head && S._head.length === gc * gr ? S._head.fill(-1) : (S._head = new Int32Array(gc * gr).fill(-1))
  const next = S._next && S._next.length >= ions.length ? S._next : (S._next = new Int32Array(Math.max(64, ions.length * 2)))
  for (let i = 0; i < ions.length; i++) {
    const p = ions[i], k = Math.min(gr - 1, Math.floor(p.y / ch)) * gc + Math.max(0, Math.min(gc - 1, Math.floor(p.x / IG)))
    next[i] = head[k]; head[k] = i
  }
  return { head, next, gc, gr, ch }
}
// Visit each unordered ion pair in the same or adjacent cells once (j > i).
function eachIonPair(S, G, fn) {
  const { head, next, gc, gr, ch } = G, ions = S.ions
  for (let i = 0; i < ions.length; i++) {
    const a = ions[i], ax = Math.max(0, Math.min(gc - 1, Math.floor(a.x / IG))), ay = Math.min(gr - 1, Math.floor(a.y / ch))
    for (let dy = -1; dy <= 1; dy++) {
      const ry = (ay + dy + gr) % gr
      for (let dx = -1; dx <= 1; dx++) {
        const rx = ax + dx; if (rx < 0 || rx >= gc) continue
        for (let j = head[ry * gc + rx]; j !== -1; j = next[j]) if (j > i) fn(a, ions[j])
      }
    }
  }
}
// Visit the crystal sites within one grid cell of ion p: the filled ones, or with filled = false the empty ones.
function eachSiteNear(S, p, fn, filled = true) {
  const { grid, cols, rows } = S.siteGrid, ch = SIM_H / rows
  const gx = Math.floor(p.x / SG) + 1, gy = Math.min(rows - 1, Math.floor(p.y / ch))
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const cx = gx + dx; if (cx < 0 || cx >= cols) continue
    for (const s of grid[((gy + dy) % rows + rows) % rows * cols + cx]) if (s.filled === filled) fn(s)
  }
}

// ── Step ────────────────────────────────────────────────────────────────────────────────────────
export function stepSolution(S, targets) {
  const { ions, rand } = S
  if (S.latticeVersion !== S.lattice.version) refreshLattice(S)   // crystal changed → refresh its collision data
  const hasWater = ions.some(p => p.sp === 'W')
  if (knobs.water && !hasWater) fillWater(S)
  else if (!knobs.water && hasWater) S.ions = ions.filter(p => p.sp !== 'W')
  if (S.ions !== ions) return stepSolution(S, targets)
  const dt = 1 / SUBSTEPS
  for (let sub = 0; sub < SUBSTEPS; sub++) {
    const last = sub === SUBSTEPS - 1
    if (last) S.links = []
    // 1. Forces
    for (const p of ions) { p.fx = 0; p.fy = 0; if (p.sp === 'W') { p.ex = 0; p.ey = 0 } }
    const G = ionGrid(S)
    eachIonPair(S, G, (a, b) => {
      if (a.q === 0 && b.q === 0) return                // water–water: collisions only
      const ex = b.x - a.x, ey = wrapDy(b.y - a.y), d2 = ex * ex + ey * ey
      if (d2 >= RANGE * RANGE || d2 < 1e-6) return
      if (a.q === 0 || b.q === 0) { hydrate(a, b, ex, ey, d2); return }
      const d = Math.sqrt(d2), r = Math.max(d, a.r + b.r), qq = a.q * b.q
      const f = pairF(knobs.coupling, qq, r) / d                       // > 0 repel, < 0 attract (along a → b)
      a.fx -= f * ex; a.fy -= f * ey; b.fx += f * ex; b.fy += f * ey
      if (last && qq < 0) S.links.push({ a, b, u: -pairU(knobs.coupling, qq, r) })
    })
    for (const p of ions) if (p.sp === 'W') turnDipole(p)
    const wallK = knobs.wall
    if (wallK > 0) for (const p of ions) {
      if (p.q === 0 || p.x - RANGE > surfaceAt(S.front, p.y)) continue   // only ions near the crystal
      eachSiteNear(S, p, s => {
        const ex = s.x - p.x, ey = wrapDy(s.y - p.y), d2 = ex * ex + ey * ey
        if (d2 >= RANGE * RANGE || d2 < 1e-6) return
        const d = Math.sqrt(d2), r = Math.max(d, p.r + SITE_KINDS[s.kind].r), qq = p.q * chargeOf(s.species)
        const f = pairF(wallK, qq, r) / d
        p.fx -= f * ex; p.fy -= f * ey
        if (last && qq < 0) S.links.push({ a: p, site: s, u: -pairU(wallK, qq, r) })
      })
    }
    // 2. Move + boundaries
    for (const p of ions) {
      p.vx += p.fx / p.m * dt; p.vy += p.fy / p.m * dt
      const v = Math.hypot(p.vx, p.vy); if (v > V_MAX) { p.vx *= V_MAX / v; p.vy *= V_MAX / v }
      p.x += p.vx * dt; p.y = wrapY(p.y + p.vy * dt)
      if (p.x > SIM_W - p.r) { p.x = SIM_W - p.r; if (p.vx > 0) p.vx = -p.vx }
      const sx = p.sp === 'H' ? surfaceAt(S.hFront, p.y) : surfaceAt(S.surface, p.y) + p.r   // H⁺ stays outside the outer layer
      if (p.x < sx) { p.x = sx; if (p.vx < 0) p.vx = -p.vx }
    }
    // 3. Collisions: crystal sites, then ion–ion
    for (const p of ions) {
      if (p.x - p.r > surfaceAt(S.front, p.y)) continue
      eachSiteNear(S, p, s => {
        const rr = p.r + SITE_KINDS[s.kind].r
        const ex = p.x - s.x, ey = wrapDy(p.y - s.y), d2 = ex * ex + ey * ey
        if (d2 >= rr * rr || d2 < 1e-9) return
        const d = Math.sqrt(d2), nx = ex / d, ny = ey / d
        p.x = s.x + nx * rr; p.y = wrapY(s.y + ny * rr)
        const vn = p.vx * nx + p.vy * ny
        if (vn < 0) { p.vx -= 2 * vn * nx; p.vy -= 2 * vn * ny }
      })
    }
    eachIonPair(S, ionGrid(S), (a, b) => {
      const rr = a.r + b.r, ex = b.x - a.x, ey = wrapDy(b.y - a.y), d2 = ex * ex + ey * ey
      if (d2 >= rr * rr || d2 < 1e-9) return
      const d = Math.sqrt(d2), nx = ex / d, ny = ey / d, wa = b.m / (a.m + b.m), wb = a.m / (a.m + b.m)
      const over = rr - d
      a.x -= nx * over * wa; a.y = wrapY(a.y - ny * over * wa)
      b.x += nx * over * wb; b.y = wrapY(b.y + ny * over * wb)
      const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny
      if (vn < 0) {   // approaching: elastic exchange of the normal component
        const jimp = 2 * vn / (1 / a.m + 1 / b.m)
        a.vx += jimp / a.m * nx; a.vy += jimp / a.m * ny
        b.vx -= jimp / b.m * nx; b.vy -= jimp / b.m * ny
      }
    })
  }

  // 4. Thermostat (Berendsen): scale all velocities by λ toward the target mean kinetic energy
  if (ions.length) {
    let ke = 0; for (const p of ions) ke += 0.5 * p.m * (p.vx * p.vx + p.vy * p.vy)
    const mean = ke / ions.length
    if (mean > 1e-9) {
      const lam = Math.sqrt(Math.max(0.8, Math.min(1.25, 1 + (kT() / mean - 1) / THERMOSTAT_TAU)))
      for (const p of ions) { p.vx *= lam; p.vy *= lam }
    }
    S.meanKE = mean
  }

  // 4b. Solution acid: H⁺ + OH⁻ → H₂O, H⁺ + PO₄³⁻ ⇌ HPO₄²⁻
  if (knobs.protonate > 0) solutionAcid(S)

  // 5. Growth: ions at an open site of their kind attach to the crystal
  if (knobs.stick > 0) growStep(S)

  // 6. Dissolution: H⁺ attacks exposed anions; weakly held exposed sites let go
  dissolveStep(S)

  // Slider turned down: remove that share of the species now, at random across the solution
  const last = S.lastTargets ?? targets
  for (const sp of SPECIES_ORDER) if ((targets[sp] ?? 0) < (last[sp] ?? 0)) thinOut(S, p => p.sp === sp, 1 - (targets[sp] ?? 0) / last[sp])
  if (knobs.water && S.lastWater !== undefined && knobs.waterDensity < S.lastWater) thinOut(S, p => p.sp === 'W', 1 - knobs.waterDensity / S.lastWater)
  S.lastTargets = { ...targets }; S.lastWater = knobs.waterDensity

  // 7. Reservoir: nudge each species' count toward its target at the right edge. Adds up to a quarter
  //    of the shortfall at once (at least 1), so a fast sink — H⁺ used up by acid — stays supplied;
  //    removes one at a time.
  if (S.step % RES_EVERY === 0) {
    const ions = S.ions   // solution acid (4b) may have replaced the array
    for (const sp of knobs.water ? [...SPECIES_ORDER, 'W'] : SPECIES_ORDER) {
      const target = sp === 'W' ? waterTarget(S) : targetCount(S, targets, sp)
      let count = 0; for (const p of ions) if (p.sp === sp) count++
      if (count < target) {
        const r = SPECIES[sp].r
        for (let n = Math.ceil((target - count) / 4); n > 0; n--) for (let tries = 0; tries < 6; tries++) {
          const x = SIM_W - RES_W + r + rand() * (RES_W - 2 * r), y = rand() * SIM_H
          if (!overlapsIon(S, x, y, r + 2)) { ions.push(newIon(sp, x, y, rand)); break }
        }
      } else if (count > target) {
        const inRes = []
        for (let i = 0; i < ions.length; i++) if (ions[i].sp === sp && ions[i].x > SIM_W - RES_W) inRes.push(i)
        if (inRes.length) ions.splice(inRes[Math.floor(rand() * inRes.length)], 1)
      }
    }
  }
  if (knobs.showWater && !knobs.water) stepVisualWater(S)
  else if (S.vwater) S.vwater = null

  // Drop finished glides (or ones whose site has already been emptied again)
  if (S.settling.length) {
    const n = S.settling.length
    S.settling = S.settling.filter(g => S.step - g.t0 < knobs.settle && S.lattice.sites[g.id].filled)
    if (S.settling.length !== n) S.settleKey++
  }
  S.step++
}

// Water ↔ ion. The ion's field (screened like the charge force) turns the dipole; within HYD_RANGE the
// two pull together, × |q| — an aligned dipole is always drawn toward the stronger field.
function hydrate(a, b, ex, ey, d2) {
  const w = a.q === 0 ? a : b, ion = w === a ? b : a, s = w === a ? -1 : 1   // (ex, ey) runs a → b; make it ion → water
  const d = Math.sqrt(d2), ux = s * ex / d, uy = s * ey / d
  const u = 1 - d / RANGE, e = ion.q * u * u
  w.ex += e * ux; w.ey += e * uy                    // field at the water, pointing away from + charges
  if (knobs.hydration <= 0) return
  const r = Math.max(d, w.r + ion.r), h = 1 - r / HYD_RANGE
  if (h <= 0) return
  const f = knobs.hydration * Math.abs(ion.q) * h * h
  w.fx -= f * ux; w.fy -= f * uy; ion.fx += f * ux; ion.fy += f * uy
}
// The dipole (O → H side) swings toward the local field: O faces cations, H faces anions. With no
// ion nearby it keeps tumbling at its own spin.
function turnDipole(p) {
  const e = Math.hypot(p.ex, p.ey)
  if (e > 1e-3) {
    let da = Math.atan2(p.ey, p.ex) - p.ang
    da -= 2 * Math.PI * Math.round(da / (2 * Math.PI))
    p.ang += da * Math.min(0.5, e)
  } else p.ang += p.spin
}

function growStep(S) {
  const { ions, lattice, rand } = S, reach = BOND_REACH + Math.max(knobs.capture, knobs.hop) + 2
  for (let i = ions.length - 1; i >= 0; i--) {
    const p = ions[i]
    if (p.sp === 'W' || p.prot || p.x - reach > surfaceAt(S.front, p.y)) continue   // HPO₄²⁻ can't fill a PO₄ site; open sites are within BOND_REACH of a filled one
    // Touching the crystal? Then it can also hop (surface diffusion) to an open site within knobs.hop.
    let touching = false
    if (knobs.hop > 0) eachSiteNear(S, p, s => {
      const rr = p.r + SITE_KINDS[s.kind].r + 2, ex = s.x - p.x, ey = wrapDy(s.y - p.y)
      if (ex * ex + ey * ey < rr * rr) touching = true
    })
    const hop = touching ? Math.min(knobs.hop, SG) : 0   // eachSiteNear reaches ≥ SG px
    let best = null, bd = 0   // bd: how far inside its capture distance the best site is
    eachSiteNear(S, p, s => {
      if (s.species !== p.sp) return
      const cap = Math.max(knobs.capture + s.slack, hop), ex = s.x - p.x, ey = wrapDy(s.y - p.y), d2 = ex * ex + ey * ey
      if (d2 >= cap * cap) return
      const inside = cap - Math.sqrt(d2)
      if (inside > bd && isOpen(lattice, s)) { bd = inside; best = s }
    }, false)
    if (!best) { p.visit = -1; continue }
    if (best.id === p.visit) continue   // already had its chance at this site on this visit
    p.visit = best.id
    if (rand() >= knobs.stick) continue
    fillSite(lattice, best)
    ions.splice(i, 1)
    S.attached[p.sp]++
    S.settling.push({ id: best.id, sp: p.sp, x: p.x, y: p.y, t0: S.step }); S.settleKey++
  }
  if (S.latticeVersion !== lattice.version) refreshLattice(S)
}

function dissolveStep(S) {
  const { ions, lattice, rand } = S
  // Acid: H⁺ at an exposed OH⁻ / PO₄³⁻ site
  if (knobs.acid > 0) for (let i = ions.length - 1; i >= 0; i--) {
    const p = ions[i]
    if (p.sp !== 'H' || p.x - p.r - ACID_CONTACT > surfaceAt(S.front, p.y)) continue
    let best = null, bg = ACID_CONTACT   // bg: smallest gap between the H⁺ and a site's edge
    eachSiteNear(S, p, s => {
      if (s.species === 'Ca') return
      const gap = Math.hypot(s.x - p.x, wrapDy(s.y - p.y)) - p.r - SITE_KINDS[s.kind].r
      if (gap < bg && !s.prot && isExposed(lattice, s)) { bg = gap; best = s }
    })
    if (!best) { p.visit = -1; continue }
    if (best.id === p.visit) continue
    p.visit = best.id
    if (rand() >= knobs.acid) continue
    const hAng = Math.atan2(wrapDy(p.y - best.y), p.x - best.x)   // the side the H⁺ came from
    ions.splice(i, 1); S.acid++
    if (best.species === 'OH') {   // → H₂O, which leaves
      emptySite(lattice, best); S.dissolved.OH++
      if (knobs.water) releaseIon(S, best, 'W')
      else S.flashes.push({ x: best.x, y: best.y, ang: hAng, t0: S.step })
    } else {   // the H⁺ glides onto the oxygen facing it (drawing: hFrom, hT0)
      best.prot = true; best.hAng = hAng; best.hFrom = { x: p.x, y: p.y }; best.hT0 = S.step; lattice.version++
    }
  }
  // Detach: every exposed site can let go, less often the more filled bonds hold it
  if (knobs.detach > 0) for (const s of lattice.sites) {
    const k = knobs.detach * knobs.bondHold ** filledNbrs(lattice, s) * (s.prot ? knobs.protBoost : 1)
    if (!isExposed(lattice, s) || rand() >= k) continue
    const prot = s.prot
    emptySite(lattice, s)
    S.dissolved[s.species]++
    releaseIon(S, s, s.species, prot)
  }
  // HPO₄²⁻ → H⁺ + PO₄³⁻, in the solution and on the surface
  const kOff = deprotRate()
  for (const p of S.ions) if (p.prot && rand() < kOff) deprotonate(S, p)
  for (const s of lattice.sites) if (s.prot && s.filled && rand() < kOff) {
    s.prot = false; lattice.version++
    const d = SITE_KINDS[s.kind].r + SPECIES.H.r + 1
    const h = newIon('H', s.x + Math.cos(s.hAng) * d, wrapY(s.y + Math.sin(s.hAng) * d), rand)
    h.vx = Math.abs(h.vx) * Math.sign(Math.cos(s.hAng) || 1); h.visit = s.id
    S.ions.push(h)
  }
  if (S.latticeVersion !== lattice.version) refreshLattice(S)
}
// A site's ion goes back into the solution where the site was, moving off the crystal (+x). It may not
// re-attach to the same site until it has left capture range (p.visit).
function releaseIon(S, site, sp = site.species, prot = false) {
  const p = newIon(sp, site.x, site.y, S.rand)
  p.vx = Math.abs(p.vx); p.visit = site.id
  if (prot) { p.prot = true; p.hAng = site.hAng; p.q = -2 }
  S.ions.push(p)
}

// H⁺ meets OH⁻ or PO₄³⁻ in the solution (contact = touching, + 1 px).
function solutionAcid(S) {
  const gone = new Set(), { rand } = S
  eachIonPair(S, ionGrid(S), (a, b) => {
    const h = a.sp === 'H' ? a : b.sp === 'H' ? b : null, o = h === a ? b : a
    if (!h || gone.has(h) || gone.has(o) || (o.sp !== 'OH' && !(o.sp === 'PO4' && !o.prot))) return
    const ex = o.x - h.x, ey = wrapDy(o.y - h.y), rr = h.r + o.r + 1
    if (ex * ex + ey * ey >= rr * rr || rand() >= knobs.protonate) return
    gone.add(h)
    if (o.sp === 'OH') {   // H⁺ + OH⁻ → H₂O
      gone.add(o)
      if (knobs.water) { const w = newIon('W', o.x, o.y, rand); w.vx = (h.vx * h.m + o.vx * o.m) / w.m / 2; w.vy = (h.vy * h.m + o.vy * o.m) / w.m / 2; S.newWater.push(w) }
      else S.flashes.push({ x: o.x, y: o.y, ang: Math.atan2(-ey, -ex), t0: S.step })
      S.neutralized++
    } else {               // H⁺ + PO₄³⁻ → HPO₄²⁻
      o.prot = true; o.q = -2; o.hAng = Math.atan2(-ey, -ex)
      S.protonated++
    }
  })
  if (gone.size) S.ions = S.ions.filter(p => !gone.has(p))
  if (S.newWater.length) { S.ions.push(...S.newWater); S.newWater.length = 0 }
  S.flashes = S.flashes.filter(f => S.step - f.t0 < FLASH_STEPS)
}
export const FLASH_STEPS = 30
const ACID_CONTACT = 1.5   // px: an H⁺ reacts with a crystal site only when this close to touching it
// ── Visible water ────────────────────────────────────────────────────────────────────────────────
export const VW_SHELL = 6
const VW_SURF = 12   // px from a surface ion's edge that water is drawn to it (wider than VW_SHELL: the face collects a layer)
const VW_DENSITY = 0.24, VW_DAMP = 0.85   // area fraction; velocity memory; px from an ion's edge it orients within
function stepVisualWater(S) {
  const rW = SPECIES.W.r, n = Math.round(VW_DENSITY * S.freeArea / (Math.PI * rW * rW)), rand = S.rand
  const spot = () => { const y = rand() * SIM_H, x0 = surfaceAt(S.hFront, y); return { x: x0 + rand() * (SIM_W - rW - x0), y, vx: 0, vy: 0, ang: rand() * 2 * Math.PI, spin: gauss(rand) * 0.05 } }
  const W = S.vwater ??= []
  while (W.length < n) W.push(spot())
  while (W.length > n) W.splice(Math.floor(rand() * W.length), 1)
  // Liquid jiggle (damped random kicks), scaled with temperature
  const kick = 0.25 * knobs.speed * Math.sqrt(1 - VW_DAMP * VW_DAMP)
  for (const w of W) {
    w.vx = w.vx * VW_DAMP + gauss(rand) * kick; w.vy = w.vy * VW_DAMP + gauss(rand) * kick
    w.x += w.vx; w.y = wrapY(w.y + w.vy)
    if (w.x > SIM_W - rW) { w.x = SIM_W - rW; w.vx = -Math.abs(w.vx) }
    const xf = surfaceAt(S.hFront, w.y); if (w.x < xf) { w.x = xf; w.vx = Math.abs(w.vx) }
  }
  // Ions: water moves aside, and turns toward the nearest ion it is shelling
  const C = 16, gc = Math.ceil(SIM_W / C), gr = Math.floor(SIM_H / C), ch = SIM_H / gr, cells = new Map()
  const key = (x, y) => Math.min(gr - 1, Math.floor(y / ch)) * gc + Math.max(0, Math.min(gc - 1, Math.floor(x / C)))
  for (const p of S.ions) if (p.sp !== 'W') { const k = key(p.x, p.y); (cells.get(k) ?? cells.set(k, []).get(k)).push(p) }
  for (const w of W) {
    const cx = Math.floor(w.x / C), cy = Math.min(gr - 1, Math.floor(w.y / ch))
    let near = null, nd = VW_SHELL
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const list = cells.get(((cy + dy + gr) % gr) * gc + Math.max(0, Math.min(gc - 1, cx + dx)))
      if (list) for (const p of list) {
        const ex = w.x - p.x, ey = wrapDy(w.y - p.y), d = Math.hypot(ex, ey) || 1e-6, gap = d - p.r - rW
        if (gap < 0) { w.x += ex / d * -gap; w.y = wrapY(w.y + ey / d * -gap) }
        if (gap < nd) { nd = gap; near = { p, ex, ey } }
      }
    }
    // Exposed surface ions of the crystal: water hydrates them too — the pull behind Detach
    // (reach VW_SURF, and a surface ion wins over a free one unless the free one is much closer)
    if (w.x - rW - VW_SURF < surfaceAt(S.front, w.y)) eachSiteNear(S, w, site => {
      const ex = w.x - site.x, ey = wrapDy(w.y - site.y), d = Math.hypot(ex, ey) || 1e-6, gap = d - SITE_KINDS[site.kind].r - rW
      if (gap < 0) { w.x += ex / d * -gap; w.y = wrapY(w.y + ey / d * -gap) }
      if (gap < VW_SURF && gap - 3 < nd && (!near?.q || gap < near.gap) && isExposed(S.lattice, site)) { nd = gap; near = { p: site, q: chargeOf(site.species), ex, ey, d, gap } }
    })
    w.ion = near?.p ?? null; w.gap = nd   // for the Water–ion lenses (drawEnamel): an ion or a surface site
    w.q = near ? near.q ?? near.p.q : 0
    if (near) {
      // dipole O → H along the field: away from a cation, toward an anion
      const t = Math.atan2(near.ey, near.ex) + (w.q > 0 ? 0 : Math.PI)
      let da = t - w.ang; da -= 2 * Math.PI * Math.round(da / (2 * Math.PI)); w.ang += da * 0.3
      // and drawn into contact: shells and the layer on the crystal face pack in (drawing only)
      const d = near.d ?? Math.hypot(near.ex, near.ey), pull = Math.min(nd, 0.15 * Math.max(0, nd)) / (d || 1)
      w.x -= near.ex * pull; w.y = wrapY(w.y - near.ey * pull)
    } else w.ang += w.spin
  }
  // Water–water: one relaxation pass so molecules don't overlap
  const C2 = 2 * rW, g2 = new Map(), gc2 = Math.ceil(SIM_W / C2), gr2 = Math.floor(SIM_H / C2), ch2 = SIM_H / gr2
  W.forEach((w, i) => { const k = Math.min(gr2 - 1, Math.floor(w.y / ch2)) * gc2 + Math.max(0, Math.min(gc2 - 1, Math.floor(w.x / C2))); (g2.get(k) ?? g2.set(k, []).get(k)).push(i) })
  for (let i = 0; i < W.length; i++) {
    const a = W[i], cx = Math.floor(a.x / C2), cy = Math.min(gr2 - 1, Math.floor(a.y / ch2))
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const list = g2.get(((cy + dy + gr2) % gr2) * gc2 + Math.max(0, Math.min(gc2 - 1, cx + dx)))
      if (list) for (const j of list) {
        if (j <= i) continue
        const b = W[j], ex = b.x - a.x, ey = wrapDy(b.y - a.y), d = Math.hypot(ex, ey)
        if (d >= C2 || d < 1e-6) continue
        const push = (C2 - d) / 2 / d
        a.x -= ex * push; a.y = wrapY(a.y - ey * push); b.x += ex * push; b.y = wrapY(b.y + ey * push)
      }
    }
  }
}

// Remove the fraction `share` of the ions matching `match`, picked at random from the whole solution.
function thinOut(S, match, share) {
  const idx = []
  for (let i = 0; i < S.ions.length; i++) if (match(S.ions[i])) idx.push(i)
  let n = Math.round(idx.length * share)
  if (n <= 0) return
  const drop = new Set()
  while (n-- > 0) { const k = Math.floor(S.rand() * idx.length); drop.add(idx[k]); idx[k] = idx[idx.length - 1]; idx.pop() }
  S.ions = S.ions.filter((_, i) => !drop.has(i))
}
// HPO₄²⁻ → H⁺ + PO₄³⁻: the H⁺ goes back into the solution on the side it sat on.
function deprotonate(S, p) {
  p.prot = false; p.q = SPECIES.PO4.charge
  const d = p.r + SPECIES.H.r + 1, h = newIon('H', p.x + Math.cos(p.hAng) * d, wrapY(p.y + Math.sin(p.hAng) * d), S.rand)
  h.vx += Math.cos(p.hAng) * 0.5; h.vy += Math.sin(p.hAng) * 0.5
  S.ions.push(h)
}

export function countIons(S) {
  const c = { H: 0, OH: 0, Ca: 0, PO4: 0, HPO4: 0, W: 0 }
  for (const p of S.ions) c[p.prot ? 'HPO4' : p.sp]++
  if (S.vwater) c.W = S.vwater.length
  return c
}
export function countSites(lattice) {
  const c = { OH: [0, 0], CaII: [0, 0], PO4: [0, 0], CaI: [0, 0] }   // [filled, total]
  for (const s of lattice.sites) { c[s.kind][1]++; if (s.filled) c[s.kind][0]++ }
  return c
}
