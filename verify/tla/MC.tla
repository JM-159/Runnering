---- MODULE MC ----
(* The setup TLC checks: your main browser and a second browser, the server's copy holding  *)
(* one race strategy, and the states the second browser's localStorage may start in.       *)
EXTENDS SharedState, TLC

MCServerStart == [u |-> {}, r |-> {"r0"}, rKey |-> TRUE]

MCLocalStarts == {
  \* Never used Runnering.
  [has |-> FALSE, copy |-> Fresh, at |-> 0, dirty |-> FALSE],
  \* Used without the dev server: a race strategy of its own.
  [has |-> TRUE, copy |-> [u |-> {}, r |-> {"r1"}, rKey |-> TRUE], at |-> 0, dirty |-> FALSE],
  \* The starting sample, marked as matching the shared copy (the state before 15 Nov).
  [has |-> TRUE, copy |-> Fresh, at |-> 1, dirty |-> FALSE]
}

\* Both browsers start clean: the main one synced, the other never used.
MCCleanStarts == {[has |-> FALSE, copy |-> Fresh, at |-> 0, dirty |-> FALSE]}

\* The three starts for the second browser, one at a time, so each fixed run can finish.
MCNeverUsed == {[has |-> FALSE, copy |-> Fresh, at |-> 0, dirty |-> FALSE]}
MCOffline == {[has |-> TRUE, copy |-> [u |-> {}, r |-> {"r1"}, rKey |-> TRUE], at |-> 0, dirty |-> FALSE]}
MCStaleSample == {[has |-> TRUE, copy |-> Fresh, at |-> 1, dirty |-> FALSE]}

MCBrowserOf == [t \in Tabs |-> IF t = "t2" THEN "b2" ELSE "b1"]
====
