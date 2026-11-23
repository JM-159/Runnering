#!/usr/bin/env bash
# Runs every TLC check and prints one line each (and the trace of any violation).
#   bash run-all.sh            the current-code and old-code checks, then the fixed design
# Needs Java and tla2tools.jar (see ../README.md). TLC's state goes to $STATES (default
# D:/tools/tlc-states), as it can reach many gigabytes. The fixed-design checks can't finish
# exhaustively in reasonable time, so each gets $BFS_SEC of breadth-first search (every
# behaviour up to the depth it reaches) and $SIM_SEC of random behaviours up to 100 steps.
cd "$(dirname "$0")"
J=${JAVA:-/d/tools/jdk-21.0.13.1+2-jre/bin/java.exe}
JAR=${TLA2TOOLS:-/d/tools/tla2tools.jar}
STATES=${STATES:-/d/tools/tlc-states}
BFS_SEC=${BFS_SEC:-360}
SIM_SEC=${SIM_SEC:-180}
mkdir -p "$STATES"
tlc() { "$J" -XX:+UseParallelGC -Xmx6g -cp "$JAR" tlc2.TLC -workers auto -deadlock "$@" MC.tla; }

for c in old nov15 current-server current; do
  out=$STATES/$c.txt
  tlc -config $c.cfg -metadir "$STATES/$c" > "$out" 2>&1
  echo "== $c ($(head -1 $c.cfg | cut -c4-)): $(grep -oE 'Invariant \w+ is violated|No error has been found' "$out") in $(grep -oE '[0-9,]+ distinct states' "$out" | tail -1)"
  node trace.cjs "$out" | tail -n +2 | sed 's/^/     /'
  rm -rf "$STATES/$c"
done

for c in fixed-never fixed-stale fixed-offline; do
  out=$STATES/$c-bfs.txt
  timeout "$BFS_SEC" "$J" -XX:+UseParallelGC -Xmx6g -cp "$JAR" tlc2.TLC -workers auto -deadlock -config $c.cfg -metadir "$STATES/$c" MC.tla > "$out" 2>&1
  v=$(grep -oE 'Invariant \w+ is violated|No error has been found' "$out")
  # TLC's depth counts the first state, so depth N covers every behaviour of N - 1 steps.
  d=$(grep Progress "$out" | tail -1 | sed -E 's/.*Progress\(([0-9]+)\).* ([0-9,]+) distinct states found.*/\1 \2/' | awk '{ print "every behaviour up to " $1 - 1 " steps, " $2 " distinct states" }')
  echo "== $c search: ${v:-no violation} ($d)"
  [ -n "$v" ] && [ "$v" != "No error has been found" ] && node trace.cjs "$out" | tail -n +2 | sed 's/^/     /'
  rm -rf "$STATES/$c"
  out=$STATES/$c-sim.txt
  timeout "$SIM_SEC" "$J" -XX:+UseParallelGC -cp "$JAR" tlc2.TLC -workers auto -deadlock -simulate -depth 100 -config $c.cfg -metadir "$STATES/$c-sim" MC.tla > "$out" 2>&1
  v=$(grep -oE 'Invariant \w+ is violated' "$out")
  echo "== $c simulation: ${v:-no violation} ($(grep -oE '[0-9]+ states checked' "$out" | tail -1) in random behaviours of up to 100 steps)"
  [ -n "$v" ] && node trace.cjs "$out" | tail -n +2 | sed 's/^/     /'
  rm -rf "$STATES/$c-sim"
done
echo "== done"
