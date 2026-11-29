# Runnering

A personal running dashboard fed by Garmin Connect. It turns my own runs, heart rate and sleep into
a training plan, a race-day strategy and a review after each race.

I built it to train for my first marathon (Sydney, 2027), using rules taken from running studies
rather than guesswork.

**Stack:** TypeScript · React · Vite · Python (Garmin sync) · Supabase (Postgres) · Vitest ·
GitHub Actions · TLA+ and Lean 4 (formal checks)

## What it does

| Page | What you get |
|---|---|
| **Dashboard** | This week's plan, readiness, and the next race and its strategy at a glance |
| **Run history** | Every synced run, with personal bests |
| **Analytics** | Daily heart rate, sleep and overnight HRV trends, plus distance per heartbeat (an efficiency measure) |
| **Races** | A year-long plan to a goal race, with tune-up races along the way. A **race strategy** gives the pace for each 5 km, when to take gels, and walk breaks at water stations, all fitted to the course elevation from a GPX file. A **race review** compares per-km splits with the strategy afterwards |
| **Profile** | Heart-rate zones, VDOT and the training method in use |

### Training plan built on evidence

- Training methods are JSON files in `methods/`, each written from a published study. Every rule
  says which page of the paper it comes from. Rules are paraphrased; the papers themselves stay
  off GitHub.
- The plan engine applies a method to the runner's own data (VDOT paces, heart-rate reserve zones,
  recent runs) and keeps safety limits that no method can override, such as capped long runs.
- Each session is checked against the heart rate actually recorded and how the run felt, then
  rated 0–10.

## How the data flows

```
Garmin Connect ──► scripts/garmin_sync.py ──► data/garmin.json (stays on my PC)
                         │
                         └──► Supabase tables: runs, races, profile, daily_health
                                         │
React app (Vite) ◄───────────────────────┘
```

- The sync is **read-only** on Garmin. It signs in with a saved token, so it never asks for or
  stores a password. A Windows scheduled task (`scripts/schedule-garmin-sync.ps1`) runs it twice a
  day.
- Secrets live only in `.env`, which is gitignored. Personal data (`data/`) never leaves the PC.
- A daily GitHub workflow pings Supabase with the publishable key (which can't read any table), so
  the free-plan project is not paused.

## Testing and verification

- **66 automated tests** (Vitest) cover the training plan, race strategy, race review, merging
  saved data, and heart-rate maths.
- **TLA+ model** of how data is saved across browser tabs and the dev server. The TLC model
  checker explored every order the events can happen in, and found **5 ways saving could lose
  data** (plus a 6th in the first version of the fix). All are fixed. See `verify/README.md`.
- **Lean 4 proofs** of the maths behind the race strategy and race review pages.
- GitHub Actions runs the type check, the tests, a production build and the Lean proofs on every
  push.

## Run it

```bash
npm install
npm run dev      # starts the app, with sample data until you sync
npm test         # unit tests
```

Garmin sync needs Python and a Garmin token from `garmin-mcp-auth`. Supabase is optional: add
`SUPABASE_URL` and `SUPABASE_SECRET_KEY` to `.env`. Without your own data, the app opens with a
made-up sample season so every page can be explored.

## About

Built by Jin Min Gan, an environmental science graduate who works with data, GIS and dashboards.
Developed with Claude Code as an AI pair programmer.
