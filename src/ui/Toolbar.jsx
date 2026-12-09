// Toolbar — the steel control panel across the top (both tabs): composition presets, Reset Cold /
// Hot, the title tab, Slow / Fast Heat and Cool, the GO box (dev), energy and
// temperature LCDs, replay (turtle / rabbit) + pause, the history scrubber, the Visuals toggles,
// the quality menu and day / night. Pure view: all state lives in GlassViewer and comes in as props.
import { ENERGY_KJ_MULT, QTY_COLORS } from '../shared/display.js'
import { energyContentKJ } from '../shared/heatCapacity.js'
import { COOL_MIN_TEMP, MELT_HOT_TEMP, MELT_START_TEMP, PRESETS } from '../shared/presets.js'
import { detectPerformanceTier } from '../shared/quality.js'
import { ScrubSlider } from './ScrubSlider.jsx'

export function Toolbar({
  coolLocked, coolingMode, darkMode, effectiveShowField, fieldBlur, gotoTemp,
  hcPlateau, heatLocked, historyGap, lcdStyle, meltHeatMode, meltLocalTemp, onGoTemp, p,
  pickQuality, playReplay, presetId, presetIdRef, quality, replayFrame, replayFrameCount,
  replayPlaying, setDarkMode, setGotoTemp, setReplayFrame,
  setReplayPlaying, setShowCharge, setShowCount, setShowField, setShowGraph,
  setTimePaused, showCharge, showCount, showGoBox, showGraph, shownTemp, startCooling,
  switchPreset, tabGroupRef, timePaused, toggleMeltHeat, toolbarRef,
}) {
  return (
      <header className="top-bar">
        <div className="toolbar">
          {/* Corner bolts */}
          <div className="panel-bolt" style={{ top:9,    left:9  }} />
          <div className="panel-bolt" style={{ top:9,    right:9 }} />
          <div className="panel-bolt" style={{ bottom:9, left:9  }} />
          <div className="panel-bolt" style={{ bottom:9, right:9 }} />

          {/* Top-right corner (beside the bolt, above the tab row): build marker + quality menu, and
              the day/night toggle right-aligned under the menu. Always visible, never in the way. */}
          <div style={{ position:'absolute', top:5, right:26, zIndex:1, display:'flex', flexDirection:'column', alignItems:'flex-end', gap:5 }}>
            <span style={{
              display:'flex', alignItems:'center', whiteSpace:'nowrap', pointerEvents:'none',
              fontSize:9, fontWeight:700, letterSpacing:'0.04em', textTransform:'uppercase',
              color:'rgba(90,90,90,0.85)',
            }}>Field Test Version 110
              {/* Quality: set by the startup speed test (bonds' benchmark), auto-adjusted at
                  runtime; a manual pick becomes the ceiling. */}
              <select value={quality} onChange={e => pickQuality(e.target.value)}
                title={(() => { const st = detectPerformanceTier(); return `Speed test: gradient ${st.grad?.toFixed(1)} ms, trail ${st.trail?.toFixed(1)} ms → ${st.tier ?? 'n/a'}${st.low ? ' (very slow machine)' : ''}. Adjusts automatically; your pick is the ceiling.` })()}
                style={{ pointerEvents:'auto', marginLeft:8, fontSize:10, fontWeight:700, letterSpacing:'0.04em',
                  textTransform:'uppercase', fontFamily:'inherit', cursor:'pointer', padding:'1px 2px', borderRadius:3,
                  background:'rgba(255,255,255,0.18)', color: detectPerformanceTier().low && quality === 'simple' ? 'rgba(170,40,30,0.9)' : 'rgba(70,70,70,0.9)',
                  border: detectPerformanceTier().low && quality === 'simple' ? '1px solid rgba(190,60,50,0.55)' : '1px solid rgba(90,90,90,0.35)' }}>
                {detectPerformanceTier().tier !== 'simple' && <option value="hires">Hi-res</option>}
                <option value="detailed">Detailed</option>
                <option value="simple">Simple</option>
              </select>
            </span>
            <div style={{ display:'flex', alignItems:'center', gap:6 }}>
              <span style={{fontSize:15, lineHeight:1, userSelect:'none', color:'#ffc020', display:'inline-block', width:18, textAlign:'center'}}>
                {darkMode ? '☽' : '☀'}
              </span>
              <div onClick={() => setDarkMode(f => !f)} style={{
                width:36, height:20, borderRadius:10, cursor:'pointer',
                background: darkMode ? 'rgba(140,180,255,0.25)' : 'rgba(255,200,40,0.35)',
                border:     darkMode ? '1px solid rgba(140,180,255,0.4)' : '1px solid rgba(200,150,20,0.45)',
                position:'relative', transition:'background 0.2s, border-color 0.2s', flexShrink:0,
              }}>
                <div style={{
                  width:14, height:14, borderRadius:7,
                  background: darkMode ? '#a0c0ff' : '#ffc020',
                  position:'absolute', top:2, left: darkMode ? 2 : 18,
                  transition:'left 0.2s, background 0.2s',
                  boxShadow: darkMode ? '0 0 6px rgba(160,200,255,0.9)' : '0 0 6px rgba(255,180,0,0.9)',
                }} />
              </div>
            </div>
          </div>

          {/* Scrub slider — pinned at bottom of toolbar */}
          {(
            <div style={{ position:'absolute', bottom:7, left:50, right:50, display:'flex', alignItems:'center', gap:6 }}>
              {/* Stopwatch: marks the bar as the time scrubber; dims with it when there's no history */}
              <img src="/enamel/Stopwatch.png" draggable={false} alt="" title="Time scrubber — drag through the run's history"
                style={{ height:30, flexShrink:0, filter:'brightness(0)', opacity: replayFrameCount < 2 || historyGap ? 0.25 : 0.6 }} />
              <div style={{ flex:'0 1 90%', minWidth:0, display:'flex', alignItems:'center' }}>
                {/* History scrubber (DVR): the whole recorded run; the right end is LIVE. Dragging left
                    shows the past and stops time; dragging back to the end resumes LIVE. */}
                <ScrubSlider
                  value={replayFrameCount > 1 && replayFrame != null ? replayFrame / (replayFrameCount - 1) : 1}
                  onChange={v => {
                    if (replayFrameCount < 2 || historyGap) return
                    setReplayPlaying(false)
                    setReplayFrame(v >= 0.995 ? null : Math.round(v * (replayFrameCount - 1)))
                  }}
                  disabled={replayFrameCount < 2 || historyGap}
                />
              </div>
            </div>
          )}

          {/* Action row */}
          <div ref={toolbarRef} style={{ display:'flex', alignItems:'flex-start', gap:4, paddingLeft:6, paddingRight:6, marginBottom:-18 }}>   {/* −18: tuned so the toolbar's vertical centring puts the presets/tabs row at y 52 and the heat row at ~104 (each px here shifts the content ½ px) */}
            {/* Left/center: two-row layout */}
            <div style={{ flex:1, display:'flex', flexDirection:'column', gap:3, minWidth:0 }}>

              {/* Row: tab-specific controls */}
              <div style={{ display:'flex', alignItems:'center', gap:4, minWidth:0, flexWrap:'wrap' }}>
                {/* Tab buttons — centered in the row (presets sit at the left via order:-1) */}
                <div ref={tabGroupRef} style={{ display:'flex', gap:2, marginLeft:'auto', marginRight:'auto', position:'relative' }}>
                  {/* Replay (turtle / rabbit) + pause hang under the split between the two tab buttons:
                      anchored to the first tab's right edge (+1px = half the 2px gap) and dropped to the
                      second toolbar line, then shifted left one button-step (60px = rabbit 54 + pause's
                      6px margin) so PAUSE sits where the rabbit used to be. Absolute, so it never resizes
                      either row, and the tab split never moves → nothing here moves between tabs. */}
                  <span style={{ position:'relative', display:'inline-flex' }}>
                    <button className="tab-btn active">Particles and Fields</button>
                    <div style={{ position:'absolute', left:'calc(100% + 1px)', top:'calc(100% + 30px)', transform:'translateX(calc(-50% - 60px))', display:'flex', gap:4, zIndex:1 }}>
                  {/* Pause — just RIGHT of the rabbit (turtle, rabbit, pause). Absolute, so turtle/rabbit stay
                      centred on the tab split; and since that split never moves, neither does pause when
                      switching tabs (turtle/rabbit are only hidden on Bulk, never removed). Shown on BOTH
                      tabs: it stops time everywhere. */}
                  <button className={`time-btn ${timePaused ? 'paused' : 'running'}`}
                    style={{position:'absolute', left:'100%', marginLeft:6, top:0, bottom:0, width:58, padding:0, fontSize:13}}
                    disabled={historyGap && !timePaused}
                    title={timePaused ? 'GO — resume time' : 'Pause — stop time'}
                    onClick={() => setTimePaused(p => !p)}>{timePaused ? '▶ GO' : '❙ ❙'}</button>
                  <button className={`action-btn replay-btn${replayPlaying === 'slow' ? ' active' : ''}`} style={{padding:'2px 9px', fontSize:11, flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', visibility: 'visible'}}
                    disabled={replayFrameCount < 2 || historyGap} title={historyGap ? 'No replay for this run' : 'Replay history slowly'}
                    onClick={() => playReplay('slow')}
                  ><img src="/enamel/Turtle.png" draggable={false} style={{ height: '1.5em', filter: 'brightness(0) invert(1) brightness(0.7) sepia(1) hue-rotate(166deg) brightness(0.95)', marginRight: 3 }} /><span style={{ fontSize: '1.4em', color: '#90c8f0', lineHeight: 1 }}>↺</span></button>
                  <button className={`action-btn replay-btn${replayPlaying === 'fast' ? ' active' : ''}`} style={{padding:'2px 9px', fontSize:11, flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', visibility: 'visible'}}
                    disabled={replayFrameCount < 2 || historyGap} title={historyGap ? 'No replay for this run' : 'Replay history fast'}
                    onClick={() => playReplay('fast')}
                  ><img src="/enamel/Rabbit.png" draggable={false} style={{ height: '1.5em', filter: 'brightness(0) invert(1) brightness(0.7) sepia(1) hue-rotate(166deg) brightness(0.95)', marginRight: 3 }} /><span style={{ fontSize: '1.4em', color: '#90c8f0', lineHeight: 1 }}>↺</span></button>
                    </div>
                  </span>
                </div>

                {/* Shared controls — identical position on both tabs: presets, tabs (above),
                    heat/cool, GO box, kJ/°C readouts. Only the right "Visuals" group differs. */}
                {<>
                  {/* Presets — centered over the heat/cool cluster on the line below */}
                  <div style={{ display:'flex', gap:3, order:-1, marginLeft:119, position:'relative' }}>
                    {PRESETS.map(preset => (
                      <button key={preset.id}
                        className={`preset-btn ${presetId===preset.id?'active':''}`}
                        onClick={() => switchPreset(preset.id)}
                      >{preset.label}</button>
                    ))}
                    {/* Reset Cold / Hot — the same hard reset as picking a composition, for the current
                        one. In the flow (not absolute) so the centred tab buttons account for them —
                        absolute, the tabs could slide over them on narrower screens. Same on both
                        tabs, so the tab positions still never shift when switching. */}
                    <div style={{ marginLeft:5, display:'flex', gap:3 }}>
                      <button className="preset-btn" style={{ whiteSpace:'nowrap' }}
                        title="Reset to 0 °C: cold solid; particles, rotation and graph start over"
                        onClick={() => switchPreset(presetIdRef.current, MELT_START_TEMP)}
                      >Reset Cold</button>
                      <button className="preset-btn" style={{ whiteSpace:'nowrap' }}
                        title="Reset to 1800 °C: fully melted, ready to cool; rotation and graph start over"
                        onClick={() => switchPreset(presetIdRef.current, MELT_HOT_TEMP)}
                      >Reset Hot</button>
                    </div>
                  </div>
                  {/* Second line: heat/cool buttons + readouts (flexBasis 100% forces a wrap) */}
                  <div style={{ flexBasis:'100%', height:20 }} />
                  {/* Heat/cool buttons, then the readouts right next to them */}
                  <button className={`action-btn test-btn${meltHeatMode==='slow'?' active':''}`}
                    disabled={heatLocked || meltLocalTemp >= 1800} title={heatLocked ? (coolLocked ? 'Cooling is one-way — press Reset Cold to heat again' : 'Heating can’t be paused or changed once started — press Reset Cold to start over') : meltLocalTemp >= 1800 ? 'Already at 1800°C' : undefined}
                    style={{padding:'3px 9px', fontSize:11}} onClick={() => toggleMeltHeat('slow')}>Slow Heat</button>
                  <button className={`action-btn test-btn${meltHeatMode==='fast'?' active':''}`}
                    disabled={heatLocked || meltLocalTemp >= 1800} title={heatLocked ? (coolLocked ? 'Cooling is one-way — press Reset Cold to heat again' : 'Heating can’t be paused or changed once started — press Reset Cold to start over') : meltLocalTemp >= 1800 ? 'Already at 1800°C' : undefined}
                    style={{padding:'3px 9px', fontSize:11}} onClick={() => toggleMeltHeat('fast')}>Fast Heat</button>
                  {/* Cool: one press starts the run and greys both out (no pause, no speed switch);
                      available once heating has finished and the melt is hot enough. */}
                  {['slow', 'fast'].map(m => {
                    const off = !!coolLocked || meltHeatMode !== null || meltLocalTemp < COOL_MIN_TEMP
                    const why = coolLocked ? 'Cooling can’t be paused or changed once started — press Reset Hot to cool again'
                              : meltHeatMode !== null ? 'Heating in progress — Cool is available once it reaches 1800°C'
                                                      : `Heat to ${COOL_MIN_TEMP}°C first`
                    return (
                      <button key={m} className={`action-btn reset-btn${coolingMode===m?' active':''}`}
                        disabled={off} title={off ? why : undefined}
                        style={{padding:'3px 9px', fontSize:11}} onClick={() => startCooling(m)}
                      >{m === 'slow' ? 'Slow Cool' : 'Fast Cool'}</button>
                    )
                  })}
                  {showGoBox && <>
                    <div className="toolbar-divider" />
                    <input type="number" min={0} max={1800} value={gotoTemp}
                      onChange={e => setGotoTemp(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') onGoTemp() }}
                      placeholder="°C"
                      style={{ width:68, padding:'3px 5px', fontSize:12, textAlign:'right', border:'1px solid rgba(100,90,70,0.5)', borderRadius:3, background:'#e8e3da', color:'#2a2620' }} />
                    <button className="action-btn test-btn" style={{padding:'3px 10px', fontSize:11}} onClick={onGoTemp}
                      disabled={!!coolLocked || meltHeatMode !== null} title={coolLocked ? 'Cooling run in progress — press Reset Cold or Reset Hot' : meltHeatMode !== null ? 'Heating in progress' : undefined}>GO</button>
                  </>}
                  <div className="toolbar-divider" />
                  {/* Readout labels sit ABOVE the LCDs (absolute — the toolbar height doesn't change) */}
                  <div style={{ position:'relative' }}>
                  <span style={{position:'absolute', bottom:'100%', left:0, right:0, marginBottom:2, textAlign:'center', whiteSpace:'nowrap', fontSize:13, fontWeight:700, letterSpacing:'0.08em', textTransform:'uppercase', color:QTY_COLORS.energy.light, pointerEvents:'none'}}>Energy</span>
                  <div style={lcdStyle}>
                    <span style={{visibility:'hidden', display:'block', padding:'3px 6px'}}>9999</span>
                    <span style={{position:'absolute', inset:0, padding:'3px 6px', color:'rgba(60,60,60,0.15)', textAlign:'right'}}>8888</span>
                    <span style={{position:'absolute', inset:0, padding:'3px 6px', color:'rgba(60,60,60,0.75)', textAlign:'right'}}>{Math.round(energyContentKJ(shownTemp, p.na2o, hcPlateau) * ENERGY_KJ_MULT)}</span>
                  </div>
                  </div>
                  <span style={{fontSize:12, fontWeight:700, color:'rgba(30,45,60,0.70)'}}>kJ</span>
                  <div style={{ position:'relative' }}>
                  <span style={{position:'absolute', bottom:'100%', left:0, right:0, marginBottom:2, textAlign:'center', whiteSpace:'nowrap', fontSize:13, fontWeight:700, letterSpacing:'0.08em', textTransform:'uppercase', color:QTY_COLORS.temp.light, pointerEvents:'none'}}>Temp</span>
                  <div style={lcdStyle}>
                    <span style={{visibility:'hidden', display:'block', padding:'3px 6px'}}>1800</span>
                    <span style={{position:'absolute', inset:0, padding:'3px 6px', color:'rgba(60,60,60,0.15)', textAlign:'right'}}>1800</span>
                    <span style={{position:'absolute', inset:0, padding:'3px 6px', color:'rgba(60,60,60,0.75)', textAlign:'right'}}>{shownTemp}</span>
                  </div>
                  </div>
                  <span style={{fontSize:12, fontWeight:700, color:'rgba(30,45,60,0.70)'}}>°C</span>
                </>}

              </div>
            </div>

            {/* Far LEFT (order −1): visuals buttons. Fixed width (the 2×2 grid is the same size on
                both tabs) so the column never reflows between tabs — the "Visuals" label and
                (because the flex:1 column then stays put) the tab buttons stay in exactly the same
                place when switching tabs. (Day/night lives top-right, under the quality menu.) */}
            <div style={{flexShrink:0, width:170, order:-1, marginRight:12, display:'flex', flexDirection:'column', alignItems:'center', gap:3}}>
              <span style={{fontSize:11, fontWeight:700, letterSpacing:'0.09em', textTransform:'uppercase', color:'rgba(30,45,60,0.65)'}}>Visuals</span>
              {/* [ Count ] [ Charge ]
                  [ Graph ] [ Field  ] */}
              <div style={{display:'flex', alignItems:'center', gap:10}}>
                <div style={{display:'grid', gridTemplateColumns:'repeat(2, 78px)', gap:3}}>
                    <button className={`action-btn replay-btn${showCount?' active':''}`}
                      style={{padding:'3px 0', width:'100%'}} onClick={() => setShowCount(f => !f)}>Count</button>
                    <button className={`action-btn replay-btn${showCharge?' active':''}`}
                      style={{padding:'3px 0', width:'100%'}} onClick={() => setShowCharge(f => !f)}>Charge</button>
                    <button className={`action-btn replay-btn${showGraph?' active':''}`}
                      style={{padding:'3px 0', width:'100%'}} onClick={() => setShowGraph(f => !f)}>Graph</button>
                    <button className={`action-btn replay-btn${effectiveShowField?' active':''}`}
                      style={{padding:'3px 0', width:'100%'}}
                      title={fieldBlur ? undefined : 'Simple quality: strain field drawn crisp (no blur)'}
                      onClick={() => setShowField(f => !f)}>Field</button>
                </div>
              </div>
            </div>
          </div>
        </div>

      </header>
  )
}
