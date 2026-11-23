# Checking Runnering formally

Two kinds of checks, each on a model of the code written by hand. They show the method is
right; matching the model to the TypeScript is still a reading of the code, not a proof.

- `tla/` is a TLA+ model of how your data is saved across browser tabs and the dev server
  (`src/lib/provider.tsx`, `src/lib/merge.ts` and `stateHandler` in `garmin-plugin.ts`). TLC
  checks every order the events can happen in, within the bounds below. It found five ways to
  lose data in the code as of commit ba21f4b, and a sixth in the first version of the fixes;
  all six are now fixed.
- `lean/` holds Lean 4 proofs of the maths behind the race strategy and race review pages.

The app's own tests are in `../tests` (`npm test`; the ones in `tests/local` use your data and
skip where it isn't there). GitHub runs the type-check, the tests, a build and the Lean proofs on
every push and pull request (`.github/workflows/check.yml`).

## Tools

Installed outside the repo on 2026-11-23:

- Java: Eclipse Temurin 21 JRE in `D:\tools\jdk-21.0.13.1+2-jre`
- TLC 2.19: `D:\tools\tla2tools.jar`
- Lean 4.36.0 through elan, in `%USERPROFILE%\.elan` (core Lean only, no Mathlib)

Run from this folder (Git Bash):

```bash
bash tla/run-all.sh
```

```bash
cd lean && ~/.elan/bin/lean.exe Runnering.lean
```

`run-all.sh` runs every TLC check (about 35 minutes) and prints one line each, with the
trace of any violation as one line per step (`trace.cjs`). TLC's state files can grow to many
gigabytes, so they go to `D:\tools\tlc-states` and are deleted after each check.

## TLA+: saving across tabs

**The model** (`tla/SharedState.tla`, set up in `tla/MC.tla`). Two browsers with their own
localStorage: one synced, the other never used, used without the dev server (with a race
strategy of its own), holding the starting sample marked as up to date, or synced. Tabs open,
reload or hot reload at any time; you edit, or choose "Undo my changes"; the save effect and its
0.4 s debounce, the save queue, GET and PUT with network delay, and the server's version check
and guard. Your data is a set of items: list entries (races, your own runs) and keyed records
(race strategies, race reviews, check-ins), which the code merges differently. Switches:
`FIXES` (the fixes below), `OLD_CODE` (before the 15 Nov fix), `GUARD` (the server's guard) and
`RELOAD_MID_RENDER` (a reload landing between a change and its effect).

**Two properties:**

- `NoServerLoss`: nothing saved on the server disappears unless you chose "Undo my changes".
- `NoEditVanishes`: nothing you made disappears from everywhere (server, any tab, any
  localStorage, any save on its way) unless you chose "Undo my changes".

**Results**

| Config | Code | Result |
|---|---|---|
| `old.cfg` | before the 15 Nov fix | `NoServerLoss` fails: the 15 Nov data loss, found from a clean start |
| `nov15.cfg` | ba21f4b, same setup | the 15 Nov path is closed, but `NoServerLoss` fails another way (finding 3) |
| `current-server.cfg` | ba21f4b | `NoServerLoss` fails (finding 2) |
| `current.cfg` | ba21f4b | `NoEditVanishes` fails (finding 1) |
| `fixed-never.cfg`, `fixed-stale.cfg`, `fixed-offline.cfg` | with the fixes | see below |

The fixed design is too large to check exhaustively (a run passed 123 million distinct states
without finishing), so each `fixed-*` config gets six minutes of breadth-first search, which
covers every behaviour up to the depth it reaches, and three minutes of random behaviours up to
100 steps. All ba21f4b violations above were found within 27 steps.

The first run on the fixed design found one more way to lose an edit, in the fixes themselves
(fix 6 below), at 29 steps. After fixing it, on 23 Nov 2026, neither property failed:

| Config | Second browser starts | Every behaviour up to | Random behaviours (up to 100 steps) |
|---|---|---|---|
| `fixed-never.cfg` | never used | 30 steps, 54.8 million distinct states | 69.7 million states |
| `fixed-stale.cfg` | with the starting sample marked as up to date | 31 steps, 39.0 million distinct states | 165 million states |
| `fixed-offline.cfg` | with a race strategy saved without the dev server | 27 steps, 52.3 million distinct states | 191 million states |

Each also covers the second browser starting synced. This is strong evidence, not a proof:
behaviours longer than these, or outside the bounds below, aren't all checked.

**What TLC found in ba21f4b, and the fixes**

1. *Edits made while a page is loading were thrown away.* Until the server's copy arrived, the
   save effect didn't mark the browser as having unsaved changes, so the page took the server's
   copy over your edit. The same happened to anything changed while the dev server was down.
   *Fix:* any change of yours marks the browser as unsaved, even before the server answers
   (not the first render); on load, unsaved changes are combined with the server's copy and saved.
2. *A browser joining for the first time could wipe your race strategies.* `mergeSaved`
   combined lists, but `{...shared, ...local}` let the joining browser's `strategies`,
   `raceReviews` and `checkIns` replace the server's whole. *Fix:* they are combined key by key.
3. *Coming back to a tab could roll it back to an older copy, and then lose newer data.* The
   check on returning took any copy whose version differed, even an older one that arrived late,
   and a save reply that landed afterwards marked that older copy as saved, so the next save
   replaced newer data. *Fix:* only a newer copy is taken, and not while a save of this
   browser's is waiting or on its way; a save reply that arrives after the tab took another copy
   is ignored.
4. *A save reply marked the browser as fully saved while another change was waiting*, so a
   reload in the 0.4 s before that change was saved threw it away. *Fix:* it stays marked as
   unsaved while a later change waits.
5. *When two browsers saved at once, the second one's change was dropped without a word.*
   *Fix:* a three-way merge (`rebase` in `src/lib/merge.ts`): what this browser added, edited or
   removed since its last copy is applied to the newer copy, which is then saved. Where both
   changed the same entry, this browser's change wins; the training plan counts as one setting.
6. *Found in the first version of these fixes:* "Undo my changes" pressed while a save was on its
   way lost its Undo flag when that save conflicted, so the empty save that followed was refused
   by the server's guard, and taking the server's copy then dropped any edit made since. *Fix:*
   a conflict keeps a pending Undo, and when the guard refuses a save, changes made since it was
   sent are applied to the server's copy instead of being dropped.

Findings 4 and 5 first showed up in runs with the earlier fixes switched on; both come from
code that was unchanged in ba21f4b. Merges also leave fields that neither copy has missing,
so a merge doesn't change the saved copy for nothing.

**Checked in the app** (23 Nov 2026, then put back exactly as it was): with a tab open, another
"browser" saved a change through the API and the tab then saved a different one. The tab's save
got 409, was rebased and saved, and the server kept both. Then an unsaved change in
localStorage, marked against an older version, was combined with a newer server copy on reload.

**Bounds and limits.** Items `u1`, `r0`, `r1`; up to 3 saved versions in the `fixed-*`
configs (4 in the others), 2 opens per tab, 2 queued saves per tab, one tab in each browser.
React effects run before the next event in the same tab (except with `RELOAD_MID_RENDER`, which
the 15 Nov loss needs). Deleting single items, Garmin data and the sample's dates aren't
modelled. A deletion made in a browser with unsaved changes can come back when it loads (it is
combined without a common copy to compare against), which loses no data.

## Lean: the maths

`lean/Runnering.lean` proves, for every input:

1. **Splits add up** (`splits_add_up`): the time for each block adds up to the finish time,
   whatever the pacing.
2. **Block boundaries** (`race_blocks`, `short_race`): for a race of at least 1 km, blocks run
   from 0 to the finish, every one exactly 5 km except the last, which is 1 to 6 km, so the
   table never ends on a stub. A shorter race is one block.
3. **Walk breaks** (`breaks_cover`, `breaks_apart`): joining Garmin's walk and stand pieces loses
   no part of any piece, and the breaks never overlap or come within 45 s of each other.
4. **Gels** (`plan_spaced`): every plan the search can return for n gels has n gels, in race
   order, at least the minimum gap apart, ending at the station it was built for, whatever the
   cost of each station.

Distances are in metres and times in seconds, as whole numbers; the app uses decimals.
`#print axioms` shows only Lean's standard axioms (`propext`, `Quot.sound`,
`Classical.choice`), so nothing is assumed. The block boundaries match the app's `blocks()` for
a 5K, 10K, 10.5K, half and full marathon.

Not proved: that the gel plan is the closest to the due times (only that it is valid), that
paces add up exactly to the target (the app uses decimals and its test checks within 1 s), and
the hill adjustment.
