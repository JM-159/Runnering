// Turns a TLC error trace (its text output) into one line per step: the action and what
// changed, with items shown as sets. Usage: node trace.cjs tlc-output.txt
const text = require('fs').readFileSync(process.argv[2], 'utf8').split(String.fromCharCode(13)).join('')

// A small reader for TLC's value syntax: records, functions, sequences, sets, strings, numbers.
function parse(src) {
  let i = 0
  const ws = () => { while (/\s/.test(src[i])) i++ }
  const eat = s => { ws(); if (!src.startsWith(s, i)) throw new Error(`expected ${s} at ${src.slice(i, i + 40)}`); i += s.length }
  function value() {
    ws()
    if (src.startsWith('<<', i)) { i += 2; const xs = []; ws(); if (src.startsWith('>>', i)) { i += 2; return xs } for (;;) { xs.push(value()); ws(); if (src[i] === ',') { i++; continue } eat('>>'); return xs } }
    if (src[i] === '{') { i++; const xs = []; ws(); if (src[i] === '}') { i++; return { set: xs } } for (;;) { xs.push(value()); ws(); if (src[i] === ',') { i++; continue } eat('}'); return { set: xs } } }
    if (src[i] === '[') { i++; const o = {}; for (;;) { ws(); const k = src.slice(i).match(/^[A-Za-z0-9_]+/)[0]; i += k.length; eat('|->'); o[k] = value(); ws(); if (src[i] === ',') { i++; continue } eat(']'); return o } }
    if (src[i] === '(') { // function: (k :> v @@ k :> v)
      i++; const o = {}
      for (;;) { const k = value(); eat(':>'); o[typeof k === 'string' ? k : JSON.stringify(k)] = value(); ws(); if (src.startsWith('@@', i)) { i += 2; continue } eat(')'); return o }
    }
    if (src[i] === '"') { const j = src.indexOf('"', i + 1); const s = src.slice(i + 1, j); i = j + 1; return s }
    const m = src.slice(i).match(/^(TRUE|FALSE|-?\d+)/)
    if (m) { i += m[0].length; return m[0] === 'TRUE' ? true : m[0] === 'FALSE' ? false : Number(m[0]) }
    throw new Error(`can't read ${src.slice(i, i + 40)}`)
  }
  return value()
}

const items = d => [...d.u.set, ...d.r.set].sort().join(',') || '∅'
const blocks = text.split(/\n(?=State \d+:)/).filter(b => /^State \d+:/.test(b))
let prev = null
const violated = text.match(/Invariant (\w+) is violated/)
if (violated) console.log(`Invariant ${violated[1]} is violated:`)
for (const b of blocks) {
  const head = b.split('\n')[0]
  const act = (head.match(/<(\w+)/) || [, 'Initial state'])[1]
  const vars = {}
  for (const part of b.split(/\n\/\\ /).slice(1)) {
    const k = part.slice(0, part.indexOf(' ='))
    vars[k] = parse(part.slice(part.indexOf('=') + 1).split(/\n\n/)[0])
  }
  const view = {}
  view.server = `v${vars.srv.ver}{${items(vars.srv.data)}}`
  view.committed = `{${vars.committed.set.sort().join(',')}}`
  for (const [bn, l] of Object.entries(vars.local)) view[bn] = `${l.has ? `{${items(l.copy)}}` : 'empty'} note v${l.at}${l.dirty ? ' dirty' : ''}`
  for (const [tn, t] of Object.entries(vars.tab)) {
    view[tn] = t.ph === 'closed' ? 'closed' : `${t.ph} at v${t.at} shows {${items(t.saved)}}${t.q.length ? ` queue [${t.q.map(x => `{${items(x.s)}}${x.ok ? '' : ' dropped'}`).join(' ')}]` : ''}${t.busy ? ' saving' : ''}${t.resp.has ? ` reply ${t.resp.ok ? 'ok' : '409'} v${t.resp.ver}` : ''}${t.fx !== 'none' ? ` effect:${t.fx}` : ''}${t.timer ? ' timer' : ''}`
  }
  view.inFlight = vars.net.set.map(m => `${m.tab}: PUT {${items(m.s)}} base v${m.base}`).join('; ') || '–'
  const changed = Object.entries(view).filter(([k, v]) => !prev || prev[k] !== v).map(([k, v]) => `${k}: ${v}`)
  console.log(`${head.match(/State (\d+)/)[1]}. ${act.padEnd(10)} ${changed.join(' | ')}`)
  prev = view
}
