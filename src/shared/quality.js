// quality.js — performance tiers: the startup speed test, the per-tier render caps, and the
// runtime adaptation (useAdaptiveQuality). Both tabs report frame work time; the tier steps
// down when a tab can't keep up and back up when there's headroom (never above the ceiling).
import { useEffect, useRef, useState } from 'react'

// ── Performance tier: startup speed test (ported verbatim from ssp/bonds) ─────────
// Same two micro-benchmarks and thresholds as the bonds sim, so a tier means the same machine
// class across sims. Both draw to an offscreen canvas and force a GPU→CPU sync (getImageData),
// take the min of two timed passes (cold start excluded). The TRAIL time decides the tier:
//   ≤ 8 ms → hires · 8–13 → detailed · > 13 → simple   (bonds' extra 'low' tier, > 40 ms, maps
//   to simple here — glass has no lower tier — and is flagged so the dropdown shows it red).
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
// states). Both tabs report their real per-frame WORK time; the median of the last 40 samples
// steps the tier down when it can't keep up and back up when there's lots of headroom. Cooldown,
// a ceiling (never auto-exceed the startup/user pick) and an anti-oscillation lock stop flapping.
const Q_TIERS = ['simple', 'detailed', 'hires']
const ADAPT = { window: 40, cooldownMs: 2500, minSamples: 20, downFactor: 0.9, oscWindowMs: 12000 }
const qBudgetMs = q => q === 'hires' ? 16.7 : 33.3
const _median = arr => { const a = arr.slice().sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2 }

const QUALITY_DEFAULT = 'detailed'

// Per-tier render caps. Keep this the single place that decides what a tier gives up.
//
// Measured at 4x CPU throttle (our stand-in for an old Chromebook), the melt tab is
// ~53% native canvas rasterisation and ~26% physics JS; the Bulk Material tab is
// ~45% rasterisation and ~34% stepSandPhysics. So the caps target raster first and
// grain count second — not the melt physics, which is deferred to a spatial hash.
const QUALITY = {
  // Hi-Res — everything in 'detailed' plus frame interpolation: freed atoms are drawn between
  // physics steps so motion is buttery even when the sim steps less often than the display
  // refreshes. Only worth it on hardware with frames to spare (it's a draw-time lerp, cheap,
  // but pointless on machines that can't render the extra frames). Detection never selects it;
  // it is a manual opt-in from the dev panel.
  hires: {
    physBudgetMs:    14,     // Bulk: max physics ms per frame before dropping backlog (see box loop)
    bondStrainField: true,
    chargeGradient:  true,
    interpolate:     true,
    maxDpr:          2,
    sandGrainScale:  1,
    blobGlowBlur:    true,
  },
  // Full fidelity. maxDpr 2 is not a downgrade for a normal 1x or 2x panel; it only
  // clamps the pathological case of a high-DPI panel plus browser zoom.
  detailed: {
    physBudgetMs:    12,
    bondStrainField: true,
    chargeGradient:  true,
    interpolate:     false,
    maxDpr:          2,
    sandGrainScale:  1,
    blobGlowBlur:    true,
  },
  // Weak machines.
  //  · bondStrainField — gates ONLY the field's full-canvas blur(2px) (~7 ms/frame), not the
  //    field itself. On 'simple' the strain field still draws (crisp lens shapes, composited),
  //    so "strained bond → pink" survives; only the Gaussian is dropped. See renderer fieldBlur.
  //  · maxDpr 1 — the biggest single render win: dpr 2 costs 2.2x per melt frame, and
  //    devicePixelRatio tracks browser zoom, so this also caps a zoomed-in student.
  //    Cost: atoms look slightly soft on a high-DPI panel.
  //  · sandGrainScale — PARKED AT 1. Halving it measured 68 -> 30 ms/frame on the
  //    Bulk tab (the single biggest win available there), but it is NOT SAFE YET:
  //    the melt-progression calls are rate-limited per FRAME with absolute caps —
  //    mergeSilicateGrains(..., maxMerges: 3) and convertLargeNaGrains' "one per
  //    frame" — so halving the grain count roughly doubles the FRACTION of the pile
  //    that melts per frame, and sand visibly melts faster on 'simple'. Screenshots
  //    confirmed it: the pile reads as flat orange goo instead of discrete grains
  //    turning into blobs. Make those rates frame-rate- and count-independent first
  //    (see "Frame-rate-coupled behaviour" in CLAUDE.md), then set this to 0.5.
  //  · blobGlowBlur — drops the decorative outer heat-glow blurs (up to blur(12px),
  //    full canvas). The metaball mask that gives the blob its shape is kept, so the
  //    melt still reads as a blob.
  // Atoms, bonds, grains and the blob all still draw: every interaction being taught
  // survives this tier. Only soft glows and resolution go.
  simple: {
    physBudgetMs:    8,
    bondStrainField: false,
    chargeGradient:  false,   // charge halos still draw, but as flat discs (no per-atom gradient)
    interpolate:     false,
    maxDpr:          1,
    sandGrainScale:  1,
    blobGlowBlur:    false,
  },
}
export const qualityCaps = tier => QUALITY[tier] ?? QUALITY[QUALITY_DEFAULT]



// ── useAdaptiveQuality: the quality tier as React state ───────────────────────────────────────
// quality: current tier · pickQuality(q): manual pick (dropdown / dev panel) · recordFrameCost(ms):
// each tab's RAF loop reports its frame work time · adaptRef: the adaptation state (ceiling, …).
// Also installs window.perfReport() and window.setAutoQuality(on).
export function useAdaptiveQuality() {
  const [quality, setQuality] = useState(() => detectPerformanceTier().tier ?? QUALITY_DEFAULT)
  const qualityRef = useRef(quality)
  qualityRef.current = quality
  // Adaptive-quality state (see ADAPT). Ceiling = startup verdict, or the user's manual pick.
  const adaptRef = useRef({ ceiling: detectPerformanceTier().tier ?? QUALITY_DEFAULT, auto: true, costs: [],
                            lastAt: 0, via: 'init', enteredAt: 0, lastMedian: 0 })
  // Called by both tabs' RAF loops with that frame's work time (ms). Stable identity.
  const recordFrameCost = useRef(ms => {
    const A = adaptRef.current
    A.costs.push(ms); if (A.costs.length > ADAPT.window) A.costs.shift()
    if (!A.auto) return
    const now = performance.now()
    if (now - A.lastAt < ADAPT.cooldownMs || A.costs.length < ADAPT.minSamples) return
    const q = qualityRef.current, med = A.lastMedian = _median(A.costs), budget = qBudgetMs(q)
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
      setQuality(next)
    }
  }).current
  // Manual pick (dropdown / dev panel): authoritative — becomes the ceiling, clears any lock.
  const pickQuality = q => {
    const A = adaptRef.current
    A.ceiling = q; A.via = 'manual'; A.enteredAt = A.lastAt = performance.now(); A.costs.length = 0
    setQuality(q)
  }
  useEffect(() => {
    window.perfReport = () => {
      const A = adaptRef.current, st = detectPerformanceTier()
      console.table({ quality: qualityRef.current, ceiling: A.ceiling, autoQuality: A.auto,
        'median frame work': A.costs.length ? _median(A.costs).toFixed(1) + ' ms' : '—',
        'frame budget': qBudgetMs(qualityRef.current).toFixed(1) + ' ms', samples: A.costs.length,
        enteredVia: A.via, 'speed test grad': st.grad?.toFixed(1) + ' ms', 'speed test trail': st.trail?.toFixed(1) + ' ms' })
    }
    window.setAutoQuality = on => { adaptRef.current.auto = !!on; if (!on) adaptRef.current.costs.length = 0; return adaptRef.current.auto }
  }, [])
  return { quality, adaptRef, recordFrameCost, pickQuality }
}
