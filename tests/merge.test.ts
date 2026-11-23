// Combining two copies of what you saved (src/lib/merge.ts): a browser joining for the first
// time, and the three-way merge when two browsers save at once.

import { describe, expect, test } from 'vitest'
import { mergeSaved, rebase } from '../src/lib/merge'
import type { Saved } from '../src/lib/store'
import type { Race, RaceStrategy } from '../src/lib/types'

const race = (id: string, name = id) => ({ id, name, date: '2027-01-01', distanceKm: 10, priority: 'B', status: 'upcoming' }) as Race
const strategy = (scheme: RaceStrategy['scheme']): RaceStrategy => ({ scheme, stations: [], gelCarbs: 25 })
const base: Saved = {
  anchor: '2026-11-23', profile: { name: 'Me' } as Saved['profile'], races: [race('a'), race('b')], planned: [], userRuns: [],
  hiddenRunIds: [], hiddenRaceIds: [], strategies: { a: strategy('even') }, checkIns: {},
  plan: { builtAt: '1' } as Saved['plan'], planSettings: { weeks: 8 } as Saved['planSettings'],
}
const ids = (s: Saved) => s.races.map(r => r.id).sort()
const keys = (o?: object) => Object.keys(o ?? {}).sort()

describe('joining for the first time', () => {
  const joining = { ...base, races: [race('x')], strategies: { x: strategy('steady') }, plan: undefined, planSettings: undefined }
  const m = mergeSaved(joining, base)
  test("a joining browser's own race strategies don't replace the shared ones", () => {
    expect(keys(m.strategies)).toEqual(['a', 'x'])
  })
  test('races are combined, and the plan comes from the copy that has one', () => {
    expect(ids(m)).toEqual(['a', 'b', 'x'])
    expect(m.plan?.builtAt).toBe('1')
  })
})

describe('two browsers saving at once', () => {
  test("both browsers' additions are kept, and this browser's deletion too", () => {
    const mine = { ...base, races: [race('a'), race('c')], strategies: { ...base.strategies, c: strategy('negative') } }
    const theirs = { ...base, races: [...base.races, race('d')], checkIns: { r1: { feel: 3 } as never } }
    const r = rebase(base, mine, theirs)
    expect(ids(r)).toEqual(['a', 'c', 'd'])
    expect(keys(r.strategies)).toEqual(['a', 'c'])
    expect(keys(r.checkIns)).toEqual(['r1'])
  })
  test("when both edit the same entry, this browser's edit wins; a plan changed only elsewhere is kept", () => {
    const mine = { ...base, races: [race('a', 'mine'), race('b')] }
    const theirs = { ...base, races: [race('a', 'theirs'), race('b')], plan: { builtAt: '2' } as Saved['plan'], planSettings: { weeks: 12 } as Saved['planSettings'] }
    const r = rebase(base, mine, theirs)
    expect(r.races.find(x => x.id === 'a')!.name).toBe('mine')
    expect(r.plan?.builtAt).toBe('2')
    expect(r.planSettings?.weeks).toBe(12)
  })
  test('a deletion made elsewhere stays deleted', () => {
    expect(ids(rebase(base, base, { ...base, races: [race('a')] }))).toEqual(['a'])
  })
  test('"Undo my changes" applied to a newer copy keeps only what came after', () => {
    const sample = { ...base, races: [], strategies: {}, plan: undefined, planSettings: undefined }
    const theirs = { ...base, races: [...base.races, race('d')] }
    const r = rebase(base, sample, theirs)
    expect(ids(r)).toEqual(['d'])
    expect(r.plan).toBeUndefined()
    expect(keys(r.strategies)).toEqual([])
  })
  test("fields neither copy has stay missing, so a merge doesn't change the saved copy for nothing", () => {
    const bare = { ...base, strategies: undefined, checkIns: undefined }
    for (const r of [mergeSaved(bare, bare), rebase(bare, bare, bare)]) {
      expect(r.sessionRating).toBeUndefined()
      expect(r.checkIns).toBeUndefined()
      expect(r.checkDismissed).toBeUndefined()
    }
  })
})
