// DevPanel — the hidden developer panel in the side panel (type "dev" to toggle). Sliders and
// switches for the physics knobs (particles/meltKnobs.js via meltPhysics.js), the cooling band,
// render-only motion, quality tier, overlays, and live stats.
// "Tune these" at the top holds the parameters currently being tuned.
import { setBondHyst, setBondLockTemp, setBondStiffMult, setBreakStrain, setBreakStrainSpread, setCoolHoldBonds, setCoolStrainScaled, setCrystAnchorK, setCrystJiggleMult, setCrystTemplate, setFeedbackGainMult, setFreeAttractSiOMult, setFreedSpeedMult, setFreedTau, setGrainFeedback, setLatticeSpeedMult, setLiberateFrac, setMotifAlign, setMotifStrength, setNaAnchorK, setNaBreakStrain, setNaLiberateFrac, setNaNaRepR0, setNaOK, setReformStrain, setReintBondN, setReintFrameM, setSevCooldown, setSevPullK, setSevTriggerDist, setSiSiRepR0, setSioExclMult, setSioHotMult, setSioK, setTemplHi, setTemplK, setTemplReint } from '../particles/meltPhysics.js'
import { setMotionCold, setMotionFullT, setVisualScale } from '../particles/renderer.js'
import { setCoolBand } from '../shared/glassTemps.js'
import { detectPerformanceTier } from '../shared/quality.js'

export function DevPanel({
  adaptRef, atomColorMode, attractFalloff, attractK, bondHyst, bondLockTemp, bondNums, bondStiffMult,
  breakStrain, breakStrainSpread, coolBand, coolHoldBonds, coolStrainScaled, crystAnchorK, crystJiggleMult,
  crystTemplate, fBroken, feedbackGainMult, freeAttractSiOMult, freedSpeedMult, freedTau, grainFeedback,
  hcPlateau, hcPlateauRef, heatLeadSteps, latticeSpeedMult, liberateFrac, longerCooledBonds, maxAvgStrain,
  meanAvgStrain, meanEffThreshold, motifAlign, motifStrength, motionCold, motionFullT, naAnchorK,
  naBreakStrain, naLiberateFrac, naNaRepR0, naOK, pickQuality, quality, reformStrain, reintBondN, reintFrameM,
  setAtomColorMode, setAttractFalloff, setAttractK, setBondHystState, setBondLockTempState, setBondNums,
  setBondStiffMultState, setBreakStrainSpreadState, setBreakStrainState, setCoolBandState,
  setCoolHoldBondsState, setCoolStrainScaledState, setCrystAnchorKState, setCrystJiggleMultState,
  setCrystTemplateState, setFeedbackGainMultState, setFreeAttractSiOMultState, setFreedSpeedMultState,
  setFreedTauState, setGrainFeedbackState, setHcPlateau, setHeatLeadSteps, setLatticeSpeedMultState,
  setLiberateFracState, setLongerCooledBonds, setMotifAlignState, setMotifStrengthState, setMotionColdState,
  setMotionFullTState, setNaAnchorKState, setNaBreakStrainState, setNaLiberateFracState, setNaNaRepR0State,
  setNaOKState, setReformStrainState, setReintBondNState, setReintFrameMState, setSevCooldownState,
  setSevPullKState, setSevTriggerDistState, setShowBrokenBonds, setShowGoBox, setShowLiveStats,
  setSiSiRepR0State, setSimSpeed, setSioExclMultState, setSioHotMultState, setSioKState, setSioR0,
  setSpeedMult, setTemplHiState, setTemplKState, setTemplReintState, setUseEmaStrain, setVisualScaleState,
  sevCooldown, sevFireRate, sevPullK, sevTriggerDist, showBrokenBonds, showGoBox, showLiveStats, siSiRepR0,
  simSpeed, sioExclMult, sioHotMult, sioK, sioR0, speedMult, targetE, templHi, templK, templReint,
  useEmaStrain, visualScale,
}) {
  return (
    <>
      <div className="viz-section-title">Dev (type "dev" to hide)</div>
      {/* ── Tune these ── newest params / ones flagged for tuning live HERE, at the top, so they're
          easy to find. Move a control down into its normal section once its value is settled. */}
      <div style={{border:'1px solid #6a5a9a', borderRadius:4, padding:'6px 8px 8px', marginBottom:10, background:'rgba(106,90,154,0.12)'}}>
        <div style={{fontSize:11, color:'#c8b8ff', marginBottom:6, letterSpacing:'0.06em'}}>── Tune these ──</div>
        <label style={{display:'flex', alignItems:'center', gap:6, fontSize:12, color:'#ccc', cursor:'pointer'}}>
          <input type="checkbox" checked={coolStrainScaled} onChange={e => { setCoolStrainScaledState(e.target.checked); setCoolStrainScaled(e.target.checked) }} style={{accentColor:'#88ddaa'}} />
          Cooling: strain vs longer-bond length
        </label>
        <label style={{display:'flex', alignItems:'center', gap:6, fontSize:12, color:'#ccc', cursor:'pointer'}}>
          <input type="checkbox" checked={coolHoldBonds} onChange={e => { setCoolHoldBondsState(e.target.checked); setCoolHoldBonds(e.target.checked) }} style={{accentColor:'#88ddaa'}} />
          Cooling: hold bonds above cryst lock
        </label>
        <div style={{fontSize:10, color:'#777', marginBottom:8}}>Keep the bond count flat on cooling until bonds start forming (~1050 °C). Off = the old behaviour: the +10% "longer cooled bonds" length read as strain and snapped bonds, and hot flicker broke bonds that couldn't reform → the count dipped ~17% first. Particles tab only; the background catch-up states always use ON.</div>
        {[['hi', 'Cooling band: starts at', 500, 1400, 25, ' °C'],
          ['lo', 'Cooling band: complete by', 100, 900, 25, ' °C'],
          ['w',  'Cooling band: each bond fades over', 10, 400, 10, ' °C']].map(([k, label, mn, mx, st, unit]) => (
          <div key={k}>
            <div style={{fontSize:11, color:'#888', marginBottom:2}}>{label}: <span style={{color:'#a090d0'}}>{coolBand[k]}{unit}</span></div>
            <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
              min={mn} max={mx} step={st} value={coolBand[k]}
              onChange={e => { const next = { ...coolBand, [k]: +e.target.value }
                if (next.lo > next.hi - 25) { if (k === 'lo') next.lo = next.hi - 25; else next.hi = next.lo + 25 }
                setCoolBandState(next); setCoolBand(next) }} />
          </div>
        ))}
        <div style={{fontSize:10, color:'#777', marginBottom:8}}>Cooling, both tabs: Particles bonds each fade pink → grey at their own random temperature in this band; the Bulk blob turns to clear glass in step with the share of bonds gone grey. (Bulk rigidity has its own sliders below.)</div>
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Heat lead (Particles): <span style={{color:'#a090d0'}}>{heatLeadSteps === 0 ? 'off' : `${heatLeadSteps} steps`}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={80} step={5} value={heatLeadSteps} onChange={e => setHeatLeadSteps(+e.target.value)} />
        <div style={{fontSize:10, color:'#777', marginBottom:8}}>While heating, particle physics runs this many sim steps ahead of the ramp so bond breaking keeps up (0 = off). Readout and graph are unaffected.</div>
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Cold motion (at 0 °C): <span style={{color:'#a090d0'}}>{Math.round(motionCold * 100)}% of full</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={1} step={0.02} value={motionCold} onChange={e => { const v = +e.target.value; setMotionColdState(v); setMotionCold(v) }} />
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Full motion reached at: <span style={{color:'#a090d0'}}>{motionFullT} °C</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={100} max={1000} step={25} value={motionFullT} onChange={e => { const v = +e.target.value; setMotionFullTState(v); setMotionFullT(v) }} />
        <div style={{fontSize:10, color:'#777', marginBottom:8}}>Particles tab, render only: lattice-atom jiggle ramps linearly from the cold value at 0 °C to full here (bonds start going pink ~500 °C).</div>
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Bond flicker damping: <span style={{color:'#a090d0'}}>{bondHyst <= 1.001 ? 'off' : `×${bondHyst.toFixed(2)}`}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={1} max={1.3} step={0.02} value={bondHyst} onChange={e => { const v = +e.target.value; setBondHystState(v); setBondHyst(v) }} />
        <div style={{fontSize:10, color:'#777', marginBottom:8}}>A drawn bond appears at the normal distance but stays until its atoms are this much further apart — stops bonds blinking at the cutoff (Particles, all temps).</div>
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Cooling bonds lock at: <span style={{color:'#a090d0'}}>{bondLockTemp} °C</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={100} max={900} step={25} value={bondLockTemp} onChange={e => { const v = +e.target.value; setBondLockTempState(v); setBondLockTemp(v) }} />
        <div style={{fontSize:10, color:'#777', marginBottom:8}}>Fast + slow cool (Particles): every bond present is locked in here, melted Na gets 2–3 bonds to nearby O, and nothing breaks or forms below — no flashing bonds.</div>
        <label style={{display:'flex', alignItems:'center', gap:6, fontSize:12, color:'#ccc', marginBottom:4, cursor:'pointer'}}>
          <input type="checkbox" checked={crystTemplate} onChange={e => { setCrystTemplateState(e.target.checked); setCrystTemplate(e.target.checked) }} style={{accentColor:'#88ddaa'}} />
          Slow cool re-grows sand honeycomb
        </label>
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Crystal pull: <span style={{color:'#a090d0'}}>{templK.toFixed(2)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={0.15} step={0.01} value={templK} onChange={e => { const v = +e.target.value; setTemplKState(v); setTemplK(v) }} />
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Crystal starts forming at: <span style={{color:'#a090d0'}}>{templHi} °C</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={700} max={1500} step={50} value={templHi} onChange={e => { const v = +e.target.value; setTemplHiState(v); setTemplHi(v) }} />
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Bonds lock in below: <span style={{color:'#a090d0'}}>{templReint} °C</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={100} max={1000} step={50} value={templReint} onChange={e => { const v = +e.target.value; setTemplReintState(v); setTemplReint(v) }} />
        <div style={{fontSize:10, color:'#777', marginBottom:8}}>Slow cool only (Particles): melted Si/O are pulled onto the original sand lattice from the start temp down, Na into ring centres; re-bonding waits for the lock temp. Fast cool stays amorphous.</div>
        <label style={{display:'flex', alignItems:'center', gap:6, fontSize:12, color:'#ccc', cursor:'pointer'}}>
          <input type="checkbox" checked={grainFeedback} onChange={e => { setGrainFeedbackState(e.target.checked); setGrainFeedback(e.target.checked) }} style={{accentColor:'#88ddaa'}} />
          Per-grain Si-O feedback — uncheck for global
        </label>
      </div>
      <label style={{display:'flex', alignItems:'center', gap:6, fontSize:12, color:'#ccc', marginBottom:8, cursor:'pointer'}}>
        <input type="checkbox" checked={longerCooledBonds} onChange={e => setLongerCooledBonds(e.target.checked)} style={{accentColor:'#88ddaa'}} />
        Longer cooled bonds
      </label>
      <label style={{display:'flex', alignItems:'center', gap:6, fontSize:12, color:'#ccc', marginBottom:8, cursor:'pointer'}}>
        <input type="checkbox" checked={showGoBox} onChange={e => setShowGoBox(e.target.checked)} style={{accentColor:'#88ddaa'}} />
        Temperature GO box
      </label>


      {/* ── Quality tier ── global, so it lives outside the per-tab blocks. Same as the
          toolbar dropdown: a manual pick (sets the auto-quality ceiling). */}
      <div style={{fontSize:11, color:'#aaa', marginBottom:4, letterSpacing:'0.06em'}}>── Quality ──</div>
      <div style={{fontSize:11, color:'#888', marginBottom:4}}>
        Tier <span style={{color:'#a090d0'}}>{quality}</span>
        <span style={{color:'#666'}}> (speed test {detectPerformanceTier().tier ?? 'n/a'}, trail {detectPerformanceTier().trail?.toFixed(1)} ms; ceiling {adaptRef.current.ceiling})</span>
      </div>
      <div style={{display:'flex', gap:3}}>
        {(detectPerformanceTier().tier === 'simple' ? ['detailed','simple'] : ['hires','detailed','simple']).map(q => (
          <button key={q} onClick={() => pickQuality(q)}
            style={{fontSize:10, padding:'2px 7px', cursor:'pointer', userSelect:'none',
              background: quality===q ? '#6050a0' : '#2a2a3a',
              color: quality===q ? '#fff' : '#aaa',
              border: quality===q ? '1px solid #a090e0' : '1px solid #444',
              borderRadius:3}}>{q}</button>
        ))}
      </div>
      <div style={{fontSize:10, color:'#666', marginTop:3, marginBottom:8}}>
        simple: no blurred bond-strain field on the melt tab
      </div>
      <>
        <div style={{fontFamily:'monospace', fontSize:12, color:'#e0d080', background:'rgba(255,220,80,0.07)', border:'1px solid rgba(255,220,80,0.2)', borderRadius:4, padding:'5px 8px', marginBottom:8}}>
          <div style={{fontSize:10, color:'#888', marginBottom:2, letterSpacing:'0.05em'}}>TARGET ENERGY (ePerParticle)</div>
          <div>{targetE.toExponential(4)}  <span style={{color:'#88ddaa'}}>{(fBroken*100).toFixed(1)}% broken</span></div>
          <div style={{marginTop:3}}><span style={{fontSize:10, color:'#888'}}>maxStrain ×1k: </span><span style={{color:'#ff9999'}}>{(maxAvgStrain * 1000).toFixed(1)}</span></div>
          <div style={{marginTop:2}}><span style={{fontSize:10, color:'#888'}}>avgStrain ×1k: </span><span style={{color:'#aaddff'}}>{(meanAvgStrain * 1000).toFixed(1)}</span></div>
          <div style={{marginTop:2}}><span style={{fontSize:10, color:'#888'}}>effThresh ×1k: </span><span style={{color:'#ffcc88'}}>{(meanEffThreshold * 1000).toFixed(1)}</span></div>
          <div style={{marginTop:3}}><span style={{fontSize:10, color:'#888'}}>sev fires/sec: </span><span style={{color:'#ffaa88'}}>{sevFireRate.toFixed(1)}</span></div>
        </div>
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Sim speed (viz): <span style={{color:'#a090d0'}}>{simSpeed.toFixed(2)}×</span> <span style={{fontSize:9, color:'#666'}}>&lt;1 skips frames · 1+ steps/frame</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.1} max={4} step={0.05} value={simSpeed}
          onChange={e => { const v = +e.target.value; setSimSpeed(v); window._simSpeed = v }} />
        <div style={{fontSize:11, color:'#aaa', marginTop:10, marginBottom:3, letterSpacing:'0.06em'}}>── Active: Na₂O breaking ──</div>
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Si-O break strain: <span style={{color:'#a090d0'}}>{breakStrain.toFixed(3)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.02} max={0.30} step={0.005} value={breakStrain}
          onChange={e => { const v = +e.target.value; setBreakStrainState(v); setBreakStrain(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Na break strain: <span style={{color:'#a090d0'}}>{naBreakStrain.toFixed(3)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.005} max={0.15} step={0.005} value={naBreakStrain}
          onChange={e => { const v = +e.target.value; setNaBreakStrainState(v); setNaBreakStrain(v) }} />
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Feedback gain ×: <span style={{color:'#a090d0'}}>{feedbackGainMult.toFixed(1)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={200} step={1} value={feedbackGainMult}
          onChange={e => { const v = +e.target.value; setFeedbackGainMultState(v); setFeedbackGainMult(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Intact bond stiffness ×: <span style={{color:'#a090d0'}}>{bondStiffMult.toFixed(1)}</span> (× pair k, beyond capture)</div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={5} step={0.1} value={bondStiffMult}
          onChange={e => { const v = +e.target.value; setBondStiffMultState(v); setBondStiffMult(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Sev trigger dist: <span style={{color:'#a090d0'}}>{sevTriggerDist.toFixed(1)} px</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={5} max={20} step={0.5} value={sevTriggerDist}
          onChange={e => { const v = +e.target.value; setSevTriggerDistState(v); setSevTriggerDist(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Sev cooldown: <span style={{color:'#a090d0'}}>{sevCooldown} steps</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={300} step={10} value={sevCooldown}
          onChange={e => { const v = +e.target.value; setSevCooldownState(v); setSevCooldown(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Sev pull (ion→O): <span style={{color:'#a090d0'}}>{sevPullK.toFixed(3)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={0.05} step={0.001} value={sevPullK}
          onChange={e => { const v = +e.target.value; setSevPullKState(v); setSevPullK(v) }} />
        <div style={{fontSize:11, color:'#aaa', marginTop:10, marginBottom:3, letterSpacing:'0.06em'}}>── Active: freed travel ──</div>
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Freed speed ×: <span style={{color:'#a090d0'}}>{freedSpeedMult.toFixed(2)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.25} max={15} step={0.25} value={freedSpeedMult}
          onChange={e => { const v = +e.target.value; setFreedSpeedMultState(v); setFreedSpeedMult(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Freed τ (travel): <span style={{color:'#a090d0'}}>{freedTau.toFixed(3)}</span> → straight run ≈ {(1/freedTau).toFixed(0)} substeps</div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.01} max={0.2} step={0.005} value={freedTau}
          onChange={e => { const v = +e.target.value; setFreedTauState(v); setFreedTau(v) }} />
        <div style={{fontSize:11, color:'#aaa', marginTop:10, marginBottom:3, letterSpacing:'0.06em'}}>── Active: melt / cooling ──</div>
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Melt heat capacity plateau (Na₂O, &gt;750°C): <span style={{color:'#a090d0'}}>{hcPlateau.toFixed(2)}×</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={1} max={8} step={0.1} value={hcPlateau}
          onChange={e => { const v = +e.target.value; setHcPlateau(v); hcPlateauRef.current = v }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Si-Si repulsion r₀: <span style={{color:'#a090d0'}}>{siSiRepR0.toFixed(1)} px</span> → min Si-O-Si ≈ {Math.round(2 * Math.asin(Math.min(1, siSiRepR0 / (2 * sioR0))) * 180 / Math.PI)}°</div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={10} max={20} step={0.2} value={siSiRepR0}
          onChange={e => { const v = +e.target.value; setSiSiRepR0State(v); setSiSiRepR0(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Na-Na repulsion r₀: <span style={{color:'#a090d0'}}>{naNaRepR0.toFixed(1)} px</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={6} max={40} step={0.5} value={naNaRepR0}
          onChange={e => { const v = +e.target.value; setNaNaRepR0State(v); setNaNaRepR0(v) }} />
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Motif strength: <span style={{color:'#a090d0'}}>{motifStrength.toFixed(4)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={0.02} step={0.0005} value={motifStrength}
          onChange={e => { const v = +e.target.value; setMotifStrengthState(v); setMotifStrength(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Motif align (slow): <span style={{color:'#a090d0'}}>{motifAlign.toFixed(2)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={1} step={0.05} value={motifAlign}
          onChange={e => { const v = +e.target.value; setMotifAlignState(v); setMotifAlign(v) }} />
        <div style={{fontSize:11, color:'#aaa', marginTop:10, marginBottom:4, letterSpacing:'0.06em'}}>── Overlay ──</div>
        <div style={{fontSize:11, color:'#888', marginBottom:4}}>Atom color</div>
        <div style={{display:'flex', gap:3, flexWrap:'wrap'}}>
          {['normal','freed','coordination','attract'].map(m => (
            <button key={m} onClick={() => setAtomColorMode(m)}
              style={{fontSize:10, padding:'2px 5px', cursor:'pointer', userSelect:'none',
                background: atomColorMode===m ? '#6050a0' : '#2a2a3a',
                color: atomColorMode===m ? '#fff' : '#aaa',
                border: atomColorMode===m ? '1px solid #a090e0' : '1px solid #444',
                borderRadius:3}}>
              {m}
            </button>
          ))}
        </div>
        <label style={{display:'flex', alignItems:'center', gap:4, fontSize:11, color:'rgba(255,255,255,0.42)', cursor:'pointer', marginTop:6, userSelect:'none'}}>
          <input type="checkbox" checked={showBrokenBonds} onChange={e => setShowBrokenBonds(e.target.checked)} style={{accentColor:'#8070c0', cursor:'pointer'}} />
          Show broken bonds
        </label>
        <label style={{display:'flex', alignItems:'center', gap:4, fontSize:11, color:'rgba(255,255,255,0.42)', cursor:'pointer', marginTop:4, userSelect:'none'}}>
          <input type="checkbox" checked={showLiveStats} onChange={e => setShowLiveStats(e.target.checked)} style={{accentColor:'#8070c0', cursor:'pointer'}} />
          Live stats HUD
        </label>
        <div style={{borderTop:'1px solid #333', margin:'14px 0 4px'}} />
        <div style={{fontSize:11, color:'#aaa', marginTop:10, marginBottom:3, letterSpacing:'0.06em'}}>── Other ──</div>
        <label style={{display:'flex', alignItems:'center', gap:6, fontSize:12, color:'#ccc', marginBottom:8, cursor:'pointer'}}>
          <input type="checkbox" checked={useEmaStrain} onChange={e => setUseEmaStrain(e.target.checked)} style={{accentColor:'#88ddaa'}} />
          EMA strain (α=0.1) — uncheck for instant break
        </label>
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Si-O r₀: <span style={{color:'#a090d0'}}>{sioR0} px</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={5} max={15} step={0.5} value={sioR0} onChange={e => setSioR0(+e.target.value)} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Attract K: <span style={{color:'#a090d0'}}>{attractK===0?'off':attractK.toFixed(3)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={0.5} step={0.005} value={attractK} onChange={e => setAttractK(+e.target.value)} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Attract falloff</div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={1} max={4} step={0.1} value={attractFalloff} onChange={e => setAttractFalloff(+e.target.value)} />
        <div style={{fontSize:11, color:'#a090d0', textAlign:'center', marginTop:1}}>{attractFalloff.toFixed(1)}</div>
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Speed ×</div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.5} max={4.0} step={0.05} value={speedMult} onChange={e => setSpeedMult(+e.target.value)} />
        <div style={{fontSize:11, color:'#a090d0', textAlign:'center', marginTop:1}}>{speedMult.toFixed(2)}</div>
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Si-O hot capture ×: <span style={{color:'#a090d0'}}>{sioHotMult.toFixed(2)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={1.01} max={1.50} step={0.01} value={sioHotMult}
          onChange={e => { const v = +e.target.value; setSioHotMultState(v); setSioHotMult(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Freed Si-O long-range attract (hot+cool): <span style={{color:'#a090d0'}}>{freeAttractSiOMult.toFixed(1)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={4} step={0.1} value={freeAttractSiOMult}
          onChange={e => { const v = +e.target.value; setFreeAttractSiOMultState(v); setFreeAttractSiOMult(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Si-O freed excl ×: <span style={{color:'#a090d0'}}>{sioExclMult.toFixed(2)}</span> → minD={((3.2+2.3)*sioExclMult).toFixed(1)}px</div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={1.0} max={2.0} step={0.05} value={sioExclMult}
          onChange={e => { const v = +e.target.value; setSioExclMultState(v); setSioExclMult(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Crystal jiggle ×: <span style={{color:'#a090d0'}}>{crystJiggleMult.toFixed(2)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.5} max={5.0} step={0.1} value={crystJiggleMult}
          onChange={e => { const v = +e.target.value; setCrystJiggleMultState(v); setCrystJiggleMult(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Si-O spring k: <span style={{color:'#a090d0'}}>{sioK.toFixed(3)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.01} max={0.20} step={0.001} value={sioK}
          onChange={e => { const v = +e.target.value; setSioKState(v); setSioK(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Na-O spring k: <span style={{color:'#a090d0'}}>{naOK.toFixed(3)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.005} max={0.10} step={0.001} value={naOK}
          onChange={e => { const v = +e.target.value; setNaOKState(v); setNaOK(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Reform strain: <span style={{color:'#a090d0'}}>{reformStrain.toFixed(3)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={-0.15} max={0.0} step={0.01} value={reformStrain}
          onChange={e => { const v = +e.target.value; setReformStrainState(v); setReformStrain(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Crystal anchor k: <span style={{color:'#a090d0'}}>{crystAnchorK.toFixed(3)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={0.15} step={0.005} value={crystAnchorK}
          onChange={e => { const v = +e.target.value; setCrystAnchorKState(v); setCrystAnchorK(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Liberate frac: <span style={{color:'#a090d0'}}>{liberateFrac.toFixed(2)}</span> (1.0=all broken)</div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.0} max={1.0} step={0.05} value={liberateFrac}
          onChange={e => { const v = +e.target.value; setLiberateFracState(v); setLiberateFrac(v) }} />
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Na anchor k: <span style={{color:'#a090d0'}}>{naAnchorK.toFixed(3)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={0.15} step={0.005} value={naAnchorK}
          onChange={e => { const v = +e.target.value; setNaAnchorKState(v); setNaAnchorK(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Na liberate frac: <span style={{color:'#a090d0'}}>{naLiberateFrac.toFixed(2)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.0} max={1.0} step={0.05} value={naLiberateFrac}
          onChange={e => { const v = +e.target.value; setNaLiberateFracState(v); setNaLiberateFrac(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Break strain spread: <span style={{color:'#a090d0'}}>{breakStrainSpread.toFixed(3)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0} max={0.20} step={0.005} value={breakStrainSpread}
          onChange={e => { const v = +e.target.value; setBreakStrainSpreadState(v); setBreakStrainSpread(v) }} />
        <div style={{fontSize:11, color:'#888', marginBottom:2}}>Lattice speed ×: <span style={{color:'#a090d0'}}>{latticeSpeedMult.toFixed(2)}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.25} max={3.0} step={0.05} value={latticeSpeedMult}
          onChange={e => { const v = +e.target.value; setLatticeSpeedMultState(v); setLatticeSpeedMult(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Reint bonds N: <span style={{color:'#a090d0'}}>{reintBondN}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={1} max={6} step={1} value={reintBondN}
          onChange={e => { const v = +e.target.value; setReintBondNState(v); setReintBondN(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Reint frames M: <span style={{color:'#a090d0'}}>{reintFrameM}</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={5} max={120} step={5} value={reintFrameM}
          onChange={e => { const v = +e.target.value; setReintFrameMState(v); setReintFrameM(v) }} />
        <div style={{fontSize:11, color:'#888', marginTop:6, marginBottom:2}}>Visual scale: <span style={{color:'#a090d0'}}>{visualScale.toFixed(1)}×</span></div>
        <input type="range" style={{width:'100%', accentColor:'#8070c0', cursor:'pointer'}}
          min={0.5} max={10.0} step={0.25} value={visualScale}
          onChange={e => { const v = +e.target.value; setVisualScaleState(v); setVisualScale(v) }} />
        <label style={{display:'flex', alignItems:'center', gap:4, fontSize:11, color:'rgba(255,255,255,0.42)', cursor:'pointer', marginTop:6, userSelect:'none'}}>
          <input type="checkbox" checked={bondNums} onChange={e => setBondNums(e.target.checked)} style={{accentColor:'#8070c0', cursor:'pointer'}} />
          Bond #s
        </label>
      </>
    </>
  )
}
