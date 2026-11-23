/-
  Proofs about the maths behind Runnering's race strategy and race review pages.

  Each part restates one piece of the TypeScript in whole numbers (metres and seconds) and
  proves what the page relies on. The TypeScript itself isn't checked: these are models of it,
  kept as close to the code as whole numbers allow, so the proofs show the method is right.

  1. Splits add up: the time for each block, added up, is the finish time.
     (src/lib/strategy.ts `blocks`, src/lib/review.ts `reviewRace`.)
  2. Block boundaries: 5 km blocks from the start to the finish, a last bit under 1 km joined
     to the block before it. (`blocks` in both files.)
  3. Walk breaks: Garmin's walk and stand pieces joined into breaks lose no part of any piece,
     and the breaks never overlap or come within 45 s of each other. (`mergeBreaks`.)
  4. Gels: every plan the search returns has its gels in race order, at least the minimum
     gap apart. (`gelPlan`.)

  Checked with core Lean 4 (no libraries): `lean Runnering.lean`.
-/

/-! ## 1. Splits add up -/

/-- Time for each block between consecutive boundaries, added up. `f` is the time into the race
at a distance (`timeAt`/`elapsedAt`). -/
def blockSum (f : Nat → Int) : List Nat → Int
  | a :: b :: rest => (f b - f a) + blockSum f (b :: rest)
  | _ => 0

/-- The last boundary. -/
def lastOr (a : Nat) : List Nat → Nat
  | [] => a
  | b :: rest => lastOr b rest

/-- The blocks' times add up to the time at the last boundary less the time at the first. -/
theorem blockSum_eq (f : Nat → Int) : ∀ (a : Nat) (rest : List Nat),
    blockSum f (a :: rest) = f (lastOr a rest) - f a
  | a, [] => by simp [blockSum, lastOr]
  | a, b :: rest => by
      rw [blockSum, blockSum_eq f b rest, lastOr]
      omega

/-- So with blocks from the start (time 0) to the finish, they add up to the finish time. -/
theorem splits_add_up (f : Nat → Int) (rest : List Nat) (d : Nat)
    (h0 : f 0 = 0) (hend : lastOr 0 rest = d) :
    blockSum f (0 :: rest) = f d := by
  rw [blockSum_eq, hend, h0]
  omega

/-! ## 2. Block boundaries (in metres) -/

/-- Where blocks end, for a race of `d` metres, from `start` on: the loop in `blocks`, with
5000 m blocks and a last bit under 1000 m joined to the block before it. The code's
`to = min(d, from + 5000)` is written out: when `start + 5000 < d` the block ends there (or,
with under 1000 m left, at the finish); otherwise it ends at the finish. -/
def ends (d start : Nat) : List Nat :=
  if start < d then
    if h : start + 5000 < d then
      if d - (start + 5000) < 1000 then [d] else (start + 5000) :: ends d (start + 5000)
    else [d]
  else []
termination_by d - start
decreasing_by omega

/-- Every block but the last is exactly 5000 m; the last is at least 1000 m and under 6000 m. -/
def GoodBlocks : Nat → List Nat → Prop
  | _, [] => True
  | a, [b] => a < b ∧ 1000 ≤ b - a ∧ b - a < 6000
  | a, b :: c :: rest => b = a + 5000 ∧ GoodBlocks b (c :: rest)

theorem ends_good (d start : Nat) (h1 : start < d) (h2 : 1000 ≤ d - start) :
    GoodBlocks start (ends d start) ∧ lastOr start (ends d start) = d := by
  by_cases h : start + 5000 < d
  · by_cases hn : d - (start + 5000) < 1000
    · -- Under 1 km left after this block: it runs to the finish.
      have e : ends d start = [d] := by rw [ends]; simp [h1, h, hn]
      rw [e]
      simp only [GoodBlocks, lastOr, and_true]
      omega
    · -- A full 5 km block, then the rest.
      have e : ends d start = (start + 5000) :: ends d (start + 5000) := by
        rw [ends]; simp [h1, h, hn]
      have ih := ends_good d (start + 5000) h (by omega)
      rw [e]
      cases hl : ends d (start + 5000) with
      | nil =>
          rw [hl] at ih
          simp only [lastOr] at ih
          omega
      | cons c rest =>
          rw [hl] at ih
          exact ⟨⟨rfl, ih.1⟩, ih.2⟩
  · -- The last block, to the finish.
    have e : ends d start = [d] := by rw [ends]; simp [h1, h]
    rw [e]
    simp only [GoodBlocks, lastOr, and_true]
    omega
termination_by d - start
decreasing_by omega

/-- A race of at least 1 km: blocks from 0 to the finish, every one 5 km but the last, which is
1 to 6 km, so the table never ends on a stub. -/
theorem race_blocks (d : Nat) (h : 1000 ≤ d) :
    GoodBlocks 0 (ends d 0) ∧ lastOr 0 (ends d 0) = d :=
  ends_good d 0 (by omega) (by omega)

/-- A race under 1 km is one block. -/
theorem short_race (d : Nat) (h0 : 0 < d) (h : d < 1000) : ends d 0 = [d] := by
  unfold ends
  simp [h0, show ¬ (5000 < d) by omega]

/-! ## 3. Walk breaks (in seconds) -/

/-- Pieces in order of start, each joined to the break before it when it starts no more than
`gap` seconds after that break ends (`mergeBreaks`, BREAK_MERGE_SEC = 45). A piece is
(start, end). -/
def mergeAux (gap : Nat) (cur : Nat × Nat) : List (Nat × Nat) → List (Nat × Nat)
  | [] => [cur]
  | p :: rest =>
      if p.1 ≤ cur.2 + gap then mergeAux gap (cur.1, max cur.2 p.2) rest
      else cur :: mergeAux gap p rest

def mergeBreaks (gap : Nat) : List (Nat × Nat) → List (Nat × Nat)
  | [] => []
  | p :: rest => mergeAux gap p rest

/-- Each break ends more than `gap` seconds before the next starts. -/
def Apart (gap : Nat) : List (Nat × Nat) → Prop
  | a :: b :: rest => a.2 + gap < b.1 ∧ Apart gap (b :: rest)
  | _ => True

/-- Starts in order, as the code sorts the pieces first. -/
def Sorted : List (Nat × Nat) → Prop
  | [] => True
  | a :: rest => (∀ q ∈ rest, a.1 ≤ q.1) ∧ Sorted rest

/-- The first break starts where the first piece does. -/
theorem mergeAux_head (gap : Nat) : ∀ (cur : Nat × Nat) (l : List (Nat × Nat)),
    ∃ e rest, mergeAux gap cur l = (cur.1, e) :: rest
  | cur, [] => ⟨cur.2, [], rfl⟩
  | cur, p :: l => by
      unfold mergeAux
      split
      · exact mergeAux_head gap (cur.1, max cur.2 p.2) l
      · exact ⟨cur.2, mergeAux gap p l, rfl⟩

/-- Breaks never overlap, and are more than `gap` seconds apart. -/
theorem mergeAux_apart (gap : Nat) : ∀ (cur : Nat × Nat) (l : List (Nat × Nat)),
    Apart gap (mergeAux gap cur l)
  | cur, [] => by simp [mergeAux, Apart]
  | cur, p :: l => by
      unfold mergeAux
      split
      · exact mergeAux_apart gap _ l
      · rename_i h
        obtain ⟨e, rest, hr⟩ := mergeAux_head gap p l
        have ih := mergeAux_apart gap p l
        rw [hr] at ih ⊢
        exact ⟨by simp; omega, ih⟩

theorem breaks_apart (gap : Nat) (l : List (Nat × Nat)) : Apart gap (mergeBreaks gap l) := by
  cases l with
  | nil => simp [mergeBreaks, Apart]
  | cons p l => exact mergeAux_apart gap p l

/-- No part of any piece is lost: each lies inside one of the breaks. -/
theorem mergeAux_covers (gap : Nat) : ∀ (cur : Nat × Nat) (l : List (Nat × Nat)),
    Sorted (cur :: l) → ∀ q ∈ cur :: l, ∃ o ∈ mergeAux gap cur l, o.1 ≤ q.1 ∧ q.2 ≤ o.2
  | cur, [], _, q, hq => by
      simp only [List.mem_singleton] at hq
      subst hq
      exact ⟨_, by simp [mergeAux], Nat.le_refl _, Nat.le_refl _⟩
  | cur, p :: l, hs, q, hq => by
      have hcur : ∀ r ∈ p :: l, cur.1 ≤ r.1 := hs.1
      have hsl : Sorted (p :: l) := hs.2
      unfold mergeAux
      split
      · -- p joins the current break.
        have hs' : Sorted ((cur.1, max cur.2 p.2) :: l) :=
          ⟨fun r hr => hcur r (List.mem_cons_of_mem _ hr), hsl.2⟩
        have ih := mergeAux_covers gap (cur.1, max cur.2 p.2) l hs'
        rcases List.mem_cons.mp hq with rfl | hq
        · obtain ⟨o, ho, h1, h2⟩ := ih _ (List.mem_cons_self ..)
          exact ⟨o, ho, h1, by simp at h2; omega⟩
        rcases List.mem_cons.mp hq with rfl | hq
        · obtain ⟨o, ho, h1, h2⟩ := ih _ (List.mem_cons_self ..)
          have := hcur q (List.mem_cons_self ..)
          exact ⟨o, ho, by simp at h1; omega, by simp at h2; omega⟩
        · exact ih q (List.mem_cons_of_mem _ hq)
      · -- p starts a new break.
        rcases List.mem_cons.mp hq with rfl | hq
        · exact ⟨q, List.mem_cons_self .., Nat.le_refl _, Nat.le_refl _⟩
        · obtain ⟨o, ho, h1, h2⟩ := mergeAux_covers gap p l hsl q hq
          exact ⟨o, List.mem_cons_of_mem _ ho, h1, h2⟩

theorem breaks_cover (gap : Nat) (l : List (Nat × Nat)) (hs : Sorted l) :
    ∀ q ∈ l, ∃ o ∈ mergeBreaks gap l, o.1 ≤ q.1 ∧ q.2 ≤ o.2 := by
  cases l with
  | nil => intro q hq; simp at hq
  | cons p l => exact mergeAux_covers gap p l hs

/-! ## 4. Gels (in seconds) -/

/-- The least-cost entry of a list, the first of equals, as the code's `cost < best` keeps. -/
def least : List (Nat × List Nat) → Option (Nat × List Nat)
  | [] => none
  | x :: rest =>
      match least rest with
      | none => some x
      | some y => if y.1 < x.1 then some y else some x

theorem least_mem : ∀ (l : List (Nat × List Nat)) (x : Nat × List Nat), least l = some x → x ∈ l
  | [], x, h => by simp [least] at h
  | y :: rest, x, h => by
      unfold least at h
      split at h
      · simp at h; subst h; exact List.mem_cons_self ..
      · rename_i z hz
        split at h
        · simp at h; subst h; exact List.mem_cons_of_mem _ (least_mem rest _ hz)
        · simp at h; subst h; exact List.mem_cons_self ..

/-- The search in `gelPlan`: the cheapest way to take gel k (from 0) at station j, as the
total cost and the stations used. A gel may follow one at station i < j only when the arrival
times are at least `gap` apart (apartOk: MIN_GEL_GAP_SEC − 30 s). `t` is the arrival time at
each station, `cost k j` how far station j is from gel k's due time (any cost works here). -/
def plan (t : Nat → Nat) (gap : Nat) (cost : Nat → Nat → Nat) : Nat → Nat → Option (Nat × List Nat)
  | 0, j => some (cost 0 j, [j])
  | k + 1, j =>
      least ((List.range j).filterMap fun i =>
        if t i + gap ≤ t j then
          match plan t gap cost k i with
          | some (c, p) => some (c + cost (k + 1) j, p ++ [j])
          | none => none
        else none)

/-- Gels in race order, at least `gap` seconds apart. -/
def Spaced (t : Nat → Nat) (gap : Nat) : List Nat → Prop
  | a :: b :: rest => a < b ∧ t a + gap ≤ t b ∧ Spaced t gap (b :: rest)
  | _ => True

theorem spaced_snoc (t : Nat → Nat) (gap : Nat) : ∀ (p : List Nat) (i j : Nat),
    Spaced t gap (p ++ [i]) → i < j → t i + gap ≤ t j → Spaced t gap (p ++ [i, j])
  | [], i, j, _, h1, h2 => by simp [Spaced]; exact ⟨h1, h2⟩
  | [a], i, j, h, h1, h2 => by
      simp [Spaced] at h ⊢; exact ⟨h.1, h.2, h1, h2⟩
  | a :: b :: rest, i, j, h, h1, h2 => by
      simp only [List.cons_append, Spaced] at h ⊢
      exact ⟨h.1, h.2.1, by simpa [List.cons_append] using spaced_snoc t gap (b :: rest) i j (by simpa using h.2.2) h1 h2⟩

/-- Every plan the search returns for gel k at station j has k + 1 gels, ends at station j,
and has its gels in order at least `gap` apart. -/
theorem plan_spaced (t : Nat → Nat) (gap : Nat) (cost : Nat → Nat → Nat) :
    ∀ (k j : Nat) (c : Nat) (p : List Nat), plan t gap cost k j = some (c, p) →
      p.length = k + 1 ∧ (∃ q, p = q ++ [j]) ∧ Spaced t gap p
  | 0, j, c, p, h => by
      simp [plan] at h
      obtain ⟨-, rfl⟩ := h
      exact ⟨rfl, ⟨[], rfl⟩, by simp [Spaced]⟩
  | k + 1, j, c, p, h => by
      simp only [plan] at h
      have hm := least_mem _ _ h
      rw [List.mem_filterMap] at hm
      obtain ⟨i, hi, hx⟩ := hm
      split at hx
      · rename_i hgap
        split at hx
        · rename_i c' p' hp
          simp at hx
          obtain ⟨-, rfl⟩ := hx
          obtain ⟨hlen, ⟨q, rfl⟩, hsp⟩ := plan_spaced t gap cost k i c' p' hp
          have hij : i < j := List.mem_range.mp hi
          refine ⟨by simp at hlen ⊢; omega, ⟨q ++ [i], by simp⟩, ?_⟩
          simpa using spaced_snoc t gap q i j hsp hij hgap
        · simp at hx
      · simp at hx
