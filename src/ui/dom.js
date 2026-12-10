// dom.js — a tiny element builder for the UI files (no framework).
//   h('div', { className: 'x', style: { gap: '4px' }, onclick: fn }, child, 'text', …)
// Props starting with "on" become listeners; `style` is merged into el.style; anything else is set
// as a property (className, title, type, value, …). Children may be nodes, strings or arrays.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null) continue
    if (k === 'style') Object.assign(el.style, v)
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k in el) el[k] = v
    else el.setAttribute(k, v)
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)))
  return el
}
