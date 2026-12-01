// Combining two copies of what you saved, for when browsers meet: a browser joining the shared
// copy for the first time, a browser with unsaved changes loading the shared copy, and two
// browsers saving at once. The model in verify/tla/SharedState.tla checks how these are used.

import { defaultProfile } from './sample'
import type { Saved } from './store'

const byId = <T extends { id: string }>(a: T[], b: T[]) => [...new Map([...a, ...b].map(x => [x.id, x])).values()]
const keyed = <V>(a?: Record<string, V>, b?: Record<string, V>): Record<string, V> | undefined =>
  (a || b ? { ...(a ?? {}), ...(b ?? {}) } : undefined)

/**
 * Two copies with nothing in common to compare against: nothing either has is lost.
 * Races, your own runs, runs you planned yourself, race strategies, race reviews, ratings and
 * check-ins are combined (this browser's version of an entry wins); the newer training plan
 * comes with its sessions and settings; this browser's profile wins once it has been filled in.
 * Something deleted in one copy comes back from the other.
 */
export function mergeSaved(local: Saved, shared: Saved): Saved {
  const planFrom = !local.plan ? shared : !shared.plan ? local : local.plan.builtAt > shared.plan.builtAt ? local : shared
  const ownProfile = local.profileSource === 'garmin' || local.profile.name !== defaultProfile.name
  return {
    ...shared,
    ...local,
    profile: ownProfile ? local.profile : shared.profile,
    profileSource: ownProfile ? local.profileSource : shared.profileSource,
    races: byId(shared.races, local.races),
    userRuns: byId(shared.userRuns, local.userRuns),
    hiddenRunIds: [...new Set([...shared.hiddenRunIds, ...local.hiddenRunIds])],
    hiddenRaceIds: [...new Set([...shared.hiddenRaceIds, ...local.hiddenRaceIds])],
    planned: [
      ...byId(shared.planned.filter(p => !p.planId), local.planned.filter(p => !p.planId)),
      ...planFrom.planned.filter(p => p.planId),
    ],
    plan: planFrom.plan,
    planSettings: planFrom.planSettings,
    readinessDismissed: planFrom.readinessDismissed,
    singleRunDismissed: planFrom.singleRunDismissed,
    sessionRating: keyed(shared.sessionRating, local.sessionRating),
    checkDismissed: shared.checkDismissed || local.checkDismissed
      ? [...new Set([...(shared.checkDismissed ?? []), ...(local.checkDismissed ?? [])])].slice(-40)
      : undefined,
    // Combined key by key: a joining browser's own strategies used to replace the shared ones.
    strategies: keyed(shared.strategies, local.strategies),
    raceReviews: keyed(shared.raceReviews, local.raceReviews),
    runNotes: keyed(shared.runNotes, local.runNotes),
    checkIns: keyed(shared.checkIns, local.checkIns),
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Entries by id: what `mine` added, changed or removed since `base`, applied to `theirs`. */
function rebaseList<T extends { id: string }>(base: T[], mine: T[], theirs: T[]): T[] {
  const was = new Map(base.map(x => [x.id, x]))
  const now = new Map(mine.map(x => [x.id, x]))
  const out = new Map(theirs.map(x => [x.id, x]))
  for (const [id, x] of now) if (!was.has(id) || !same(was.get(id), x)) out.set(id, x)
  for (const id of was.keys()) if (!now.has(id)) out.delete(id)
  return [...out.values()]
}

function rebaseSet(base: string[] = [], mine: string[] = [], theirs: string[] = []): string[] {
  const out = new Set(theirs)
  for (const x of mine) if (!base.includes(x)) out.add(x)
  for (const x of base) if (!mine.includes(x)) out.delete(x)
  return [...out]
}

function rebaseRecord<V>(base: Record<string, V> = {}, mine: Record<string, V> = {}, theirs: Record<string, V> = {}): Record<string, V> {
  const out = { ...theirs }
  for (const [k, v] of Object.entries(mine)) if (!(k in base) || !same(base[k], v)) out[k] = v
  for (const k of Object.keys(base)) if (!(k in mine)) delete out[k]
  return out
}

/** The training plan, its settings and its sessions move together. */
const planGroup = (s: Saved) => ({
  plan: s.plan, planSettings: s.planSettings, readinessDismissed: s.readinessDismissed,
  singleRunDismissed: s.singleRunDismissed, sessions: s.planned.filter(p => p.planId),
})

/**
 * A three-way merge: what this browser changed since the copy it started from (`base`) is
 * applied to a newer copy another browser saved (`theirs`). Entries are merged by id or key, so
 * both browsers' additions, edits and deletions are kept; where both changed the same entry, or
 * the same setting, this browser's change wins. The training plan counts as one setting.
 */
export function rebase(base: Saved, mine: Saved, theirs: Saved): Saved {
  const out: Saved = { ...theirs }
  const fields = new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)]) as Set<keyof Saved>
  for (const k of fields) {
    if (!same(base[k], mine[k])) (out as unknown as Record<string, unknown>)[k] = mine[k]
  }
  out.races = rebaseList(base.races, mine.races, theirs.races)
  out.userRuns = rebaseList(base.userRuns, mine.userRuns, theirs.userRuns)
  out.hiddenRunIds = rebaseSet(base.hiddenRunIds, mine.hiddenRunIds, theirs.hiddenRunIds)
  out.hiddenRaceIds = rebaseSet(base.hiddenRaceIds, mine.hiddenRaceIds, theirs.hiddenRaceIds)
  // Fields that neither copy has stay missing, so a merge doesn't change the saved copy for nothing.
  const any = (k: keyof Saved) => base[k] !== undefined || mine[k] !== undefined || theirs[k] !== undefined
  if (any('checkDismissed')) out.checkDismissed = rebaseSet(base.checkDismissed, mine.checkDismissed, theirs.checkDismissed).slice(-40)
  if (any('sessionRating')) out.sessionRating = rebaseRecord(base.sessionRating, mine.sessionRating, theirs.sessionRating)
  if (any('checkIns')) out.checkIns = rebaseRecord(base.checkIns, mine.checkIns, theirs.checkIns)
  if (any('strategies')) out.strategies = rebaseRecord(base.strategies, mine.strategies, theirs.strategies)
  if (any('raceReviews')) out.raceReviews = rebaseRecord(base.raceReviews, mine.raceReviews, theirs.raceReviews)
  if (any('runNotes')) out.runNotes = rebaseRecord(base.runNotes, mine.runNotes, theirs.runNotes)
  const group = same(planGroup(base), planGroup(mine)) ? theirs : mine
  Object.assign(out, {
    plan: group.plan, planSettings: group.planSettings,
    readinessDismissed: group.readinessDismissed, singleRunDismissed: group.singleRunDismissed,
  })
  out.planned = [
    ...rebaseList(base.planned.filter(p => !p.planId), mine.planned.filter(p => !p.planId), theirs.planned.filter(p => !p.planId)),
    ...group.planned.filter(p => p.planId),
  ]
  return out
}
