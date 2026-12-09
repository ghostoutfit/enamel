// meltHash.js — Particles physics: toroidal uniform-grid spatial hash for the pair loops.
// stepPhysics drives its pair loops (forces, collisions, freed-ion exclusion, bond detection)
// through eachMeltPair when _useMeltHash is on (default), or a brute-force O(n²) sweep when off.

import { FORCE_CUTOFF, SIM_H, SIM_W, miDx, miDy } from './meltConfig.js'

// ── Toroidal uniform-grid spatial hash (ported from sandPhysics.js) ──────────
// The sand grid has walls; this one wraps (the melt domain is toroidal — see miDx/miDy).
// It buckets atoms so the pair loops scan only the same + 8 adjacent cells instead of all
// O(n²) pairs. Correctness invariant: the cell size must be ≥ the loop's per-axis gate, so
// that any pair within `gate` in each axis lies in the same or an adjacent cell and the ±1
// scan cannot miss it. Cell size is tied to FORCE_CUTOFF, the largest gate among the loops
// routed through it. The grid must also be ≥3 cells per axis, so the ±1 offsets wrap to
// three DISTINCT cells and no pair is visited twice. At 600×350 / 20 that is 30×17 cells.
// ⚠️ If FORCE_CUTOFF ever rises (e.g. the Na-Na continuous-force option in CLAUDE.md), the
// cell size rises with it automatically — but re-check the ≥3-cells-per-axis bound.
export let _useMeltHash = true            // window._useMeltHash toggles it (brute force when false)
let _mgCols = 0, _mgRows = 0, _mgCW = 0, _mgCH = 0
let _mgHead = null, _mgNext = null
export function allocMeltGrid(n) {
  _mgCols = Math.max(3, Math.floor(SIM_W / FORCE_CUTOFF))
  _mgRows = Math.max(3, Math.floor(SIM_H / FORCE_CUTOFF))
  _mgCW   = SIM_W / _mgCols
  _mgCH   = SIM_H / _mgRows
  _mgHead = new Int32Array(_mgCols * _mgRows)
  _mgNext = new Int32Array(n)
}
function rebuildMeltGrid(particles, n) {
  _mgHead.fill(-1)
  for (let i = 0; i < n; i++) {
    const p = particles[i]
    let cx = (p.x / _mgCW) | 0; if (cx < 0) cx = 0; else if (cx >= _mgCols) cx = _mgCols - 1
    let cy = (p.y / _mgCH) | 0; if (cy < 0) cy = 0; else if (cy >= _mgRows) cy = _mgRows - 1
    const k = cy * _mgCols + cx
    _mgNext[i] = _mgHead[k]
    _mgHead[k] = i
  }
}
// Visit each unordered pair of same-or-adjacent-cell atoms exactly once. Mirrors the
// brute-force `j > i` dedup, so the callback always gets i < j — keeping the sign of
// miDx/miDy (and therefore the force math) identical to the O(n²) path.
export function eachMeltPair(particles, n, fn) {
  rebuildMeltGrid(particles, n)
  for (let ai = 0; ai < n; ai++) {
    const p = particles[ai]
    let acx = (p.x / _mgCW) | 0; if (acx < 0) acx = 0; else if (acx >= _mgCols) acx = _mgCols - 1
    let acy = (p.y / _mgCH) | 0; if (acy < 0) acy = 0; else if (acy >= _mgRows) acy = _mgRows - 1
    for (let dcy = -1; dcy <= 1; dcy++) {
      let cy = acy + dcy; if (cy < 0) cy += _mgRows; else if (cy >= _mgRows) cy -= _mgRows
      for (let dcx = -1; dcx <= 1; dcx++) {
        let cx = acx + dcx; if (cx < 0) cx += _mgCols; else if (cx >= _mgCols) cx -= _mgCols
        let bi = _mgHead[cy * _mgCols + cx]
        while (bi !== -1) {
          if (bi > ai) fn(ai, bi)
          bi = _mgNext[bi]
        }
      }
    }
  }
}
export function setMeltHash(on) { _useMeltHash = !!on }

// Stage-1 verification: prove the hash visits EXACTLY the in-gate pair set the brute-force
// force loop would — and each such pair exactly once. Order-independent (compares sets), so
// it is immune to the FP summation-order differences the hash legitimately introduces.
// Run `window.verifyHashPairs()` from the console on any live state (hot, cold, mid-melt).
// ok === true means the two paths apply force to the identical set of pairs.
export function verifyHashPairs(phys) {
  const { particles, n } = phys
  const g = FORCE_CUTOFF
  const inGate = (i, j) => {
    const dx = miDx(particles[j].x - particles[i].x)
    if (dx > g || dx < -g) return false
    const dy = miDy(particles[j].y - particles[i].y)
    if (dy > g || dy < -g) return false
    return dx * dx + dy * dy >= 0.01
  }
  const brute = new Set()
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (inGate(i, j)) brute.add(i * n + j)
  const visits = new Map()
  eachMeltPair(particles, n, (i, j) => { const k = i * n + j; visits.set(k, (visits.get(k) || 0) + 1) })
  let missing = 0, doubled = 0
  for (const k of brute) if (!visits.has(k)) missing++
  for (const [, c] of visits) if (c > 1) doubled++
  const res = {
    n, cells: `${_mgCols}×${_mgRows}`, cellSize: `${_mgCW.toFixed(1)}×${_mgCH.toFixed(1)}`,
    brutePairs: brute.size, hashVisits: visits.size,
    missingInHash: missing, doubleVisited: doubled,
    ok: missing === 0 && doubled === 0,
  }
  console.table([res])
  return res
}
