// App.jsx — Enamel's app shell: all app-level state, the heat integrator, run handlers, layout.
// Started as a copy of glass v4's GlassViewer.jsx (ghostoutfit/glass) with the Bulk Material tab
// removed — one simulation, the particle view (particles/CompositionView.jsx). See ARCHITECTURE.md.
//
// Inside the component, in order:
//   · display toggles and the graph's pointer / x-axis state
//   · quality tier (shared/quality.js useAdaptiveQuality) → caps for the particle view
//   · run state: temperature, heat / cool modes and their one-press locks, GO target, bond counts,
//     replay history (DVR), pause
//   · dev-panel parameter state (each slider also calls its physics setter directly)
//   · effects: theme, dev keyboard toggle, the heat integrator, replay playback
//   · run handlers: startCooling, toggleMeltHeat, onGoTemp, markBondRun, switchPreset (hard reset)
//   · JSX
import { useCallback, useEffect, useRef, useState } from 'react'
import CompositionView from './particles/CompositionView.jsx'
import { setMaxDpr } from './shared/display.js'
import { meltHeatCapacity } from './shared/heatCapacity.js'
import { MELT_START_TEMP, PRESETS } from './shared/presets.js'
import { qualityCaps, useAdaptiveQuality } from './shared/quality.js'
import { DevPanel } from './ui/DevPanel.jsx'
import { BondCountTable, GraphPanel, ParticleKey, StrainLegend } from './ui/SidePanel.jsx'
import { Toolbar } from './ui/Toolbar.jsx'
import './App.css'


export default function App() {
  const [darkMode,   setDarkMode]   = useState(true)
  const tabGroupRef = useRef(null)
  const toolbarRef  = useRef(null)
  const [showGraph, setShowGraph] = useState(true)   // energy graph panel (both tabs)
  const [showCount, setShowCount] = useState(true)   // bond-count table — shown above the graph
  const [showGoBox, setShowGoBox] = useState(false)  // dev: show the temperature + GO box
  const graphCanvasRef  = useRef(null)
  // Graph interaction: raw pointer state written here, resolved + drawn by CompositionView's
  // drawTEGraph (it owns the curve data). mouse = hover point; clicks = queued click points.
  const graphUiRef      = useRef({ mouse: null, clicks: [], markers: [], xMode: 'time' })
  // Graph x-axis: 'time' (default) | 'energy', picked from the dropdown on the x-axis label.
  const [graphXMode, setGraphXMode]       = useState('time')
  const [graphMenuOpen, setGraphMenuOpen] = useState(false)
  const graphMenuRef = useRef(null)
  graphUiRef.current.xMode = graphXMode
  useEffect(() => {   // click anywhere outside the open menu closes it
    if (!graphMenuOpen) return
    const close = e => { if (!graphMenuRef.current?.contains(e.target)) setGraphMenuOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [graphMenuOpen])
  const graphXMaxRef    = useRef(5000)
  const [showCharge, setShowCharge] = useState(false)
  const [showField,  setShowField]  = useState(true)
  const [showDev,    setShowDev]    = useState(false)
  const [longerCooledBonds, setLongerCooledBonds] = useState(true)   // dev: lengthen bonds +10% while cooling

  // Performance tier: startup speed test + runtime adaptation (shared/quality.js).
  const { quality, adaptRef, recordFrameCost, pickQuality } = useAdaptiveQuality()
  const caps = qualityCaps(quality)
  // The strain field is available on both tiers; 'simple' just draws it crisp (no blur) via
  // fieldBlur, because the blur — not the field itself — is the expensive part.
  const fieldAllowed      = true
  const fieldBlur         = caps.bondStrainField
  const chargeLite        = !caps.chargeGradient   // Simple draws flat charge discs
  const interpolate       = !!caps.interpolate      // Hi-Res interpolates freed atoms between steps
  const effectiveShowField = showField && fieldAllowed
  // The RAF closures are created once with [] deps, so they read caps through a ref.
  const capsRef = useRef(caps)

  const [meltResetToken, setMeltResetToken] = useState(0)
  const [presetId, setPresetId]   = useState('soda')
  const [meltLocalTemp,  setMeltLocalTemp]  = useState(0)    // the temperature (°C)
  const [gotoTemp,       setGotoTemp]       = useState('')   // typed target temperature for GO
  const [derivedTemp,    setDerivedTemp]    = useState(0)    // KE-measured temperature
  const [targetE,        setTargetE]        = useState((0 + 273) * 1.62e-6)
  const [fBroken,        setFBroken]        = useState(0)
  const [maxAvgStrain,   setMaxAvgStrain]   = useState(0)
  const [meanAvgStrain,  setMeanAvgStrain]  = useState(0)
  const [meanEffThreshold, setMeanEffThreshold] = useState(0)
  const [useEmaStrain,   setUseEmaStrain]   = useState(false)
  const [grainFeedback,  setGrainFeedbackState] = useState(true)   // per-grain Si-O break feedback
  const [coolStrainScaled, setCoolStrainScaledState] = useState(true)   // cooling: strain vs the longer-bond rest length
  const [coolHoldBonds,  setCoolHoldBondsState]  = useState(true)   // cooling above the cryst lock: no strain breaks
  const [motionCold,     setMotionColdState]  = useState(0.1)   // lattice jiggle at 0 °C (× full), render only
  const [motionFullT,    setMotionFullTState] = useState(500)   // °C where jiggle reaches full
  const [coolBand,       setCoolBandState]    = useState({ hi: 1000, lo: 500, w: 150 })   // cooling band (glassTemps COOL_BAND): particle pink fade + Bulk glass crossfade
  const [heatLeadSteps,  setHeatLeadSteps] = useState(30)
  const [bondLockTemp,   setBondLockTempState]  = useState(400)   // cooling: bonds lock in here (fast + slow)
  const [crystTemplate,  setCrystTemplateState] = useState(true)   // slow cool re-grows the sand honeycomb
  const [templK,         setTemplKState]        = useState(0.05)
  const [templHi,        setTemplHiState]       = useState(1050)   // = CRYST_LOCK: no net bonds above it
  const [bondHyst,       setBondHystState]      = useState(1.10)   // drawn-bond hysteresis (flicker damping)
  const [templReint,     setTemplReintState]    = useState(300)   // particle physics runs this many sim steps ahead of a heating ramp
  const [sevTriggerDist, setSevTriggerDistState] = useState(13)
  const [feedbackGainMult, setFeedbackGainMultState] = useState(40)
  const [sevFireRate,    setSevFireRate]    = useState(0)
  const [simSpeed, setSimSpeed]   = useState(0.3)   // was 0.5; hash ~2× the frame rate, so the
                                                    // per-frame pace was doubled. Live-tune via
                                                    // window.setSimSpeed(x), then lock the value here.
  const [sioR0, setSioR0]         = useState(9)
  const [attractK, setAttractK]         = useState(0)   // 0.10 over-densified cooled solid (local density 7–8 vs crystal 4.6)
  const [attractFalloff, setAttractFalloff] = useState(1.0)
  const [speedMult, setSpeedMult]       = useState(1.0)
  const [sioHotMult, setSioHotMultState]       = useState(1.07)
  const [freeAttractSiOMult, setFreeAttractSiOMultState] = useState(1.0)
  const [sioExclMult, setSioExclMultState]     = useState(1.4)
  const [siSiRepR0,     setSiSiRepR0State]     = useState(15.6)
  const [naNaRepR0,     setNaNaRepR0State]     = useState(35)
  const [sevCooldown,   setSevCooldownState]   = useState(60)
  const [sevPullK,      setSevPullKState]      = useState(0.01)
  const [freedTau,      setFreedTauState]      = useState(0.01)
  const [bondStiffMult, setBondStiffMultState] = useState(1.0)
  const [hcPlateau,     setHcPlateau]          = useState(4)
  const [motifStrength, setMotifStrengthState] = useState(0.004)
  const [motifAlign,    setMotifAlignState]    = useState(0.5)
  const [crystJiggleMult, setCrystJiggleMultState] = useState(1.0)
  const [sioK,        setSioKState]       = useState(0.061)
  const [naOK,        setNaOKState]       = useState(0.042)
  const [breakStrain, setBreakStrainState] = useState(0.04)
  const [reformStrain,  setReformStrainState]  = useState(0.0)
  const [crystAnchorK,  setCrystAnchorKState]  = useState(0.06)
  const [liberateFrac,  setLiberateFracState]  = useState(0.5)
  const [naAnchorK,     setNaAnchorKState]     = useState(0.06)
  const [naLiberateFrac, setNaLiberateFracState] = useState(0.5)
  const [naBreakStrain,     setNaBreakStrainState]     = useState(0.02)
  const [breakStrainSpread, setBreakStrainSpreadState] = useState(0.15)
  const [latticeSpeedMult, setLatticeSpeedMultState] = useState(1.0)
  const [freedSpeedMult,   setFreedSpeedMultState]   = useState(5)
  const [reintBondN,       setReintBondNState]       = useState(2)
  const [reintFrameM,      setReintFrameMState]      = useState(30)
  const [visualScale, setVisualScaleState]     = useState(3.3)
  const [coolingMode, setCoolingMode] = useState(null)
  const [meltHeatMode, setMeltHeatMode] = useState(null)  // 'slow' | 'fast' | null
  // Runs can't be paused or re-sped: the first Heat press locks both Heat buttons for the rest of
  // the trip (until Reset Cold / Reset Hot / a composition button), and so does any Cool press.
  // Ref mirrors the state so the stable callbacks can read it.
  const [heatLocked, setHeatLocked] = useState(false)
  const heatLockedRef = useRef(false)
  // The committed cool mode ('slow' | 'fast'): the first Cool pressed is the run, and both Cool
  // buttons lock (no pause, no speed switch). Cleared only by a hard reset.
  const [coolLocked, setCoolLocked] = useState(null)
  const coolLockedRef = useRef(null)
  const [bondNums, setBondNums]       = useState(false)
  const [atomColorMode,   setAtomColorMode]   = useState('normal')
  const [showBrokenBonds, setShowBrokenBonds] = useState(false)
  const [showLiveStats,   setShowLiveStats]   = useState(false)
  const [bondCounts,        setBondCounts]        = useState(null)
  const [initialBondCounts, setInitialBondCounts] = useState(null)
  // Bond-count reference for the "Change" row: counts at the moment the current run began, and which
  // run ('heat' | 'cool'). Set once per run (stop/restart keeps it); cleared by Reset / composition.
  const [bondRef,           setBondRef]           = useState(null)
  const bondPhaseRef           = useRef(null)
  const [historyRun,        setHistoryRun]        = useState(0)   // bumps at each run start → CompositionView restarts the replay history (0 = no run → not recording)
  const strainUpdateTimeRef    = useRef(0)
  const initialBondCapturedRef = useRef(false)
  const bondCountsRef          = useRef(null)
  const [replayFrameCount, setReplayFrameCount] = useState(0)
  const [replayFrame, setReplayFrame]     = useState(null)
  const [replayPlaying, setReplayPlaying] = useState(false)   // false | 'slow' (turtle) | 'fast' (rabbit)
  // Pause: stops time everywhere (particle physics, heat integrator, cooling ramps, graph). Viewing history (replayFrame != null) also stops time — a DVR, not a second sim.
  const [timePaused, setTimePaused] = useState(false)
  const timeStoppedRef = useRef(false)
  const replayInfoRef  = useRef([])   // CompositionView's recorded frames ({t, e, …}) for readouts
  const replayRafRef = useRef(null)

  // Particles catch-up (meltTrack worker; Reset Hot uses it): time stands still behind a loading
  // overlay until the computed state for the current temperature is in place.
  const [particlesLoading, setParticlesLoading] = useState(false)
  // The run's replay history has a hole (a catch-up happened mid-run) → replay controls disabled
  // until the next run starts a fresh history.
  const [historyGap,      setHistoryGap]      = useState(false)
  // A catch-up inside a run means part of that run happened unseen → no replay for it. With no run
  // in progress (Reset Hot, then Particles) there's no history to be missing.
  const historyRunRef = useRef(0)
  historyRunRef.current = historyRun
  const onParticlesCatchup = useCallback(v => { setParticlesLoading(v); if (v && historyRunRef.current > 0) setHistoryGap(true) }, [])
  const presetIdRef  = useRef(presetId)
  // Mirrors of the two ramp modes, readable from stable callbacks.
  const coolingModeRef   = useRef(null)
  const meltHeatModeRef  = useRef(null)
  const hcPlateauRef = useRef(4)


  // Temperature: the heat integrator below drives it (Slow / Fast Heat, GO); cool ramps run in CompositionView
  const meltTempRef             = useRef({ temp: 0, lastTs: 0, cumulativeEnergy: 0 })  // page-load start temp; matches meltLocalTemp so heating doesn't snap the graph down
  const gotoTargetRef           = useRef(null)   // GO target temp; integrator ramps to it then stops
  const [gotoTargetTemp, setGotoTargetTemp] = useState(null)   // shown as a dotted line on the graph
  const meltCumulativeEnergyRef = useRef(0)  // raw energy accumulated (x-axis for T-E graph)
  const meltSimRef  = useRef({
    energyInput: 0,
    baseRate: 200,
  })

  // Quality tier → renderer DPR cap; the RAF loop reads caps through capsRef.
  useEffect(() => {
    capsRef.current = caps
    setMaxDpr(caps.maxDpr)
  }, [caps])
  useEffect(() => { coolingModeRef.current  = coolingMode  }, [coolingMode])
  useEffect(() => { meltHeatModeRef.current = meltHeatMode }, [meltHeatMode])


  useEffect(() => {
    document.body.style.background = darkMode ? '#080808' : '#e8e3da'
    document.body.setAttribute('data-theme', darkMode ? 'dark' : 'light')
    return () => document.body.removeAttribute('data-theme')
  }, [darkMode])



  // dev mode: type "dev" to toggle
  useEffect(() => {
    let buf = ''
    const handler = e => {
      if (e.target.tagName === 'TEXTAREA' || (e.target.tagName === 'INPUT' && e.target.type !== 'range')) return
      buf = (buf + e.key.toLowerCase()).slice(-3)
      if (buf === 'dev') { setShowDev(d => !d); buf = '' }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])


  // ── Heat integrator (temperature) ─────────────────────────────────────
  useEffect(() => {
    let raf
    let tick = 0
    function integrateMelt(ts) {
      const s  = meltSimRef.current
      const st = meltTempRef.current
      const elapsed = st.lastTs ? Math.min((ts - st.lastTs) / 1000, 0.05) : 0
      st.lastTs = ts
      st.heatPower = 0  // heating power (°C·heat-capacity per wall-second) — read by CompositionView's heat lead
      if (!timeStoppedRef.current && s.energyInput !== 0 && elapsed > 0) {
        const input      = s.energyInput
        const atFloor    = st.temp <= 0    && input < 0
        const atCeiling  = st.temp >= 1800 && input > 0
        if (atCeiling || atFloor) {
          // Reached the limit: snap to exactly 1800 / 0, stop adding energy, and clear the heat
          // mode (energy input is now zero).
          st.temp = atCeiling ? 1800 : 0
          s.energyInput = 0; gotoTargetRef.current = null
          setMeltLocalTemp(st.temp); setMeltHeatMode(null)
        } else {
          const rawDelta = (input / 100) * s.baseRate * elapsed
          meltCumulativeEnergyRef.current += rawDelta
          const pr       = PRESETS.find(x => x.id === presetIdRef.current) ?? PRESETS[0]
          const hcFactor = meltHeatCapacity(st.temp, pr.na2o, hcPlateauRef.current)
          st.temp = Math.max(0, Math.min(1800, st.temp + rawDelta / hcFactor))
          if (input > 0) st.heatPower = (input / 100) * s.baseRate
          // GO ramp: stop when the target is reached.
          const gt = gotoTargetRef.current
          if (gt != null && ((input > 0 && st.temp >= gt) || (input < 0 && st.temp <= gt))) {
            st.temp = gt; s.energyInput = 0; gotoTargetRef.current = null; setMeltLocalTemp(gt)   // keep the dotted target line visible after arrival
          } else if (++tick % 6 === 0) setMeltLocalTemp(Math.round(st.temp))
        }
      }
      raf = requestAnimationFrame(integrateMelt)
    }
    raf = requestAnimationFrame(integrateMelt)
    return () => cancelAnimationFrame(raf)
  }, [])

  // ── Replay / time ─────────────────────────────────────────────────────────
  const timeStopped = timePaused || replayFrame !== null || particlesLoading
  const replayFrameInfo = replayFrame !== null ? replayInfoRef.current[replayFrame] : null
  const shownTemp = replayFrameInfo ? replayFrameInfo.t : meltLocalTemp   // LCDs follow the scrubbed moment
  timeStoppedRef.current = timeStopped
  // CompositionView reports the history length (throttled); a reset reports 0.
  const handleReplayReady = useCallback(count => {
    setReplayFrameCount(count)
    if (count === 0) { setReplayFrame(null); setReplayPlaying(false) }
  }, [])
  // Turtle / rabbit: play history from the scrub position (or from the start when LIVE) at slow /
  // fast speed; pressing the active one again stops; reaching the end returns to LIVE.
  const playReplay = useCallback(speed => {
    if (replayPlaying === speed) { setReplayPlaying(false); return }
    if (replayFrame === null || replayFrame >= replayFrameCount - 1) setReplayFrame(0)
    setReplayPlaying(speed)
  }, [replayPlaying, replayFrame, replayFrameCount])
  const handleTempUpdate   = useCallback(v => { setMeltLocalTemp(v); meltTempRef.current.temp = v }, [])
  // New run (first Heat / Go-to of a trip, or the first Cool) → the bond counts right now become the
  // reference the "Change" row measures from.
  // Also starts a fresh replay history: the turtle/rabbit replay and the scrub bar cover the current
  // run from its button press (heat, then cool), not the idle time since page load / Reset.
  const markBondRun = useCallback(phase => {
    if (bondPhaseRef.current === phase) return
    bondPhaseRef.current = phase
    if (bondCountsRef.current) setBondRef({ phase, counts: bondCountsRef.current })
    setReplayFrame(null); setReplayPlaying(false)   // back to LIVE before the history is replaced
    setHistoryRun(n => n + 1); setHistoryGap(false)
  }, [])
  const onGoTemp = useCallback(() => {
    const v = Math.max(0, Math.min(1800, Math.round(+gotoTemp)))
    if (!Number.isFinite(v)) return
    if (coolLockedRef.current) return   // a committed cool run owns the temperature until reset
    markBondRun('heat')
    setMeltHeatMode(null); setCoolingMode(null)
    // Ramp to the target via the heat-capacity integrator (same rate as Fast Heat / cool).
    gotoTargetRef.current = v; setGotoTargetTemp(v)
    meltSimRef.current.energyInput = v > meltTempRef.current.temp ? 100 : v < meltTempRef.current.temp ? -100 : 0
  }, [gotoTemp, markBondRun])
  const handleEnergyUpdate = useCallback((_ke, _pe, t, e, fb, mas, sfr, met, mxs) => {
    setDerivedTemp(t)
    if (e   !== undefined) setTargetE(e)
    if (fb  !== undefined) setFBroken(fb)
    if (sfr !== undefined) setSevFireRate(sfr)
    if (met !== undefined) setMeanEffThreshold(met)
    const now = Date.now()
    if (now - strainUpdateTimeRef.current >= 500) {
      strainUpdateTimeRef.current = now
      if (mas !== undefined) setMeanAvgStrain(mas)
      if (mxs !== undefined) setMaxAvgStrain(mxs)
    }
  }, [])

  useEffect(() => {
    if (!replayPlaying) { cancelAnimationFrame(replayRafRef.current); return }
    const fps = replayPlaying === 'fast' ? (window._replayFastFps ?? 45) : (window._replaySlowFps ?? 10)
    let last = null, acc = 0
    const tick = ts => {
      const dt = last === null ? 0 : Math.min(0.1, (ts - last) / 1000)
      last = ts
      acc += dt * fps
      const adv = Math.floor(acc); acc -= adv
      if (adv > 0) setReplayFrame(f => {
        const next = (f ?? 0) + adv
        if (next >= replayFrameCount - 1) { setReplayPlaying(false); return null }   // end → LIVE
        return next
      })
      replayRafRef.current = requestAnimationFrame(tick)
    }
    replayRafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(replayRafRef.current)
  }, [replayPlaying, replayFrameCount])

  const startCooling = useCallback(mode => {
    if (coolLockedRef.current) return   // one press per run: no pause, no switching speed
    markBondRun('cool')
    coolLockedRef.current = mode; setCoolLocked(mode)
    heatLockedRef.current = true; setHeatLocked(true)   // cooling is one-way: heat stays off until reset
    setReplayFrame(null); setReplayPlaying(false)   // back to LIVE (history keeps recording)
    setMeltHeatMode(null)
    window.resetLifetimes?.()
    // CompositionView's energy ramp is the sole temperature driver; onTempUpdate syncs the LCD.
    meltSimRef.current.energyInput = 0
    setCoolingMode(mode)
  }, [markBondRun])

  const toggleMeltHeat = useCallback(mode => {
    if (heatLockedRef.current) return   // one press per trip: no pause, no switching speed
    heatLockedRef.current = true; setHeatLocked(true)
    markBondRun('heat')
    setCoolingMode(null)
    window.resetLifetimes?.()
    meltSimRef.current.energyInput = mode === 'fast' ? 100 : 50
    setMeltHeatMode(mode)
  }, [markBondRun])

  const handleBondCounts = useCallback(counts => {
    setBondCounts(counts)
    bondCountsRef.current = counts
    if (!initialBondCapturedRef.current && counts) {
      setInitialBondCounts(counts)
      initialBondCapturedRef.current = true
    }
  }, [])




  const p            = PRESETS.find(x => x.id === presetId)
  // Composition buttons are a HARD RESET: temperature, particle arrangement, the graph,
  // particle/bond counts, replay and overlays all return to the page-load state.
  // Always bumps meltResetToken so even re-clicking the current preset fully rebuilds.
  // Reset Hot is the same reset but starting at 1800 °C, fully melted: Particles takes the worker's
  // stored state at the top of the Fast Heat track (the state the standard cools start from).
  // No run is in progress after either reset.
  const switchPreset = (id, startTemp = MELT_START_TEMP) => {
    setPresetId(id); presetIdRef.current = id
    // modes / energy flow off
    setCoolingMode(null); setMeltHeatMode(null)
    heatLockedRef.current = false; setHeatLocked(false)   // new trip: heating available again
    coolLockedRef.current = null;  setCoolLocked(null)    // …and either cool speed
    meltSimRef.current.energyInput = 0
    gotoTargetRef.current = null; setGotoTargetTemp(null)
    // temperature → start temp (every ref the heat integrator / graph read from)
    meltTempRef.current.temp = startTemp
    meltCumulativeEnergyRef.current = 0
    setMeltLocalTemp(startTemp); setDerivedTemp(startTemp)
    // particle counts / bonds
    setBondCounts(null); setInitialBondCounts(null); setBondRef(null); bondPhaseRef.current = null; setHistoryRun(0); setHistoryGap(false)
    initialBondCapturedRef.current = false
    bondCountsRef.current = null
    // replay scrubber / loading overlay
    setReplayFrame(null); setReplayFrameCount(0); setReplayPlaying(false)
    setParticlesLoading(false)
    // rebuild the melt-tab particle arrangement + clear the graph history (even on same preset)
    setMeltResetToken(t => t + 1)
  }

  const lcdStyle = { position:'relative', background:'#909e77', border:'1px solid rgba(100,90,70,0.5)', borderRadius:3, fontFamily:'"DSEG7","Courier New",monospace', fontSize:15, letterSpacing:'0.05em', lineHeight:1, userSelect:'none', flexShrink:0 }

  return (
    <div className="app">
      {/* ── Top bar: steel control panel (v4 style) ── */}
      <Toolbar
        coolLocked={coolLocked} coolingMode={coolingMode} darkMode={darkMode}
        effectiveShowField={effectiveShowField} fieldBlur={fieldBlur} gotoTemp={gotoTemp}
        hcPlateau={hcPlateau} heatLocked={heatLocked} historyGap={historyGap} lcdStyle={lcdStyle}
        meltHeatMode={meltHeatMode} meltLocalTemp={meltLocalTemp} onGoTemp={onGoTemp} p={p}
        pickQuality={pickQuality} playReplay={playReplay} presetId={presetId} presetIdRef={presetIdRef}
        quality={quality} replayFrame={replayFrame} replayFrameCount={replayFrameCount}
        replayPlaying={replayPlaying} setDarkMode={setDarkMode} setGotoTemp={setGotoTemp}
        setReplayFrame={setReplayFrame} setReplayPlaying={setReplayPlaying} setShowCharge={setShowCharge}
        setShowCount={setShowCount} setShowField={setShowField} setShowGraph={setShowGraph}
        setTimePaused={setTimePaused} showCharge={showCharge} showCount={showCount} showGoBox={showGoBox}
        showGraph={showGraph} shownTemp={shownTemp} startCooling={startCooling} switchPreset={switchPreset}
        tabGroupRef={tabGroupRef} timePaused={timePaused} toggleMeltHeat={toggleMeltHeat}
        toolbarRef={toolbarRef}
      />

      {/* ── Main area ── */}
      <div className="main">

        {/* Left visuals panel — shown when any toggle is active */}
        {(showGraph || showCount || showCharge || effectiveShowField || showDev) && (
          <div className="viz-panel" style={{ overflowY: 'auto', overflowX: 'hidden', minHeight: 0, maxHeight: '100%' }}>

            {/* Particle key */}
            {<ParticleKey darkMode={darkMode} showCharge={showCharge} />}

            {/* Bond strain gradient — field legend */}
            {effectiveShowField && <StrainLegend darkMode={darkMode} />}

            {/* Bond count table — mirrors concrete v4 layout */}
            {showCount && bondCounts && <BondCountTable
              bondCounts={bondCounts} bondRef={bondRef} darkMode={darkMode}
              initialBondCounts={initialBondCounts} showCharge={showCharge}
            />}

            {/* Graph in sidebar */}
            {showGraph && <GraphPanel
              darkMode={darkMode} graphCanvasRef={graphCanvasRef} graphMenuOpen={graphMenuOpen}
              graphMenuRef={graphMenuRef} graphUiRef={graphUiRef} graphXMode={graphXMode}
              setGraphMenuOpen={setGraphMenuOpen} setGraphXMode={setGraphXMode}
            />}

            {showDev && <DevPanel
              adaptRef={adaptRef} atomColorMode={atomColorMode} attractFalloff={attractFalloff}
              attractK={attractK} bondHyst={bondHyst} bondLockTemp={bondLockTemp} bondNums={bondNums}
              bondStiffMult={bondStiffMult} breakStrain={breakStrain} breakStrainSpread={breakStrainSpread}
              coolBand={coolBand} coolHoldBonds={coolHoldBonds} coolStrainScaled={coolStrainScaled}
              crystAnchorK={crystAnchorK} crystJiggleMult={crystJiggleMult} crystTemplate={crystTemplate}
              fBroken={fBroken} feedbackGainMult={feedbackGainMult} freeAttractSiOMult={freeAttractSiOMult}
              freedSpeedMult={freedSpeedMult} freedTau={freedTau} grainFeedback={grainFeedback}
              hcPlateau={hcPlateau} hcPlateauRef={hcPlateauRef} heatLeadSteps={heatLeadSteps}
              latticeSpeedMult={latticeSpeedMult} liberateFrac={liberateFrac}
              longerCooledBonds={longerCooledBonds} maxAvgStrain={maxAvgStrain} meanAvgStrain={meanAvgStrain}
              meanEffThreshold={meanEffThreshold} motifAlign={motifAlign} motifStrength={motifStrength}
              motionCold={motionCold} motionFullT={motionFullT} naAnchorK={naAnchorK}
              naBreakStrain={naBreakStrain} naLiberateFrac={naLiberateFrac} naNaRepR0={naNaRepR0} naOK={naOK}
              pickQuality={pickQuality} quality={quality} reformStrain={reformStrain} reintBondN={reintBondN}
              reintFrameM={reintFrameM} setAtomColorMode={setAtomColorMode}
              setAttractFalloff={setAttractFalloff} setAttractK={setAttractK}
              setBondHystState={setBondHystState} setBondLockTempState={setBondLockTempState}
              setBondNums={setBondNums} setBondStiffMultState={setBondStiffMultState}
              setBreakStrainSpreadState={setBreakStrainSpreadState} setBreakStrainState={setBreakStrainState}
              setCoolBandState={setCoolBandState} setCoolHoldBondsState={setCoolHoldBondsState}
              setCoolStrainScaledState={setCoolStrainScaledState} setCrystAnchorKState={setCrystAnchorKState}
              setCrystJiggleMultState={setCrystJiggleMultState} setCrystTemplateState={setCrystTemplateState}
              setFeedbackGainMultState={setFeedbackGainMultState}
              setFreeAttractSiOMultState={setFreeAttractSiOMultState}
              setFreedSpeedMultState={setFreedSpeedMultState} setFreedTauState={setFreedTauState}
              setGrainFeedbackState={setGrainFeedbackState} setHcPlateau={setHcPlateau}
              setHeatLeadSteps={setHeatLeadSteps} setLatticeSpeedMultState={setLatticeSpeedMultState}
              setLiberateFracState={setLiberateFracState} setLongerCooledBonds={setLongerCooledBonds}
              setMotifAlignState={setMotifAlignState} setMotifStrengthState={setMotifStrengthState}
              setMotionColdState={setMotionColdState} setMotionFullTState={setMotionFullTState}
              setNaAnchorKState={setNaAnchorKState} setNaBreakStrainState={setNaBreakStrainState}
              setNaLiberateFracState={setNaLiberateFracState} setNaNaRepR0State={setNaNaRepR0State}
              setNaOKState={setNaOKState} setReformStrainState={setReformStrainState}
              setReintBondNState={setReintBondNState} setReintFrameMState={setReintFrameMState}
              setSevCooldownState={setSevCooldownState} setSevPullKState={setSevPullKState}
              setSevTriggerDistState={setSevTriggerDistState} setShowBrokenBonds={setShowBrokenBonds}
              setShowGoBox={setShowGoBox} setShowLiveStats={setShowLiveStats}
              setSiSiRepR0State={setSiSiRepR0State} setSimSpeed={setSimSpeed}
              setSioExclMultState={setSioExclMultState} setSioHotMultState={setSioHotMultState}
              setSioKState={setSioKState} setSioR0={setSioR0} setSpeedMult={setSpeedMult}
              setTemplHiState={setTemplHiState} setTemplKState={setTemplKState}
              setTemplReintState={setTemplReintState} setUseEmaStrain={setUseEmaStrain}
              setVisualScaleState={setVisualScaleState} sevCooldown={sevCooldown} sevFireRate={sevFireRate}
              sevPullK={sevPullK} sevTriggerDist={sevTriggerDist} showBrokenBonds={showBrokenBonds}
              showGoBox={showGoBox} showLiveStats={showLiveStats} siSiRepR0={siSiRepR0} simSpeed={simSpeed}
              sioExclMult={sioExclMult} sioHotMult={sioHotMult} sioK={sioK} sioR0={sioR0}
              speedMult={speedMult} targetE={targetE} templHi={templHi} templK={templK}
              templReint={templReint} useEmaStrain={useEmaStrain} visualScale={visualScale}
            />}
          </div>
        )}

        {/* Particle canvas area */}
        <div className="particle-area">
          <div style={{ display: 'flex', flexDirection:'column', width:'100%', height:'100%', position:'relative' }}>
            <CompositionView key="melt"
              active={true} resetToken={meltResetToken} coolCommitted={coolLocked}
              sio2Pct={p.sio2} na2oPct={p.na2o} caoPct={p.cao}
              sioR0={sioR0} attractK={attractK} attractFalloff={attractFalloff} debug={false}
              bondNums={bondNums}
              meltTemp={meltLocalTemp} simSpeed={simSpeed} speedMult={speedMult} coolingMode={coolingMode}
              onTempUpdate={handleTempUpdate} onEnergyUpdate={handleEnergyUpdate}
              onBondCounts={handleBondCounts}
              graphCanvasRef={graphCanvasRef} graphUiRef={graphUiRef} onFrameCost={recordFrameCost} heatRateRef={meltTempRef} timePaused={timeStopped} replayInfoRef={replayInfoRef} historyRun={historyRun} heatLeadSteps={heatLeadSteps}
              cumulativeEnergyRef={meltCumulativeEnergyRef}
              graphXMaxRef={graphXMaxRef}
              replayFrame={replayFrame} onReplayReady={handleReplayReady}
              darkMode={darkMode} showCharge={showCharge} chargeLite={chargeLite} showField={effectiveShowField} fieldBlur={fieldBlur} interpolate={interpolate} longerCooledBonds={longerCooledBonds}
              atomColorMode={atomColorMode} showBrokenBonds={showBrokenBonds} showLiveStats={showLiveStats}
              useEmaStrain={useEmaStrain} hcPlateau={hcPlateau} targetTempLine={gotoTargetTemp}
              onCatchup={onParticlesCatchup}
            />
            {particlesLoading && (
              <div style={{
                position:'absolute', inset:0, display:'flex', flexDirection:'column',
                alignItems:'center', justifyContent:'center', gap:14,
                background: darkMode ? '#0a0806' : '#e8e3da', zIndex:5,
              }}>
                <div style={{
                  width:34, height:34, borderRadius:'50%',
                  border:'3px solid rgba(200,140,60,0.25)', borderTopColor:'#e08030',
                  animation:'glassspin 0.8s linear infinite',
                }} />
                <div style={{ fontSize:13, letterSpacing:'0.08em', textTransform:'uppercase', color:'#c8945a' }}>Loading…</div>
                <style>{`@keyframes glassspin { to { transform: rotate(360deg) } }`}</style>
              </div>
            )}
          </div>
        </div>

        {/* Right spacer: matches blob-box visual column below the toolbar */}
        <div style={{ width:100, flexShrink:0, background:'#050505', borderLeft:'2px solid #4a5e6e' }} />
      </div>

      {/* ── Bottom status bar: what time is showing (controls live in the toolbar) ── */}
      <div className="scrub-bar">
        <span style={{fontSize:10, fontWeight:700, letterSpacing:'0.06em', marginLeft:'auto',
          color: replayFrameInfo ? 'rgba(144,200,240,0.85)' : timePaused ? 'rgba(230,180,90,0.85)' : 'rgba(120,110,90,0.55)'}}>
          {replayFrameInfo
            ? `REPLAY · ${replayFrameInfo.t} °C · ${replayFrame + 1} / ${replayFrameCount}`
            : timePaused ? 'PAUSED' : 'LIVE'}
        </span>
      </div>

    </div>
  )
}
