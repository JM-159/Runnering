// An optional check-in after a run: soreness, tiredness and any pain. The plan's checks use it
// to spot fatigue, pain and slow recovery after a race; nothing here is ever required.

import { useState } from 'react'
import { useStore } from '../lib/store'
import { PAIN_PLACES, PAIN_WORDS, SORENESS_WORDS, TIREDNESS_WORDS, type CheckIn, type Run } from '../lib/types'

export function CheckInForm({ run }: { run: Run }) {
  const { checkIns, update } = useStore()
  const saved = checkIns?.[run.id]
  const [open, setOpen] = useState(false)
  const id = `checkin-${run.id}`

  function save(patch: Partial<CheckIn>) {
    const base: CheckIn = saved ?? { date: run.start.slice(0, 10) }
    const next = { ...base, ...patch }
    if (!next.pain) delete next.where
    update({ checkIns: { ...(checkIns ?? {}), [run.id]: next } })
  }
  function clear() {
    const rest = { ...(checkIns ?? {}) }
    delete rest[run.id]
    update({ checkIns: rest })
    setOpen(false)
  }

  if (!open) {
    return (
      <div className="checkin">
        {saved ? (
          <p className="soft">
            You logged: {summary(saved)}.{' '}
            <button type="button" className="link" onClick={() => setOpen(true)}>Change</button>
          </p>
        ) : (
          <button type="button" className="link" onClick={() => setOpen(true)} aria-expanded={false} aria-controls={id}>
            How do you feel? (optional)
          </button>
        )}
      </div>
    )
  }

  const row = <T extends number>(label: string, words: readonly string[], value: T | undefined, key: 'soreness' | 'tiredness' | 'pain') => (
    <div className="checkin-row">
      <span id={`${id}-${key}`}>{label}</span>
      <div className="seg small" role="group" aria-labelledby={`${id}-${key}`}>
        {words.map((w, n) => (
          <button type="button" key={w} aria-pressed={value === n} onClick={() => save({ [key]: n } as Partial<CheckIn>)}>{w}</button>
        ))}
      </div>
    </div>
  )

  return (
    <div className="checkin open" id={id}>
      <p className="soft">How do you feel after this run? Log it only if you want to: the plan uses it to spot fatigue, pain and slow recovery.</p>
      {row('Soreness', SORENESS_WORDS, saved?.soreness, 'soreness')}
      {row('Tiredness', TIREDNESS_WORDS, saved?.tiredness, 'tiredness')}
      {row('Pain', PAIN_WORDS, saved?.pain, 'pain')}
      {saved?.pain ? (
        <label className="checkin-row">
          <span>Where</span>
          <select className="select" value={saved.where ?? ''} onChange={e => save({ where: e.target.value || undefined })}>
            <option value="">Pick a place</option>
            {PAIN_PLACES.map(p => <option key={p} value={p.toLowerCase()}>{p}</option>)}
          </select>
        </label>
      ) : null}
      <div className="row wrap">
        <button type="button" className="btn small" onClick={() => setOpen(false)}>Done</button>
        {saved && <button type="button" className="btn small" onClick={clear}>Clear</button>}
      </div>
    </div>
  )
}

/** "mild soreness, tired, a niggle in the calf": only what was answered. */
export function summary(c: CheckIn): string {
  const parts: string[] = []
  if (c.soreness != null) parts.push(c.soreness ? `${SORENESS_WORDS[c.soreness].toLowerCase()}${c.soreness === 1 ? ' soreness' : ''}` : 'no soreness')
  if (c.tiredness != null) parts.push(TIREDNESS_WORDS[c.tiredness].toLowerCase())
  if (c.pain != null) parts.push(c.pain ? `${c.pain === 1 ? 'a niggle' : 'pain'}${c.where ? ` in the ${c.where}` : ''}` : 'no pain')
  return parts.join(', ') || 'nothing yet'
}
