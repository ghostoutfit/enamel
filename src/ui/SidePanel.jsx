// SidePanel sections (left column): the atom key, the strain-field legend, the bond-count table
// and the temperature graph (canvas drawn by particles/energyGraph.js; the x-axis dropdown is here).
// Pure views — GlassViewer decides which show and passes everything in.
import { GRAPH_PAD, GRAPH_TIME_COL } from '../particles/energyGraph.js'
import { QTY_COLORS } from '../shared/display.js'
import { GlassAtomIcon } from './GlassAtomIcon.jsx'

export function ParticleKey({ darkMode, showCharge }) {
    const labelStyle = { fontSize: 22, color: darkMode ? '#999' : '#666', fontFamily: 'system-ui, sans-serif' }
    const sio2Atoms = [
      { iconR: 6,   type: 'Si', label: <><b>Si</b> <sup>δ+</sup></> },
      { iconR: 4.5, type: 'O',  label: <><b>O</b>  <sup>δ−</sup></> },
    ]
    const na2oAtoms = [
      { iconR: 6,   type: 'Na', label: <><b>Na</b><sup>+</sup></> },
      { iconR: 4.5, type: 'O',  label: <><b>O</b> <sup>2−</sup></> },
    ]
    const groupGrid = atoms => (
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', rowGap: 3 }}>
        {atoms.map(({ iconR, type }, i) => (
          <div key={i} style={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
            <GlassAtomIcon type={type} iconR={iconR} showCharge={showCharge} darkMode={darkMode} />
          </div>
        ))}
        {atoms.map(({ label }, i) => (
          <div key={i} style={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
            <span style={labelStyle}>{label}</span>
          </div>
        ))}
      </div>
    )
    return (
      <div style={{ display: 'flex', flexShrink: 0, padding: '0 6px', gap: 6 }}>
        <div style={{ flex: 1, border: '1.5px solid goldenrod', borderRadius: 4, padding: '4px 4px 2px', boxShadow: '0 0 0 1px rgba(0,0,0,0.6), 0 0 8px rgba(212,160,32,0.5)' }}>
          {groupGrid(sio2Atoms)}
          <div style={{ textAlign: 'center', fontSize: 10, color: 'goldenrod', fontFamily: 'system-ui, sans-serif', letterSpacing: '0.08em', marginTop: 2 }}>SiO₂</div>
        </div>
        <div style={{ flex: 1, border: '1.5px solid rgba(74,170,96,0.7)', borderRadius: 4, padding: '4px 4px 2px', boxShadow: '0 0 0 1px rgba(0,0,0,0.6), 0 0 8px rgba(74,170,96,0.35)' }}>
          {groupGrid(na2oAtoms)}
          <div style={{ textAlign: 'center', fontSize: 10, color: '#4aaa60', fontFamily: 'system-ui, sans-serif', letterSpacing: '0.08em', marginTop: 2 }}>Na₂O</div>
        </div>
      </div>
    )
}

export function StrainLegend({ darkMode }) {
  return (
        <svg viewBox="0 0 200 50" width="100%" style={{ display: 'block', flexShrink: 0 }}>
          <defs>
            <linearGradient id="gl-strain-grad" x1="0" x2="1" y1="0" y2="0">
              {darkMode ? (<>
                <stop offset="0%"   stopColor="rgb(200,196,188)" />
                <stop offset="20%"  stopColor="rgb(195,90,255)" />
                <stop offset="55%"  stopColor="rgb(240,30,225)" />
                <stop offset="100%" stopColor="rgb(255,70,185)" />
              </>) : (<>
                <stop offset="0%"   stopColor="rgb(172,167,160)" />
                <stop offset="20%"  stopColor="rgb(190,100,220)" />
                <stop offset="55%"  stopColor="rgb(150,20,200)" />
                <stop offset="100%" stopColor="rgb(255,40,160)" />
              </>)}
            </linearGradient>
          </defs>
          <text x="0" y="14" style={{ fontSize: '14px', fill: darkMode ? '#999' : '#666', fontFamily: 'Lexend, system-ui, sans-serif', fontWeight: 700 }}>Energy in fields:</text>
          <rect x="0" y="18" width="200" height="10" fill="url(#gl-strain-grad)" rx="1" />
          <text x="0"   y="44" style={{ fontSize: '14px', fill: darkMode ? '#999' : '#666', fontFamily: 'Lexend, system-ui, sans-serif', fontWeight: 700 }}>Low</text>
          <text x="200" y="44" style={{ fontSize: '14px', fill: darkMode ? '#999' : '#666', fontFamily: 'Lexend, system-ui, sans-serif', fontWeight: 700, textAnchor: 'end' }}>High</text>
        </svg>
  )
}

export function BondCountTable({ bondCounts, bondRef, darkMode, initialBondCounts, showCharge }) {
    const initial = initialBondCounts ?? bondCounts
    const cols = [
      { key: 'sio', label: 'Si-O', color: '#d4a020', typeA: 'Si', rA: 5,   typeB: 'O', rB: 3.5 },
      initial.nao.total > 0
        ? { key: 'nao', label: 'Na-O', color: '#4aaa60', typeA: 'Na', rA: 4.5, typeB: 'O', rB: 3.5 }
        : null,
      initial.cao.total > 0
        ? { key: 'cao', label: 'Ca-O', color: '#4a96be', typeA: 'Ca', rA: 4.5, typeB: 'O', rB: 3.5 }
        : null,
    ].filter(Boolean)

    // Same two rows on heating and cooling:
    //  · Bonds  — intact bonds now, and that as a % of the ORIGINAL solid's bonds (fixed
    //             denominator for the whole trip, so heat and cool runs are comparable)
    //  · Change — signed change since the current run began ("since heat" / "since cool"),
    //             with the % it started from. Cooling resets the reference, no new row.
    const run = bondRef?.phase ?? null
    const refCounts = bondRef?.counts ?? null
    const colData = cols.map(({ key, label, color, typeA, rA, typeB, rB }) => {
      const orig = initial[key].intact, now = bondCounts[key].intact
      const from = refCounts ? refCounts[key].intact : null
      return {
        key, label, color, typeA, rA, typeB, rB, now,
        pct:    orig > 0 ? now / orig * 100 : null,
        delta:  from != null ? now - from : null,
        fromPct: from != null && orig > 0 ? from / orig * 100 : null,
      }
    })
    const gridCols = `52px ${cols.map(() => '0.9fr').join(' ')}`
    const rowLabelStyle = { fontSize: 13, letterSpacing: '0.07em', color: darkMode ? '#888' : '#666', fontFamily: 'system-ui, sans-serif', lineHeight: 1.1 }
    const runColor = run === 'heat' ? (darkMode ? '#e8a060' : '#b8662a') : run === 'cool' ? (darkMode ? '#70b0e8' : '#2a6ea8') : (darkMode ? '#666' : '#999')
    const numStyle = (color, bold) => ({ fontSize: 22, fontVariantNumeric: 'tabular-nums', color, fontWeight: bold ? 700 : 500, lineHeight: 1.1, fontFamily: 'system-ui, sans-serif', whiteSpace: 'nowrap' })
    const subStyle = color => ({ fontSize: 15, color, opacity: 0.75, fontVariantNumeric: 'tabular-nums', lineHeight: 1.1, fontFamily: 'system-ui, sans-serif', whiteSpace: 'nowrap' })
    const dash = <span style={{ fontSize: 21, color: darkMode ? '#333' : '#bbb', fontFamily: 'system-ui, sans-serif' }}>—</span>
    const signColor = v => v > 0 ? '#50c878' : v < 0 ? '#e06060' : '#888'

    return (
      <div style={{ padding: '2px 6px', display: 'flex', flexDirection: 'column', gap: 0 }}>
        {/* Column headers */}
        <div style={{ display: 'grid', gridTemplateColumns: gridCols, gap: 0, alignItems: 'end', marginBottom: 4 }}>
          <span />
          {colData.map(({ key, label, color, typeA, rA, typeB, rB }) => (
            <div key={key} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3 }}>
                <GlassAtomIcon type={typeA} iconR={rA} showCharge={showCharge} darkMode={darkMode} />
                <span style={{ fontSize: 9, color: darkMode ? '#444' : '#bbb', lineHeight: 1 }}>—</span>
                <GlassAtomIcon type={typeB} iconR={rB} showCharge={showCharge} darkMode={darkMode} />
              </div>
              <span style={{ fontSize: 12, color, letterSpacing: '0.04em', lineHeight: 1, textAlign: 'center', fontFamily: 'system-ui, sans-serif' }}>{label}</span>
            </div>
          ))}
        </div>
        {/* Value rows */}
        <div style={{ display: 'grid', gridTemplateColumns: gridCols, gap: 0, alignItems: 'baseline', marginBottom: 5 }}>
          <span style={rowLabelStyle}>Bonds</span>
          {colData.map(d => (
            <div key={d.key} style={{ textAlign: 'center' }}>
              <div style={numStyle(d.color, true)}>{d.now}</div>
              {d.pct != null && <div style={subStyle(d.color)}>{Math.round(d.pct)}%</div>}
              <div style={subStyle(darkMode ? '#999' : '#777')}>{d.fromPct != null ? `from ${Math.round(d.fromPct)}%` : '\u00a0'}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: gridCols, gap: 0, alignItems: 'baseline', marginBottom: 3 }}>
          <span style={rowLabelStyle}>Change</span>
          {colData.map(d => (
            <div key={d.key} style={{ textAlign: 'center' }}>
              {d.delta == null ? dash
                : <div style={numStyle(signColor(d.delta), false)}>{(d.delta > 0 ? '+' : d.delta < 0 ? '−' : '') + Math.abs(d.delta)}</div>}
            </div>
          ))}
          <span style={{ gridColumn: '1 / -1', fontSize: 11, letterSpacing: '0.06em', color: runColor, fontFamily: 'system-ui, sans-serif', lineHeight: 1.2 }}>{run ? `since ${run} start` : 'no run yet'}</span>
        </div>
        <div style={{ fontSize: 10, color: darkMode ? '#666' : '#999', letterSpacing: '0.04em', fontFamily: 'system-ui, sans-serif', marginTop: 1 }}>% = share of the original solid's bonds</div>
      </div>
    )
}

export function GraphPanel({
  darkMode, graphCanvasRef, graphMenuOpen, graphMenuRef, graphUiRef, graphXMode, setGraphMenuOpen,
  setGraphXMode,
}) {
    // x-axis label = a dropdown (time ↔ energy), sitting exactly where drawTEGraph would put
    // the label: centred under the plot, same bold 14px Lexend, in the axis colour.
    const axisCol = m => m === 'time' ? GRAPH_TIME_COL[darkMode ? 'dark' : 'light'] : QTY_COLORS.energy[darkMode ? 'dark' : 'light']
    const AXES = [['time', 'time (s)'], ['energy', 'energy added (kJ)']]
    const font = 'bold 14px Lexend, system-ui, sans-serif'
    const col = axisCol(graphXMode)
    return (
      <div style={{ position:'relative', marginBottom:4 }}>
        <canvas ref={graphCanvasRef}
          style={{ display:'block', width:'100%', height:200 }}
          onMouseMove={e => { const r = e.currentTarget.getBoundingClientRect(); graphUiRef.current.mouse = { x: e.clientX - r.left, y: e.clientY - r.top } }}
          onMouseLeave={() => { graphUiRef.current.mouse = null }}
          onClick={e => { const r = e.currentTarget.getBoundingClientRect(); graphUiRef.current.clicks.push({ x: e.clientX - r.left, y: e.clientY - r.top }) }}
        />
        <div ref={graphMenuRef} style={{ position:'absolute', bottom:3, left:`calc(${GRAPH_PAD.L}px + (100% - ${GRAPH_PAD.L + GRAPH_PAD.R}px) / 2)`, transform:'translateX(-50%)' }}>
          <button onClick={() => setGraphMenuOpen(o => !o)} title="Graph temperature against time or energy added"
            style={{ display:'flex', alignItems:'center', gap:6, padding:'0 4px', lineHeight:'18px', font, color:col,
                     background:'none', border:'none', cursor:'pointer', whiteSpace:'nowrap' }}>
            {AXES.find(([v]) => v === graphXMode)[1]}
            {/* dropdown triangle, as big as the text */}
            <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true" style={{ flexShrink:0 }}>
              <polygon points="0,1 14,1 7,12" fill={col} />
            </svg>
          </button>
          {graphMenuOpen && (
            <div role="menu" style={{ position:'absolute', bottom:'100%', left:'50%', transform:'translateX(-50%)', marginBottom:4, zIndex:5,
              padding:'3px 0', borderRadius:4, whiteSpace:'nowrap',
              background: darkMode ? 'rgba(24,22,20,0.97)' : 'rgba(248,246,241,0.98)',
              border: darkMode ? '1px solid rgba(255,255,255,0.22)' : '1px solid rgba(0,0,0,0.22)',
              boxShadow:'0 3px 12px rgba(0,0,0,0.45)' }}>
              {AXES.map(([v, label]) => (
                <button key={v} role="menuitemradio" aria-checked={v === graphXMode}
                  onClick={() => { setGraphXMode(v); setGraphMenuOpen(false) }}
                  style={{ display:'flex', alignItems:'center', gap:6, width:'100%', padding:'4px 12px 4px 8px', font, color:axisCol(v),
                           textAlign:'left', border:'none', cursor:'pointer',
                           background: v === graphXMode ? (darkMode ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.07)') : 'none' }}>
                  <span style={{ width:14, textAlign:'center' }}>{v === graphXMode ? '✓' : ''}</span>{label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    )
}
