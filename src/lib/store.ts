// The app's shared state, as seen by pages. The provider that fills it in
// lives in provider.tsx; keeping the context here, with no other imports,
// means editing data code never swaps the context out from under the pages.

import { createContext, useContext, useEffect, useState } from 'react'
import type { CheckIn, DayHealth, GarminData, PlanSettings, PlanSummary, PlannedRun, Profile, Race, RaceLog, RaceStrategy, Run, RunNote } from './types'

/** The user's own edits: saved on the dev server for every browser on this PC, and in this browser's localStorage. */
export interface Saved {
  anchor: string
  profile: Profile
  /** Races added or edited in Runnering. A Garmin race edited here is stored with its Garmin id. */
  races: Race[]
  planned: PlannedRun[]
  userRuns: Run[]
  hiddenRunIds: string[]
  hiddenRaceIds: string[]
  /** Set once the profile has been filled in from Garmin. */
  profileSource?: 'garmin'
  /** Days shown in the dashboard's heart-rate and sleep charts. */
  healthDays?: HealthRange
  /** The choices made when the training plan was last set up. */
  planSettings?: PlanSettings
  /** The training plan on the calendar, if there is one. */
  plan?: PlanSummary
  /** The day the runner chose to keep a hard session despite poor sleep or a high resting heart rate. */
  readinessDismissed?: string
  /** A planned run the runner chose to keep although it is now over the single-run limit. */
  singleRunDismissed?: string
  /** How hard each finished plan session was as a whole, 0 to 10 (Foster et al. 2001), by run id. */
  sessionRating?: Record<string, number>
  /** Advice from the session and easy-pace checks the runner chose to set aside, by key. */
  checkDismissed?: string[]
  /** How the runner felt after a run, when they chose to log it, by run id. */
  checkIns?: Record<string, CheckIn>
  /** Race-day strategies: course, pacing and gels, by race id. */
  strategies?: Record<string, RaceStrategy>
  /** For finished races: the course and the gels you took, by race id. */
  raceReviews?: Record<string, RaceLog>
  /** Answers to the questions run analyses asked, by run id. */
  runNotes?: Record<string, RunNote>
}

export type HealthRange = 30 | 90 | 365

export interface SyncState {
  busy: boolean
  message: string | null
  error: boolean
}

export interface Store extends Saved {
  today: Date
  /** 'loading' until the app knows whether Garmin data exists. */
  source: 'loading' | 'sample' | 'garmin'
  garmin: GarminData | null
  /** Garmin (or sample) runs plus the user's own, newest first. */
  runs: Run[]
  /** Garmin (or sample) daily heart rate and sleep, oldest first. */
  health: DayHealth[]
  sync: SyncState
  runSync: (full?: boolean) => Promise<void>
  update: (patch: Partial<Saved>) => void
  addRun: (run: Run) => void
  removeRun: (id: string) => void
  saveRace: (race: Race) => void
  removeRace: (id: string) => void
  reset: () => void
}

export const StoreContext = createContext<Store | null>(null)

export function useStore(): Store {
  const s = useContext(StoreContext)
  if (!s) throw new Error('useStore must be used inside StoreProvider')
  return s
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

// ---- tiny hash router ----------------------------------------------------

export function useRoute(): string[] {
  const read = () => window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  const [parts, setParts] = useState(read)
  useEffect(() => {
    let page = read()[0]
    const on = () => {
      const next = read()
      if (next[0] !== page) window.scrollTo(0, 0) // new page, not a selection within one
      page = next[0]
      setParts(next)
    }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return parts
}
