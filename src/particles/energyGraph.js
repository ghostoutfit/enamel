// energyGraph.js — the temperature graph in the side panel (Particles tab draws it; both tabs show it).
//
// drawTEGraph(canvas, hist, …) paints the whole graph each frame from the history CompositionView
// records ({ e, t, s } points): temperature against trip time (default) or energy added, the GO
// target line, the click-to-place marker lines, the hover readout and the replay position.
// GRAPH_PAD / GRAPH_TIME_COL are also read by GlassViewer, which overlays the x-axis dropdown.
// drawBarGraph and fmtE are unused (kept from an older KE / PE bar panel).
import { ENERGY_UNIT } from './meltPhysics.js'
import { QTY_COLORS, ENERGY_KJ_MULT, effectiveDpr } from '../shared/display.js'

// ── Graph drawing helpers ─────────────────────────────────────────────────────
function setupCanvas(canvas) {
  if (!canvas || !canvas.clientWidth) return null
  const dpr = effectiveDpr()
  const w = canvas.clientWidth, h = canvas.clientHeight
  const cw = Math.round(w * dpr), ch = Math.round(h * dpr)
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch }
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  return { ctx, w, h }
}

function fmtE(v) {
  return v >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : String(v)
}

// x-axis = thermal energy CONTENT at temperature T: ∫₀ᵀ hc(T)·dT, in per-particle units.
// Mirrors meltHeatCapacity in GlassViewer (ramp 500→750 to a Na₂O-scaled plateau).
const GRAPH_E_MIN = 0
// Graph geometry (CSS px) — shared by drawing and by pointer hit-testing.
export const GRAPH_PAD = { L: 46, R: 10, T: 10, B: 30 }   // also positions GlassViewer's axis dropdown
const GRAPH_MAX_MARKERS = 3
export const GRAPH_TIME_COL = { dark: '#d8d8d8', light: '#333' }   // time-axis label colour
// Time axis: fixed 60 s minimum, so every heating run (pure fast ≈ 9 s … Na₂O slow ≈ 53 s) shares
// one scale and fast vs slow slopes compare directly; steps up only when a trip runs longer.
const GRAPH_T_STEPS = [60, 90, 120, 180, 240, 300, 450, 600, 900, 1200, 1800, 2400, 3600]
const graphTimeMax = s => GRAPH_T_STEPS.find(v => v >= s) ?? Math.ceil(s / 600) * 600
// ui (optional, GlassViewer's graphUiRef.current): { mouse: {x,y}|null, clicks: [{x,y}], markers: [{t}],
//   xMode: 'time' (default) | 'energy' }. xMode is set by GlassViewer's axis dropdown (an HTML overlay
//   on the x-label spot — this draws everything but that label).
// hist points: { e: graph energy, t: °C, s: trip time (s) }.
// x = time: the trip unfolds left → right (heat up, then cool down); at constant heating power
//   the slope is the heating rate ÷ heat capacity, so latent heat shows as a slower climb / shelf.
// x = energy: the hysteresis loop (cooling runs back along the energy axis).
// Markers ANNOTATE the curve — they can only be placed on it, never on bare axis:
//  · hover within 14 px of the curve → coordinate readout (kJ · °C) at the nearest point
//  · click the curve → fixed dotted horizontal line at that point's temperature (≤3);
//    click a line → remove it
//  · each line labels its °C at the right end and dots every place the curve crosses it
export function drawTEGraph(canvas, hist, darkMode = true, eMax = 4e-3, targetTempLine = null, ui = null, replayPt = null) {
  const s = setupCanvas(canvas)
  if (!s) return
  const { ctx, w, h } = s
  const pL = GRAPH_PAD.L, pR = GRAPH_PAD.R, pT = GRAPH_PAD.T, pB = GRAPH_PAD.B
  const pw = w - pL - pR, ph = h - pT - pB

  const tMax = 1800
  const n = hist.length
  const timeMode = !ui || ui.xMode !== 'energy'
  const sMax = graphTimeMax(n ? hist[n - 1].s ?? 0 : 0)
  const kJ  = e => Math.round(e / ENERGY_UNIT * ENERGY_KJ_MULT)   // same scale as the toolbar kJ LCD
  const xOf = p => timeMode ? (p.s ?? 0) : p.e                     // a point's x value in this mode
  const toX = v => timeMode ? pL + Math.max(0, Math.min(1, v / sMax)) * pw
                            : pL + Math.max(0, Math.min(1, (v - GRAPH_E_MIN) / (eMax - GRAPH_E_MIN))) * pw
  const toY = t => pT + ph - (Math.max(0, t) / tMax) * ph

  ctx.clearRect(0, 0, w, h)
  ctx.fillStyle = darkMode ? 'rgba(8,6,4,0.82)' : 'rgba(224,219,210,0.95)'   // off-white, matches viz-panel
  ctx.fillRect(0, 0, w, h)

  // Axes — colour-coded to match the ENERGY / TEMP labels above the toolbar LCDs (QTY_COLORS):
  // y (temperature) warm, x (energy) blue.
  const eCol = darkMode ? QTY_COLORS.energy.dark : QTY_COLORS.energy.light
  const tCol = darkMode ? QTY_COLORS.temp.dark   : QTY_COLORS.temp.light
  ctx.lineWidth = 1
  ctx.strokeStyle = tCol; ctx.beginPath(); ctx.moveTo(pL, pT); ctx.lineTo(pL, pT + ph); ctx.stroke()
  ctx.strokeStyle = eCol; ctx.beginPath(); ctx.moveTo(pL, pT + ph); ctx.lineTo(pL + pw, pT + ph); ctx.stroke()

  // Axis labels (2× size, high contrast)
  ctx.fillStyle = tCol; ctx.font = "bold 14px Lexend, system-ui, sans-serif"; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'
  ctx.fillText(String(tMax), pL - 4, pT + 2)
  ctx.fillText('0', pL - 4, pT + ph)
  // x label itself = GlassViewer's axis dropdown (HTML, over this spot); only the axis max is drawn
  const xCol = timeMode ? GRAPH_TIME_COL[darkMode ? 'dark' : 'light'] : eCol
  ctx.fillStyle = xCol; ctx.textBaseline = 'bottom'
  ctx.font = "bold 11px Lexend, system-ui, sans-serif"; ctx.textAlign = 'right'
  ctx.fillText(String(timeMode ? sMax : kJ(eMax)), pL + pw, h - 4)
  ctx.fillStyle = tCol; ctx.font = "bold 14px Lexend, system-ui, sans-serif"
  ctx.save(); ctx.translate(14, pT + ph / 2); ctx.rotate(-Math.PI / 2)
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'   // centred on the y axis (was inheriting 'right' from the kJ label → sat below centre)
  ctx.fillText('Temp °C', 0, 0)
  ctx.restore()

  // Target-temperature line (set via the GO box): dotted horizontal line + its value.
  if (targetTempLine != null && targetTempLine >= 0 && targetTempLine <= tMax) {
    const ly = pT + ph - (targetTempLine / tMax) * ph
    ctx.strokeStyle = darkMode ? '#ffb060' : '#c05000'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4])
    ctx.beginPath(); ctx.moveTo(pL, ly); ctx.lineTo(pL + pw, ly); ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = darkMode ? '#ffb060' : '#c05000'
    ctx.font = 'bold 14px Lexend, system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'
    ctx.fillText(`${Math.round(targetTempLine)}°`, pL + pw, ly - 2)
  }

  const markers = ui ? ui.markers : []
  // nearest curve point within 14 px of a pointer position (−1 if none)
  const nearestOnCurve = m => {
    let best = -1, bd = 14 * 14
    if (m) for (let i = 0; i < n; i++) {
      const dx = toX(xOf(hist[i])) - m.x, dy = toY(hist[i].t) - m.y, d2 = dx * dx + dy * dy
      if (d2 < bd) { bd = d2; best = i }
    }
    return best
  }
  // where the curve crosses temperature t: [x values …], de-duplicated by screen distance
  const crossingsAt = t => {
    const out = []
    for (let i = 1; i < n; i++) {
      const a = hist[i - 1], b = hist[i]
      if ((a.t - t) * (b.t - t) > 0 || a.t === b.t) continue
      const xa = xOf(a), e = xa + (xOf(b) - xa) * (t - a.t) / (b.t - a.t)
      if (!out.some(q => Math.abs(toX(q) - toX(e)) < 14)) out.push(e)
    }
    return out.sort((p, q) => p - q)
  }
  const markerAt = m => m ? markers.findIndex(mk => Math.abs(toY(mk.t) - m.y) <= 5 && m.x >= pL && m.x <= pL + pw) : -1

  // ── Clicks: on a line → remove it; on the curve → add a line at that temperature ──
  if (ui && ui.clicks.length) {
    for (const c of ui.clicks) {
      const hit = markerAt(c)
      if (hit >= 0) { markers.splice(hit, 1); continue }
      const k = nearestOnCurve(c)
      if (k >= 0 && markers.length < GRAPH_MAX_MARKERS) markers.push({ t: Math.round(hist[k].t) })
    }
    ui.clicks.length = 0
  }

  if (n >= 2) {
    ctx.strokeStyle = darkMode ? '#ff9050' : '#c04000'; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'
    ctx.beginPath()
    for (let i = 0; i < n; i++) {
      const x = toX(xOf(hist[i])), y = toY(hist[i].t)
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)
    }
    ctx.stroke()
    // Current (live) point dot — hidden while scrubbing / replaying, where the replay ring marks "now"
    if (!replayPt) {
      const last = hist[n - 1]
      ctx.fillStyle = darkMode ? '#ffcc80' : '#e05500'; ctx.beginPath(); ctx.arc(toX(xOf(last)), toY(last.t), 4, 0, Math.PI * 2); ctx.fill()
    }
  }

  const labelBox = (parts, x, y) => {   // parts: [[text, colour], …]; drawn on a soft backing box
    ctx.font = 'bold 12px Lexend, system-ui, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'
    const widths = parts.map(([t]) => ctx.measureText(t).width), tw = widths.reduce((a, b) => a + b, 0)
    const bx = Math.max(2, Math.min(w - tw - 10, x)), by = Math.max(2, Math.min(h - 20, y))
    ctx.fillStyle = darkMode ? 'rgba(0,0,0,0.72)' : 'rgba(255,255,255,0.85)'
    ctx.fillRect(bx, by, tw + 8, 18)
    let cx = bx + 4
    parts.forEach(([t, col], k) => { ctx.fillStyle = col; ctx.fillText(t, cx, by + 9); cx += widths[k] })
  }
  const textCol = darkMode ? '#ccc' : '#444'

  // ── Marker lines: dotted horizontal at a fixed temperature, dot at each curve crossing ──
  for (const mk of markers) {
    const y = toY(mk.t), cross = crossingsAt(mk.t)
    const xEnd = cross.length ? Math.min(pL + pw, toX(cross[cross.length - 1]) + 10) : pL + 30
    ctx.strokeStyle = tCol; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4])
    ctx.beginPath(); ctx.moveTo(pL, y); ctx.lineTo(xEnd, y); ctx.stroke()
    ctx.setLineDash([])
    // °C label at the line's right end, past the last crossing (falls back to just above the
    // line's end if there's no room)
    ctx.font = 'bold 12px Lexend, system-ui, sans-serif'
    const tw = ctx.measureText(`${Math.round(mk.t)} °C`).width + 8
    if (xEnd + 4 + tw <= w) labelBox([[`${Math.round(mk.t)} °C`, tCol]], xEnd + 4, y - 9)
    else labelBox([[`${Math.round(mk.t)} °C`, tCol]], xEnd - tw, y - 22)
    // crossing dots only (temperature-coloured) — no kJ labels on the lines
    for (const e of cross.slice(0, 3)) {
      ctx.fillStyle = tCol; ctx.beginPath(); ctx.arc(toX(e), y, 3.5, 0, Math.PI * 2); ctx.fill()
    }
  }

  // ── Replay position: where the scrubbed / playing history frame sits on the curve ──
  if (replayPt) {
    const x = toX(xOf(replayPt)), y = toY(replayPt.t)
    ctx.fillStyle = darkMode ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.12)'
    ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = darkMode ? '#fff' : '#222'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.stroke()
  }

  // ── Hover: nearest curve point within 14 px → coordinate pair with units ──
  const mo = ui?.mouse
  const overMarker = markerAt(mo) >= 0
  const best = nearestOnCurve(mo)
  if (best >= 0) {
    const p = hist[best], x = toX(xOf(p)), y = toY(p.t)
    ctx.strokeStyle = darkMode ? '#fff' : '#222'; ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke()
    labelBox([timeMode ? [`${(p.s ?? 0).toFixed(1)} s`, xCol] : [`${kJ(p.e)} kJ`, eCol], ['  ·  ', textCol], [`${Math.round(p.t)} °C`, tCol]], x + 8, y - 24)
  }
  // pointer = clickable (a line to remove, or the curve to annotate); empty space does nothing
  canvas.style.cursor = (overMarker || best >= 0) ? 'pointer' : 'default'
}

function drawBarGraph(canvas, ke, pe, n) {
  const s = setupCanvas(canvas)
  if (!s || !n) return
  const { ctx, w, h } = s
  const pL = 8, pR = 8, pT = 6, pB = 18
  const pw = w - pL - pR, ph = h - pT - pB

  ctx.fillStyle = '#111'
  ctx.fillRect(0, 0, w, h)

  // Scale bars to per-particle energy, max = (2000+273)*ENERGY_UNIT
  const E_MAX = (2000 + 273) * ENERGY_UNIT
  const keP = ke / n, peP = pe / n
  const barW = pw / 2 - 4

  const keH = Math.min(ph, (keP / E_MAX) * ph)
  const peH = Math.min(ph, (peP / E_MAX) * ph)

  // KE bar (left)
  ctx.fillStyle = '#c06030'
  ctx.fillRect(pL, pT + ph - keH, barW, keH)
  // PE bar (right)
  ctx.fillStyle = '#4060c0'
  ctx.fillRect(pL + barW + 8, pT + ph - peH, barW, peH)

  // Baseline
  ctx.strokeStyle = '#333'; ctx.lineWidth = 1
  ctx.beginPath(); ctx.moveTo(pL, pT + ph); ctx.lineTo(pL + pw, pT + ph); ctx.stroke()

  // Labels
  ctx.fillStyle = '#888'; ctx.font = '9px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'top'
  ctx.fillText('KE', pL + barW / 2, pT + ph + 2)
  ctx.fillText('PE', pL + barW + 8 + barW / 2, pT + ph + 2)

  // Values
  ctx.fillStyle = '#aaa'; ctx.textBaseline = 'bottom'
  if (keH > 12) ctx.fillText((keP * 1e4).toFixed(1), pL + barW / 2, pT + ph - keH - 1)
  if (peH > 12) ctx.fillText((peP * 1e4).toFixed(1), pL + barW + 8 + barW / 2, pT + ph - peH - 1)
}
