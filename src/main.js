// main.js — entry point: app state and wiring.
//   state: H⁺ count + other-ions multiplier (→ per-species targets), pause, theme, Field / Charge toggles, quality tier
//   toolbar (ui/toolbar.js) · side panel (ui/sidePanel.js) · canvas + sim loop (enamel/view.js)
import { H_DEFAULT, OTHER_DEFAULT, DEFAULT_TARGETS, otherTargets } from './enamel/species.js'
import { createEnamelView } from './enamel/view.js'
import { setMaxDpr } from './shared/display.js'
import { createAdaptiveQuality, qualityCaps } from './shared/quality.js'
import { buildToolbar } from './ui/toolbar.js'
import { knobs } from './enamel/knobs.js'
import { buildSidePanel } from './ui/sidePanel.js'

const state = { h: H_DEFAULT, other: OTHER_DEFAULT, targets: { ...DEFAULT_TARGETS }, paused: false, dark: true, showField: true, showCharge: false }

const quality = createAdaptiveQuality(q => { setMaxDpr(qualityCaps(q).maxDpr); toolbar.setQuality(q) })
setMaxDpr(qualityCaps(quality.quality).maxDpr)

const side = buildSidePanel(document.getElementById('side'))
const status = document.getElementById('status')
const view = createEnamelView(document.getElementById('sim'), {
  getTargets: () => state.targets,
  isPaused: () => state.paused,
  drawOptions: () => {
    const caps = qualityCaps(quality.quality)
    return { darkMode: state.dark, showField: state.showField, showCharge: state.showCharge, fieldBlur: caps.fieldBlur, chargeLite: caps.chargeLite }
  },
  onFrameCost: ms => quality.recordFrameCost(ms),
  onCounts: c => side.updateCounts(c),
})
const toolbar = buildToolbar(document.getElementById('toolbar'), {
  h: state.h, other: state.other,
  onH: v => { state.h = state.targets.H = v },
  onOther: m => { state.other = m; Object.assign(state.targets, otherTargets(m)) },
  onPause: () => { state.paused = !state.paused; toolbar.setPaused(state.paused); showStatus() },
  onReset: () => view.reset(),
  onQuality: q => quality.pick(q),
  onTheme: () => { state.dark = !state.dark; applyTheme() },
  onField: () => { state.showField = !state.showField; toolbar.setToggles(state) },
  onCharge: () => { state.showCharge = !state.showCharge; toolbar.setToggles(state) },
  onWater: on => { knobs.showWater = on },
  onHydration: on => { knobs.showHydration = on },
})

function showStatus() {
  status.textContent = state.paused ? 'PAUSED' : 'LIVE'
  status.classList.toggle('paused', state.paused)
}
function applyTheme() {
  document.body.dataset.theme = state.dark ? 'dark' : 'light'
  toolbar.setDark(state.dark); side.setDark(state.dark)
}

// type "dev" to toggle the dev panel
let buf = ''
window.addEventListener('keydown', e => {
  if (e.target.tagName === 'TEXTAREA' || (e.target.tagName === 'INPUT' && e.target.type !== 'range')) return
  buf = (buf + e.key.toLowerCase()).slice(-3)
  if (buf === 'dev') { side.toggleDev(); buf = '' }
})

toolbar.setPaused(false); toolbar.setQuality(quality.quality); toolbar.setToggles(state)
applyTheme(); showStatus()
