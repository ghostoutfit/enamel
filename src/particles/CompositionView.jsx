// CompositionView.jsx — the Particles tab: one React component that owns the particle simulation.
//
// GlassViewer renders it once and keeps it mounted (hidden while Bulk shows); everything it needs
// comes in as props, and it reports back through callbacks (onTempUpdate, onEnergyUpdate,
// onBondCounts, onReplayReady, onFrameCost, onCatchup). Inside, top to bottom:
//   · grid → atoms → cellData (meltGrid.js), memoised on the composition
//   · refs mirroring every prop, so the single RAF loop (created once) always reads current values
//   · build effect: initPhysics → settle → buildRigidBondMap → warm-up; installs the console helpers
//   · catch-up: a Web Worker (meltTrackWorker.js) precomputes states along the standard heat / cool
//     runs; returning from Bulk restores the right one instead of showing the frozen state
//   · RAF loop: wall-clock pacing → energy ramp (heat / cool / hold) → graph history + draw
//     (energyGraph.js) → [only while active] stepPhysics → drawScene (renderer.js) → readouts,
//     replay (DVR) recording, bond counts, frame cost
// The temperature itself is driven by GlassViewer (meltTemp prop) except during a cool ramp, which
// this component runs and reports back through onTempUpdate.
import { useMemo, useRef, useEffect } from 'react'
import { initPhysics, stepPhysics, setSiOr0,
         computeKE, computePE, ENERGY_UNIT, THERMAL_SPEED,
         buildRigidBondMap, measureStrain95, meltStructure, setUseEmaStrain,
         verifyHashPairs, setMeltHash, setCoolBondScale } from './meltPhysics.js'
import { drawScene, setVisualScale, findAtomNear, getVisualScale, getLastHudLines } from './renderer.js'
import { effectiveDpr } from '../shared/display.js'
import { buildGrid, buildAllAtoms } from './meltGrid.js'
import { T as GT } from '../shared/glassTemps.js'
import { heatCap, energyContent, coolEnergyContent, coolTempForContent, rampEnergyLinearInContent, FAST_COOL_FRAMES, SLOW_COOL_FRAMES, coolFrames, BASE_STEPS_PER_SEC } from './meltRamp.js'
import { snapshotFull, restoreFull } from './meltTrack.js'   // Particles catch-up (states computed by meltTrackWorker)
import { drawTEGraph } from './energyGraph.js'
import { installMeltConsole } from './meltConsole.js'


// Cooling durations in SIM STEPS (not frames). With wall-clock pacing the ramp advances by
// the number of steps taken, so a cool always runs this many relaxation steps regardless of
// frame rate — the slow-vs-fast-cool structure difference no longer depends on the hardware.
// At BASE_STEPS_PER_SEC these equal the historical ~4.5 s / ~24 s wall-clock at simSpeed 1.
const REPLAY_MAX = 900          // history frames kept (decimated beyond this)
const END_HOLD_S = 3            // history keeps recording this long (s of running time) after reaching 0 / 1800 °C

// Wall-clock pacing: the sim advances by elapsed real time, not per rendered frame, so faster
// hardware just draws more (smoother) frames of the SAME sim rate instead of running faster.
const MAX_FRAME_DT       = 0.1  // clamp elapsed (s): a struggling machine lags, never spirals
const MAX_STEPS_PER_FRAME = 8   // safety cap on catch-up work in any single frame


const C = {
  Si: '#d4a020', O: '#cc3a3a', Ca: '#4a96be', Na: '#4aaa60',
  bg_sio2:  '#d8cb98', bg_cao:  '#ede8df', bg_na2o:  '#ddeedd',
  bdr_sio2: '#a09050', bdr_cao: '#b0a898', bdr_na2o: '#88aa88',
  lbl_sio2: '#7a6830', lbl_cao: '#5a7080', lbl_na2o: '#4a7850',
}



function LegendDot({ cx, cy, r, fill, label }) {
  return (
    <>
      <circle cx={cx} cy={cy} r={r} fill={fill} />
      <text x={cx + r + 5} y={cy + 4}
        style={{ fontSize: 10, fill: '#888', fontFamily: 'system-ui,sans-serif' }}>
        {label}
      </text>
    </>
  )
}

function countBonds(phys) {
  const counts = { sio: { intact: 0, total: 0 }, nao: { intact: 0, total: 0 }, cao: { intact: 0, total: 0 } }
  if (!phys?.rigidBonds || !phys?.particles) return counts
  const ps = phys.particles
  for (const rb of phys.rigidBonds) {
    const ti = ps[rb.i].typeId, tj = ps[rb.j].typeId
    const key = rb.isSiO ? 'sio' : ((ti === 2 || tj === 2) ? 'nao' : ((ti === 3 || tj === 3) ? 'cao' : null))
    if (!key) continue
    counts[key].total++
    if (!rb.broken) counts[key].intact++
  }
  return counts
}

export default function CompositionView({ sio2Pct, na2oPct, caoPct, sioR0 = 9, attractK = 0, attractFalloff = 1, debug = false, bondNums = false, meltTemp = 50, simSpeed = 1, speedMult = 1, coolingMode = null, onTempUpdate = null, onEnergyUpdate = null, onBondCounts = null, replayFrame = null, onReplayReady = null, graphCanvasRef = null, graphUiRef = null, cumulativeEnergyRef = null, graphXMaxRef = null, darkMode = true, showCharge = false, chargeLite = false, showField = true, fieldBlur = true, interpolate = false, longerCooledBonds = true, atomColorMode = 'normal', showBrokenBonds = false, showLiveStats = false, useEmaStrain = true, hcPlateau = 4, active = true, resetToken = 0, targetTempLine = null, coolCommitted = null, heatRateRef = null, heatLeadSteps = 30, timePaused = false, replayInfoRef = null, historyRun = 0, onFrameCost = null, onCatchup = null }) {
  const types = useMemo(
    () => buildGrid(sio2Pct, na2oPct, caoPct),
    [sio2Pct, na2oPct, caoPct]
  )

  const allAtoms = useMemo(() => buildAllAtoms(types, sioR0), [types, sioR0])

  const cellData = useMemo(() => types.map((type, idx) => ({
    idx,
    type,
    atoms: allAtoms.filter(a => a.chunkIdx === idx),
    bonds: [],
    pts:   null,
    bg:        C[`bg_${type.toLowerCase()}`]  ?? C.bg_sio2,
    bdr:       C[`bdr_${type.toLowerCase()}`] ?? C.bdr_sio2,
  })), [types, allAtoms])

  // ── Physics refs ──────────────────────────────────────────────
  const canvasRef           = useRef(null)
  const graphBarRef         = useRef(null)   // KE/PE bar chart canvas (unused)
  const physRef             = useRef(null)
  const rafRef              = useRef(null)
  const energyValRef        = useRef(meltTemp)
  const speedRef            = useRef(simSpeed)
  const coolingRef          = useRef(coolingMode)
  const graphCanvasRefRef        = useRef(graphCanvasRef)
  const graphUiRefRef            = useRef(graphUiRef)
  const cumulativeEnergyRefRef   = useRef(cumulativeEnergyRef)
  const na2oPctRef               = useRef(na2oPct)
  const targetTempLineRef        = useRef(null)
  const hcPlateauRef             = useRef(4)
  // When false this tab is not showing: keep the RAF alive (so the shared energy
  // ramp still advances and the other tab can cool) but skip stepPhysics, drawing,
  // replay recording, the graph and the bond-count callback. See the activeRef
  // guard in the RAF loop below.
  const activeRef                = useRef(active)
  const graphXMaxRefRef          = useRef(graphXMaxRef)
  const frameAccRef         = useRef(0)   // fractional sim-step accumulator (wall-clock pacing)
  const lastTsRef           = useRef(0)   // previous frame timestamp, for elapsed-time pacing
  const lastRampSyncRef     = useRef(0)   // throttle for the ramp → parent temperature sync
  const coolGraphERef       = useRef(null) // during cooling: energy to plot on the graph x-axis
  const stepCallCountRef    = useRef(0)   // diagnostic: total stepPhysics calls
  const diagDoneRef         = useRef(false)  // diagnostic: first-10-calls log emitted
  const smoothTempRef       = useRef(25)  // EMA of derivedTempC for stable readout
  // Cooling/heating state (energy-based)
  const effectiveERef       = useRef((meltTemp + 273) * ENERGY_UNIT)  // ePerParticle during ramp
  const prevCoolingRef      = useRef(null)
  const coolingStartERef    = useRef((meltTemp + 273) * ENERGY_UNIT)
  const coolingFrameRef     = useRef(0)
  // Committed cool run: the mode ('fast'|'slow') of the cool ramp in progress. Cooling is a
  // single run — stopping it is a PAUSE, and pressing the same Cool again RESUMES the same ramp
  // (same start, same progress, same rate, replay kept) instead of starting a new one. Cleared by
  // a heat ramp or when the parent's coolCommitted lock is released (Reset / composition change).
  const coolRunRef          = useRef(null)
  // Heat lead: while GlassViewer's integrator is heating, the physics is stepped at the temperature
  // the ramp will reach heatLeadSteps sim steps from now. Bond breaking
  // takes ~30–40 steps to respond, so without it Na–O breakup trailed Fast Heat by 100–200 °C.
  const heatLeadRef         = useRef(0)       // eased lead, °C
  const heatLeadStepsRef    = useRef(heatLeadSteps)
  heatLeadStepsRef.current  = heatLeadSteps
  const onTempUpdateRef     = useRef(onTempUpdate)
  const onEnergyUpdateRef   = useRef(onEnergyUpdate)
  const attractKRef         = useRef(attractK)
  const attractFalloffRef   = useRef(attractFalloff)
  const speedMultRef        = useRef(speedMult)
  const debugRef            = useRef(debug)
  const bondNumsRef         = useRef(bondNums)
  const darkModeRef         = useRef(darkMode)
  const showChargeRef       = useRef(showCharge)
  const showFieldRef        = useRef(showField)
  const fieldBlurRef        = useRef(fieldBlur)
  const chargeLiteRef       = useRef(chargeLite)
  const interpolateRef      = useRef(interpolate)
  const longerBondsRef      = useRef(longerCooledBonds)
  const atomColorModeRef    = useRef(atomColorMode)
  const showBrokenBondsRef  = useRef(showBrokenBonds)
  const showLiveStatsRef    = useRef(showLiveStats)
  const hoverIdxRef         = useRef(null)
  const lastHoverIdxRef     = useRef(null)
  const selectedIdxRef      = useRef(-1)
  const replayFrameRef      = useRef(replayFrame)
  const onReplayReadyRef    = useRef(onReplayReady)
  // Continuous history (DVR): every RECORD_EVERY sim steps while time runs, a frame of positions +
  // the exact drawn bonds (+ strain) + temperature + graph x. Capped at REPLAY_MAX frames by
  // decimation (drop every other frame, double the interval) so memory stays bounded (~10 MB).
  const replayRef           = useRef({ frames: [], every: 2, acc: 0, lastNotify: 0 })
  const historyArmedRef     = useRef(false)   // record history only inside a run (from its Heat / Cool press)
  const endHoldRef          = useRef(0)       // seconds of running time spent at 0 °C / 1800 °C (see END_HOLD_S)
  const timePausedRef       = useRef(timePaused)
  const onFrameCostRef      = useRef(onFrameCost)
  onFrameCostRef.current    = onFrameCost
  timePausedRef.current     = timePaused
  const replayInfoRefRef    = useRef(replayInfoRef)
  replayInfoRefRef.current  = replayInfoRef
  const allFreedRef         = useRef(null)
  const onBondCountsRef     = useRef(onBondCounts)
  const lastBondCountTsRef  = useRef(0)
  // Graph history — grows forever, never wraps
  const histRef             = useRef([])   // {e, t, s}[]
  // Trip clock for the graph's time axis (s). Runs from the trip's first Heat / Cool press at the
  // ramps' own pace; reset with the graph. See the RAF's graph section.
  const graphClockRef       = useRef(0)
  const histFrameRef        = useRef(0)    // throttle: record every 3 frames

  useEffect(() => { onTempUpdateRef.current = onTempUpdate }, [onTempUpdate])
  useEffect(() => { onEnergyUpdateRef.current = onEnergyUpdate }, [onEnergyUpdate])
  useEffect(() => { attractKRef.current = attractK }, [attractK])
  useEffect(() => { attractFalloffRef.current = attractFalloff }, [attractFalloff])
  useEffect(() => { speedMultRef.current = speedMult }, [speedMult])
  useEffect(() => { debugRef.current = debug }, [debug])
  useEffect(() => { bondNumsRef.current = bondNums }, [bondNums])
  useEffect(() => { darkModeRef.current = darkMode }, [darkMode])
  useEffect(() => { showChargeRef.current = showCharge }, [showCharge])
  useEffect(() => { showFieldRef.current = showField }, [showField])
  useEffect(() => { fieldBlurRef.current = fieldBlur }, [fieldBlur])
  useEffect(() => { chargeLiteRef.current = chargeLite }, [chargeLite])
  useEffect(() => { interpolateRef.current = interpolate }, [interpolate])
  useEffect(() => { longerBondsRef.current = longerCooledBonds }, [longerCooledBonds])
  useEffect(() => { atomColorModeRef.current = atomColorMode }, [atomColorMode])
  useEffect(() => { showBrokenBondsRef.current = showBrokenBonds }, [showBrokenBonds])
  useEffect(() => { showLiveStatsRef.current = showLiveStats }, [showLiveStats])
  useEffect(() => { setUseEmaStrain(useEmaStrain) }, [useEmaStrain])
  useEffect(() => { replayFrameRef.current = replayFrame }, [replayFrame])
  useEffect(() => { onReplayReadyRef.current = onReplayReady }, [onReplayReady])
  useEffect(() => { onBondCountsRef.current = onBondCounts }, [onBondCounts])
  // A new run (Heat / Go-to, then Cool) starts a fresh replay history at the button press;
  // historyRun 0 (page load / Reset) = no run yet → nothing recorded.
  // The graph starts fresh at each press too: a new curve (and trip clock, and marker lines) from
  // the press, so a cool is its own graph rather than the second half of the heat's.
  useEffect(() => {
    historyArmedRef.current = historyRun > 0
    endHoldRef.current = 0
    if (historyRun > 0) {
      histRef.current = []; graphClockRef.current = 0
      if (graphUiRefRef.current?.current) graphUiRefRef.current.current.markers.length = 0
    }
    replayRef.current = { frames: [], every: 2, acc: 0, lastNotify: 0 }
    if (replayInfoRefRef.current) replayInfoRefRef.current.current = replayRef.current.frames
    onReplayReadyRef.current?.(0)
  }, [historyRun])
  useEffect(() => { graphCanvasRefRef.current = graphCanvasRef }, [graphCanvasRef])
  useEffect(() => { graphUiRefRef.current = graphUiRef }, [graphUiRef])
  // Reset the energy graph when the material (composition) changes — clear the history and
  // redraw the empty graph immediately, so stale curves don't linger even if the tab is hidden.
  useEffect(() => {
    histRef.current = []; graphClockRef.current = 0
    if (graphUiRefRef.current?.current) graphUiRefRef.current.current.markers.length = 0   // markers belong to this graph
    replayRef.current = { frames: [], every: 2, acc: 0, lastNotify: 0 }   // history belongs to this run
    if (replayInfoRefRef.current) replayInfoRefRef.current.current = replayRef.current.frames
    onReplayReadyRef.current?.(0)
    const ext = graphCanvasRefRef.current?.current
    if (ext) drawTEGraph(ext, [], darkModeRef.current, 4e-3, targetTempLineRef.current)
  }, [sio2Pct, na2oPct, caoPct])
  useEffect(() => { cumulativeEnergyRefRef.current = cumulativeEnergyRef }, [cumulativeEnergyRef])
  useEffect(() => { na2oPctRef.current = na2oPct }, [na2oPct])
  useEffect(() => { targetTempLineRef.current = targetTempLine }, [targetTempLine])
  useEffect(() => { hcPlateauRef.current = hcPlateau }, [hcPlateau])
  useEffect(() => { activeRef.current = active }, [active])
  useEffect(() => { graphXMaxRefRef.current = graphXMaxRef }, [graphXMaxRef])

  // Hover highlight: mousemove tracks nearest atom for the white ring in renderer
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const toPhys = e => {
      const rect  = canvas.getBoundingClientRect()
      const dpr   = effectiveDpr()   // must match what drawScene used, or hit-testing desyncs
      const W     = canvas.clientWidth, H = canvas.clientHeight
      const scale = Math.min(W / 600, H / 350) * dpr
      const offX  = (W * dpr - 600 * scale) / 2
      const offY  = (H * dpr - 350 * scale) / 2
      return [(e.clientX - rect.left) * dpr, (e.clientY - rect.top) * dpr, scale, offX, offY]
    }
    const onMove = e => {
      const phys = physRef.current
      if (!phys) return
      const [cx, cy, scale, offX, offY] = toPhys(e)
      hoverIdxRef.current = findAtomNear(phys, (cx - offX) / scale, (cy - offY) / scale, getVisualScale())
    }
    const onClick = e => {
      const phys = physRef.current
      if (!phys) return
      const [cx, cy, scale, offX, offY] = toPhys(e)
      const idx = findAtomNear(phys, (cx - offX) / scale, (cy - offY) / scale, getVisualScale())
      if (idx < 0) return
      selectedIdxRef.current = selectedIdxRef.current === idx ? -1 : idx
      const p    = phys.particles[idx]
      const lf   = phys.latticeFreed?.[idx] ?? 0
      const ic   = phys.intactCount?.[idx]  ?? 0
      const orig = phys.originalBondCount?.[idx] ?? '?'
      const spd  = Math.hypot(p.vx, p.vy).toExponential(3)
      const dist = Math.hypot(p.x - p.x0, p.y - p.y0).toFixed(1)
      let bc = 0
      for (const b of (phys.bonds ?? [])) { if (b.i === idx || b.j === idx) bc++ }
      const tgt  = [3, 2, 1, 2][p.typeId] ?? 2
      const elig = bc < tgt ? 'attract-eligible' : 'NOT attract-eligible'
      const bondInfo = (phys.bonds ?? [])
        .filter(b => b.i === idx || b.j === idx)
        .map(b => {
          const other = b.i === idx ? b.j : b.i
          const po    = phys.particles[other]
          const d     = Math.hypot(p.x - po.x, p.y - po.y).toFixed(1)
          const rigid = b.currentBreakStrain !== undefined
          const state = !rigid ? 'soft' : b.broken ? 'BRK' : 'ok'
          const strain = rigid && b.strain != null ? b.strain.toFixed(3) : '—'
          return `  → ${po.type}#${other}  d=${d}px  ${state}  strain=${strain}`
        })
      console.log(
        `[click] atom #${idx} ${p.type} (${p.cellType})\n` +
        `  latticeFreed: ${lf}\n` +
        `  intactCount: ${ic}  (originalBondCount: ${orig})\n` +
        `  bondCount(attract): ${bc}  COORD_TARGET: ${tgt}  → ${elig}\n` +
        `  dist from x0: ${dist}px  speed: ${spd} px/step\n` +
        `  bonds (phys.bonds):\n` + (bondInfo.length ? bondInfo.join('\n') : '  (none)')
      )
    }
    canvas.addEventListener('mousemove', onMove)
    canvas.addEventListener('click', onClick)
    return () => { canvas.removeEventListener('mousemove', onMove); canvas.removeEventListener('click', onClick) }
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the physics module's Si-O r0 in sync with the slider
  useEffect(() => { setSiOr0(sioR0) }, [sioR0])

  // Sync energy target ref when not cooling
  useEffect(() => {
    energyValRef.current = meltTemp
    const ePerParticle = (meltTemp + 273) * ENERGY_UNIT
    if (!coolingRef.current) effectiveERef.current = ePerParticle
  }, [meltTemp])

  useEffect(() => { speedRef.current = simSpeed }, [simSpeed])
  useEffect(() => { coolingRef.current = coolingMode }, [coolingMode])
  // The committed cool run ends only when the parent releases it (Reset / composition change) —
  // NOT on a tab-switch rebuild, so a paused run still resumes after the melt tab is rebuilt.
  useEffect(() => { if (!coolCommitted) coolRunRef.current = null }, [coolCommitted])

  // Rebuild physics when composition changes
  useEffect(() => {
    physRef.current = initPhysics(cellData)
    physRef.current.sio2Pct = sio2Pct
    window._meltPhys = physRef.current
    window.measureStrain95 = () => measureStrain95(window._meltPhys)
    window.meltStructure   = () => meltStructure(window._meltPhys)
    window.verifyHashPairs = () => verifyHashPairs(window._meltPhys)   // stage-1 hash check
    window.setMeltHash     = setMeltHash                               // toggle hash on/off
    // Live sim-speed tuning: lower = slower. 0.5 steps every 2nd frame, 0.25 every 4th, etc.
    // Dial it here, then tell me the value to hard-code into simSpeed's useState default.
    window.setSimSpeed     = (v) => { window._simSpeed = v }
    // A handful of near-zero-temperature steps let spring forces seat atoms at r0
    // after the dead-zone snap in initPhysics. 5 steps is enough; initPhysics
    // already handles overlap resolution so we don't need many here.
    const eSettle = 1 * ENERGY_UNIT
    for (let s = 0; s < 5; s++) stepPhysics(physRef.current, eSettle)
    buildRigidBondMap(physRef.current)
    // Measurement-only bookkeeping arrays — no physics effect
    const _nb = physRef.current.rigidBonds.length
    physRef.current.everBroken      = new Uint8Array(_nb)
    physRef.current.wasIntact       = new Uint8Array(_nb).fill(1)
    physRef.current.currentIntact   = new Int32Array(_nb)
    physRef.current.lifetimeTotal   = new Float64Array(_nb)
    physRef.current.lifetimeBreaks  = new Int32Array(_nb)
    physRef.current.totalEnergyAdded = 0
    physRef.current.cumulativeKE    = 0
    // Per-cation intra-grain bond index list — for whole-unit (per-Si/Na/Ca) tracking.
    // A bond is intra-unit when both atoms share chunkIdx; inter-unit when they don't.
    const _pArr2 = physRef.current.particles
    const _rb2   = physRef.current.rigidBonds
    const _unitBonds = new Array(physRef.current.n).fill(null)
    for (let _bi = 0; _bi < _rb2.length; _bi++) {
      const { i: _i, j: _j } = _rb2[_bi]
      const _pi = _pArr2[_i], _pj = _pArr2[_j]
      if (_pi.typeId !== 1 && _pj.typeId === 1 && _pi.chunkIdx === _pj.chunkIdx) {
        if (!_unitBonds[_i]) _unitBonds[_i] = []
        _unitBonds[_i].push(_bi)
      }
      if (_pj.typeId !== 1 && _pi.typeId === 1 && _pi.chunkIdx === _pj.chunkIdx) {
        if (!_unitBonds[_j]) _unitBonds[_j] = []
        _unitBonds[_j].push(_bi)
      }
    }
    physRef.current.unitBonds = _unitBonds
    // The fresh solid's bond counts are the "% of the original solid" baseline — report them now,
    // before anything can break (Reset Hot replaces this state with a melt before the first draw).
    onBondCountsRef.current?.(countBonds(physRef.current))
    // Warm particles to the current target so the visual doesn't start cold
    const eWarm = (energyValRef.current + 273) * ENERGY_UNIT
    for (let s = 0; s < 20; s++) stepPhysics(physRef.current, eWarm)
    smoothTempRef.current = energyValRef.current  // seed EMA at known target (25°C)
    frameAccRef.current = 0
    lastTsRef.current = 0   // restart elapsed-time pacing cleanly after a rebuild
    setCoolBondScale(1)     // reset "longer cooled bonds" on a fresh build
    // A fresh build is the cold (0 °C) solid. Anywhere hotter (Reset Hot) the worker supplies the
    // state: marking this tab as just-activated makes the RAF's stale check request it before the
    // first draw (or, if the Bulk tab is showing, when Particles is next shown).
    lastActiveRef.current = { kind: 'heat', T: 0 }
    wasActiveRef.current = false
    catchingUpRef.current = false; catchReqRef.current++   // drop any in-flight catch-up (its reply is ignored)
    histRef.current = []; graphClockRef.current = 0
    if (graphUiRefRef.current?.current) graphUiRefRef.current.current.markers.length = 0   // markers belong to this graph
    replayRef.current = { frames: [], every: 2, acc: 0, lastNotify: 0 }   // history belongs to this run
    if (replayInfoRefRef.current) replayInfoRefRef.current.current = replayRef.current.frames
    onReplayReadyRef.current?.(0)

    installMeltConsole({ physRef, energyValRef, replayRef, histRef })   // window.meltDebug(), bondAudit(), get*Stats(), … (meltConsole.js)
    // resetToken: bumped by GlassViewer when this tab's frozen state is no longer
    // valid for the current conditions (temperature moved, preset or ramp mode
    // changed while the Bulk Material tab was showing). Re-running this effect
    // rebuilds the melt from a fresh start state: initPhysics → 5 settling steps →
    // buildRigidBondMap → 20 warm-up steps at the current target temperature.
  }, [cellData, resetToken])  // eslint-disable-line react-hooks/exhaustive-deps

  // ── Catch-up on return from the Bulk tab ─────────────────────────────────────────────────
  // While Bulk shows, this tab's physics is frozen but its temperature ramp keeps running. A
  // background worker (meltTrackWorker.js) walks the physics along the standard runs (Fast Heat to
  // 1800, then Fast / Slow Cool) at page load and keeps a full state every 40 steps. On a stale
  // re-entry we ask it for the state at the CURRENT temperature on the current run: it restores the
  // closest state at/behind it (stored, or the one we froze at if that's nearer) and runs the few
  // remaining steps. Time stands still behind a loading overlay (onCatchup → GlassViewer) until the
  // state is in place, so the view never shows the old state drifting to the new one.
  const workerRef      = useRef(null)
  const workerGenRef   = useRef(0)
  const catchReqRef    = useRef(0)
  const lastActiveRef  = useRef({ kind: 'heat', T: meltTemp })   // where the visible sim last was
  const onCatchupRef   = useRef(onCatchup)
  useEffect(() => { onCatchupRef.current = onCatchup }, [onCatchup])
  useEffect(() => {
    let w = null
    try { w = new Worker(new URL('./meltTrackWorker.js', import.meta.url), { type: 'module' }) } catch { return }
    workerRef.current = w
    w.onmessage = e => {
      const m = e.data
      if (m.type !== 'state' || m.id !== workerGenRef.current || m.reqId !== catchReqRef.current) return
      const phys = physRef.current
      if (phys && m.result) {
        restoreFull(phys, m.result.snap)
        setCoolBondScale(m.result.snap.coolBondScale ?? 1)
        const nb = phys.rigidBonds.length                  // resize measurement-only arrays
        phys.everBroken     = new Uint8Array(nb)
        phys.wasIntact      = new Uint8Array(nb).fill(1)
        phys.currentIntact  = new Int32Array(nb)
        phys.lifetimeTotal  = new Float64Array(nb)
        phys.lifetimeBreaks = new Int32Array(nb)
        window._lastCatchup = { from: m.result.from, steps: m.result.steps }
        onBondCountsRef.current?.(countBonds(phys))   // bond table shows the new state with it, not ≤300 ms later
      }
      catchingUpRef.current = false
      onCatchupRef.current?.(false)
    }
    return () => { w.terminate(); workerRef.current = null }
  }, [])
  // (Re)generate the tracks for this composition.
  useEffect(() => {
    const w = workerRef.current
    if (!w) return
    workerGenRef.current++
    w.postMessage({ type: 'init', id: workerGenRef.current,
      comp: { sio2: sio2Pct, na2o: na2oPct, cao: caoPct, sioR0 },
      P: { na2o: na2oPct, plateau: hcPlateauRef.current, speed: speedRef.current, heatLeadSteps: heatLeadStepsRef.current,
           attractK: attractKRef.current, speedMult: speedMultRef.current, attractFalloff: attractFalloffRef.current,
           longerBonds: longerBondsRef.current } })
  }, [cellData])  // eslint-disable-line react-hooks/exhaustive-deps

  // Called from the RAF loop on the first frame this tab is visible again — BEFORE anything steps or
  // draws — so the frozen state can neither be shown nor nudged at the new temperature first.
  const catchingUpRef = useRef(false)
  const wasActiveRef  = useRef(active)
  const beginCatchupIfStale = (phys, ePerParticle) => {
    const w = workerRef.current
    const kind = coolRunRef.current ?? 'heat'
    const T = ePerParticle / ENERGY_UNIT - 273
    const la = lastActiveRef.current
    if (!w || (kind === la.kind && Math.abs(T - la.T) < 1)) return   // nothing moved → resume as frozen
    const startT = coolingStartERef.current / ENERGY_UNIT - 273
    const frozenScale = la.kind === 'heat' ? 1 : 1 + 0.1 * Math.max(0, Math.min(1, (startT - la.T) / 300))
    catchingUpRef.current = true
    catchReqRef.current++
    onCatchupRef.current?.(true)
    w.postMessage({ type: 'catchup', id: workerGenRef.current, reqId: catchReqRef.current,
      req: { kind, T, frozen: { kind: la.kind, T: la.T, snap: snapshotFull(phys, frozenScale) } } })
  }


  // RAF loop
  useEffect(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)

    function frame(ts) {
      const cm = coolingRef.current
      const _fc0 = performance.now()   // frame work time → adaptive quality (GlassViewer)

      // ── Detect ramp mode change ───────────────────────────────────
      if (cm !== prevCoolingRef.current) {
        if ((cm === 'fast' || cm === 'slow') && coolRunRef.current === cm) {
          // Resume the paused cool run: keep its start energy and progress, so it carries on at
          // the same rate and the graph continues along the same cooling path.
        } else if (cm === 'fast' || cm === 'slow' || cm === 'fastHeat' || cm === 'slowHeat') {
          coolRunRef.current = (cm === 'fast' || cm === 'slow') ? cm : null
          coolingStartERef.current  = effectiveERef.current
          coolingFrameRef.current   = 0
        }
        prevCoolingRef.current = cm
      }

      // ── Wall-clock pacing ─────────────────────────────────────────
      // Advance the sim by elapsed real time, not per rendered frame, so it runs the same
      // speed on every machine — fast hardware just draws more (smoother) frames of the same
      // sim rate, a struggling one lags. The ramp advances by the same step count and must
      // keep running even while THIS tab is frozen (it drives the Bulk Material tab's
      // temperature), so it is computed here, above the activeRef gate. window._wallClock =
      // false restores the old per-frame behaviour for A/B.
      const nowMs = ts || performance.now()
      let elapsed = lastTsRef.current ? (nowMs - lastTsRef.current) / 1000 : 0
      lastTsRef.current = nowMs
      if (elapsed > MAX_FRAME_DT) elapsed = MAX_FRAME_DT   // clamp → slow hw lags, never spirals
      const paused = timePausedRef.current   // Pause button, or viewing history: time stands still
      if (paused) elapsed = 0
      const speed   = window._simSpeed ?? speedRef.current
      const useWall = window._wallClock !== false
      let stepsThisFrame, rampAdvance
      if (useWall) {
        frameAccRef.current += elapsed * BASE_STEPS_PER_SEC * speed
        stepsThisFrame = Math.floor(frameAccRef.current)
        frameAccRef.current -= stepsThisFrame
        if (stepsThisFrame > MAX_STEPS_PER_FRAME) { stepsThisFrame = MAX_STEPS_PER_FRAME; frameAccRef.current = 0 }
        rampAdvance = stepsThisFrame
      } else if (speed >= 1) {
        stepsThisFrame = Math.floor(speed); frameAccRef.current = 0; rampAdvance = 1
      } else {
        frameAccRef.current += speed
        stepsThisFrame = frameAccRef.current >= 1 ? (frameAccRef.current -= 1, 1) : 0
        rampAdvance = 1
      }
      if (paused) { stepsThisFrame = 0; rampAdvance = 0 }

      // ── Compute energy target for this frame ──────────────────────
      // All ramps are energy-based: ePerParticle = (sliderVal+273)*ENERGY_UNIT. The ramp is
      // advanced in SIM STEPS (rampAdvance), so a cool runs a fixed number of relaxation
      // steps regardless of frame rate — the crystallinity lesson is hardware-independent.
      let ePerParticle
      const isRamping = cm === 'fast' || cm === 'slow' || cm === 'fastHeat' || cm === 'slowHeat'
      if (cm === 'fast' || cm === 'slow') {
        coolingFrameRef.current += rampAdvance
        const dur = coolFrames(cm, na2oPctRef.current)   // pure SiO₂'s Slow Cool runs 2× faster
        const t   = Math.min(1, coolingFrameRef.current / dur)   // progress; advances at a constant rate
        const slow  = cm === 'slow'
        const Tstart = coolingStartERef.current / ENERGY_UNIT - 273
        // Energy leaves at a CONSTANT rate: the graph x-axis moves linearly from where heating
        // ended (energyContent(Tstart)) down to 0. Temperature is derived through the cooling
        // heat-capacity curve, so the graph SLOPE carries the latent-heat physics (a shallow
        // shelf 1100→500), and slow's taller hump makes that shelf even shallower than fast.
        const eTop  = energyContent(Tstart, na2oPctRef.current, hcPlateauRef.current)
        const cTop  = coolEnergyContent(Tstart, slow, na2oPctRef.current)
        const scale = cTop > 0 ? eTop / cTop : 1   // normalise so the loop meets heating at the top
        const graphE = eTop * (1 - t)              // linear in energy → constant rate on the x-axis
        const Tnow   = coolTempForContent(graphE / scale, slow, na2oPctRef.current)
        ePerParticle = (Tnow + 273) * ENERGY_UNIT
        effectiveERef.current = ePerParticle
        coolGraphERef.current = graphE             // plot this on the graph (hysteresis path)
      } else if (cm === 'fastHeat' || cm === 'slowHeat') {
        coolingFrameRef.current += rampAdvance
        const dur = cm === 'fastHeat' ? FAST_COOL_FRAMES : SLOW_COOL_FRAMES
        const t   = Math.min(1, coolingFrameRef.current / dur)
        ePerParticle = rampEnergyLinearInContent(coolingStartERef.current, 1500, t, na2oPctRef.current, hcPlateauRef.current)
        effectiveERef.current = ePerParticle
        coolGraphERef.current = null   // heating uses the normal energy axis
      } else {
        ePerParticle = (energyValRef.current + 273) * ENERGY_UNIT   // energyValRef tracks meltTemp
        effectiveERef.current = ePerParticle
        // Hold uses the normal energy axis — except a PAUSED cool run, which keeps its point on
        // the cooling (hysteresis) path so the graph doesn't jump sideways while paused.
        if (!coolRunRef.current) coolGraphERef.current = null
      }

      // Heat lead (see heatLeadRef). Applied ONLY to the stepPhysics target below — the readout,
      // graph and energy bookkeeping keep the true ramp temperature. Eased so it fades in/out
      // smoothly when heating starts or stops (ceiling, GO arrival, Cool).
      // The lead is WHERE THE RAMP WILL BE after heatLeadSteps sim steps: integrate the integrator's
      // constant heating power forward through the heat-capacity curve (not a straight-line
      // extrapolation, which overshot by ~2× just before the 500–750 °C heat-capacity rise).
      {
        const power  = cm === null ? (heatRateRef?.current?.heatPower ?? 0) : 0
        let target = 0
        if (power > 0 && heatLeadStepsRef.current > 0) {
          const T0 = ePerParticle / ENERGY_UNIT - 273
          let T = T0, budget = power * heatLeadStepsRef.current / Math.max(1e-6, BASE_STEPS_PER_SEC * speed)
          while (budget > 1e-6 && T < 1800) {
            const h = heatCap(T, na2oPctRef.current, hcPlateauRef.current)
            const dT = Math.min(5, budget / h)
            T += dT; budget -= dT * h
          }
          target = T - T0
        }
        heatLeadRef.current += (target - heatLeadRef.current) * 0.15
      }
      const physE = heatLeadRef.current > 0.5
        ? (Math.min(1800, ePerParticle / ENERGY_UNIT - 273 + heatLeadRef.current) + 273) * ENERGY_UNIT
        : ePerParticle

      // Propagate slider-equivalent energy value to parent (throttled to ~10×/s by wall-clock)
      if (onTempUpdateRef.current && isRamping && nowMs - lastRampSyncRef.current > 100) {
        lastRampSyncRef.current = nowMs
        onTempUpdateRef.current(Math.round(ePerParticle / ENERGY_UNIT - 273))
      }

      // "Longer cooled bonds": while cooling, ramp the rigid-bond rest length +10% over the first
      // 300°C of the drop (9→9.9, 12→13.2), then hold it (latched). Reset to normal on reheat.
      // The longer bonds expand the network into the voids so the solid reads as continuous.
      if (longerBondsRef.current && (cm === 'fast' || cm === 'slow')) {
        const startT = coolingStartERef.current / ENERGY_UNIT - 273
        const curT   = ePerParticle / ENERGY_UNIT - 273
        setCoolBondScale(1 + 0.1 * Math.max(0, Math.min(1, (startT - curT) / 300)))
      } else if (cm === 'fastHeat' || cm === 'slowHeat' || !longerBondsRef.current) {
        setCoolBondScale(1)   // reheating, or feature off → normal bond lengths
      }
      // (cm === null hold: leave the latched value in place)

      // ── Energy graph: record + draw ABOVE the activeRef gate ──────
      // The graph plots the ramp's target temperature vs energy, which comes entirely from the
      // energy ramp above (ePerParticle / coolGraphERef) — not from stepPhysics. Running it here,
      // outside the gate, means the Bulk Material tab drives the SAME graph identically (the
      // temperature is shared), and switching tabs or scrubbing benchmarks stays continuous.
      // Trip clock: heating advances at the integrator's pace (its 0.05 s frame clamp), cooling by the
      // cool ramp's own sim-step progress — so the time-axis slopes are the real heating / cooling
      // rates on any machine. Runs only inside a trip (from the first Heat / Cool press), stands
      // still while time is stopped, and stops END_HOLD_S after the ramp reaches 0 / 1800 °C so a
      // long wait at the end doesn't squash the curve (same rule as the replay history).
      if (historyArmedRef.current && endHoldRef.current <= END_HOLD_S) {
        graphClockRef.current += (cm === 'fast' || cm === 'slow')
          ? rampAdvance / (BASE_STEPS_PER_SEC * speed)
          : Math.min(elapsed, 0.05)
      }
      if (!paused) histFrameRef.current++
      if (histFrameRef.current >= 3) {
        histFrameRef.current = 0
        const targetTempC = Math.max(0, Math.round(ePerParticle / ENERGY_UNIT - 273))
        // During cooling, plot the cooling-energy path (constant-rate x, latent-heat slope);
        // otherwise the normal energy axis. This draws the heat-up/cool-down hysteresis loop.
        const xVal = coolGraphERef.current ?? energyContent(targetTempC, na2oPctRef.current, hcPlateauRef.current)
        histRef.current.push({ e: xVal, t: targetTempC, s: graphClockRef.current })
      }
      {
        const extCanvas = graphCanvasRefRef.current?.current
        if (extCanvas) {
          const eMax = energyContent(1800, na2oPctRef.current, hcPlateauRef.current) * 1.05
          const rfG = replayFrameRef.current
          const replayPt = rfG != null ? replayRef.current.frames[rfG] : null
          drawTEGraph(extCanvas, histRef.current, darkModeRef.current, eMax, targetTempLineRef.current, graphUiRefRef.current?.current, replayPt)
        }
      }

      // History end: once the ramp sits at a limit (1800 °C after heating, 0 °C after cooling), keep
      // recording END_HOLD_S of running time, then stop — no long tail of an unchanging state.
      {
        const Tr = ePerParticle / ENERGY_UNIT - 273
        if (Tr <= 0.5 || Tr >= 1799.5) endHoldRef.current += elapsed
        else endHoldRef.current = 0
      }

      const phys = physRef.current
      // activeRef gate: everything above this point is cheap bookkeeping that must
      // keep running while the other tab is showing — the energy-content ramp above
      // is the sole temperature driver for Slow/Fast Cool, and the Bulk Material tab
      // reads that temperature. Everything below is the expensive part (stepPhysics,
      // drawScene, replay capture, the graph, bond counts) and is frozen with the tab.
      const act = activeRef.current
      if (act && !wasActiveRef.current && phys) beginCatchupIfStale(phys, ePerParticle)
      wasActiveRef.current = act
      if (phys && act && !catchingUpRef.current) {
        const rf = replayFrameRef.current

        // ── Replay mode: draw a recorded frame WITHOUT touching the live sim ──
        // A display copy of phys gets the frame's positions and its exact drawn bonds; every atom
        // is drawn at its true position (all "freed"), and the frame's own temperature drives the
        // thermal colouring. Time is stopped while viewing history (GlassViewer pauses).
        const fr = rf !== null ? replayRef.current.frames[rf] : null
        if (fr) {
          const ps = phys.particles, n = ps.length
          if (!allFreedRef.current || allFreedRef.current.length !== n) allFreedRef.current = new Uint8Array(n).fill(1)
          const dps = new Array(n)
          for (let i = 0; i < n; i++) { const x = fr.pos[i * 2], y = fr.pos[i * 2 + 1]; dps[i] = { ...ps[i], x, y, px: x, py: y } }
          const nb = fr.bonds.length / 2, bonds = new Array(nb)
          for (let k = 0; k < nb; k++) bonds[k] = { i: fr.bonds[k * 2], j: fr.bonds[k * 2 + 1], strain: fr.strain[k] / 100, currentBreakStrain: 0.25, broken: false }
          // Grain outlines: this frame's own recorded dissolve state (a COPY — the live record
          // must never be touched), frozen so the renderer doesn't re-judge it.
          const disp = { ...phys, particles: dps, bonds, latticeFreed: allFreedRef.current,
                         chunkDissolved: fr.dissolved ? fr.dissolved.slice() : undefined, dissolveFrozen: true }
          drawScene(canvasRef.current, disp, { ts, bondNums: bondNumsRef.current, darkMode: darkModeRef.current, showCharge: showChargeRef.current, chargeLite: chargeLiteRef.current, showField: showFieldRef.current, fieldBlur: fieldBlurRef.current, atomColorMode: atomColorModeRef.current, showBrokenBonds: false, showLiveStats: showLiveStatsRef.current, targetTempC: fr.t, cooling: !!fr.c, hoverIdx: null, selectedIdx: -1 })
          rafRef.current = requestAnimationFrame(frame)
          return
        }

        lastActiveRef.current = { kind: coolRunRef.current ?? 'heat', T: ePerParticle / ENERGY_UNIT - 273 }
        // Run the sim steps scheduled for this frame by the wall-clock pacer above.
        for (let s = 0; s < stepsThisFrame; s++) {
          for (const p of phys.particles) { p.px = p.x; p.py = p.y }
          stepPhysics(phys, physE, 1.0, attractKRef.current, cm, speedMultRef.current, attractFalloffRef.current)
          stepCallCountRef.current++
          if (!diagDoneRef.current && stepCallCountRef.current <= 10) {
            const meanSpd = phys.particles.reduce((s, p) => s + Math.hypot(p.vx, p.vy), 0) / phys.n
            console.log(`[diag] stepPhysics call #${stepCallCountRef.current}: coolingFactor=1.0 speedMult=${speedMultRef.current.toFixed(3)} ePerParticle=${ePerParticle.toExponential(3)} meanSpeed=${meanSpd.toExponential(3)} cm=${cm}`)
            if (stepCallCountRef.current === 10) diagDoneRef.current = true
          }
        }

        // Hi-Res interpolation: draw freed atoms `frameAccRef` of the way into the next step
        // (the unconsumed time fraction), so motion is smooth between physics steps. 1 = off.
        const interpAlpha = interpolateRef.current ? Math.min(1, frameAccRef.current) : 1
        drawScene(canvasRef.current, phys, { ts, bondNums: bondNumsRef.current, darkMode: darkModeRef.current, showCharge: showChargeRef.current, chargeLite: chargeLiteRef.current, showField: showFieldRef.current, fieldBlur: fieldBlurRef.current, interp: interpAlpha, atomColorMode: atomColorModeRef.current, showBrokenBonds: showBrokenBondsRef.current, showLiveStats: showLiveStatsRef.current, targetTempC: Math.round(ePerParticle / ENERGY_UNIT - 273), cooling: !!coolRunRef.current, hoverIdx: hoverIdxRef.current, selectedIdx: selectedIdxRef.current })

        // ── KE / PE diagnostics + graph history ──────────────────────
        const ke = computeKE(phys)
        const pe = computePE(phys) + (phys.bondBreakPE ?? 0)
        // latticeTemp = keTarget/ENERGY_UNIT-273: thermostat's intended temperature,
        // free of wander-clamp KE corruption. Drops below totalEnergy when PE rises.
        const rawTempC = Math.max(0, computeKE(phys) / (phys.n * ENERGY_UNIT) - 273)
        smoothTempRef.current = smoothTempRef.current * 0.92 + rawTempC * 0.08
        const derivedTempC = Math.round(smoothTempRef.current)
        onEnergyUpdateRef.current?.(ke, pe, derivedTempC, effectiveERef.current, phys.fBroken ?? 0, phys.meanAvgStrain ?? 0, phys.sevFireRate ?? 0, phys.meanEffThreshold ?? 0, phys.maxAvgStrain ?? 0)
        // ── Per-frame measurement bookkeeping (no physics effect) ─────────
        if (phys.wasIntact) {
          const rb = phys.rigidBonds
          for (let _i = 0; _i < rb.length; _i++) {
            if (!rb[_i].broken) {
              phys.currentIntact[_i]++
              phys.wasIntact[_i] = 1
            } else {
              phys.everBroken[_i] = 1
              if (phys.wasIntact[_i]) {
                phys.lifetimeTotal[_i]  += phys.currentIntact[_i]
                phys.lifetimeBreaks[_i]++
                phys.currentIntact[_i]   = 0
                phys.wasIntact[_i]       = 0
              }
            }
          }
          phys.totalEnergyAdded += ePerParticle * phys.n
          phys.cumulativeKE     += ke
        }

        // ── Record history frame (DVR) ────────────────────────────────
        if (stepsThisFrame > 0 && historyArmedRef.current && endHoldRef.current <= END_HOLD_S) {
          const R = replayRef.current
          R.acc += stepsThisFrame
          if (R.acc >= R.every) {
            R.acc = 0
            const ps = phys.particles, n = ps.length
            const pos = new Float32Array(n * 2)
            for (let i = 0; i < n; i++) { pos[i * 2] = ps[i].x; pos[i * 2 + 1] = ps[i].y }
            const live = phys.bonds.filter(b => !b.broken)
            const bonds = new Uint16Array(live.length * 2), strain = new Int8Array(live.length)
            for (let k = 0; k < live.length; k++) {
              bonds[k * 2] = live[k].i; bonds[k * 2 + 1] = live[k].j
              strain[k] = Math.max(-127, Math.min(127, Math.round((live[k].strain ?? 0) * 100)))
            }
            const t = Math.max(0, Math.round(ePerParticle / ENERGY_UNIT - 273))
            const e = coolGraphERef.current ?? energyContent(t, na2oPctRef.current, hcPlateauRef.current)
            // grains only ever go intact → dissolved, so a 20-byte copy per frame lets playback pop
            // each outline back in exactly up to the frame it dissolved on
            const dissolved = phys.chunkDissolved ? phys.chunkDissolved.slice() : null
            R.frames.push({ pos, bonds, strain, t, e, s: graphClockRef.current, dissolved, c: !!coolRunRef.current })
            if (R.frames.length > REPLAY_MAX) { R.frames = R.frames.filter((_, k) => k % 2 === 0); R.every *= 2 }
            if (replayInfoRefRef.current) replayInfoRefRef.current.current = R.frames
            if (nowMs - R.lastNotify > 400) { R.lastNotify = nowMs; R.notified = R.frames.length; onReplayReadyRef.current?.(R.frames.length) }
          }
        } else if (endHoldRef.current > END_HOLD_S && replayRef.current.notified !== replayRef.current.frames.length) {
          const R = replayRef.current   // recording just ended: report the final length (the throttle may have skipped it)
          R.notified = R.frames.length; onReplayReadyRef.current?.(R.frames.length)
        }

        // Bond counts (throttled to ~3×/s)
        if (onBondCountsRef.current && phys.rigidBonds && ts - lastBondCountTsRef.current > 300) {
          lastBondCountTsRef.current = ts
          onBondCountsRef.current(countBonds(phys))
        }
        // live, active, time running → a representative frame for adaptive quality
        if (!timePausedRef.current) onFrameCostRef.current?.(performance.now() - _fc0)
      }
      rafRef.current = requestAnimationFrame(frame)
    }
    rafRef.current = requestAnimationFrame(frame)
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current) }
  }, [])  // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Main sim area — canvas fills 100%, graph overlaid at bottom edge when active */}
      <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
        <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%' }} />
        {showLiveStats && (
          <button
            onClick={() => navigator.clipboard?.writeText(getLastHudLines().join('\n'))}
            style={{
              position: 'absolute', top: 6, right: 6,
              background: 'rgba(0,0,0,0.65)', color: '#aaa',
              border: '1px solid #555', borderRadius: 3,
              fontSize: 10, padding: '2px 6px', cursor: 'pointer',
              fontFamily: 'monospace', userSelect: 'none',
            }}
          >copy</button>
        )}
      </div>
    </div>
  )
}
