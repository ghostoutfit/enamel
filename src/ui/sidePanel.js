// sidePanel.js — the left column: a legend (crystal sites and solution ions, drawn with the same
// sprites as the canvas) with live counts, and the hidden dev panel (type "dev").
//
//   const sp = buildSidePanel(el)
//   sp.updateCounts({ ions, sites }) · sp.setDark(bool) · sp.toggleDev()
import { h } from './dom.js'
import { SPECIES, SPECIES_ORDER, SITE_KINDS } from '../enamel/species.js'
import { legendIcon } from '../enamel/drawEnamel.js'
import { knobs } from '../enamel/knobs.js'

const SITE_ORDER = ['OH', 'CaII', 'PO4', 'CaI']
const fmtKnob = v => (Math.abs(v) < 0.1 && v !== 0 ? v.toFixed(4) : v.toFixed(2))

export function buildSidePanel(panel) {
  const icons = [], nums = {}
  const row = (id, isSite, label, name, key) => {
    const icon = h('canvas', { style: { display: 'block' } })
    icons.push({ icon, id, isSite })
    nums[key] = h('span', { className: 'legend-num' }, '—')
    return h('div', { className: 'legend-row' },
      h('div', { className: 'legend-icon' }, icon),
      h('span', { className: 'legend-text' }, h('b', {}, label), ' ', h('span', { className: 'dim' }, name)),
      nums[key])
  }
  const knob = (key, label, min, max, step, note) => {
    const val = h('span', { className: 'dev-val' }, fmtKnob(knobs[key]))
    return [
      h('div', { className: 'dev-label' }, label, ': ', val),
      h('input', { type: 'range', min, max, step, value: knobs[key], className: 'dev-range',
        oninput: e => { knobs[key] = +e.target.value; val.textContent = fmtKnob(knobs[key]) } }),
      h('div', { className: 'dev-note' }, note)]
  }
  const dev = h('div', { className: 'dev-box', hidden: true },
    h('div', { className: 'dev-title' }, '── Dev (type "dev" to hide) ──'),
    knob('capture', 'Capture distance (px)', 0, 15, 0.5, 'How close an ion must come to an open site of its kind to attach. Bigger → faster growth.'),
    knob('stick', 'Stick chance', 0, 1, 0.01, 'Chance an ion attaches, rolled once each time it arrives at an open site. Scales the growth rate; 0 turns growth off.'),
    knob('settle', 'Settle time (steps)', 0, 60, 1, 'How long an attaching ion takes to glide into its site, slowing as it arrives. Drawing only. 60 steps = 1 s.'),
    knob('hop', 'Surface hop (px)', 0, 28, 1, 'An ion touching the crystal can slide this far to an open site of its kind. Reaches pockets that other sites have sealed off.'),
    h('label', { className: 'dev-label', style: { display: 'block', cursor: 'pointer' } },
      h('input', { type: 'checkbox', checked: knobs.water, onchange: e => { knobs.water = e.target.checked } }), ' Water molecules (prototype)'),
    knob('waterDensity', 'Water density', 0.05, 0.6, 0.01, 'Fraction of the free solution area covered by water molecules.'),
    knob('hydration', 'Hydration pull', 0, 4, 0.1, 'Pull between a water molecule and an ion, × |charge|. 0 → water only jostles.'),
    knob('protBoost', 'Protonated detach ×', 1, 100, 1, 'How much more often a surface site with an H⁺ on it lets go (HPO₄²⁻ / H₂O hold calcium weakly).'),
    knob('protonate', 'Solution acid / contact', 0, 1, 0.01, 'Chance per step of contact that an H⁺ turns a free OH⁻ into water or a free PO₄³⁻ into HPO₄²⁻.'),
    knob('acid', 'Surface acid / touch', 0, 1, 0.01, 'Chance an H⁺ that touches a surface OH⁻ / PO₄³⁻ reacts with it (rolled once per visit).'),
    knob('bondHold', 'Bond hold', 0, 0.5, 0.01, 'Each filled bond multiplies a surface site\'s chance of letting go by this. Lower → only corners and kinks leave; higher → faces erode too.'),
    knob('coupling', 'Ion–ion attraction', 0, 6, 0.1, 'How hard opposite charges pull between free ions (and like charges push). High → ions pair up and clump.'),
    knob('wall', 'Ion–crystal attraction', 0, 6, 0.1, 'Pull between an ion and the charged crystal sites at the surface (separate from ion–ion).'))

  panel.append(
    h('div', {}, h('div', { className: 'panel-head' }, 'Crystal (hydroxyapatite)'),
      SITE_ORDER.map(k => row(k, true, SITE_KINDS[k].label, SITE_KINDS[k].name, 'site:' + k))),
    h('div', {}, h('div', { className: 'panel-head' }, 'Solution'),
      SPECIES_ORDER.map(sp => row(sp, false, SPECIES[sp].label, SPECIES[sp].name, 'ion:' + sp)),
      row('HPO4', false, 'HPO₄²⁻', 'Hydrogen phosphate (can\'t build)', 'ion:HPO4'),
      row('W', false, SPECIES.W.label, 'Water', 'ion:W'),
      h('div', { className: 'panel-note' }, 'Ions travel in straight lines until they collide or a charge pulls / pushes them. An ion that reaches an empty crystal site of its kind, next to a filled one, can attach and grow the crystal. Surface ions also let go on their own, more easily the fewer bonds hold them. H⁺ that lands on a surface PO₄³⁻ or OH⁻ (yellow dot) turns it into HPO₄²⁻ or water, which holds its calcium weakly and soon falls away. In the solution, H⁺ turns OH⁻ into water and PO₄³⁻ into HPO₄²⁻, which cannot build until it lets the H⁺ go, so acid also starves growth. Both directions run all the time; the ion amounts set which one wins. Ions enter and leave at the right edge to hold the solution at the slider concentration, replacing ions that join the crystal. Water is everywhere but drawn only with Show water: it is what pulls ions off the crystal and shields charges.')),
    dev)

  return {
    updateCounts({ ions, sites }) {
      for (const k of SITE_ORDER) nums['site:' + k].textContent = sites[k][0]
      for (const sp of SPECIES_ORDER) nums['ion:' + sp].textContent = ions[sp]
      nums['ion:HPO4'].textContent = ions.HPO4
      nums['ion:W'].textContent = knobs.water || knobs.showWater ? ions.W : 'hidden'
    },
    setDark(d) { for (const { icon, id, isSite } of icons) legendIcon(icon, id, isSite, d) },
    toggleDev() { dev.hidden = !dev.hidden },
  }
}
