// drawEnamel.js — draws the crystal wall and the solution in the glass sim's "particles and fields"
// style (ported from glass v4 particles/renderer.js):
//   · atoms are flat discs with a thin rim (phosphate: a flat tetrahedron — triangle + apex edges)
//   · FIELDS: a tapered lens between every interacting pair, drawn into an offscreen layer, blurred
//     and composited ('screen' on dark, 'multiply' on light). Colour runs warm grey → violet →
//     magenta → pink with the interaction energy: the crystal's own bonds sit at grey; an ion
//     pulled toward another ion or a surface site glows violet → pink as it gets closer.
//   · CHARGE (optional): blue halo on positive ions / sites, orange on negative — over the atoms.
//
//   drawEnamel(canvas, S, { darkMode, showField, showCharge, fieldBlur, chargeLite })
//
//   · SETTLING: an ion that just attached glides from where it was into its site (S.settling), easing
//     out as it arrives, its colour fading from the solution ion to the site's; its crystal bonds
//     fade in with it. Those sites are left out of the cached crystal layers until they land.
//
// World coords: the box (SIM_W × SIM_H) is fitted into the canvas and centred. The crystal (hex
// bounds, bond lenses, atoms) only changes with the lattice, so it is drawn into cached layers.
import { SIM_W, SIM_H, RES_W, R, KT } from './config.js'
import { FLASH_STEPS, VW_SHELL } from './solution.js'
import { SPECIES, SITE_KINDS, chargeOf } from './species.js'
import { cellCorners } from './hapLattice.js'
import { knobs } from './knobs.js'
import { effectiveDpr } from '../shared/display.js'

export const THEME = {
  dark:  { bg: '#1a1a1a', page: '#111', cellFill: 'rgba(225,220,205,0.035)', cellLine: 'rgba(200,196,188,0.30)', star: 'rgba(200,196,188,0.16)',
           res: 'rgba(120,170,220,0.06)', rim: 'rgba(255,255,255,0.40)', field: 'screen' },
  light: { bg: '#ede8df', page: '#e2ddd3', cellFill: 'rgba(255,255,255,0.45)', cellLine: 'rgba(80,76,68,0.40)', star: 'rgba(80,76,68,0.22)',
           res: 'rgba(60,120,180,0.07)', rim: 'rgba(0,0,0,0.25)', field: 'multiply' },
}
const wrapDy = dy => dy > SIM_H / 2 ? dy - SIM_H : dy < -SIM_H / 2 ? dy + SIM_H : dy

// ── Field colour (glass bond-strain ramp) ───────────────────────────────────────────────────────
const STOPS_DARK  = [[0, 200, 196, 188], [0.15, 195, 90, 255], [0.40, 240, 30, 225], [1, 255, 70, 185]]
const STOPS_LIGHT = [[0,  96,  92,  84], [0.15, 150, 50, 210], [0.40, 200, 20, 170], [1, 220, 40, 140]]   // dark enough to show under 'multiply'
function fieldRGB(t, dark) {
  const st = dark ? STOPS_DARK : STOPS_LIGHT
  t = Math.max(0, Math.min(1, t))
  for (let k = 0; k < st.length - 1; k++) {
    const [, r0, g0, b0] = st[k], [t1, r1, g1, b1] = st[k + 1], t0 = st[k][0]
    if (t <= t1) { const u = (t - t0) / (t1 - t0); return `rgb(${Math.round(r0 + (r1 - r0) * u)},${Math.round(g0 + (g1 - g0) * u)},${Math.round(b0 + (b1 - b0) * u)})` }
  }
  return `rgb(${st[st.length - 1].slice(1).join(',')})`
}
// Tapered lens centred on the pair's midpoint, tapering to points short of each atom (glass fillLens).
function lensPath(ctx, ax, ay, bx, by, bondRound) {
  const len = Math.hypot(bx - ax, by - ay)
  if (len < 0.5) return false
  const ux = (bx - ax) / len, uy = (by - ay) / len, px = -uy, py = ux
  const mx = (ax + bx) / 2, my = (ay + by) / 2, halfL = len * 0.40
  const r = Math.min(bondRound, halfL * 0.65), cp = halfL * 0.45
  ctx.beginPath()
  ctx.moveTo(mx - halfL * ux, my - halfL * uy)
  ctx.bezierCurveTo(mx - cp * ux + r * px, my - cp * uy + r * py, mx + cp * ux + r * px, my + cp * uy + r * py, mx + halfL * ux, my + halfL * uy)
  ctx.bezierCurveTo(mx + cp * ux - r * px, my + cp * uy - r * py, mx - cp * ux - r * px, my - cp * uy - r * py, mx - halfL * ux, my - halfL * uy)
  ctx.closePath()
  return true
}
// Interaction energy u → field strength 0..1 (0 = grey, 1 = hot pink) and lens opacity.
const fieldT = u => Math.min(1, u / (1.5 * KT * knobs.speed * knobs.speed))
const fieldAlpha = u => Math.min(1, 0.25 + 1.5 * fieldT(u))

// ── Atoms ───────────────────────────────────────────────────────────────────────────────────────
// Draws one particle centred at (x, y) in the current transform's units. key: an ion species
// (H, OH, Ca, PO4), or with isSite a site kind (OH, CaII, PO4, CaI).
export function drawParticle(ctx, key, isSite, x, y, rim, ang = Math.PI / 2) {
  const d = isSite ? SITE_KINDS[key] : SPECIES[key]
  const species = isSite ? d.species : key
  if (species === 'W') { drawWater(ctx, x, y, ang, d, rim); return }
  ctx.fillStyle = d.color; ctx.strokeStyle = rim
  const a0 = ctx.globalAlpha   // callers may fade a particle; scale the sprite's own alphas by it
  if (species === 'PO4') {   // flat tetrahedron seen from above: triangle + the three edges up to the apex
    const r = d.r, v = [0, 1, 2].map(k => { const a = (-90 + 120 * k) * Math.PI / 180; return [x + r * Math.cos(a), y + r * Math.sin(a) + r * 0.1] })
    ctx.globalAlpha = a0 * 0.88
    ctx.beginPath(); ctx.moveTo(v[0][0], v[0][1]); ctx.lineTo(v[1][0], v[1][1]); ctx.lineTo(v[2][0], v[2][1]); ctx.closePath(); ctx.fill()
    ctx.globalAlpha = a0; ctx.lineJoin = 'round'; ctx.stroke()
    ctx.globalAlpha = a0 * 0.55; ctx.beginPath()
    for (const p of v) { ctx.moveTo(x, y); ctx.lineTo(p[0], p[1]) }
    ctx.stroke(); ctx.globalAlpha = a0
    return
  }
  ctx.globalAlpha = a0 * 0.88
  ctx.beginPath(); ctx.arc(x, y, d.r, 0, Math.PI * 2); ctx.fill()
  ctx.globalAlpha = a0; ctx.stroke()
}
// Water: an O disc with two small H at ±52° about the dipole direction ang (O → H side).
const WATER_H = '#f2f2f2', H_SPLAY = 52 * Math.PI / 180
function drawWater(ctx, x, y, ang, d, rim) {
  ctx.strokeStyle = rim
  ctx.fillStyle = WATER_H
  for (const da of [-H_SPLAY, H_SPLAY]) {
    const hx = x + Math.cos(ang + da) * d.r * 0.95, hy = y + Math.sin(ang + da) * d.r * 0.95
    ctx.beginPath(); ctx.arc(hx, hy, d.r * 0.5, 0, Math.PI * 2); ctx.fill()
  }
  ctx.fillStyle = d.color
  ctx.beginPath(); ctx.arc(x, y, d.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
}
// The H on a protonated phosphate (HPO₄²⁻): on the oxygen — the triangle corner — that faces angle ang
// (the side the H⁺ came from), one bond length out from the phosphate. The bond itself is a field
// lens like every other bond (hBondLenses, drawn in the live field layer), not drawn here.
// from = { x, y, e }: while e < 1 the H is still gliding in from (x, y).
const PO4_CORNERS = [0, 1, 2].map(k => (-90 + 120 * k) * Math.PI / 180)   // as drawParticle's triangle
function protonSpot(x, y, ang, r) {
  let best = PO4_CORNERS[0], bd = Infinity
  for (const a of PO4_CORNERS) { let d = Math.abs(a - ang) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d; if (d < bd) { bd = d; best = a } }
  const d = r + SPECIES.H.r * 0.85 + 1.5
  return { hx: x + Math.cos(best) * d, hy: y + Math.sin(best) * d + r * 0.1 }
}
function drawProton(ctx, x, y, ang, r, rim, from = null) {
  const { hx: tx, hy: ty } = protonSpot(x, y, ang, r), e = from ? from.e : 1
  const hx = from ? from.x + (tx - from.x) * e : tx, hy = from ? from.y + (ty - from.y) * e : ty
  ctx.lineWidth = 0.5
  ctx.fillStyle = SPECIES.H.color; ctx.strokeStyle = rim
  ctx.beginPath(); ctx.arc(hx, hy, SPECIES.H.r * 0.85, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
}
const H_GLIDE = 10   // steps for an H⁺ to glide onto the oxygen
// O–H bond lenses for every protonated phosphate (on the surface and free), into the live field layer.
// The ramp is energy, as for every lens: a bond at its natural length holds none, so it is grey like
// the crystal's bonds; stretched, it holds energy ∝ stretch² (a spring), so while the H is still gliding
// in from further out the lens is pink, cooling to grey as it settles. Fades in with the glide.
const bondEnergyT = (len, rest) => Math.min(1, (2 * (len - rest) / rest) ** 2)
function hBondLenses(f, S, darkMode) {
  for (const site of S.lattice.sites) {
    if (!site.prot || !site.filled) continue
    const e = site.hFrom ? easeOut(Math.min(1, (S.step - site.hT0) / H_GLIDE)) : 1
    const r = SITE_KINDS[site.kind].r, { hx: tx, hy: ty } = protonSpot(site.x, site.y, site.hAng, r)
    const fy = site.hFrom ? site.y + wrapDy(site.hFrom.y - site.y) : ty
    const hx = site.hFrom ? site.hFrom.x + (tx - site.hFrom.x) * e : tx, hy = site.hFrom ? fy + (ty - fy) * e : ty
    f.globalAlpha = e
    f.fillStyle = fieldRGB(bondEnergyT(Math.hypot(hx - site.x, hy - site.y), Math.hypot(tx - site.x, ty - site.y)), darkMode)
    for (const shift of SHIFTS) if (lensPath(f, site.x, site.y + shift, hx, hy + shift, 4)) f.fill()
  }
  f.globalAlpha = 1
  f.fillStyle = fieldRGB(0, darkMode)   // free HPO₄²⁻: always at its natural length, no stored energy
  for (const p of S.ions) {
    if (!p.prot) continue
    const { hx, hy } = protonSpot(p.x, p.y, p.hAng, p.r)
    if (lensPath(f, p.x, p.y, hx, hy, 4)) f.fill()
  }
}
const CHARGE_POS = '62,127,214', CHARGE_NEG = '231,131,42'   // glass: blue halo (+), orange halo (−)
function drawHalo(ctx, x, y, q, r, lite) {
  const rgb = q > 0 ? CHARGE_POS : CHARGE_NEG, cr = r + 4
  if (lite) { ctx.fillStyle = `rgba(${rgb},0.4)`; ctx.beginPath(); ctx.arc(x, y, cr - 1, 0, Math.PI * 2); ctx.fill(); return }
  const g = ctx.createRadialGradient(x, y, 0, x, y, cr)
  g.addColorStop(0, `rgba(${rgb},0.6)`); g.addColorStop(1 / cr, `rgba(${rgb},0.6)`); g.addColorStop(1, `rgba(${rgb},0)`)
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, cr, 0, Math.PI * 2); ctx.fill()
}

// ── Layers ──────────────────────────────────────────────────────────────────────────────────────
const layers = new Map()
function layer(name, w, h) {
  let L = layers.get(name)
  if (!L) { L = { cv: document.createElement('canvas'), key: null }; layers.set(name, L) }
  if (L.cv.width !== w || L.cv.height !== h) { L.cv.width = w; L.cv.height = h; L.key = null }
  return L
}
const SHIFTS = [-SIM_H, 0, SIM_H]   // y wraps: anything near the top / bottom is drawn twice

// Crystal base (opaque): background, cell fill + dashed hexagon bounds + Ca(II) star, then the
// crystal's bond lenses (grey), blurred and composited exactly as the live field is.
function crystalBase(S, w, h, tf, opt) {
  const { lattice } = S, T = THEME[opt.theme]
  const L = layer('base', w, h), key = `${lattice.version}|${S.settleKey}|${opt.theme}|${opt.showField}|${opt.fieldBlur}|${tf.s}`
  const moving = settlingIds(S)
  if (L.key === key) return L.cv
  const g = L.cv.getContext('2d')
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = T.page; g.fillRect(0, 0, w, h)
  g.setTransform(tf.s, 0, 0, tf.s, tf.ox, tf.oy)
  g.fillStyle = T.bg; g.fillRect(0, 0, SIM_W, SIM_H)
  const rg = g.createLinearGradient(SIM_W - RES_W, 0, SIM_W, 0)   // reservoir: a faint band at the right
  rg.addColorStop(0, 'rgba(0,0,0,0)'); rg.addColorStop(1, T.res)
  g.fillStyle = rg; g.fillRect(SIM_W - RES_W, 0, RES_W, SIM_H)
  g.save(); g.beginPath(); g.rect(0, 0, SIM_W, SIM_H); g.clip()
  g.lineWidth = 0.6; g.setLineDash([3, 3])
  // Growing cells get an outline (no fill) once a site of their own fills — not just a corner they share with the wall.
  const own = s => s.filled && s.cells.every(id => !lattice.cells[id].solid)
  const started = lattice.cells.map(c => c.solid || c.sites.some(id => own(lattice.sites[id])))
  for (const shift of SHIFTS) for (const cell of lattice.cells) {
    if (!started[cell.id] || cell.cy + shift < -R || cell.cy + shift > SIM_H + R) continue
    const pts = cellCorners(cell)
    g.beginPath(); pts.forEach(([x, y], k) => { if (k) g.lineTo(x, y + shift); else g.moveTo(x, y + shift) }); g.closePath()
    if (cell.solid) { g.fillStyle = T.cellFill; g.fill() }
    g.strokeStyle = T.cellLine; g.stroke()
    const ring = cell.sites.map(id => lattice.sites[id]).filter(s => s.kind === 'CaII')
    g.strokeStyle = T.star
    for (const tri of [[0, 2, 4], [1, 3, 5]]) {
      g.beginPath(); tri.forEach((k, n) => { const s = ring[k]; if (n) g.lineTo(s.x, s.y + shift); else g.moveTo(s.x, s.y + shift) }); g.closePath(); g.stroke()
    }
  }
  g.setLineDash([]); g.restore()
  if (opt.showField) {
    const F = layer('crystalField', w, h), f = F.cv.getContext('2d')
    f.setTransform(1, 0, 0, 1, 0, 0); f.clearRect(0, 0, w, h)
    f.setTransform(tf.s, 0, 0, tf.s, tf.ox, tf.oy)
    f.save(); f.beginPath(); f.rect(0, 0, SIM_W, SIM_H); f.clip()
    f.fillStyle = fieldRGB(0, opt.theme === 'dark')
    for (const [ia, ib] of lattice.bonds) {
      const a = lattice.sites[ia], b = lattice.sites[ib]
      if (!a.filled || !b.filled || moving.has(ia) || moving.has(ib)) continue
      const by = a.y + wrapDy(b.y - a.y)
      for (const shift of SHIFTS) {
        if (a.y + shift < -30 || a.y + shift > SIM_H + 30) continue
        if (lensPath(f, a.x, a.y + shift, b.x, by + shift, 4)) f.fill()
      }
    }
    f.restore()
    composite(g, F.cv, opt)
  }
  L.key = key
  return L.cv
}
// Crystal atoms (+ their charge halos), transparent, drawn over the live field.
function crystalAtoms(S, w, h, tf, opt) {
  const { lattice } = S, T = THEME[opt.theme]
  const L = layer('atoms', w, h), key = `${lattice.version}|${S.settleKey}|${opt.theme}|${opt.showCharge}|${opt.chargeLite}|${tf.s}`
  const moving = settlingIds(S)
  if (L.key === key) return L.cv
  const g = L.cv.getContext('2d')
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h)
  g.setTransform(tf.s, 0, 0, tf.s, tf.ox, tf.oy)
  g.save(); g.beginPath(); g.rect(0, 0, SIM_W, SIM_H); g.clip()
  g.lineWidth = 0.5
  for (const shift of SHIFTS) for (const s of lattice.sites) {
    if (!s.filled || moving.has(s.id) || s.y + shift < -10 || s.y + shift > SIM_H + 10) continue
    drawParticle(g, s.kind, true, s.x, s.y + shift, T.rim)
  }
  if (opt.showCharge) for (const shift of SHIFTS) for (const s of lattice.sites) {
    if (!s.filled || moving.has(s.id) || s.y + shift < -12 || s.y + shift > SIM_H + 12) continue
    drawHalo(g, s.x, s.y + shift, chargeOf(s.species), SITE_KINDS[s.kind].r, opt.chargeLite)
  }
  g.restore()
  L.key = key
  return L.cv
}
// Water–ion (hydration) lenses: each visible water molecule shelling a free ion or an exposed surface
// ion of the crystal (the pull behind Detach), coloured like every lens by interaction energy — rising
// as it gets closer and with the charge (|q|/3, so phosphate runs warmest, H⁺ coolest). Drawing only.
function hydrationLenses(f, S, darkMode) {
  for (const wm of S.vwater) {
    const p = wm.ion
    if (!p || (p.filled === false)) continue   // a site that just left: the lens moves to the free ion next step
    const t = Math.max(0, 1 - Math.max(0, wm.gap) / VW_SHELL) * Math.abs(wm.q) / 3
    f.globalAlpha = 0.35 + 0.65 * t
    f.fillStyle = fieldRGB(0.15 + 0.85 * t, darkMode)
    if (lensPath(f, wm.x, wm.y, p.x, wm.y + wrapDy(p.y - wm.y), 3)) f.fill()
  }
  f.globalAlpha = 1
}

// ── Settling ────────────────────────────────────────────────────────────────────────────────────
const settlingIds = S => new Set(S.settling.map(g => g.id))
const easeOut = t => 1 - (1 - t) ** 3
// Where each settling ion is drawn now: from its last free position to its site, easing out.
function settlePositions(S) {
  const out = []
  for (const g of S.settling) {
    const site = S.lattice.sites[g.id]
    const e = easeOut(Math.min(1, (S.step - g.t0) / Math.max(1, knobs.settle)))
    const dy = wrapDy(site.y - g.y)
    out.push({ g, site, e, x: g.x + (site.x - g.x) * e, y: g.y + dy * e })
  }
  return out
}

// Field layer → target: blurred (unless the quality tier turns it off) and blended.
function composite(ctx, cv, opt) {
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0)
  if (opt.fieldBlur) ctx.filter = 'blur(2px)'
  ctx.globalCompositeOperation = THEME[opt.theme].field
  ctx.drawImage(cv, 0, 0)
  ctx.restore()
}

// ── Frame ───────────────────────────────────────────────────────────────────────────────────────
export function drawEnamel(canvas, S, { darkMode = true, showField = true, showCharge = false, fieldBlur = true, chargeLite = false } = {}) {
  if (!canvas || !canvas.clientWidth) return
  const dpr = effectiveDpr()
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr)
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
  const opt = { theme: darkMode ? 'dark' : 'light', showField, showCharge, fieldBlur, chargeLite }
  const T = THEME[opt.theme]
  const s = Math.min(w / SIM_W, h / SIM_H)
  const tf = { s, ox: Math.round((w - SIM_W * s) / 2), oy: Math.round((h - SIM_H * s) / 2) }
  const ctx = canvas.getContext('2d')
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.drawImage(crystalBase(S, w, h, tf, opt), 0, 0)

  // Live field: lenses between attracting ion–ion and ion–surface-site pairs
  const showHyd = knobs.showHydration && S.vwater
  if (showField || showHyd) {
    const F = layer('liveField', w, h), f = F.cv.getContext('2d')
    f.setTransform(1, 0, 0, 1, 0, 0); f.clearRect(0, 0, w, h)
    f.setTransform(s, 0, 0, s, tf.ox, tf.oy)
    if (showHyd) hydrationLenses(f, S, darkMode)
  }
  if (showField) {
    const f = layer('liveField', w, h).cv.getContext('2d')
    hBondLenses(f, S, darkMode)
    for (const { site, e, x, y } of settlePositions(S)) {   // a settling ion's crystal bonds fade in
      f.globalAlpha = e
      f.fillStyle = fieldRGB(0, darkMode)
      for (const id of site.nbrs) {
        const o = S.lattice.sites[id]
        if (o.filled && lensPath(f, x, y, o.x, y + wrapDy(o.y - y), 4)) f.fill()
      }
    }
    for (const l of S.links) {
      const a = l.a, b = l.site ?? l.b
      const by = a.y + wrapDy(b.y - a.y)
      f.globalAlpha = fieldAlpha(l.u)
      f.fillStyle = fieldRGB(fieldT(l.u), darkMode)
      if (lensPath(f, a.x, a.y, b.x, by, 4)) f.fill()
      const ghost = a.y < RANGE_GHOST ? SIM_H : a.y > SIM_H - RANGE_GHOST ? -SIM_H : 0   // wrap copy
      if (ghost && lensPath(f, a.x, a.y + ghost, b.x, by + ghost, 4)) f.fill()
    }
    f.globalAlpha = 1
  }
  if (showField || showHyd) {
    ctx.save(); ctx.beginPath(); ctx.rect(tf.ox, tf.oy, SIM_W * s, SIM_H * s); ctx.clip()
    composite(ctx, layer('liveField', w, h).cv, opt)
    ctx.restore()
  }

  ctx.drawImage(crystalAtoms(S, w, h, tf, opt), 0, 0)
  {   // acid on the surface: the H bonded to protonated phosphates (live: it glides in, and comes and goes)
    ctx.save()
    ctx.beginPath(); ctx.rect(tf.ox, tf.oy, SIM_W * s, SIM_H * s); ctx.clip()
    ctx.setTransform(s, 0, 0, s, tf.ox, tf.oy)
    for (const site of S.lattice.sites) {
      if (!site.prot || !site.filled) continue
      const e = site.hFrom ? easeOut(Math.min(1, (S.step - site.hT0) / H_GLIDE)) : 1
      for (const shift of SHIFTS) {
        if (site.y + shift < -12 || site.y + shift > SIM_H + 12) continue
        const from = e < 1 ? { x: site.hFrom.x, y: site.y + shift + wrapDy(site.hFrom.y - site.y), e } : null
        drawProton(ctx, site.x, site.y + shift, site.hAng, SITE_KINDS[site.kind].r, T.rim, from)
      }
    }
    ctx.restore()
  }
  if (S.settling.length) {   // settling ions: solution sprite fading into the site's sprite
    ctx.save()
    ctx.beginPath(); ctx.rect(tf.ox, tf.oy, SIM_W * s, SIM_H * s); ctx.clip()
    ctx.setTransform(s, 0, 0, s, tf.ox, tf.oy)
    ctx.lineWidth = 0.5
    for (const { g, site, e, x, y } of settlePositions(S)) for (const shift of SHIFTS) {
      if (y + shift < -10 || y + shift > SIM_H + 10) continue
      ctx.globalAlpha = 1 - e; drawParticle(ctx, g.sp, false, x, y + shift, T.rim)
      ctx.globalAlpha = e;     drawParticle(ctx, site.kind, true, x, y + shift, T.rim)
    }
    ctx.restore()
  }

  // Ions
  ctx.save()
  ctx.beginPath(); ctx.rect(tf.ox, tf.oy, SIM_W * s, SIM_H * s); ctx.clip()
  ctx.setTransform(s, 0, 0, s, tf.ox, tf.oy)
  ctx.lineWidth = 0.5
  ctx.globalAlpha = WATER_ALPHA   // water first, faint: the background the ions move through
  for (const p of S.ions) if (p.sp === 'W') drawWater(ctx, p.x, p.y, p.ang, SPECIES.W, T.rim)
  if (S.vwater) for (const w of S.vwater) drawWater(ctx, w.x, w.y, w.ang, SPECIES.W, T.rim)   // visible (implicit) water
  ctx.globalAlpha = 1
  for (const p of S.ions) {
    if (p.sp === 'W') continue
    drawParticle(ctx, p.sp, false, p.x, p.y, T.rim)
    if (p.prot) drawProton(ctx, p.x, p.y, p.hAng, p.r, T.rim)
    if (p.y < p.r + 2) drawParticle(ctx, p.sp, false, p.x, p.y + SIM_H, T.rim)
    else if (p.y > SIM_H - p.r - 2) drawParticle(ctx, p.sp, false, p.x, p.y - SIM_H, T.rim)
  }
  for (const f of S.flashes) {   // H⁺ + OH⁻ → H₂O: a water molecule that fades out where they met
    ctx.globalAlpha = 0.9 * (1 - (S.step - f.t0) / FLASH_STEPS)
    drawWater(ctx, f.x, f.y, f.ang, SPECIES.W, T.rim)
  }
  ctx.globalAlpha = 1
  if (showCharge) for (const p of S.ions) if (p.q) drawHalo(ctx, p.x, p.y, p.q, p.r, chargeLite)
  ctx.restore()
}
const WATER_ALPHA = 0.45
const RANGE_GHOST = 30   // ≥ interaction range: a lens this close to the top / bottom also draws wrapped

// Legend icon for the side panel (CSS px; drawn at 2× world size).
export function legendIcon(canvas, key, isSite, darkMode) {   // key 'HPO4': phosphate + its H
  const dpr = window.devicePixelRatio || 1, k = 2, size = 22
  canvas.width = canvas.height = size * dpr
  canvas.style.width = canvas.style.height = `${size}px`
  const g = canvas.getContext('2d')
  g.setTransform(dpr * k, 0, 0, dpr * k, 0, 0); g.clearRect(0, 0, size, size)
  g.lineWidth = 0.5
  const rim = THEME[darkMode ? 'dark' : 'light'].rim, c = size / (2 * k)
  drawParticle(g, key === 'HPO4' ? 'PO4' : key, isSite, c, c, rim)
  if (key === 'HPO4') drawProton(g, c, c, -Math.PI / 4, SPECIES.PO4.r, rim)
}
