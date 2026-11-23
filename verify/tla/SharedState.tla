---------------------------- MODULE SharedState ----------------------------
(***************************************************************************)
(* How Runnering saves your data across browser tabs and the dev server.   *)
(*                                                                         *)
(* Browser side: StoreProvider in src/lib/provider.tsx. Server side:       *)
(* stateHandler in garmin-plugin.ts. FIXES = TRUE is the code with the     *)
(* saving fixes of 23 Nov 2026; FIXES = FALSE is commit ba21f4b, before    *)
(* them; OLD_CODE = TRUE is the code before commit 78ca6bc (the 15 Nov     *)
(* 2026 data loss); GUARD = FALSE leaves out the server's guard.           *)
(*                                                                         *)
(* What is modelled                                                        *)
(*  - Your data is a set of items you made: "u" items are list entries     *)
(*    that a joining browser combines (races, your own runs), "r" items    *)
(*    are entries of a keyed record that a joining browser's copy replaces *)
(*    whole when it has one (race strategies, race reviews, check-ins).    *)
(*  - Each browser has one localStorage, shared by its tabs: the copy      *)
(*    (KEY) and the note saying which shared copy it matches (SYNC_KEY).   *)
(*  - Each tab: the copy it shows, the shared version it matches, its      *)
(*    save queue, the effect that runs after each change, the debounce     *)
(*    timer, and replies to its requests. A tab can reload (or hot reload) *)
(*    at any moment; requests it already sent still reach the server.      *)
(*  - The server keeps one copy with a version and answers GET and PUT in  *)
(*    one step each, as the handler reads, checks and writes with nothing  *)
(*    in between.                                                          *)
(*                                                                         *)
(* What is left out: Garmin data (read only), the sample's dates, and the  *)
(* contents of items. React effects are assumed to run before the next     *)
(* user event or network reply in the same tab.                            *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  Tabs, Browsers, BrowserOf, MainBrowser,
  UItems, RItems, ServerStart, LocalStarts,
  MaxVer, MaxEp, MaxQueue,
  OLD_CODE,   \* the code before commit 78ca6bc
  GUARD,      \* the server refuses a save that would leave none of your own data
  RELOAD_MID_RENDER, \* a reload or hot reload may land between a change and its effect
  FIXES       \* the saving fixes of 23 Nov 2026 (verify/README.md lists them)

VARIABLES
  srv,        \* the shared copy on the server: [ver, data]
  committed,  \* items saved on the server and not removed by "Undo my changes"
  local,      \* each browser's localStorage
  tab,        \* each tab's state
  net,        \* PUT requests on their way to the server
  created,    \* every item you have made
  wiped       \* items you removed on purpose with "Undo my changes"

vars == <<srv, committed, local, tab, net, created, wiped>>

Items == UItems \cup RItems
Fresh == [u |-> {}, r |-> {}, rKey |-> FALSE]
Own(d) == d.u \cup d.r
Add(d, i) == IF i \in UItems THEN [d EXCEPT !.u = @ \cup {i}]
             ELSE [d EXCEPT !.r = @ \cup {i}, !.rKey = TRUE]

(* mergeSaved(local, shared): lists are combined by id; for a record such   *)
(* as `strategies`, `{...shared, ...local}` keeps the local one whole when  *)
(* the local copy has the key at all.                                      *)
(* With FIXES, records are merged key by key, like the lists.              *)
Merge(l, s) == [u |-> l.u \cup s.u,
                r |-> IF FIXES THEN l.r \cup s.r ELSE IF l.rKey THEN l.r ELSE s.r,
                rKey |-> l.rKey \/ s.rKey]

None == [has |-> FALSE, ver |-> 0, data |-> Fresh]
NoResp == [has |-> FALSE, ok |-> FALSE, ver |-> 0, data |-> Fresh, joining |-> FALSE, sent |-> Fresh,
           bd |-> Fresh, rs |-> FALSE, base |-> 0]

(* With FIXES, on a conflict, what this tab added or removed since `base` is *)
(* applied to the newer copy (`theirs`), instead of the newer copy winning. *)
ThreeWay(base, mine, theirs) ==
  [u |-> (theirs.u \ (base.u \ mine.u)) \cup (mine.u \ base.u),
   r |-> (theirs.r \ (base.r \ mine.r)) \cup (mine.r \ base.r),
   rKey |-> theirs.rKey \/ mine.rKey]

ClosedTab == [ph |-> "closed", ep |-> 0, saved |-> Fresh, hadLocal |-> FALSE, sharing |-> FALSE,
              at |-> 0, fx |-> "none", timer |-> FALSE, resetting |-> FALSE,
              q |-> << >>, busy |-> FALSE, stale |-> FALSE, get |-> None, vis |-> None, resp |-> NoResp,
              bd |-> Fresh]   \* bd: the shared copy as of version `at`, for the three-way merge

Synced == [has |-> TRUE, copy |-> ServerStart, at |-> 1, dirty |-> FALSE]

Init ==
  /\ srv = [ver |-> 1, data |-> ServerStart]
  /\ committed = Own(ServerStart)
  /\ local \in {f \in [Browsers -> LocalStarts \cup {Synced}] : f[MainBrowser] = Synced}
  /\ tab = [t \in Tabs |-> ClosedTab]
  /\ net = {}
  /\ created = Own(ServerStart) \cup UNION {Own(local[b].copy) : b \in Browsers}
  /\ wiped = {}

-----------------------------------------------------------------------------
(* Helpers for one tab's record. *)

Invalidate(q) == [i \in 1..Len(q) |-> [q[i] EXCEPT !.ok = FALSE]]   \* generation.current++

\* push(state): queued with the "Undo my changes" flag, which is then cleared.
Enqueue(T, s) == [T EXCEPT !.q = Append(@, [s |-> s, rs |-> T.resetting, ok |-> TRUE]), !.resetting = FALSE]

(* adopt(shared), as the tab sees it. The new `saved` re-runs the effect,  *)
(* whose cleanup cancels the debounce timer. A save already on its way now  *)
(* answers for a copy the tab no longer shows (`stale`).                    *)
AdoptTab(T, snap) == [T EXCEPT !.saved = snap.data, !.at = snap.ver, !.q = Invalidate(@), !.fx = "shared",
                               !.timer = FALSE, !.stale = T.busy, !.bd = snap.data]

\* adopt(shared), in localStorage. Before 78ca6bc it wrote only the note; the copy
\* followed in the effect after the next render.
AdoptLocal(L, snap) ==
  IF OLD_CODE THEN [L EXCEPT !.at = snap.ver, !.dirty = FALSE]
  ELSE [has |-> TRUE, copy |-> snap.data, at |-> snap.ver, dirty |-> FALSE]

LocalCopy(L) == IF L.has THEN L.copy ELSE Fresh

-----------------------------------------------------------------------------
(* The tab opens, reloads or hot reloads: useState(load), hadLocal, and the  *)
(* effect that runs on mount.                                              *)
Open(t) ==
  /\ tab[t].ep < MaxEp
  /\ tab[t].fx = "none" \/ RELOAD_MID_RENDER   \* a reload lands between renders, unless the option says otherwise
  /\ LET L == local[BrowserOf[t]] IN
       tab' = [tab EXCEPT ![t] = [ClosedTab EXCEPT !.ph = "loading", !.ep = tab[t].ep + 1,
                                    !.saved = LocalCopy(L), !.hadLocal = L.has, !.fx = "mount"]]
  /\ UNCHANGED <<srv, committed, local, net, created, wiped>>

\* You add something: a race, a strategy, a plan...
Edit(t, i) ==
  /\ tab[t].ph \in {"loading", "open"}
  /\ tab[t].fx = "none"
  /\ i \in Items \ created
  /\ created' = created \cup {i}
  /\ tab' = [tab EXCEPT ![t].saved = Add(@, i), ![t].fx = "change"]
  /\ UNCHANGED <<srv, committed, local, net, wiped>>

\* A change that adds none of your own data, such as filling the profile from Garmin.
Touch(t) ==
  /\ tab[t].ph \in {"loading", "open"}
  /\ tab[t].fx = "none"
  /\ tab' = [tab EXCEPT ![t].fx = "change"]
  /\ UNCHANGED <<srv, committed, local, net, created, wiped>>

\* "Undo my changes" on the Profile page.
Reset(t) ==
  /\ tab[t].ph \in {"loading", "open"}
  /\ tab[t].fx = "none"
  /\ wiped' = wiped \cup Own(tab[t].saved)
  /\ tab' = [tab EXCEPT ![t].saved = Fresh, ![t].resetting = TRUE, ![t].fx = "change"]
  /\ UNCHANGED <<srv, committed, local, net, created>>

(* The effect on `saved`: writes the copy to localStorage; after a change of *)
(* the tab's own while sharing, also marks the note dirty and starts the    *)
(* debounce timer. After adopt() (fromShared) or on mount it does neither.  *)
(* With FIXES, a change of the tab's own before the shared copy           *)
(* has answered (or without the dev server) also marks the note dirty,      *)
(* keeping the version it names.                                            *)
Effect(t) ==
  LET T == tab[t]
      b == BrowserOf[t]
  IN /\ T.fx # "none"
     /\ CASE T.fx = "change" /\ T.sharing ->
               /\ local' = [local EXCEPT ![b] = [has |-> TRUE, copy |-> T.saved, at |-> T.at, dirty |-> TRUE]]
               /\ tab' = [tab EXCEPT ![t].fx = "none", ![t].timer = TRUE]
          [] T.fx = "change" /\ FIXES ->
               /\ local' = [local EXCEPT ![b] = [has |-> TRUE, copy |-> T.saved, at |-> local[b].at, dirty |-> TRUE]]
               /\ tab' = [tab EXCEPT ![t].fx = "none"]
          [] OTHER ->
               /\ local' = [local EXCEPT ![b].has = TRUE, ![b].copy = T.saved]
               /\ tab' = [tab EXCEPT ![t].fx = "none"]
     /\ UNCHANGED <<srv, committed, net, created, wiped>>

\* The debounce timer fires: push(saved).
Fire(t) ==
  /\ tab[t].timer
  /\ tab' = [tab EXCEPT ![t] = [Enqueue(tab[t], tab[t].saved) EXCEPT !.timer = FALSE]]
  /\ UNCHANGED <<srv, committed, local, net, created, wiped>>

\* GET /api/state on load: the server's answer...
ServeGet(t) ==
  /\ tab[t].ph = "loading"
  /\ ~tab[t].get.has
  /\ tab' = [tab EXCEPT ![t].get = [has |-> TRUE, ver |-> srv.ver, data |-> srv.data]]
  /\ UNCHANGED <<srv, committed, local, net, created, wiped>>

\* ...and what the tab does with it.
HandleGet(t) ==
  LET T == tab[t]
      b == BrowserOf[t]
      L == local[b]
      g == T.get
      T1 == [T EXCEPT !.ph = "open", !.sharing = TRUE, !.at = g.ver, !.get = None, !.bd = g.data]
  IN /\ T.ph = "loading"
     /\ g.has
     /\ T.fx = "none"
     /\ CASE FIXES /\ L.dirty ->   \* fixed: unsaved changes are combined with the shared copy, then saved
               /\ tab' = [tab EXCEPT ![t] = [T1 EXCEPT !.saved = Merge(LocalCopy(L), g.data), !.fx = "change"]]
               /\ UNCHANGED local
          [] L.at = 0 /\ ~T.hadLocal ->     \* never used Runnering: take the shared copy
               /\ tab' = [tab EXCEPT ![t] = AdoptTab(T1, g)]
               /\ local' = [local EXCEPT ![b] = AdoptLocal(L, g)]
          [] L.at = 0 ->                     \* joining for the first time: combine
               /\ tab' = [tab EXCEPT ![t] = [T1 EXCEPT !.saved = Merge(LocalCopy(L), g.data), !.fx = "change"]]
               /\ UNCHANGED local
          [] L.dirty /\ L.at = g.ver ->      \* changes made while the server was down
               /\ tab' = [tab EXCEPT ![t] = Enqueue(T1, LocalCopy(L))]
               /\ UNCHANGED local
          [] OLD_CODE /\ L.at = g.ver ->     \* before 78ca6bc: "already up to date", keep the copy
               /\ tab' = [tab EXCEPT ![t] = T1]
               /\ UNCHANGED local
          [] OTHER ->                        \* take the shared copy
               /\ tab' = [tab EXCEPT ![t] = AdoptTab(T1, g)]
               /\ local' = [local EXCEPT ![b] = AdoptLocal(L, g)]
     /\ UNCHANGED <<srv, committed, net, created, wiped>>

\* You come back to the tab: GET /api/state...
ServeVis(t) ==
  /\ tab[t].ph = "open"
  /\ ~tab[t].vis.has
  /\ tab' = [tab EXCEPT ![t].vis = [has |-> TRUE, ver |-> srv.ver, data |-> srv.data]]
  /\ UNCHANGED <<srv, committed, local, net, created, wiped>>

\* ...and it takes the newer copy unless this browser has unsaved changes.
HandleVis(t) ==
  LET T == tab[t]
      b == BrowserOf[t]
      v == T.vis
  IN /\ v.has
     /\ T.fx = "none"
     /\ IF IF FIXES
             THEN v.ver > T.at /\ ~local[b].dirty /\ ~T.busy /\ T.q = << >>   \* fixed: only a newer copy, with no save of its own pending
             ELSE v.ver # T.at /\ ~local[b].dirty
          THEN /\ tab' = [tab EXCEPT ![t] = AdoptTab([T EXCEPT !.vis = None], v)]
               /\ local' = [local EXCEPT ![b] = AdoptLocal(local[b], v)]
          ELSE /\ tab' = [tab EXCEPT ![t].vis = None]
               /\ UNCHANGED local
     /\ UNCHANGED <<srv, committed, net, created, wiped>>

\* The save queue sends its next push, or drops it if the tab has since taken a shared copy.
Send(t) ==
  LET T == tab[t] IN
  /\ T.ph # "closed"
  /\ ~T.busy
  /\ T.q # << >>
  /\ IF ~Head(T.q).ok
       THEN /\ tab' = [tab EXCEPT ![t].q = Tail(@)]
            /\ UNCHANGED net
       ELSE /\ net' = net \cup {[tab |-> t, ep |-> T.ep, s |-> Head(T.q).s, base |-> T.at,
                                 rs |-> Head(T.q).rs, joining |-> local[BrowserOf[t]].at = 0, bd |-> T.bd]}
            /\ tab' = [tab EXCEPT ![t].busy = TRUE]
  /\ UNCHANGED <<srv, committed, local, created, wiped>>

(* PUT /api/state: a save based on an older copy, or (with the guard) one   *)
(* that would leave none of your own data without "Undo my changes", gets   *)
(* 409 and the server's copy. The reply reaches the tab only if it hasn't   *)
(* reloaded since.                                                          *)
Serve(m) ==
  /\ m \in net
  /\ LET conflict == m.base # srv.ver \/ (GUARD /\ Own(srv.data) # {} /\ Own(m.s) = {} /\ ~m.rs)
         T == tab[m.tab]
         r == IF conflict
                THEN [has |-> TRUE, ok |-> FALSE, ver |-> srv.ver, data |-> srv.data, joining |-> m.joining, sent |-> m.s, bd |-> m.bd, rs |-> m.rs, base |-> m.base]
                ELSE [has |-> TRUE, ok |-> TRUE, ver |-> srv.ver + 1, data |-> m.s, joining |-> m.joining, sent |-> m.s, bd |-> m.bd, rs |-> m.rs, base |-> m.base]
     IN /\ conflict \/ srv.ver < MaxVer
        /\ srv' = IF conflict THEN srv ELSE [ver |-> srv.ver + 1, data |-> m.s]
        /\ committed' = IF conflict THEN committed ELSE IF m.rs THEN Own(m.s) ELSE committed \cup Own(m.s)
        /\ wiped' = IF ~conflict /\ m.rs THEN wiped \cup (Own(srv.data) \ Own(m.s)) ELSE wiped
        /\ tab' = IF T.ep = m.ep /\ T.busy THEN [tab EXCEPT ![m.tab].resp = r] ELSE tab
        /\ net' = net \ {m}
  /\ UNCHANGED <<local, created>>

\* The tab handles the reply to its save.
Receive(t) ==
  LET T == tab[t]
      r == T.resp
      b == BrowserOf[t]
      T1 == [T EXCEPT !.resp = NoResp, !.busy = FALSE, !.stale = FALSE, !.q = Tail(@)]
  IN /\ r.has
     /\ T.fx = "none"
     /\ CASE FIXES /\ T.stale ->    \* fixed: the tab has since taken another copy, so the reply is ignored
               /\ tab' = [tab EXCEPT ![t] = T1]
               /\ UNCHANGED local
          [] r.ok ->                          \* saved; fixed: still unsaved while another change waits
               /\ tab' = [tab EXCEPT ![t] = [T1 EXCEPT !.at = r.ver, !.bd = r.sent]]
               /\ local' = [local EXCEPT ![b].at = r.ver, ![b].dirty = FIXES /\ (T1.timer \/ T1.q # << >>)]
          [] r.joining ->                     \* conflict while joining: combine, then save
               /\ tab' = [tab EXCEPT ![t] = [T1 EXCEPT !.at = r.ver, !.q = Invalidate(@), !.bd = r.data,
                                                         !.saved = IF FIXES THEN Merge(T.saved, r.data) ELSE Merge(r.sent, r.data),
                                                         !.fx = "change"]]
               /\ UNCHANGED local
          [] FIXES /\ r.ver # r.base ->   \* fixed: another browser saved first, so rebase this tab's changes on its copy and save again
               /\ tab' = [tab EXCEPT ![t] = [T1 EXCEPT !.at = r.ver, !.bd = r.data, !.q = Invalidate(@),
                                                         !.resetting = T.resetting \/ r.rs,   \* keeps an Undo pressed since
                                                         !.saved = ThreeWay(r.sent, T.saved, ThreeWay(r.bd, r.sent, r.data)),
                                                         !.fx = "change"]]
               /\ UNCHANGED local
          [] FIXES /\ T.saved # r.sent ->    \* fixed: refused by the guard, but changes made since are applied to the server's copy
               /\ tab' = [tab EXCEPT ![t] = [T1 EXCEPT !.at = r.ver, !.bd = r.data, !.q = Invalidate(@),
                                                         !.saved = ThreeWay(r.sent, T.saved, r.data), !.fx = "change"]]
               /\ UNCHANGED local
          [] OTHER ->                         \* conflict: the server's copy wins
               /\ tab' = [tab EXCEPT ![t] = AdoptTab(T1, r)]
               /\ local' = [local EXCEPT ![b] = AdoptLocal(local[b], r)]
     /\ UNCHANGED <<srv, committed, net, created, wiped>>

Next ==
  \/ \E t \in Tabs : Open(t) \/ Touch(t) \/ Reset(t) \/ Effect(t) \/ Fire(t) \/ ServeGet(t)
                     \/ HandleGet(t) \/ ServeVis(t) \/ HandleVis(t) \/ Send(t) \/ Receive(t)
  \/ \E t \in Tabs, i \in Items : Edit(t, i)
  \/ \E m \in net : Serve(m)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Properties *)

\* Nothing saved on the server disappears from it unless you chose "Undo my changes".
NoServerLoss == (committed \ wiped) \subseteq Own(srv.data)

\* Where an item could still be found: the server, a tab, a save on its way, or localStorage.
Somewhere(i) ==
  \/ i \in Own(srv.data)
  \/ \E b \in Browsers : local[b].has /\ i \in Own(local[b].copy)
  \/ \E m \in net : i \in Own(m.s)
  \/ \E t \in Tabs : \/ i \in Own(tab[t].saved)
                     \/ i \in Own(tab[t].resp.sent)
                     \/ \E k \in 1..Len(tab[t].q) : i \in Own(tab[t].q[k].s)

\* Something you made never vanishes from everywhere, unless you chose "Undo my changes".
NoEditVanishes == \A i \in created \ wiped : Somewhere(i)

\* Bounds for the model checker.
Bounds == \A t \in Tabs : Len(tab[t].q) <= MaxQueue
=============================================================================
