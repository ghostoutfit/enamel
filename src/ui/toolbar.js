// toolbar.js — the steel control panel across the top.
//   · Visuals: Field (interaction lenses) and Charge (halos) toggles
//   · ion sliders: H⁺ (a count) and "other ions" (Ca²⁺, PO₄³⁻, OH⁻ together, as a multiplier of
//     their base amounts). Changes arrive from the reservoir at the right edge and spread through
//     the solution.
//   · dissolution sliders: detach rate, temperature (ion speed), H–phosphate bond strength (write knobs.js directly)
//   · Pause / GO, Reset
//   · top-right: quality menu and day / night
//
//   const tb = buildToolbar(headerEl, { h, other, onH(v), onOther(m), onPause(), onReset(), onQuality(q), onTheme(), onField(), onCharge(), onWater(bool), onHydration(bool) })
//   tb.setPaused(bool) · tb.setQuality(q) · tb.setDark(bool) · tb.setToggles({ showField, showCharge })
import { h } from './dom.js'
import { SPECIES, H_MAX, OTHER_MAX } from '../enamel/species.js'
import { knobs, deprotRate } from '../enamel/knobs.js'
import { detectPerformanceTier } from '../shared/quality.js'

// One labelled slider: label, range, value readout (fmt(v)). The readout has a fixed width so the row never shifts.
function slider({ label, title, min, max, step, value, color, fmt, onInput }) {
  const val = h('span', { className: 'ion-val' }, fmt(value))
  const input = h('input', { type: 'range', min, max, step, value, style: { accentColor: color },
    oninput: e => { const v = +e.target.value; val.textContent = fmt(v); onInput(v) } })
  return h('label', { className: 'ion-slider', title }, h('span', { className: 'ion-label' }, label), input, val)
}

// Average time an H stays on a phosphate at the current H-bond strength (60 steps per second).
function holdTime(hBond) {
  const sec = 1 / (deprotRate(hBond) * 60)
  return sec < 10 ? `${sec.toFixed(1)}s` : sec < 60 ? `${Math.round(sec)}s` : `${Math.round(sec / 60)}m`
}

export function buildToolbar(header, { h: hCount, other, onH, onOther, onPause, onReset, onQuality, onTheme, onField, onCharge, onWater, onHydration }) {
  const st = detectPerformanceTier()
  const bolt = pos => h('div', { className: 'panel-bolt', style: pos })

  const quality = h('select', { className: 'quality-select', onchange: e => onQuality(e.target.value),
    title: `Speed test: gradient ${st.grad?.toFixed(1)} ms, trail ${st.trail?.toFixed(1)} ms → ${st.tier ?? 'n/a'}. Adjusts automatically; your pick is the ceiling.` },
    st.tier !== 'simple' && h('option', { value: 'hires' }, 'Hi-res'),
    h('option', { value: 'detailed' }, 'Detailed'),
    h('option', { value: 'simple' }, 'Simple'))
  const moon = h('span', { className: 'theme-icon' }, '☽')
  const knob = h('div', { className: 'theme-knob' })
  const toggle = h('div', { className: 'theme-toggle', onclick: onTheme }, knob)

  const ionSliders = [
    slider({ label: SPECIES.H.label, title: 'Hydrogen ions in the solution (a count)', min: 0, max: H_MAX, step: 1, value: hCount,
      color: SPECIES.H.color, fmt: v => String(v), onInput: onH }),
    slider({ label: 'Other', title: 'Ca²⁺, PO₄³⁻ and OH⁻ together, × their base amounts (5 : 3 : 2)', min: 0, max: OTHER_MAX, step: 0.1, value: other,
      color: SPECIES.Ca.color, fmt: v => `${v.toFixed(1)}×`, onInput: onOther }),
  ]
  const knobSlider = (key, label, title, min, max, step, fmt) =>
    slider({ label, title, min, max, step, value: knobs[key], color: '#8a8070', fmt, onInput: v => { knobs[key] = v } })
  const dissolveSliders = [
    knobSlider('detach', 'Detach', 'Chance per step that a surface site with no bonds lets go. Sites with n bonds: × bond hold^n. Sets how fast the surface churns.', 0, 1, 0.01, v => v.toFixed(2)),
    knobSlider('speed', 'Temp', 'Temperature: how fast every particle moves (energy ∝ speed²). Hotter → more collisions, faster growth and dissolution.', 0.25, 3, 0.05, v => `${v.toFixed(2)}×`),
    knobSlider('hBond', 'H bond', 'How hard it is for an H to break off a phosphate it has bonded to (HPO₄²⁻, on the crystal or in solution). Readout: average time it holds.', 0, 1, 0.01, holdTime),
  ]

  const fieldBtn  = h('button', { className: 'action-btn replay-btn visual-btn', onclick: onField,
    title: 'Fields: a glowing lens between every attracting pair — grey for the crystal\'s own bonds, violet → pink as two charges pull closer' }, 'Field')
  const chargeBtn = h('button', { className: 'action-btn replay-btn visual-btn', onclick: onCharge,
    title: 'Charge halos: blue for positive (Ca²⁺, H⁺), orange for negative (PO₄³⁻, OH⁻)' }, 'Charge')

  const hydBox = h('input', { type: 'checkbox', disabled: true, onchange: e => onHydration(e.target.checked) })
  const waterBox = h('input', { type: 'checkbox', onchange: e => { onWater(e.target.checked); hydBox.disabled = !e.target.checked } })
  const waterCheck = h('div', { className: 'water-checks' },
    h('label', { className: 'water-check',
      title: 'Show the water the model treats invisibly. Drawing only: the chemistry is the same with it on or off.' }, waterBox, 'Show water'),
    h('label', { className: 'water-check',
      title: 'Draw each water molecule\'s interaction with the ion it surrounds (hydration), as a field lens: warmer = stronger (closer, higher charge).' }, hydBox, 'Water–ion'))

  const pause = h('button', { className: 'time-btn running', style: { width: '64px', padding: '4px 0', fontSize: '13px' }, onclick: onPause })
  const reset = h('button', { className: 'action-btn reset-btn', style: { padding: '4px 12px', fontSize: '11px' },
    title: 'Rebuild the crystal and refill the solution at the current slider values', onclick: onReset }, 'Reset')

  header.append(h('div', { className: 'toolbar' },
    bolt({ top: '9px', left: '9px' }), bolt({ top: '9px', right: '9px' }), bolt({ bottom: '9px', left: '9px' }), bolt({ bottom: '9px', right: '9px' }),
    h('div', { className: 'corner-controls' }, quality, h('div', { className: 'theme-row' }, moon, toggle)),
    h('div', { className: 'toolbar-row' },
      h('span', { className: 'tab-btn active', style: { cursor: 'default', flexShrink: 0 } }, 'Enamel'),
      h('div', { className: 'visuals' }, h('span', { className: 'group-label' }, 'Visuals'), h('div', { className: 'visual-grid' }, fieldBtn, chargeBtn), waterCheck),
      h('div', { className: 'ion-sliders' }, h('span', { className: 'group-label' }, 'Ions in solution'), h('div', { className: 'ion-grid one-col' }, ionSliders)),
      h('div', { className: 'ion-sliders' }, h('span', { className: 'group-label' }, 'Dissolution'), h('div', { className: 'ion-grid one-col' }, dissolveSliders)),
      h('div', { className: 'toolbar-divider' }),
      pause, reset)))

  return {
    setPaused(p) {
      pause.className = `time-btn ${p ? 'paused' : 'running'}`
      pause.textContent = p ? '▶ GO' : '❙ ❙'
      pause.title = p ? 'GO — resume time' : 'Pause — stop time'
    },
    setQuality(q) { quality.value = q },
    setDark(d) { moon.textContent = d ? '☽' : '☀'; toggle.classList.toggle('light', !d) },
    setToggles({ showField, showCharge }) { fieldBtn.classList.toggle('active', showField); chargeBtn.classList.toggle('active', showCharge) },
  }
}
