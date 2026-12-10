// hapLattice.js — the hydroxyapatite wall as a 2-D cartoon (looking down the crystal's c-axis).
//
// A honeycomb of pointy-top hexagonal cells. Each cell:
//   · OH⁻ at the centre (the hydroxyl column)
//   · 6 × Ca(II) on a small ring around it, pointing at the corners — they form the dashed star
//   · 6 × PO₄³⁻ further out, pointing at the edge midpoints
//   · Ca(I) on the 6 corners — each corner is shared by the 3 cells that meet there
// Proportions follow the reference picture, not real crystallography.
//
// Cells fill WALL_COLS + GROW_COLS columns at the left of the box; y wraps, so the wall has no top or
// bottom. The first WALL_COLS columns start filled and "solid" (part of the wall: the solution can't
// enter them). The GROW_COLS columns to their right start empty, as room for the crystal to grow.
// lattice.bonds lists the Ca–anion neighbour pairs (drawn as the crystal's grey field lenses).
// Growth: only cells touching a solid cell grow (cell.growing), so the crystal builds out one shell
// of cells at a time and never seals half-built cells in behind newer ones. fillSite fills a site and
// makes its cells solid once every site in them is filled.
// Dissolution: only exposed sites (with an empty site near them, i.e. on the crystal's boundary) can
// leave, so the crystal comes apart from the outside in; acid also needs an H⁺ to touch the site. emptySite empties one; its cells stop being solid. Column 0
// is bedrock (the rest of the tooth, off to the left): its sites never leave, so the wall can't vanish.
import { R, CELL_W, ROWS, SIM_H, WALL_COLS, GROW_COLS, BOND_REACH } from './config.js'
import { SITE_KINDS, SPECIES } from './species.js'

const RING_CAII = 0.45   // Ca(II) distance from the centre, × R
const RING_PO4  = 0.74   // PO₄ distance from the centre, × R (inside the edge, apothem = 0.866 R)
const INNER_DX  = 2      // px: a nearby site this much further left counts as on the wall side
const deg = Math.PI / 180
export const wrapY = y => ((y % SIM_H) + SIM_H) % SIM_H

// Cell centre for column c, row r (odd rows shifted half a cell right).
export const cellCentre = (c, r) => ({ cx: c * CELL_W + (r % 2 ? CELL_W / 2 : 0), cy: (r + 0.5) * 1.5 * R })

export function buildLattice({ wallCols = WALL_COLS, growCols = GROW_COLS } = {}) {
  const cells = [], sites = []
  const cornerIndex = new Map()   // rounded corner position → site id (Ca(I) is shared)
  let filled = true               // the cell being built is part of the starting wall
  const addSite = (kind, x, y, cell) => {
    const id = sites.length
    sites.push({ id, kind, species: SITE_KINDS[kind].species, x, y: wrapY(y), cells: [cell], nbrs: [], filled, prot: false, hAng: 0 })
    return id
  }
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < wallCols + growCols; c++) {
      const { cx, cy } = cellCentre(c, r)
      const id = cells.length
      filled = c < wallCols
      const cell = { id, col: c, row: r, cx, cy, solid: filled, sites: [] }
      cells.push(cell)
      cell.sites.push(addSite('OH', cx, cy, id))
      for (let k = 0; k < 6; k++) {
        const a = (30 + 60 * k) * deg   // toward the corners
        cell.sites.push(addSite('CaII', cx + RING_CAII * R * Math.cos(a), cy - RING_CAII * R * Math.sin(a), id))
      }
      for (let k = 0; k < 6; k++) {
        const a = (60 * k) * deg        // toward the edge midpoints
        cell.sites.push(addSite('PO4', cx + RING_PO4 * R * Math.cos(a), cy - RING_PO4 * R * Math.sin(a), id))
      }
      for (let k = 0; k < 6; k++) {
        const a = (30 + 60 * k) * deg
        const x = cx + R * Math.cos(a), y = wrapY(cy - R * Math.sin(a))
        const key = `${Math.round(x * 4)},${Math.round(y * 4) % Math.round(SIM_H * 4)}`
        let sid = cornerIndex.get(key)
        if (sid === undefined) { sid = addSite('CaI', x, y, id); cornerIndex.set(key, sid) }
        else { sites[sid].cells.push(id); if (filled) sites[sid].filled = true }   // shared with a wall cell
        cell.sites.push(sid)
      }
    }
  }
  const bonds = crystalBonds(sites)
  for (const [a, b] of bonds) { sites[a].nbrs.push(b); sites[b].nbrs.push(a) }
  // Per site, from the geometry with every site filled:
  //   nbrs  — bonded neighbours (Ca ↔ anion); a site held by too few filled ones can let go (solution.js)
  //   inner — the sites within BOND_REACH on the wall side (bonded or not); they fill first (isOpen)
  //   near  — every site within BOND_REACH; a filled site with an empty one among them is exposed
  //   bedrock — the site belongs to a column-0 cell and never leaves
  //   slack — how far an ion of the site's species sitting exactly on it would overlap its nearest
  //           neighbour (the cartoon packs some sites tighter than the ions), added to the capture
  //           distance so an ion pressed against that neighbour can still attach
  for (const s of sites) {
    s.inner = []; s.near = []; s.slack = 0
    s.bedrock = s.cells.some(c => cells[c].col === 0)
    const ionR = SPECIES[s.species].r
    for (const o of sites) {
      if (o === s) continue
      let dy = o.y - s.y; if (dy > SIM_H / 2) dy -= SIM_H; else if (dy < -SIM_H / 2) dy += SIM_H
      const d = Math.hypot(o.x - s.x, dy)
      if (d < BOND_REACH && o.x < s.x - INNER_DX) s.inner.push(o.id)
      if (d < BOND_REACH) s.near.push(o.id)
      s.slack = Math.max(s.slack, ionR + SITE_KINDS[o.kind].r - d)
    }
  }
  for (const cell of cells) {   // neighbouring cells share a corner Ca(I)
    const nb = new Set()
    for (const id of cell.sites) if (sites[id].kind === 'CaI') for (const c of sites[id].cells) if (c !== cell.id) nb.add(c)
    cell.nbrCells = [...nb]
  }
  const lattice = { cells, sites, bonds, version: 0 }
  updateGrowing(lattice)
  return lattice
}

// ── Growth ──────────────────────────────────────────────────────────────────────────────────────
// A cell grows (ions can attach to its sites) while it isn't solid and touches a solid cell.
export function updateGrowing(lattice) {
  for (const c of lattice.cells) c.growing = !c.solid && c.nbrCells.some(id => lattice.cells[id].solid)
}
// An empty site is open (an ion of its species can attach) when it is in a growing cell and the sites
// near it on the wall side are all filled — ignoring sites only in cells that aren't growing yet,
// which wait for this cell. Sites fill from the wall outward, so every open site faces the solution:
// nothing builds up in front of an empty site and walls it off.
const inGrowingCell = (lattice, s) => s.cells.some(id => lattice.cells[id].growing)
export function isOpen(lattice, s) {
  if (s.filled || !inGrowingCell(lattice, s)) return false
  for (const id of s.inner) { const o = lattice.sites[id]; if (!o.filled && inGrowingCell(lattice, o)) return false }
  return true
}
// Fill a site; any cell whose sites are now all filled becomes solid (part of the wall), and its
// neighbours start growing.
export function fillSite(lattice, s) {
  s.filled = true; s.prot = false
  let newSolid = false
  for (const cid of s.cells) {
    const cell = lattice.cells[cid]
    if (!cell.solid && cell.sites.every(id => lattice.sites[id].filled)) cell.solid = newSolid = true
  }
  if (newSolid) updateGrowing(lattice)
  lattice.version++
}

// ── Dissolution ─────────────────────────────────────────────────────────────────────────────────
// Filled bonded neighbours of a site.
export function filledNbrs(lattice, s) {
  let n = 0
  for (const id of s.nbrs) if (lattice.sites[id].filled) n++
  return n
}
// A filled site is exposed (it can be attacked or let go) when it isn't bedrock and a site near it is
// empty: it is on the crystal's boundary. (Requiring the whole solution side to be empty, mirroring
// isOpen, never lets acid start: the wall's face ends in Ca(I) corners slightly further out than the
// face phosphates, and acid doesn't take Ca.)
export function isExposed(lattice, s) {
  if (!s.filled || s.bedrock) return false
  for (const id of s.near) if (!lattice.sites[id].filled) return true
  return false
}
// Empty a site; its cells stop being solid (the surface moves back) and growth eligibility updates.
export function emptySite(lattice, s) {
  s.filled = false; s.prot = false
  for (const cid of s.cells) lattice.cells[cid].solid = false
  updateGrowing(lattice)
  lattice.version++
}

// Crystal bonds: each Ca site to the PO₄ / OH sites within BOND_REACH (y wraps). Drawn as the grey
// field lenses that hold the wall together; a bond counts only while both sites are filled.
const isCa = s => s.species === 'Ca'
export function crystalBonds(sites) {
  const out = []
  for (const a of sites) {
    if (!isCa(a)) continue
    for (const b of sites) {
      if (isCa(b)) continue
      let dy = b.y - a.y; if (dy > SIM_H / 2) dy -= SIM_H; else if (dy < -SIM_H / 2) dy += SIM_H
      if (Math.hypot(b.x - a.x, dy) < BOND_REACH) out.push([a.id, b.id])
    }
  }
  return out
}

// Hexagon corner points of a cell (for drawing), pointy-top, starting at the top corner.
export function cellCorners(cell) {
  const out = []
  for (let k = 0; k < 6; k++) {
    const a = (90 + 60 * k) * deg
    out.push([cell.cx + R * Math.cos(a), cell.cy - R * Math.sin(a)])
  }
  return out
}

// Right-hand edge of the wall at each integer y: the union of all solid cells' hexagons. The
// solution can't go left of it. Recompute whenever cells change (lattice.version bumps).
export function computeSurface(lattice) {
  const prof = new Float32Array(SIM_H).fill(-1e9)   // SIM_H is an integer (270)
  const half = CELL_W / 2
  for (const cell of lattice.cells) {
    if (!cell.solid) continue
    for (let y = Math.floor(cell.cy - R); y <= Math.ceil(cell.cy + R); y++) {
      const dy = Math.abs(y - cell.cy)
      if (dy > R) continue
      const xr = dy <= R / 2 ? cell.cx + half : cell.cx + half * (R - dy) / (R / 2)
      const yi = Math.round(wrapY(y)) % SIM_H
      if (xr > prof[yi]) prof[yi] = xr
    }
  }
  return prof
}
export const surfaceAt = (prof, y) => prof[Math.round(wrapY(y)) % SIM_H]
