# Patches — Unlimited Offline Puzzles (Design)

**Date:** 2026-06-14
**Goal:** A faithful, fully-original replica of LinkedIn's "Patches" puzzle — a
Shikaku-style rectangle-partition game — playable unlimited times, installable on
a phone as a PWA (GitHub Pages + Add to Home Screen), working fully offline with
per-device progress.

## Decisions (locked by user)

- **Delivery:** public, installable PWA served from GitHub Pages; works fully
  **offline** after first load (cache-first service worker) and via Add-to-Home-Screen.
- **Access:** anyone can open the URL and play. No accounts, no backend.
- **Progress:** per-device `localStorage` only (settings, streak, current run, stats).
- **Difficulty:** like the real game, the **board size varies per puzzle** across
  **6×6 → 9×9** (weighted toward smaller), and difficulty scales up with size —
  larger grids carry more clues, larger areas, and more hidden "?" clues. Numbers
  are hidden aggressively (you must deduce the area), so even 6×6 plays harder than
  a gentle daily. See Difficulty Targets / `SIZE_TABLE`.
- **Content:** **unlimited** new puzzles, generated client-side, instantly, forever.
- **Originality (HARD RULE):** all code, artwork, wording, palette, and icons are
  original. No LinkedIn branding, text, fonts, or assets are copied. Research values
  (e.g. LinkedIn's coral `#F54545`, the tagline, the `NO.<n>` wording) are reference
  only and are **not** shipped.

## Game rules (Patches)

Patches is a region-division logic puzzle, a variant of the Japanese puzzle
**Shikaku** with traits of **Tatamibari** (the shape-constraint layer). Designed
for LinkedIn by puzzlemaster Thomas Snyder. Our replica implements:

- The board is a full rectangular **R×C grid** (square or non-square). Every cell
  must end up inside exactly one rectangle.
- The grid is partitioned into axis-aligned **rectangles** ("patches"); squares are
  allowed. **Only rectangles/squares** — no L-shapes or irregular regions.
- Each patch contains **exactly one clue** cell. Every clue ends up in exactly one patch.
- A clue carries up to two independent constraints, in any combination:
  - **Number** (area): the patch must contain exactly that many cells. A clue may be
    **unnumbered** ("?") — its area is unspecified and must be deduced.
  - **Shape badge:** `square` (width = height), `wide` (width > height, strict),
    `tall` (height > width, strict), or `freeform` (any rectangle). A clue may have
    no shape constraint (freeform = "any").
  - So a clue is one of: number-only, shape-only, both, or neither (freeform + unnumbered).
- **Win condition:** every cell is covered exactly once — **no gaps, no overlaps** —
  and every patch satisfies its clue's number (if any) and shape (if any).
- A placement is **invalid** if any of: (a) it contains **zero** or **>1** clues;
  (b) its area ≠ the clue's number; (c) its shape ≠ the clue's badge; (d) it
  **overlaps** an existing patch; (e) it extends **out of bounds**. (Leaving gaps is
  not an error during play — only incompleteness.)
- **Colors are aesthetic only** — they carry no rule meaning. The only rule-bearing
  visual feedback is the draw-time validity color on the in-progress selection.
- **Exactly one solution**, reachable by pure logic (no guessing) for our single
  difficulty level.

**1×1 note (our design decision, not a verified LinkedIn rule):** a `wide`/`tall`
badge requires a strict inequality and therefore can never be 1×1; `square` 1×1 and
`freeform` 1×1 are geometrically legal. LinkedIn's own published examples never use
1×1 (smallest shown: 2×2, 3×1, 1×3). We therefore **disallow 1×1 patches** in the
generator by default (a configurable validator rule), to match the look of real boards.

## Architecture

Vanilla HTML/CSS/JS, no build step (same approach as the sibling tango-game).

| File | Responsibility |
|---|---|
| `js/engine.js` | Solution (tiling) generator, logic solver, puzzle generator, validator, hint engine, uniqueness checker. Pure logic, no DOM. Exposed as `window.PatchesEngine` + CommonJS export for tests. |
| `js/app.js` | UI state machine, board rendering, drag-to-draw / tap-to-delete input, timer, undo/redo stack, hint surfacing, win flow, localStorage persistence. |
| `index.html`, `css/styles.css` | Single page, mobile-first (target 390×844). Dashed-grid board, two clue styles, control pills, legend, how-to + win modals. |
| `manifest.json`, `sw.js`, `icons/` | PWA: `display: standalone`, original icons, cache-first offline service worker. |
| `tests/engine.test.js` | `node --test` suite for the engine (uniqueness, logic-solvability, validator, generation speed). |

## Engine contract

The grid is `R` rows × `C` columns. A cell is addressed by `{r, c}` with
`0 ≤ r < R`, `0 ≤ c < C`, and a flat index `i = r * C + c`. A rectangle is stored as
an inclusive bounding box `{ r0, c0, r1, c1 }` (top-left to bottom-right);
`width = c1 - c0 + 1`, `height = r1 - r0 + 1`, `area = width * height`.

### Core data structures

```js
// A clue lives in exactly one cell of the solution.
Clue = {
  r, c,                       // clue cell location
  shape: 'square'|'wide'|'tall'|'freeform',
  number: int | null,         // area; null = unnumbered ('?')
}

// The solution is the partition of the whole grid into rectangles,
// one per clue, that tiles every cell exactly once.
Rect = { r0, c0, r1, c1, clueIndex }   // clueIndex -> Puzzle.clues[clueIndex]

Puzzle = {
  rows: R,
  cols: C,
  clues: Clue[],              // pre-given clue cells (player never adds clues)
  solution: Rect[],           // the unique correct partition (clues.length rects)
}

// Player state: which rectangles the player has drawn so far.
// ownership[i] = index into `regions` that owns cell i, or -1 if uncovered.
PlayerState = {
  regions: Rect[],            // committed patches (each must contain 1 clue)
  ownership: Int32Array(R*C), // cell -> region index, -1 = empty
}
```

### Signatures and return shapes

```js
generatePuzzle(opts?) -> Puzzle
//   opts = { rows?, cols?, rng?, difficulty? }  (defaults from Difficulty Targets)
//   Returns a Puzzle whose `solution` is the UNIQUE logic-solvable partition.

validate(state, puzzle) -> {
  regionErrors: [{                 // per drawn region, if invalid
    region: Rect,
    rule: 'noClue'|'multiClue'|'area'|'shape'|'overlap'|'outOfBounds',
    message: string,
  }],
  covered: int,                    // cells covered exactly once
  overlaps: int[],                 // cell indices covered by >1 region
  complete: boolean,               // every cell covered exactly once
  won: boolean,                    // complete && all regions satisfy their clue
}

// Live draw-time check for the in-progress selection (drives orange/red preview).
checkPlacement(rect, state, puzzle) -> {
  valid: boolean,
  rule: null | 'noClue'|'multiClue'|'area'|'shape'|'overlap'|'outOfBounds',
}

hint(state, puzzle) -> {
  clueIndex: int,                  // the next clue resolvable by forced deduction
  rect: Rect,                      // its correct rectangle (for outline / auto-place)
  reason: string,                  // human-readable justification
} | null                           // null only if already solved

// Pure-logic deduction solver: solves using forced moves only (no guessing).
solve(puzzle) -> {
  solved: boolean,                 // true if forced deductions complete the grid
  steps: [{ clueIndex, rect, reason }],   // ordered forced placements
}

// Uniqueness: exhaustive backtracking count, short-circuits at 2.
countSolutions(puzzle, cap = 2) -> int   // 1 == unique
```

**Guarantees.** `generatePuzzle` returns only puzzles where
`countSolutions(puzzle) === 1` (uniqueness verified by brute force) **and**
`solve(puzzle).solved === true` (solvable by forced deductions only — no guessing).
`hint` is defined as the first step `solve` would take from the current state.

**Logic solver — forced-deduction techniques (no guessing).** The solver repeatedly
applies, until fixpoint: (1) **single-candidate** — a clue whose number+shape admits
exactly one in-bounds, non-overlapping rectangle; (2) **forced cell** — an uncovered
cell reachable by exactly one clue's remaining candidate rectangles; (3) **clue
exclusion** — a candidate rectangle that would orphan a cell (leave a cell no clue can
reach) or swallow a second clue is eliminated; (4) **area accounting** — for
unnumbered/freeform clues, total uncovered area minus the sum of remaining required
areas pins ambiguous patches. A puzzle is "logic-solvable" iff this loop reaches full
coverage without ever needing a guess.

## Puzzle generation (the "unlimited" part)

1. **Random rectangle tiling.** Recursively/greedily partition the R×C grid into a
   random set of axis-aligned rectangles that tile every cell exactly once (no gaps,
   no overlaps, no 1×1 by default). This is the candidate `solution`.
2. **Place one clue per rectangle.** For each rect, pick a clue cell and derive its
   true shape class (`square` if w==h, else `wide`/`tall` by the strict inequality)
   and its true area.
3. **Choose what to reveal per clue.** Decide independently whether to show the number,
   show the shape badge, both, or neither — sampling toward the difficulty target's
   clue-composition mix. (A clue's revealed shape is `freeform` when shape is hidden.)
4. **Verify uniqueness** by brute force: `countSolutions === 1`. If not, reveal more
   (un-hide a number or shape on some clue) and re-check.
5. **Verify logic-solvable:** `solve(puzzle).solved === true`. If a guess would be
   required, reveal more clue info until forced deductions suffice.
6. **Tune to difficulty.** Greedily try **hiding** redundant clue info (turn a number
   into "?", or a badge into freeform) while keeping unique + logic-solvable, to reach
   the target clue count and composition. Reject/retry boards that fall outside the
   grid-size / clue-count / value-distribution windows.

Generation is bounded-retry; on a 6×6 typical board this is fast (target < ~150 ms).

## Difficulty targets (single "typical daily" level)

Drawn from the verified research. **Important:** LinkedIn does **not** use a fixed
grid; its own design article states grids run **5×5 to 10×10**, scaling with the
weekly difficulty ramp. We therefore make grid size a config and tune our single
level to a *typical* (mid-week-ish) daily.

- **Grid size:** default **6×6** (36 cells). `rows`/`cols` are config constants so
  5×5 (easier) or 7×7 (harder) can be selected; non-square boards are supported.
- **Clue (region) count:** **7–9** for 6×6. (Observed real boards: 5×5 ≈ 5–6 clues;
  6×6 ≈ 7–9; 7×7+ ≈ 9–12. Real range across #1,#4,#85,#87,#88,#89 was 5–11.)
- **Average region area:** ~4–5 cells (36 cells / 7–9 regions).
- **Clue-value distribution (6×6):** values cluster in **2–9**, weighted toward
  small/mid areas (2, 3, 4 common; 5–6 moderate; 7–9 occasional). Avoid 1; avoid 10+
  on a 6×6. (Real boards vary day-to-day — some skew to 5s, #87 skewed to 6s — so this
  is a tunable guideline, not a fixed histogram. Larger values scale with larger grids.)
  Note: a prime area whose only rectangle is a 1×N strip longer than the grid (e.g. **7**
  on a 6×6 needs a 1×7) is geometrically impossible under the no-1×1 rule, so the realized
  6×6 value set is **{2, 3, 4, 5, 6, 8, 9}** — 7 never appears. This is expected, not a bug.
- **Shape badges:** primarily `square`/`wide`/`tall` with a minority of `freeform`.
  Shape interacts with value: 4 → 2×2 (square) or 1×4 (wide); 6 → 2×3 / 1×6; 9 → 3×3;
  primes (2,3,5,7) force thin 1×N strips.
- **Unnumbered ("?") clues:** rare on the typical level (0–1 per board); they are a
  harder-board lever in the real game. Keep behind the difficulty knob.
- **Solve time target:** ~1–3 minutes for a practiced player (matches reported
  "1–3 min, Easy" for the daily).

## UX (replicating Patches, original styling)

- **Layout (top→bottom):** header (timer with a clock glyph + difficulty/puzzle label),
  the dashed-grid board centered with side padding, a control row of two equal
  fully-rounded pill buttons (**Undo** left, **Hint** right; Undo disabled until first
  move), then a legend block ("Complete each patch to fill the grid") with four shape
  badges (square / tall / wide / any) and the note that a number fixes the size.
- **Board look (original palette):** white board, **1px dashed interior gridlines**,
  rounded board corners. Two clue tile styles: **freeform/any** = translucent fill +
  dashed border; **shape-constrained** = solid fill + subtle shadow. Centered white
  number; an in-grid shape glyph marks the badge. Patch palette is ~10 vivid hues —
  **aesthetic only**.
- **Drawing:** press-drag-release. `pointerdown` records the start cell; `pointermove`
  computes the axis-aligned bounding box from start to the cell under the pointer and
  renders a **live preview** (translucent fill + colored border). The border is
  **valid-colored** when the span would be a legal placement and **invalid-colored**
  otherwise. `pointerup` commits if valid, else rejects (nothing placed). The start
  cell need not be the clue cell — only the final rectangle must contain exactly one clue.
- **Editing:** a single **tap/click on an existing patch removes it** (delete-and-redraw;
  no resize handles). A click distinguishes from a drag by movement threshold.
- **Undo/Redo:** an action stack of place/remove ops. **Undo** reverts one step,
  unlimited, **no timer reset, no penalty**. Redo optional.
- **Reset:** clears all patches; restarts the timer at 0:00.
- **Hint:** surfaces the next forced clue — stage 1 glow on the clue, stage 2 its
  correct rectangle outline, stage 3 auto-place. Using a hint sets a `hintUsed` flag
  (used only to cap an optional star rating; star rating kept separable since it is a
  strongly-corroborated approximation, not officially documented).
- **No mistakes counter, no fail state** — invalid placements are simply rejected at
  draw time. The only signals are the timer and (optional) star rating.
- **Timer:** counts up; starts on board reveal; pauses on tab blur / open modal;
  stops on win. Persisted in the current-run localStorage so an offline refresh resumes.
- **Win:** overlay with solve time, a streak/stats line, an original-format **Share**
  text (e.g. `Patches — solved in m:ss` + an emoji block; original wording only), and a
  **New puzzle** button (instant, client-side, forever).
- **How-to-play modal:** original wording/icons — objective, the number=area rule, the
  four shape badges, and the drag-to-draw / tap-to-remove demo. Opening it pauses the timer.

## Verification

- **Engine:** `node --test tests/` —
  - uniqueness: `countSolutions(puzzle) === 1` over many generated puzzles (brute force);
  - logic-solvability: `solve(puzzle).solved === true` for every generated puzzle;
  - validator/`checkPlacement` edge cases: zero/multi-clue, area mismatch, shape
    mismatch (incl. strict wide/tall and 1×1 rejection), overlap, out-of-bounds,
    gaps-vs-complete, win detection;
  - tiling integrity: solution covers every cell exactly once, one clue per rect;
  - generation speed: < ~150 ms/puzzle on a 6×6 typical board.
- **UI:** Playwright at iPhone viewport **390×844** — drag-to-draw a valid patch,
  invalid preview rejected, tap-to-delete, undo/redo, reset, hint flow (glow → outline
  → auto-place), full win overlay, no console errors.
- **Offline / install:** GitHub Pages live URL loads; `manifest.json` + `sw.js`
  reachable; after first load, reload with network disabled still plays; Add-to-Home-Screen
  installs as standalone.

## Open issues / approximations (honest notes)

- **Grid size is variable in the real game (5×5–10×10), not fixed.** We ship a single
  6×6 typical level but keep size configurable. The exact per-weekday size mapping is
  not published — our ramp endpoints (5×5 easy, 7×7+ hard) are inferred.
- **Clue-value histogram is inferred** from a handful of transcribed solution boards
  (some imprecise); treat the 2–9 / small-weighted mix as a tunable guideline.
- **"?" (unnumbered) and `freeform`/"any" frequency** on the typical daily is
  uncertain — confirmed to exist, frequency unknown; gated behind the difficulty knob.
- **Hint tiering** (single-stage vs 3-tier glow→outline→auto-place) and the **star
  rating** (1–3 stars, 2-star hint cap) are corroborated by journalism + clones but are
  **not** in LinkedIn's official Help text — implemented as separable approximations.
- **Draw-time validity colors** (the orange/red pairing) come from a single clone; we
  use our own original valid/invalid colors.
- **Win animation / results-modal exact contents** were not directly observed; we use an
  original congratulatory overlay.
- **1×1 patches** are our design decision (disallowed by default), not a verified
  LinkedIn rule.
- **Refuted/discarded:** a fixed 6×6 "every cell clued" board (clone behavior, not
  LinkedIn); color-edge-matching and L-shapes (both contradicted by the Shikaku basis
  and not implemented).
