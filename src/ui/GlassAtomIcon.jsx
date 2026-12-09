// GlassAtomIcon — one atom drawn as a small CSS disc (side-panel key and bond-count headers),
// optionally with the charge halo, matching the particle canvas colours.

// Atom icon for the sidebar key — matches concrete v4 BondIcon sizing (r × 1.5 scale)
// Charge overlay is rendered directly on the atom via box-shadow glow (no separate key section)
export function GlassAtomIcon({ type, iconR, showCharge = false, darkMode = true }) {
  const FILL   = { Si: '#d4a020', O: '#cc3a3a', Na: '#4aaa60', Ca: '#4a96be' }
  const CHGRGB = { Si: '62,127,214', Ca: '62,127,214', Na: '62,127,214', O: '231,131,42' }
  const fill = FILL[type] ?? '#aaa'
  const rgb  = CHGRGB[type]
  const diam = iconR * 2
  const total = diam + iconR * 2   // glow pad = 1 radius each side
  return (
    <div style={{ width: total, height: total, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{
        position: 'relative',
        width: diam, height: diam, borderRadius: '50%',
        background: fill,
        boxShadow: [
          `0 0 0 0.5px ${darkMode ? 'rgba(255,255,255,0.40)' : 'rgba(0,0,0,0.25)'}`,
          `0 0 ${iconR * 1.5}px ${fill}99`,
        ].join(', '),
      }}>
        {/* Charge halo drawn ON TOP of the atom (matches the particle-canvas charge overlay),
            not as an outer box-shadow behind it. */}
        {showCharge && rgb && (
          <div style={{
            position: 'absolute', inset: `-${iconR * 0.6}px`, borderRadius: '50%',
            background: `radial-gradient(circle, rgba(${rgb},0.80) 0%, rgba(${rgb},0.45) 42%, rgba(${rgb},0) 72%)`,
            pointerEvents: 'none',
          }} />
        )}
      </div>
    </div>
  )
}
