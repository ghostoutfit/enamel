// quality.js — performance tiers: the startup speed test, what each tier gives up, and the
// runtime adaptation. The frame loop reports its work time; the tier steps down when it can't keep
// up and back up when there's headroom (never above the ceiling: the speed test or a manual pick).
//
//   const Q = createAdaptiveQuality(tier => …)   // called whenever the tier changes
//   Q.quality · Q.pick(tier) · Q.recordFrameCost(ms)
// Also installs window.perfReport() and window.setAutoQuality(on).

// ── Performance tier: startup speed test (ported verbatim from ssp/bonds) ─────────
// Same two micro-benchmarks and thresholds as the bonds sim, so a tier means the same machine
// class across sims. Both draw to an offscreen canvas and force a GPU→CPU sync (getImageData),
// take the min of two timed passes (cold start excluded). The TRAIL time decides the tier:
//   ≤ 8 ms → hires · 8–13 → detailed · > 13 → simple   (bonds' extra 'low' tier, > 40 ms, maps
//   to simple here and is flagged).
// The result is also the auto-quality CEILING: runtime adaptation may step below it, never above.
const PERF_PARTICLE_RADIUS = 10   // bonds' PARTICLE_RADIUS — part of the benchmark, keep identical
function _runPerfBenchmark() {
  const oc = document.createElement('canvas')
  oc.width = 300; oc.height = 300
  const dc = oc.getContext('2d')
  const R = PERF_PARTICLE_RADIUS
  function _draw100() {
    for (let i = 0; i < 100; i++) {
      const x = 15 + (i % 10) * 27, y = 15 + Math.floor(i / 10) * 27
      const g1 = dc.createRadialGradient(x, y, 0, x, y, R * 1.1)
      g1.addColorStop(0, '#ff1a65'); g1.addColorStop(0.82, '#ff1a65'); g1.addColorStop(1, 'rgba(0,0,0,0)')
      dc.fillStyle = g1; dc.beginPath(); dc.arc(x, y, R * 1.1, 0, Math.PI * 2); dc.fill()
      const g2 = dc.createRadialGradient(x, y, 0, x, y, R)
      g2.addColorStop(0, '#ff80b0'); g2.addColorStop(0.5, '#ff80b0'); g2.addColorStop(1, 'rgba(0,0,0,0)')
      dc.save(); dc.shadowColor = '#ff80b0'; dc.shadowBlur = 8; dc.globalAlpha = 0.82
      dc.fillStyle = g2; dc.beginPath(); dc.arc(x, y, R, 0, Math.PI * 2); dc.fill()
      dc.restore(); dc.globalAlpha = 1
    }
    dc.getImageData(0, 0, 1, 1)   // GPU→CPU sync
  }
  for (let i = 0; i < 40; i++) {   // warm-up: JIT, shader compile, readback path
    const x = 15 + (i % 8) * 35, y = 15 + Math.floor(i / 8) * 35
    const g = dc.createRadialGradient(x, y, 0, x, y, R)
    g.addColorStop(0, '#ff1a65'); g.addColorStop(1, 'rgba(0,0,0,0)')
    dc.fillStyle = g; dc.beginPath(); dc.arc(x, y, R, 0, Math.PI * 2); dc.fill()
  }
  dc.getImageData(0, 0, 1, 1)
  const t0 = performance.now(); _draw100(); const r0 = performance.now() - t0
  const t1 = performance.now(); _draw100(); const r1 = performance.now() - t1
  return Math.min(r0, r1)
}
function _runTrailBenchmark() {
  const oc = document.createElement('canvas')
  oc.width = 800; oc.height = 600
  const dc = oc.getContext('2d')
  dc.lineCap = 'round'; dc.lineJoin = 'round'; dc.lineWidth = 1.5
  const _nB = 32, trailLen = 140
  const colors = ['#4488ff', '#44ff44', '#ff66cc']
  const trails = Array.from({ length: 10 }, (_, t) =>
    Array.from({ length: trailLen }, (_, i) => [
      100 + (t % 5) * 130 + Math.sin(i * 0.22 + t * 1.3) * 45,
      70  + Math.floor(t / 5) * 260 + i * 2.2 + Math.cos(i * 0.17 + t) * 22,
    ]))
  function _drawTrails() {
    for (let ci = 0; ci < colors.length; ci++) {
      dc.strokeStyle = colors[ci]
      for (let b = 0; b < _nB; b++) {
        dc.globalAlpha = ((b + 1) / _nB) * 0.75
        dc.beginPath()
        for (const pts of trails) {
          const np = pts.length
          const i0 = Math.round(b / _nB * (np - 1))
          const i1 = Math.round((b + 1) / _nB * (np - 1))
          if (i1 <= i0) continue
          dc.moveTo(pts[i0][0], pts[i0][1])
          for (let i = i0 + 1; i <= i1; i++)
            dc.quadraticCurveTo(pts[i - 1][0], pts[i - 1][1], (pts[i - 1][0] + pts[i][0]) / 2, (pts[i - 1][1] + pts[i][1]) / 2)
        }
        dc.stroke()
      }
    }
    dc.getImageData(0, 0, 1, 1)
  }
  _drawTrails(); dc.getImageData(0, 0, 1, 1)
  const t0 = performance.now(); _drawTrails(); const r0 = performance.now() - t0
  const t1 = performance.now(); _drawTrails(); const r1 = performance.now() - t1
  return Math.min(r0, r1)
}
// Runs once per page load (memoised). Returns { grad, trail, tier, low }.
let _speedTest = null
export function detectPerformanceTier() {
  if (_speedTest) return _speedTest
  try {
    const grad = _runPerfBenchmark(), trail = _runTrailBenchmark()
    const tier = trail > 13 ? 'simple' : trail > 8 ? 'detailed' : 'hires'
    _speedTest = { grad, trail, tier, low: trail > 40 }
  } catch { _speedTest = { grad: NaN, trail: NaN, tier: null, low: false } }
  return _speedTest
}

// Runtime adaptive quality (bonds' algorithm, same constants): the startup test scores the
// machine once, but capacity drifts (thermal throttling, battery saver, other tabs, heavier
// states). The frame loop reports its real per-frame WORK time; the median of the last 40 samples
// steps the tier down when it can't keep up and back up when there's lots of headroom. Cooldown,
// a ceiling (never auto-exceed the startup/user pick) and an anti-oscillation lock stop flapping.
const Q_TIERS = ['simple', 'detailed', 'hires']
const ADAPT = { window: 40, cooldownMs: 2500, minSamples: 20, downFactor: 0.9, oscWindowMs: 12000 }
const qBudgetMs = q => q === 'hires' ? 16.7 : 33.3
const _median = arr => { const a = arr.slice().sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2 }

const QUALITY_DEFAULT = 'detailed'

// Per-tier caps — the single place that decides what a tier gives up (same levers as glass):
//   maxDpr     canvas resolution: dpr 2 costs ~2–4× the fill of dpr 1 (and tracks browser zoom)
//   fieldBlur  the full-canvas blur on the live field layer; off = crisp lenses, still coloured
//   chargeLite charge halos as flat discs instead of per-particle gradients
const QUALITY = {
  hires:    { maxDpr: 2, fieldBlur: true,  chargeLite: false },
  detailed: { maxDpr: 2, fieldBlur: true,  chargeLite: false },
  simple:   { maxDpr: 1, fieldBlur: false, chargeLite: true },   // atoms look slightly soft on a high-DPI panel
}
export const qualityCaps = tier => QUALITY[tier] ?? QUALITY[QUALITY_DEFAULT]

export function createAdaptiveQuality(onChange) {
  const st = detectPerformanceTier()
  const Q = {
    quality: st.tier ?? QUALITY_DEFAULT,
    // Ceiling = startup verdict, or the user's manual pick.
    A: { ceiling: st.tier ?? QUALITY_DEFAULT, auto: true, costs: [], lastAt: 0, via: 'init', enteredAt: 0, lastMedian: 0 },
    set(q) { if (q !== Q.quality) { Q.quality = q; onChange?.(q) } },
    // Manual pick (dropdown): authoritative — becomes the ceiling, clears any lock.
    pick(q) {
      const A = Q.A
      A.ceiling = q; A.via = 'manual'; A.enteredAt = A.lastAt = performance.now(); A.costs.length = 0
      Q.set(q)
    },
    recordFrameCost(ms) {
      const A = Q.A
      A.costs.push(ms); if (A.costs.length > ADAPT.window) A.costs.shift()
      if (!A.auto) return
      const now = performance.now()
      if (now - A.lastAt < ADAPT.cooldownMs || A.costs.length < ADAPT.minSamples) return
      const q = Q.quality, med = A.lastMedian = _median(A.costs), budget = qBudgetMs(q)
      const cur = Q_TIERS.indexOf(q), ceil = Q_TIERS.indexOf(A.ceiling)
      let next = null, via = null
      if (med > budget * ADAPT.downFactor && cur > 0) {
        if (A.via === 'up' && now - A.enteredAt < ADAPT.oscWindowMs) A.ceiling = Q_TIERS[cur - 1]   // flapping → lock lower
        next = Q_TIERS[cur - 1]; via = 'down'
      } else if (cur < ceil) {
        const upFactor = Q_TIERS[cur + 1] === 'hires' ? 0.15 : 0.40
        if (med < budget * upFactor) { next = Q_TIERS[cur + 1]; via = 'up' }
      }
      if (next) {
        A.via = via; A.enteredAt = now; A.lastAt = now; A.costs.length = 0
        if (window._perfLog) console.log(`[adapt] ${via} → ${next}  (median ${med.toFixed(1)} ms, budget ${budget.toFixed(1)} ms)`)
        Q.set(next)
      }
    },
  }
  window.perfReport = () => {
    const A = Q.A
    console.table({ quality: Q.quality, ceiling: A.ceiling, autoQuality: A.auto,
      'median frame work': A.costs.length ? _median(A.costs).toFixed(1) + ' ms' : '—',
      'frame budget': qBudgetMs(Q.quality).toFixed(1) + ' ms', samples: A.costs.length,
      enteredVia: A.via, 'speed test grad': st.grad?.toFixed(1) + ' ms', 'speed test trail': st.trail?.toFixed(1) + ' ms' })
  }
  window.setAutoQuality = on => { Q.A.auto = !!on; if (!on) Q.A.costs.length = 0; return Q.A.auto }
  return Q
}
