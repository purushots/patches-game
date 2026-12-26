# Patches-style Puzzle Game — UI/UX Specification

> Describes the original June 2026 look. The December 2026 redesign lives in `css/shell.css` and `css/game.css`.

Goal: faithfully replicate the look, feel, and behavior of LinkedIn's "Patches" daily
logic puzzle (a Shikaku/Tatamibari-style rectangle-partition game), using entirely
original code, artwork, and wording — no LinkedIn branding, no copied assets, colors,
fonts, or text.

All px values are for a 390px-wide mobile viewport (design target 390×844). Values
marked **approximation** were inferred from screenshots, reviews, DOM reconstructions,
and clones rather than independently confirmed; treat them as tunable defaults. Where a
value was lifted from a DOM read of the live game it is still an **approximation** for
our purposes — we ship our own original palette and geometry.

This spec is consistent with the design doc
(`docs/plans/2026-06-14-patches-design.md`): same default grid (6×6), same engine
contract (`PatchesEngine`), and the same single "typical daily" difficulty target.

---

## 1. Layout (top to bottom, 390px viewport)

```
+--------------------------------------------------+
| Header bar (h 48px)                              |
|  [back]   Patches #89        [?] [gear]          |
+--------------------------------------------------+
|  Toolbar row (h 40px)                            |
|     (clock icon) 0:42      [ Typical ]           |
+--------------------------------------------------+
|                                                  |
|         6 x 6 BOARD (358 x 358, 16px pad)        |
|         dashed interior gridlines                |
|                                                  |
+--------------------------------------------------+
|  Button row (h 64px incl. margin)                |
|   [ ⟲ Undo ]            [ 💡 Hint ]              |
+--------------------------------------------------+
|  Legend block                                    |
|   "Complete each patch to fill the grid"         |
|   ▢ Square     ▯ Tall                            |
|   ▭ Wide       ⬚ Any shape                       |
|   "A number sets the exact size."                |
+--------------------------------------------------+
```

The whole game lives in a centered card column. Three nested surfaces (mirroring the
original's structure, original colors): the **page** behind everything, the **card/panel**
that holds the game, and the **board** itself. See the palette table for tokens.

### Header
- Bar height 48px, panel background `--panel`, bottom hairline `1px solid --line-soft`.
- Left: a back/menu chevron icon button (32px tap target). In a standalone clone this
  can route home or be omitted; keep the tap target for symmetry.
- Title: game name + puzzle number, e.g. `Patches #89` — 16px, weight 600,
  color `--ink`. The number increments daily (engine numbering = days-since-epoch + 1;
  the design doc fixes epoch handling). For the **unlimited** mode the title reads
  `Patches` with no number, or `Patches · New` (**approximation** — the original is
  daily-only; we add unlimited).
- Right side: two circular icon buttons (32px tap target): Help `?` (opens how-to-play)
  and Settings gear. **approximation** on exact icon set.

### Toolbar row (timer + difficulty)
- Sits on its own row directly under the header, ~40px tall.
- **Timer**, left of center: a 16px outline clock glyph (original art) followed by the
  elapsed time, format `m:ss` (e.g. `0:42`, `12:05` once over 10 min; no leading zero
  on minutes). Text 16px, weight 600, color `--ink` (**approximation**: original timer
  reads ~16px/600).
- **Difficulty pill**, right of the timer: a small rounded chip, e.g. `Typical`,
  fully-rounded (`border-radius 999px`), light fill `--chip-bg`, padding `8px 12px`,
  text 13–14px/400 `--ink`. The original shows the day's difficulty (e.g. "Difficulty
  HARD") and a sequential `NO.<n>` on its splash — we ship a single tuned **Typical**
  level, so the chip reads `Typical` (do NOT use LinkedIn's `NO.<n>` wording or
  difficulty strings verbatim). **approximation**.

### Button row (below board)
- Two pill buttons side by side, equal width, centered, 12px gap, 16px top margin.
  Confirmed buttons in the original: **Undo** (left) and **Hint** (right).
- Pill style: height 48px, equal widths (~165px each on a 390 viewport), padding `0 16px`,
  `border-radius 24px` (fully rounded), background transparent/`--panel`, border
  `1px solid --btn-border`, label 14px weight 600 `--ink-strong`. Leading 16px icon:
  counterclockwise arrow (Undo), lightbulb (Hint) — original SVGs.
- **Undo is disabled** (text/border `--disabled`, no pointer) until the first move is
  made; it pops the last user action (place or remove) and never alters clues.
- **Reset** is NOT in this row. Reset and other actions live in the Settings/overflow
  menu (the original keeps the board controls to Undo + Hint). A small `Reset` text link
  may also be exposed in the header **approximation**.

### Legend block (below buttons)
- Heading: `Complete each patch to fill the grid` — 14px weight 600 `--ink`
  (original wording differs; ours is paraphrased and original).
- A 2×2 grid of legend rows, each: a 20×20px gray shape glyph + a label
  (14px/400 `--ink`):
  - **Square** — a small square outline.
  - **Tall** — a tall (portrait) rectangle outline.
  - **Wide** — a wide (landscape) rectangle outline.
  - **Any shape** — a dashed square outline (the freeform badge).
- Footnote: `A number sets the exact size; without one, any size that fits works.`
  — 13–14px/400 `--ink-soft`. (Original wording paraphrased — do not copy.)

### Footer
- For a standalone PWA: a slim footer with `How to play · Reset · About` text links,
  13px `--ink-soft`. **approximation** (original footer is LinkedIn-hub-specific and is
  not replicated).

### Pre-game splash (start screen) — original art
- The original opens on a colored cover panel (a coral-red brand panel with the game
  icon, large title, a tagline, `NO.<n>`, and a "Start game" pill). We ship an
  **original** cover: our own brand color (NOT LinkedIn's `#F54545`), an original
  quilt-style icon, the title `Patches` (36px/600), an **original** tagline (e.g.
  "Tile it up." — write your own), and a full-width `Start` pill. Do **not** reuse the
  tagline "Piece it together", the `NO.<n>` format, or LinkedIn's coral hex.
- The timer does not start until the player taps `Start` (or dismisses how-to-play).

---

## 2. Board (6×6 grid, configurable)

- Default grid is **6×6** (36 cells). Grid dimensions are a single engine config
  constant; the renderer must adapt to any `rows × cols` (the real game runs 5×5 up to
  10×10 — design doc keeps size variable, we ship 6×6 typical).
- Board width ≈ **358px** (390 − 2×16 side padding). With 6 columns, **cell size
  ≈ 59×59px**. Cells scale fluidly: cell width = `100% / cols` of the board container
  (the original uses CSS container-query units; `100%/cols` is the equivalent and is the
  faithful behavior). On larger grids (e.g. 8×8) cells shrink to ~44px **approximation**.
- Board background: solid white `--board-bg`; `border-radius 8px`; outer border
  `2px solid --board-border` (a subtle light gray). **approximation**.
- **Interior grid lines are the signature look: `1px DASHED --grid-line`**, drawn on
  each cell's **right and bottom edges only** (so interior lines are single, not
  doubled, and the rounded outer border is not over-drawn). The dashed grid is the most
  recognizable Patches visual. **approximation** on exact dash pattern; use a fine dash
  (~3px dash / 3px gap).
- Cells themselves are **transparent** (no per-cell fill, no radius) until covered by a
  clue tile or a drawn patch.
- No alternating/checker shading. Colors of patches are **aesthetic only** and carry no
  rule meaning.

---

## 3. Clue (number/shape) cells — author original SVGs

A clue occupies exactly one cell. Clues are **pre-given** by the puzzle; the player
never places clues. A clue carries up to two independent constraints (matching the
engine `Clue` type): a **number** (area, may be `null` = "?") and a **shape badge**
(`square` | `wide` | `tall` | `freeform`). It therefore renders as one of: number-only,
shape-only, both, or neither.

Each clue gets one of ~10 vivid hues from the patch palette (assigned per-puzzle; the
hue is decorative). Two visual treatments, mapped to the shape constraint:

### Style A — Freeform / "Any shape" clue (and the default look for unconstrained)
- Rounded tile, `border-radius 6px`.
- Fill = the clue's hue at **40% opacity** (`rgba(hue, 0.40)`).
- Border: `1px DASHED` in the full-opacity hue (the dashed border echoes the dashed
  grid and signals "any rectangle is allowed").
- No drop shadow.

### Style B — Shape-constrained clue (square / wide / tall)
- Rounded tile, `border-radius 4px`.
- Fill = the clue's hue at **full opacity** (solid).
- No border; a subtle drop shadow `0 4px 4px rgba(0,0,0,0.05)` for lift.

### Clue contents (rendered inside the tile)
- **Number**: centered glyph, white `#FFFFFF`, ~20px, weight 600 (scale with cell
  size). **approximation** (original clue numbers read ~20.6px/600).
- **"?" (unnumbered)**: when `number === null`, render an original `?` mark in the same
  white weight-600 style — signals "deduce the size".
- **Shape badge glyph**: an original small monochrome-white glyph indicating the
  constraint, placed as a corner/top marker inside the tile when a shape is constrained
  (square / tall / wide). For `freeform`, the dashed-tile treatment (Style A) is itself
  the "any" signal; no extra glyph needed. **approximation** — whether the live game
  draws the shape glyph on the in-grid tile vs only in the legend is unconfirmed; we
  draw a subtle in-tile badge so shape-only clues are readable.

Accessibility: each clue cell gets an `aria-label` describing its constraints, e.g.
"Clue: square, 4 cells" / "Clue: tall rectangle, any size" / "Clue: any shape, 6 cells".
Never rely on color alone (shape glyph + number carry the meaning; hue is decorative).

---

## 4. Drawn patch (player-created rectangle) — rendering

A committed patch is an overlay spanning all cells of its rectangle. The originating
clue tile stays anchored in its own cell (still showing its white number/glyph).

- **Fill**: the clue's hue at **40% opacity** across the whole rectangle
  (`rgba(hue, 0.40)`). **approximation**.
- **Border**: `3px SOLID` in the full-opacity hue, `border-radius 6px`, no shadow.
  **approximation**.
- **Area count badge** (live cell-count): a tiny chip inside the patch (e.g. bottom-right
  corner), ~13×13px, font ~8px, `border-radius 4px`, `1px` border in the patch hue,
  text in the patch hue on a **light tint** of the same hue. Shows the current covered
  cell count so the player can compare against a numbered clue. **approximation** (the
  in-region count chip is a DOM-observed detail; ours is original styling).
- **Selection / focus state**: the active/just-drawn patch may briefly brighten its
  border (e.g. 3px → 4px, +pulse). **approximation** — no distinct committed-selection
  color was confirmed; the fill+border is the primary identity.

Adjacent patches are distinguished by their different hues — purely visual. Two adjacent
patches sharing the same hue is acceptable; color carries no rule.

---

## 5. Interaction model (drawing / editing / erasing)

The core gesture is **press-drag-release to draw**, **tap to delete** — confirmed by
the original's own Help text ("Drag across cells to draw a shape that includes a clue
cell." / "To delete a shape, click or tap it.").

### Drawing a patch (drag)
1. **`pointerdown`** on any cell records the **anchor** `(startRow, startCol)`. The
   anchor need NOT be the clue cell — only the final rectangle must contain exactly one
   clue. (Start-anywhere is an implementation choice consistent with the official text
   — **approximation**.)
2. **`pointermove`**: compute the axis-aligned bounding box from the anchor to the cell
   currently under the pointer:
   `r0 = min(startRow, curRow)`, `r1 = max(startRow, curRow)` (and likewise for cols).
   Render a **live preview** rectangle over that span: translucent fill (~40% of a
   neutral/anchor hue) + a colored border.
3. **Live validity color** (drives the preview border): call
   `checkPlacement(rect, state, puzzle)` continuously. Border is **valid-colored**
   (`--valid`) when the span would commit legally (exactly one clue, area matches a
   numbered clue, shape matches the badge, no overlap, in bounds) and **invalid-colored**
   (`--invalid`) otherwise. **approximation** — the original is reported as orange=valid /
   red=invalid; we use our own original valid/invalid colors, not LinkedIn's.
4. **`pointerup`** commits the patch if valid (it snaps to whole cells and adopts the
   contained clue's hue); if invalid, **nothing is placed** (the placement is rejected,
   not placed-then-flagged). The preview is removed either way.

The preview snaps to whole cells throughout the drag; partial cells are never shown.

### Editing / erasing a patch (tap)
- A single **tap/click on an existing patch removes it** entirely, freeing its cells.
- There is **no resize handle / no drag-to-resize**. To change a patch: delete it (tap),
  then redraw it.
- Distinguish a **tap** (delete) from a **drag** (draw) by a small movement threshold:
  if the pointer moves beyond ~6px (or crosses into another cell) it's a drag; otherwise,
  on `pointerup` over a filled cell, it's a delete. A short press on an **empty** cell
  with no movement does nothing (a drag must move to define a rectangle).

### Desktop / keyboard
- Mouse: click-drag to draw, single-click on a patch to delete (same model).
- Keyboard accessibility (an addition, not in the original): arrow keys move a focus
  cell; `Enter` sets/extends an anchor then commits; `Delete`/`Backspace` on a patch
  removes it. Optional shortcuts `Ctrl+Z` (undo) and `H` (hint) are clone conventions,
  not load-bearing to fidelity — **approximation**.

### Undo / Redo / Reset
- **Undo**: reverts the most recent action (place or remove), one step per press,
  **unlimited**, with **no timer reset and no penalty**. Disabled until the first move.
- **Redo**: optional (clone convention) — re-applies an undone action. **approximation**.
- **Reset**: clears all patches and **restarts the timer at 0:00** (the one action that
  resets the timer). Lives in Settings/overflow. **approximation** (the timer-reset
  behavior comes from a single clone source).

---

## 6. Error UX

Patches has **no mistakes counter and no fail/loss state** (confirmed absent). Errors
are surfaced at **draw time** by rejecting invalid placements — not by flagging
committed cells after the fact. The whole error model is therefore "preview + reject".

### During a drag (the primary error surface)
- The live preview border turns **`--invalid`** the instant the current span would be
  illegal, for any of:
  - **noClue** — the span contains zero clue cells.
  - **multiClue** — the span contains two or more clue cells.
  - **area** — a numbered clue is inside but the span's cell count ≠ the number.
  - **shape** — the span's silhouette violates the clue's badge (e.g. a 2×4 on a
    `square` clue; a non-strict shape on `wide`/`tall`; or a 1×1 where disallowed).
  - **overlap** — the span overlaps an already-committed patch.
  - **outOfBounds** — the span extends past the board edge (clamp the preview to the
    board so this is mostly prevented, but flag if it would have exceeded).
- On `pointerup` while invalid: the patch is **not committed**. Optionally a brief
  150ms "nudge"/shake of the preview before it vanishes, to confirm the rejection
  (**approximation**; the original simply doesn't place it).
- A concrete reason string is available from `checkPlacement().rule` and may be shown
  in an `aria-live` region for screen readers, e.g. "That rectangle covers two clues —
  each patch needs exactly one." / "A square clue needs equal width and height."

### Gaps are NOT errors
- Uncovered cells are **incompleteness, not a violation**. They are never flagged red;
  the puzzle is simply unfinished until every cell is covered exactly once. No red
  treatment is applied to empty cells.

### Overlaps on committed patches
- Overlaps cannot be committed (the preview goes `--invalid` and `pointerup` rejects),
  so a persistent overlap-error state should never occur in normal play. If state ever
  becomes inconsistent (e.g. programmatic), `validate()` returns the offending cells in
  `overlaps[]`; render those cells with a thin `--invalid` outline. **approximation**
  (defensive only).

Visual treatment summary: errors are **transient preview-border color** (`--invalid`),
never the persistent red diagonal hatching used in some other puzzles. Keep it
draw-time-only to match the "reject, don't tally" behavior.

---

## 7. Hint UX

Tiered teaching hint (the official Help describes a single "highlight a cell or region"
step; clones describe a 3-tier escalation — we ship the richer 3-tier flow as an
**approximation**, with the single-stage glow as the safe minimum).

Hint surfaces the next clue resolvable by **forced deduction** (engine `hint(state,
puzzle)` → `{ clueIndex, rect, reason }`). Pressing Hint escalates:

1. **First press — glow**: the target clue cell gets a pulsing **`--hint`** glow/ring
   (~2px, slow pulse). A short, original explanation appears in a message area below the
   buttons, paraphrasing `hint.reason`, e.g. "This 6 must be a 2×3 — it's the only
   rectangle that fits without trapping a corner." (Write original explanation strings
   per deduction type: single-candidate, forced-cell, clue-exclusion, area-accounting.)
2. **Second press — outline**: the correct rectangle for that clue is shown as a
   **`--hint`** dashed/solid outline over its exact span (no fill), so the player can
   place it themselves.
3. **Third press — auto-place**: the patch is placed automatically (with the normal
   commit animation), then the highlight clears.

- Using a hint sets a `hintUsed` flag. This flag is used **only** to cap an optional
  1–3 star rating at 2 stars; the star system is kept **separable** (it is a
  strongly-corroborated approximation, not in LinkedIn's official Help). **approximation**.
- Hint does **not** stop the timer.
- Hint never penalizes via mistakes (there are none). If the board is already solved,
  `hint()` returns `null` and the button is a no-op/disabled.

---

## 8. Timer

- Count-up timer, format `m:ss` (no hours; cap display at `59:59`+ but keep counting —
  **approximation**).
- **Starts** when the puzzle becomes playable — i.e. when the player taps `Start` on the
  cover (or dismisses how-to-play), equivalently "when the board is fully revealed". Not
  on raw page load. **approximation** (LinkedIn-family behavior: start on reveal).
- **Pauses** when: the how-to-play / about / settings modal is open; the tab is hidden
  (`document.visibilitychange === 'hidden'`); or (daily mode) the player switches days.
  Resumes on focus / modal-close. **approximation** (LinkedIn-family pattern).
- **Stops** permanently on the winning placement; the final time is shown on the win
  screen and used in share text.
- **Reset** restarts it at `0:00`; **Undo** does not affect it.
- Persisted to the current-run `localStorage` so an offline refresh resumes elapsed time.
- A Settings toggle to hide the clock during play is faithful to the original's options
  **approximation**.

---

## 9. Win flow

Completion is detected by the engine: `validate().won === true` ⇔ every cell covered
exactly once (`complete`) AND every patch satisfies its clue's number + shape.
Uniqueness guarantees a completed valid board equals the unique solution.

1. **Board flourish**: a brief celebratory moment over the board — patches do a quick
   staggered pulse/settle (a "quilt coming together"), ~600ms total. **approximation**
   (third-party descriptions say the board "turns into a colorful quilt"; exact win
   animation not directly observed — ours is original; confetti optional).
2. **Completion screen** (card sliding up over the board) showing:
   - A cheerful original headline (rotate several, e.g. "All patched up!", "Tiled it!",
     "Quilt complete!").
   - Final time with the clock glyph, e.g. `1:42`.
   - Puzzle number/label and date (daily) or "Unlimited" (unlimited mode).
   - Streak count, e.g. "3-day streak" (persisted in `localStorage`, daily mode).
   - Optional 1–3 **star** rating (time-based, capped at 2 if `hintUsed`) — kept
     separable/toggleable. **approximation**.
   - **Share** button: copies an **original-format** spoiler-free text block (see below).
   - **New puzzle** button (unlimited mode — generates instantly, client-side) and/or a
     "Next puzzle in h:mm:ss" countdown (daily mode). **approximation**.
3. The solved board becomes read-only.

### Share text (original wording — do NOT copy LinkedIn's format)
- One line + a small emoji/grid block, e.g.:
  ```
  Patches #89 — solved in 1:42 ⭐⭐
  🟦🟧🟧🟩🟩🟪
  🟦🟫🟫🟩🟨🟪
  ...
  ```
  where each emoji square stands for a patch hue (spoiler-light: shows the quilt shape,
  not the clue numbers). The string format, wording, and emoji choice are **ours**; do
  not reuse LinkedIn's exact share string. The emoji-grid representation is an
  **approximation** (clone-described).

---

## 10. How to play (original wording — do not copy LinkedIn's text)

Shown on first visit as an overlay, and any time via the `?` button. Opening it pauses
the timer. Include tiny illustrative mini-grids next to each rule.

> **Goal**
> Cover the whole grid with rectangles so that every cell belongs to exactly one
> rectangle — no gaps, no overlaps.
>
> **How it works**
> 1. Each rectangle must contain **exactly one** clue.
> 2. If a clue shows a **number**, the rectangle must contain exactly that many cells
>    (its area).
> 3. If a clue shows a **shape**, the rectangle must match it:
>    - **Square** — equal width and height (2×2, 3×3, …).
>    - **Wide** — wider than it is tall (3×1, 4×2, …).
>    - **Tall** — taller than it is wide (1×3, 2×4, …).
>    - **Any shape** — any rectangle is allowed.
> 4. A clue may show a number, a shape, both, or neither. With no number, any size that
>    fits is fine; with no shape, any rectangle is fine.
>
> **Playing**
> - **Drag** across cells to draw a rectangle around a clue. The outline turns green
>   while it's a legal fit and red when it isn't.
> - **Tap** a rectangle to remove it and try again.
> - Use **Undo** to step back, or **Hint** if you're stuck.
>
> **Good to know**
> - Squares and rectangles only — never L-shapes.
> - The colors are just for looks; they don't mean anything.
> - Every puzzle has exactly one solution and can be solved with logic alone — no
>   guessing required.

Buttons on the overlay: primary `Start` / `Got it` (starts/resumes the timer). First-time
visitors see this automatically; returning players go straight to the cover/board.

---

## 11. Typical puzzle difficulty stats (**approximation** — for the generator)

Single "typical daily" level (the design doc is authoritative; summarized here for UX):

- **Grid size:** default **6×6** (36 cells). Configurable; real game runs 5×5–10×10.
- **Clue (region) count:** **7–9** for 6×6 (5×5 ≈ 5–6; 7×7+ ≈ 9–12; observed real range
  5–11). Average region area ~4–5 cells.
- **Clue-value distribution (6×6):** values cluster **2–9**, weighted small/mid
  (2, 3, 4 common; 5–6 moderate; 7–9 occasional). Avoid 1; avoid 10+ on a 6×6. Day-to-day
  the real boards vary (some skew to 5s/6s) — a tunable guideline, not a fixed histogram.
  Area 7 is geometrically impossible on a 6×6 under the no-1×1 rule (it would need a 1×7
  strip), so the realized value set is {2, 3, 4, 5, 6, 8, 9}.
- **Shape badges:** mostly `square`/`wide`/`tall` with a minority of `freeform`/"any".
  Shape interacts with value: 4 → 2×2 or 1×4; 6 → 2×3 / 1×6; 9 → 3×3; primes (2,3,5,7)
  force thin 1×N strips.
- **Unnumbered ("?") clues:** rare on the typical level (0–1 per board); a harder-board
  lever in the real game — gated behind the difficulty knob.
- **1×1 patches:** disallowed by default (our design decision; not a verified LinkedIn
  rule). `wide`/`tall` can never be 1×1 (strict inequality); we also disallow `square`
  /`freeform` 1×1 to match real boards.
- **Solve time target:** ~1–3 minutes for a practiced player (matches reported
  "1–3 min, Easy").
- The puzzle must be **uniquely solvable by forced deductions only** (each step provable
  from the current state) — validated in the generator (`countSolutions === 1` and
  `solve().solved === true`).

---

## Color palette summary (all **approximation** — original tokens, not LinkedIn's)

### Surfaces, lines, text, controls

| Token             | Value                  | Use                                        |
|-------------------|------------------------|--------------------------------------------|
| `--page-bg`       | `#F4F2EE`              | outermost page background (warm off-white) |
| `--panel`         | `#F8FAFD`              | game card/panel, header, buttons           |
| `--board-bg`      | `#FFFFFF`              | board interior                             |
| `--board-border`  | `rgba(140,140,140,.2)` | 2px outer board border                     |
| `--grid-line`     | `#C3C3C3`              | 1px dashed interior gridlines             |
| `--line-soft`     | `#E0E0E0`              | header hairline                            |
| `--ink`           | `rgba(0,0,0,.9)`       | titles, timer, headings                    |
| `--ink-strong`    | `rgba(0,0,0,.75)`      | pill button labels                         |
| `--ink-soft`      | `#666666`              | secondary text, footnote                   |
| `--btn-border`    | `rgba(0,0,0,.25)`      | pill button border                         |
| `--disabled`      | `#C9C9C9`              | disabled Undo                              |
| `--chip-bg`       | `rgba(140,140,140,.1)` | difficulty pill background                 |
| `--valid`         | `#2E9E5B`              | draw-time valid preview border (own color) |
| `--invalid`       | `#E0533A`              | draw-time invalid preview border (own)     |
| `--hint`          | `#F2B705`              | hint glow / outline (own accent)           |

### Patch hue palette (~10 vivid, aesthetic-only — original set)

Use these as the full-opacity hue for shape-constrained clues / patch borders, and at
40% opacity for fills and freeform clue tiles. These are our own vivid, Material-ish set
(the original uses ~10 saturated hues; exact hexes are ours).

| Token        | Value     |
|--------------|-----------|
| `--p-blue`   | `#1E90FF` |
| `--p-indigo` | `#6C4DF2` |
| `--p-red`    | `#E23B3B` |
| `--p-orange` | `#F07A1A` |
| `--p-cyan`   | `#0E9BAE` |
| `--p-teal`   | `#0E8C7C` |
| `--p-amber`  | `#C49000` |
| `--p-pink`   | `#E03A78` |
| `--p-green`  | `#1FA85A` |
| `--p-magenta`| `#A81E9E` |

Brand/cover color: pick an **original** accent for the splash (NOT LinkedIn's coral
`#F54545`). Suggested original cover accent `--brand: #2F6F4F` (a quilt green) or any
non-coral hue of your choice — **approximation**.

### Dark mode (**approximation** — inferred, not confirmed)
The original follows LinkedIn's site theme rather than a per-game toggle; exact dark
hexes are inferred. For our PWA, a separate dark theme: `--page-bg` ≈ `#1B1F23`,
`--panel` ≈ `#242A30`, `--board-bg` ≈ `#15181B`, `--grid-line` ≈ `rgba(255,255,255,.15)`,
keep patch hues vivid with white numbers. Ship light mode first.

Typography: system sans stack
(`system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`);
weights 400 (body/labels) and 600 (timer, headings, splash title, clue numbers). Sizes:
splash title 36px; clue numbers ~20px; timer 16px; legend/body 14px; footnote 13px.
The original uses LinkedIn's corporate sans / native system stack — we use only the
system stack; do not replicate any brand font.
