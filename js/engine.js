/*
 * Patches puzzle engine — pure logic, zero DOM.
 *
 * Patches is a Shikaku-style partition puzzle: the whole R×C grid is divided
 * into axis-aligned rectangles ("patches"), one per clue. A clue may fix the
 * rectangle's area (its number) and/or its shape class
 * (square / wide / tall / freeform). Every cell ends up in exactly one patch —
 * no gaps, no overlaps. Colors carry no rule meaning.
 *
 * Addressing: cell {r, c} with 0 <= r < rows, 0 <= c < cols, flat i = r*cols+c.
 * A rectangle is an inclusive bounding box { r0, c0, r1, c1 }:
 *   width  = c1 - c0 + 1
 *   height = r1 - r0 + 1
 *   area   = width * height
 *
 * Exposed as window.PatchesEngine in browsers and module.exports under node.
 */
(function () {
  'use strict';

  // --- Difficulty tuning ----------------------------------------------------
  // Single "typical daily" 6x6 level (see docs/plans/2026-06-14-patches-design.md
  // and docs/ui-spec.md). All values are tunable; the generator rejects boards
  // outside these windows.
  const DEFAULTS = {
    rows: 6,
    cols: 6,
    minClues: 7, // 6x6 region count target: 7..9
    maxClues: 9,
    minArea: 2, // no 1x1 patches by default
    maxArea: 9, // avoid 10+ on a 6x6
    // Per-clue reveal probabilities used while sampling what to show.
    pHideNumber: 0.5, // chance a clue starts unnumbered ('?') — you must deduce its area; harder
    pHideShape: 0.20, // chance a clue's shape badge is hidden (freeform); kept low so constrained shapes (square/wide/tall) stay the majority
    maxUnnumbered: 2, // at most this many '?' clues per board
    minFreeform: 1, // ensure at least a little shape variety
    minHidden: 2, // reject boards too easy: require >= this many hidden facts (hidden numbers + freeform-by-hiding)
  };

  const TUNING = { ...DEFAULTS };

  // Variable board sizes — like the real game, the grid (and difficulty) changes
  // from puzzle to puzzle. When the caller doesn't pin a size, generatePuzzle()
  // picks one of these (weighted), and clue count / areas / hidden-info caps
  // scale up with the board so bigger grids genuinely play harder.
  const SIZE_TABLE = [
    { rows: 6, cols: 6, minClues: 7,  maxClues: 10, minArea: 2, maxArea: 9,  maxUnnumbered: 2, minHidden: 2, weight: 4 },
    { rows: 7, cols: 7, minClues: 9,  maxClues: 13, minArea: 2, maxArea: 12, maxUnnumbered: 3, minHidden: 3, weight: 3 },
    { rows: 8, cols: 8, minClues: 11, maxClues: 16, minArea: 2, maxArea: 14, maxUnnumbered: 3, minHidden: 4, weight: 2 },
    { rows: 9, cols: 9, minClues: 13, maxClues: 19, minArea: 2, maxArea: 16, maxUnnumbered: 4, minHidden: 5, weight: 2 },
  ];

  function pickSize(rng) {
    const total = SIZE_TABLE.reduce((s, e) => s + e.weight, 0);
    let x = rng() * total;
    for (const e of SIZE_TABLE) {
      x -= e.weight;
      if (x < 0) return e;
    }
    return SIZE_TABLE[0];
  }

  function shuffle(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  // --- Geometry helpers -----------------------------------------------------
  function rectWidth(rect) {
    return rect.c1 - rect.c0 + 1;
  }
  function rectHeight(rect) {
    return rect.r1 - rect.r0 + 1;
  }
  function rectArea(rect) {
    return rectWidth(rect) * rectHeight(rect);
  }
  // The true shape class of a rectangle by its dimensions.
  function shapeOf(rect) {
    const w = rectWidth(rect);
    const h = rectHeight(rect);
    if (w === h) return 'square';
    return w > h ? 'wide' : 'tall';
  }
  // Does a rectangle's silhouette satisfy a clue's shape badge?
  function shapeMatches(badge, rect) {
    if (badge === 'freeform') return true;
    if (badge === 'square') return rectWidth(rect) === rectHeight(rect);
    if (badge === 'wide') return rectWidth(rect) > rectHeight(rect);
    if (badge === 'tall') return rectHeight(rect) > rectWidth(rect);
    return false;
  }
  function rectCells(rect, cols) {
    const cells = [];
    for (let r = rect.r0; r <= rect.r1; r++) {
      for (let c = rect.c0; c <= rect.c1; c++) cells.push(r * cols + c);
    }
    return cells;
  }
  function cellInRect(r, c, rect) {
    return r >= rect.r0 && r <= rect.r1 && c >= rect.c0 && c <= rect.c1;
  }
  function shapeLabel(shape) {
    return shape === 'freeform' ? 'any shape' : shape;
  }

  // --- Solution (tiling) generator ------------------------------------------
  // Partition the whole grid into axis-aligned rectangles with no 1x1 patches
  // (by default) and no rectangle exceeding maxArea. Randomized greedy fill:
  // scan for the first uncovered cell, grow a random legal rectangle anchored
  // there, with backtracking when a cell can't be covered.
  function generateTiling(rows, cols, opts, rng) {
    const minArea = opts.minArea;
    const maxArea = opts.maxArea;
    const owner = new Int32Array(rows * cols).fill(-1);
    const rects = [];

    function firstUncovered() {
      for (let i = 0; i < owner.length; i++) if (owner[i] === -1) return i;
      return -1;
    }

    // Candidate rectangles anchored with their top-left at (ar, ac), all cells
    // currently free, respecting min/max area and the no-1x1 rule.
    function candidates(ar, ac) {
      const list = [];
      for (let h = 1; ar + h - 1 < rows; h++) {
        // If the cell directly below the anchor (next row, same col) is taken,
        // taller rectangles can't be free either — but only along this column;
        // we still must test the full block per width below.
        for (let w = 1; ac + w - 1 < cols; w++) {
          const area = w * h;
          if (area > maxArea) break; // wider only grows area
          if (area < minArea) continue;
          if (w === 1 && h === 1) continue; // no 1x1
          // All cells free?
          let free = true;
          for (let r = ar; r <= ar + h - 1 && free; r++) {
            for (let c = ac; c <= ac + w - 1; c++) {
              if (owner[r * cols + c] !== -1) {
                free = false;
                break;
              }
            }
          }
          if (free) list.push({ r0: ar, c0: ac, r1: ar + h - 1, c1: ac + w - 1 });
        }
      }
      return list;
    }

    function place(rect, id) {
      for (const cell of rectCells(rect, cols)) owner[cell] = id;
    }
    function unplace(rect) {
      for (const cell of rectCells(rect, cols)) owner[cell] = -1;
    }

    // Bound the backtracking search. Most boards tile in well under this many
    // steps; pathological shuffles can otherwise explore an exponential tree, so
    // we abort and let the caller retry with a fresh shuffle (almost always fast).
    let steps = 0;
    const maxFillSteps = rows * cols * 120;

    // Returns true (tiled), false (no tiling on this path), or null (budget hit).
    function fill() {
      if (++steps > maxFillSteps) return null;
      const start = firstUncovered();
      if (start === -1) return true; // fully tiled
      const ar = Math.floor(start / cols);
      const ac = start % cols;
      const cands = shuffle(candidates(ar, ac), rng);
      for (const rect of cands) {
        const id = rects.length;
        place(rect, id);
        rects.push(rect);
        const res = fill();
        if (res === true) return true;
        rects.pop();
        unplace(rect);
        if (res === null) return null; // propagate abort up the stack
      }
      return false;
    }

    if (fill() !== true) return null;
    return rects;
  }

  // --- Clue derivation ------------------------------------------------------
  // Pick a clue cell inside each rectangle and derive its true area + shape.
  function deriveClues(rects, cols, rng) {
    const clues = [];
    const solution = [];
    for (let i = 0; i < rects.length; i++) {
      const rect = rects[i];
      const cells = rectCells(rect, cols);
      const cell = cells[Math.floor(rng() * cells.length)];
      clues.push({
        r: Math.floor(cell / cols),
        c: cell % cols,
        shape: shapeOf(rect), // true shape; may be hidden later
        number: rectArea(rect), // true area; may be hidden later
      });
      solution.push({ r0: rect.r0, c0: rect.c0, r1: rect.r1, c1: rect.c1, clueIndex: i });
    }
    return { clues, solution };
  }

  // --- Candidate enumeration (solver core) ----------------------------------
  // All rectangles that legally satisfy a clue in isolation: contain that clue
  // cell, contain no OTHER clue cell, match its area (if numbered) and shape
  // (if constrained), stay in bounds, and obey the no-1x1 rule.
  function clueCandidates(puzzle, clueIndex) {
    const { rows, cols, clues } = puzzle;
    const clue = clues[clueIndex];
    const clueAt = clueAtMap(puzzle);
    const out = [];
    for (let r0 = 0; r0 <= clue.r; r0++) {
      for (let r1 = clue.r; r1 < rows; r1++) {
        for (let c0 = 0; c0 <= clue.c; c0++) {
          for (let c1 = clue.c; c1 < cols; c1++) {
            const rect = { r0, c0, r1, c1, clueIndex };
            const w = c1 - c0 + 1;
            const h = r1 - r0 + 1;
            const area = w * h;
            if (w === 1 && h === 1) continue; // no 1x1
            if (clue.number !== null && area !== clue.number) continue;
            if (!shapeMatches(clue.shape, rect)) continue;
            // No other clue inside.
            let ok = true;
            for (let r = r0; r <= r1 && ok; r++) {
              for (let c = c0; c <= c1; c++) {
                const idx = clueAt[r * cols + c];
                if (idx !== -1 && idx !== clueIndex) {
                  ok = false;
                  break;
                }
              }
            }
            if (ok) out.push(rect);
          }
        }
      }
    }
    return out;
  }

  // Build the lookup of clue cell -> clue index for a puzzle (cached).
  function clueAtMap(puzzle) {
    if (puzzle._clueAt) return puzzle._clueAt;
    const map = new Int32Array(puzzle.rows * puzzle.cols).fill(-1);
    puzzle.clues.forEach((clue, i) => {
      map[clue.r * puzzle.cols + clue.c] = i;
    });
    puzzle._clueAt = map;
    return map;
  }

  // --- Human-style logic solver (forced deductions only) --------------------
  // Maintains, per clue, the set of still-possible candidate rectangles, plus a
  // cell-ownership grid. Repeatedly applies forced rules until fixpoint:
  //   1. single-candidate: a clue with exactly one candidate left is placed.
  //   2. forced-cell: an uncovered cell reachable by exactly one clue's
  //      remaining candidates -> that clue must use a candidate covering it.
  //   3. clue-exclusion: drop any candidate that overlaps a placed patch, or
  //      that would orphan a cell no clue can reach.
  // Returns { solved, steps, ownership } where steps record each forced place.
  function solve(puzzle) {
    clueAtMap(puzzle);
    const { rows, cols, clues } = puzzle;
    const n = clues.length;
    const cands = clues.map((_, i) => clueCandidates(puzzle, i));
    const placed = new Array(n).fill(null); // clueIndex -> chosen Rect
    const owner = new Int32Array(rows * cols).fill(-1);
    const steps = [];

    function reasonFor(clueIndex, rect, rule) {
      const clue = clues[clueIndex];
      const w = rectWidth(rect);
      const h = rectHeight(rect);
      const dims = `${w}×${h}`;
      const desc =
        clue.number !== null
          ? `this ${clue.number}`
          : `this ${shapeLabel(clue.shape)} clue`;
      if (rule === 'single') {
        return `${desc} has only one rectangle that fits: the ${dims} patch.`;
      }
      if (rule === 'forced-cell') {
        return `Only ${desc} can cover that cell, forcing its ${dims} patch.`;
      }
      return `${desc} resolves to the ${dims} patch.`;
    }

    function applyPlace(clueIndex, rect, rule) {
      placed[clueIndex] = rect;
      for (const cell of rectCells(rect, cols)) owner[cell] = clueIndex;
      cands[clueIndex] = [rect];
      steps.push({ clueIndex, rect, reason: reasonFor(clueIndex, rect, rule) });
    }

    // Prune candidates that conflict with currently placed patches.
    function pruneOverlaps() {
      let changed = false;
      for (let i = 0; i < n; i++) {
        if (placed[i]) continue;
        const before = cands[i].length;
        cands[i] = cands[i].filter((rect) => {
          for (const cell of rectCells(rect, cols)) {
            const o = owner[cell];
            if (o !== -1 && o !== i) return false;
          }
          return true;
        });
        if (cands[i].length !== before) changed = true;
      }
      return changed;
    }

    // Prune candidates that would orphan a cell: after a candidate is hard-
    // chosen for clue i, some still-uncovered cell would be reachable by no
    // unplaced clue's remaining candidates. Such a candidate is illegal.
    function pruneOrphans() {
      let changed = false;
      for (let i = 0; i < n; i++) {
        if (placed[i] || cands[i].length <= 1) continue;
        const survivors = cands[i].filter((rect) => !wouldOrphan(i, rect));
        if (survivors.length !== cands[i].length && survivors.length > 0) {
          cands[i] = survivors;
          changed = true;
        }
      }
      return changed;
    }

    // Coverage reachability: with clue i hypothetically fixed to `rect`, can
    // every currently-uncovered cell still be covered by some clue's candidate?
    function wouldOrphan(i, rect) {
      const cover = new Uint8Array(rows * cols);
      for (const cell of rectCells(rect, cols)) cover[cell] = 1;
      for (let k = 0; k < n; k++) {
        if (k === i) continue;
        if (placed[k]) {
          for (const cell of rectCells(placed[k], cols)) cover[cell] = 1;
          continue;
        }
        for (const cand of cands[k]) {
          // A candidate that overlaps the hypothetical rect can't co-exist.
          let conflict = false;
          for (const cell of rectCells(cand, cols)) {
            if (cover[cell] && owner[cell] === -1 && cellInRect(Math.floor(cell / cols), cell % cols, rect)) {
              conflict = true;
              break;
            }
          }
          if (conflict) continue;
          for (const cell of rectCells(cand, cols)) cover[cell] = 1;
        }
      }
      for (let cell = 0; cell < cover.length; cell++) {
        if (owner[cell] === -1 && !cover[cell]) return true;
      }
      return false;
    }

    function step() {
      // Keep pruning until stable before looking for a forced move.
      let pruned = true;
      while (pruned) {
        pruned = false;
        if (pruneOverlaps()) pruned = true;
        if (pruneOrphans()) pruned = true;
      }

      // Rule 1: single-candidate.
      for (let i = 0; i < n; i++) {
        if (!placed[i] && cands[i].length === 1) {
          applyPlace(i, cands[i][0], 'single');
          return true;
        }
      }

      // Rule 2: forced-cell. For each uncovered cell, which unplaced clues have
      // a candidate covering it? If exactly one clue and ALL of its remaining
      // candidates that cover this cell agree on a single rect, place it; else
      // restrict that clue to the covering candidates.
      for (let cell = 0; cell < owner.length; cell++) {
        if (owner[cell] !== -1) continue;
        const r = Math.floor(cell / cols);
        const c = cell % cols;
        let coveringClue = -1;
        let multiple = false;
        for (let i = 0; i < n && !multiple; i++) {
          if (placed[i]) continue;
          if (cands[i].some((rect) => cellInRect(r, c, rect))) {
            if (coveringClue === -1) coveringClue = i;
            else multiple = true;
          }
        }
        if (multiple || coveringClue === -1) continue;
        // Only one clue can reach this cell. Restrict it to covering cands.
        const covering = cands[coveringClue].filter((rect) => cellInRect(r, c, rect));
        if (covering.length === 1) {
          applyPlace(coveringClue, covering[0], 'forced-cell');
          return true;
        }
        if (covering.length > 0 && covering.length < cands[coveringClue].length) {
          cands[coveringClue] = covering;
          return true; // progress (narrowed); re-loop
        }
      }

      return false;
    }

    let guard = 0;
    const maxSteps = n * rows * cols + n + 10;
    for (;;) {
      const allPlaced = placed.every((p) => p !== null);
      if (allPlaced) {
        // Confirm full coverage with no gaps.
        let full = true;
        for (let i = 0; i < owner.length; i++) if (owner[i] === -1) full = false;
        return { solved: full, steps, ownership: owner };
      }
      if (!step()) return { solved: false, steps, ownership: owner };
      if (++guard > maxSteps) return { solved: false, steps, ownership: owner };
    }
  }

  // --- Brute-force solution counter -----------------------------------------
  // Exact-cover style: assign each clue one candidate rectangle so the chosen
  // rects tile the whole grid with no overlap. Recurses on the first uncovered
  // cell (always owned by exactly one clue), short-circuiting at `cap`.
  function countSolutions(puzzle, cap = 2) {
    clueAtMap(puzzle);
    const { rows, cols, clues } = puzzle;
    const n = clues.length;
    const cellCount = rows * cols;
    const cands = clues.map((_, i) => clueCandidates(puzzle, i));
    // Precompute the cells of each candidate.
    const candCells = cands.map((list) => list.map((rect) => rectCells(rect, cols)));
    const owner = new Int32Array(cellCount).fill(-1);
    const used = new Array(n).fill(false);

    // Index: for each cell, which (clue, candIdx) pairs cover it.
    const coverList = Array.from({ length: cellCount }, () => []);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < candCells[i].length; k++) {
        for (const cell of candCells[i][k]) coverList[cell].push([i, k]);
      }
    }

    function firstUncovered() {
      for (let cell = 0; cell < cellCount; cell++) if (owner[cell] === -1) return cell;
      return -1;
    }

    let count = 0;
    function dfs() {
      if (count >= cap) return;
      const cell = firstUncovered();
      if (cell === -1) {
        // Every clue must be used exactly once for a valid partition.
        for (let i = 0; i < n; i++) if (!used[i]) return;
        count++;
        return;
      }
      for (const [i, k] of coverList[cell]) {
        if (used[i]) continue;
        const cells = candCells[i][k];
        // All cells free?
        let free = true;
        for (const c of cells) {
          if (owner[c] !== -1) {
            free = false;
            break;
          }
        }
        if (!free) continue;
        used[i] = true;
        for (const c of cells) owner[c] = i;
        dfs();
        for (const c of cells) owner[c] = -1;
        used[i] = false;
        if (count >= cap) return;
      }
    }
    dfs();
    return count;
  }

  // --- Validator ------------------------------------------------------------
  // Pure rule checks on a player state, never compared against puzzle.solution.
  // state = { regions: Rect[], ownership?: Int32Array }. ownership is derived
  // if absent.
  function validate(state, puzzle) {
    clueAtMap(puzzle);
    const { rows, cols, clues } = puzzle;
    const cellCount = rows * cols;
    const regions = state.regions || [];
    const regionErrors = [];

    // Cell coverage tally.
    const coverCount = new Int32Array(cellCount);
    for (const region of regions) {
      for (let r = region.r0; r <= region.r1; r++) {
        for (let c = region.c0; c <= region.c1; c++) {
          if (r < 0 || r >= rows || c < 0 || c >= cols) continue;
          coverCount[r * cols + c]++;
        }
      }
    }
    const overlaps = [];
    for (let i = 0; i < cellCount; i++) if (coverCount[i] > 1) overlaps.push(i);

    for (const region of regions) {
      // Out of bounds.
      if (region.r0 < 0 || region.c0 < 0 || region.r1 >= rows || region.c1 >= cols) {
        regionErrors.push({
          region,
          rule: 'outOfBounds',
          message: 'This patch extends past the edge of the board.',
        });
        continue;
      }
      // 1x1 disallowed.
      if (rectWidth(region) === 1 && rectHeight(region) === 1) {
        regionErrors.push({
          region,
          rule: 'shape',
          message: 'Patches must be at least two cells.',
        });
      }
      // Which clues fall inside this region?
      const inside = [];
      for (let r = region.r0; r <= region.r1; r++) {
        for (let c = region.c0; c <= region.c1; c++) {
          const idx = puzzle._clueAt[r * cols + c];
          if (idx !== -1) inside.push(idx);
        }
      }
      if (inside.length === 0) {
        regionErrors.push({
          region,
          rule: 'noClue',
          message: 'This patch has no clue — each patch needs exactly one.',
        });
        continue;
      }
      if (inside.length > 1) {
        regionErrors.push({
          region,
          rule: 'multiClue',
          message: 'This patch covers more than one clue — each patch needs exactly one.',
        });
        continue;
      }
      const clue = clues[inside[0]];
      if (clue.number !== null && rectArea(region) !== clue.number) {
        regionErrors.push({
          region,
          rule: 'area',
          message: `This patch covers ${rectArea(region)} cells but the clue is ${clue.number}.`,
        });
      }
      if (!shapeMatches(clue.shape, region)) {
        regionErrors.push({
          region,
          rule: 'shape',
          message: `This patch is not a ${shapeLabel(clue.shape)}.`,
        });
      }
      // Overlap (already detected globally; tag the region).
      let overlapping = false;
      for (let r = region.r0; r <= region.r1 && !overlapping; r++) {
        for (let c = region.c0; c <= region.c1; c++) {
          if (coverCount[r * cols + c] > 1) {
            overlapping = true;
            break;
          }
        }
      }
      if (overlapping) {
        regionErrors.push({
          region,
          rule: 'overlap',
          message: 'This patch overlaps another patch.',
        });
      }
    }

    let covered = 0;
    for (let i = 0; i < cellCount; i++) if (coverCount[i] === 1) covered++;
    const complete = covered === cellCount && overlaps.length === 0;
    const won = complete && regionErrors.length === 0;

    return { regionErrors, covered, overlaps, complete, won };
  }

  // --- Draw-time placement check --------------------------------------------
  // Live single-rectangle check for the in-progress selection. Returns the
  // first violated rule (if any) so the UI can color the preview.
  function checkPlacement(rect, state, puzzle) {
    clueAtMap(puzzle);
    const { rows, cols, clues } = puzzle;
    const r0 = Math.min(rect.r0, rect.r1);
    const r1 = Math.max(rect.r0, rect.r1);
    const c0 = Math.min(rect.c0, rect.c1);
    const c1 = Math.max(rect.c0, rect.c1);
    const norm = { r0, c0, r1, c1 };

    if (r0 < 0 || c0 < 0 || r1 >= rows || c1 >= cols) {
      return { valid: false, rule: 'outOfBounds' };
    }
    if (rectWidth(norm) === 1 && rectHeight(norm) === 1) {
      return { valid: false, rule: 'shape' };
    }

    // Overlap with committed regions.
    const owner = state.ownership || ownershipOf(state, puzzle);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (owner[r * cols + c] !== -1) return { valid: false, rule: 'overlap' };
      }
    }

    const inside = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const idx = puzzle._clueAt[r * cols + c];
        if (idx !== -1) inside.push(idx);
      }
    }
    if (inside.length === 0) return { valid: false, rule: 'noClue' };
    if (inside.length > 1) return { valid: false, rule: 'multiClue' };

    const clue = clues[inside[0]];
    if (clue.number !== null && rectArea(norm) !== clue.number) {
      return { valid: false, rule: 'area' };
    }
    if (!shapeMatches(clue.shape, norm)) return { valid: false, rule: 'shape' };

    return { valid: true, rule: null };
  }

  // Derive an ownership grid from a state's committed regions (last write wins;
  // used only for live checks, not for validation tallies).
  function ownershipOf(state, puzzle) {
    const { rows, cols } = puzzle;
    const owner = new Int32Array(rows * cols).fill(-1);
    (state.regions || []).forEach((region, i) => {
      for (let r = region.r0; r <= region.r1; r++) {
        for (let c = region.c0; c <= region.c1; c++) {
          if (r >= 0 && r < rows && c >= 0 && c < cols) owner[r * cols + c] = i;
        }
      }
    });
    return owner;
  }

  // --- Hint -----------------------------------------------------------------
  // The next clue resolvable by forced deduction from the current state. Solves
  // the sub-puzzle of clues the player has NOT yet correctly placed and returns
  // the first forced step. Returns null only when nothing remains to deduce.
  function hint(state, puzzle) {
    clueAtMap(puzzle);
    const { rows, cols } = puzzle;
    const regions = state.regions || [];

    // Which clues are already correctly placed (region matches the solution)?
    const solByClue = new Array(puzzle.clues.length).fill(null);
    for (const rect of puzzle.solution) solByClue[rect.clueIndex] = rect;
    const owner = new Int32Array(rows * cols).fill(-1);
    const correctlyPlaced = new Set();
    for (const region of regions) {
      // A region is "correct" iff it exactly equals the solution rect for its
      // single contained clue.
      let clueIndex = -1;
      let count = 0;
      for (let r = region.r0; r <= region.r1; r++) {
        for (let c = region.c0; c <= region.c1; c++) {
          const idx = puzzle._clueAt[r * cols + c];
          if (idx !== -1) {
            clueIndex = idx;
            count++;
          }
        }
      }
      if (count !== 1) continue;
      const sol = solByClue[clueIndex];
      if (
        sol &&
        sol.r0 === region.r0 &&
        sol.c0 === region.c0 &&
        sol.r1 === region.r1 &&
        sol.c1 === region.c1
      ) {
        correctlyPlaced.add(clueIndex);
        for (const cell of rectCells(sol, cols)) owner[cell] = clueIndex;
      }
    }

    if (correctlyPlaced.size === puzzle.clues.length) return null; // solved

    // Run the solver from scratch and return the first step whose clue is not
    // yet correctly placed by the player. Because generated puzzles are fully
    // logic-solvable, this always yields a step while clues remain.
    const res = solve(puzzle);
    for (const stp of res.steps) {
      if (!correctlyPlaced.has(stp.clueIndex)) {
        return { clueIndex: stp.clueIndex, rect: stp.rect, reason: stp.reason };
      }
    }
    return null;
  }

  // --- Puzzle generator -----------------------------------------------------
  function generatePuzzle(opts = {}) {
    const rng = opts.rng || Math.random;
    // Unless the caller pins an exact size, vary the board per puzzle and take
    // that size's scaled tuning (clue count, areas, hidden caps) as the base.
    const base = (opts.rows && opts.cols) ? DEFAULTS : pickSize(rng);
    const cfg = {
      rows: opts.rows || base.rows,
      cols: opts.cols || base.cols,
      minClues: opts.minClues || base.minClues,
      maxClues: opts.maxClues || base.maxClues,
      minArea: opts.minArea || base.minArea,
      maxArea: opts.maxArea || base.maxArea,
      pHideNumber: opts.pHideNumber != null ? opts.pHideNumber : DEFAULTS.pHideNumber,
      pHideShape: opts.pHideShape != null ? opts.pHideShape : DEFAULTS.pHideShape,
      maxUnnumbered: opts.maxUnnumbered != null ? opts.maxUnnumbered : base.maxUnnumbered,
      minFreeform: opts.minFreeform != null ? opts.minFreeform : DEFAULTS.minFreeform,
      minHidden: opts.minHidden != null ? opts.minHidden : base.minHidden,
    };
    const { rows, cols } = cfg;

    let attempts = 0;
    const maxAttempts = 4000;
    for (;;) {
      if (++attempts > maxAttempts) {
        throw new Error('generatePuzzle: exceeded attempt budget');
      }

      const rects = generateTiling(rows, cols, cfg, rng);
      if (!rects) continue;
      if (rects.length < cfg.minClues || rects.length > cfg.maxClues) continue;

      const { clues, solution } = deriveClues(rects, cols, rng);

      // Fully-revealed puzzle (number + true shape on every clue).
      const fullClues = clues.map((clue) => ({
        r: clue.r,
        c: clue.c,
        shape: clue.shape,
        number: clue.number,
      }));
      const puzzle = { rows, cols, clues: fullClues, solution };
      puzzle._clueAt = null;

      // A fully-revealed Patches board is trivially unique & logic-solvable
      // (every clue has exactly one candidate), so it always passes; the
      // interesting work is HIDING info while staying unique + logic-solvable.

      // Build a shuffled list of reveal-removal moves: hide a shape badge
      // (-> freeform) or hide a number (-> '?'), respecting per-board caps.
      const moves = [];
      for (let i = 0; i < fullClues.length; i++) {
        moves.push({ kind: 'shape', i });
        moves.push({ kind: 'number', i });
      }
      shuffle(moves, rng);

      let unnumbered = 0;
      let freeformCount = fullClues.filter((c) => c.shape === 'freeform').length;
      const baseFreeform = freeformCount; // shapes already freeform before we hide any

      for (const mv of moves) {
        const clue = puzzle.clues[mv.i];
        if (mv.kind === 'shape') {
          if (clue.shape === 'freeform') continue;
          if (rng() > cfg.pHideShape && freeformCount >= cfg.minFreeform) continue;
          const saved = clue.shape;
          clue.shape = 'freeform';
          puzzle._clueAt = null;
          // A forced-deduction-only solve implies a unique solution, so solve()
          // alone is the keep/revert test (no need for the costly brute force).
          if (solve(puzzle).solved) {
            freeformCount++;
          } else {
            clue.shape = saved;
          }
        } else {
          if (clue.number === null) continue;
          if (unnumbered >= cfg.maxUnnumbered) continue;
          if (rng() > cfg.pHideNumber) continue;
          const saved = clue.number;
          clue.number = null;
          puzzle._clueAt = null;
          if (solve(puzzle).solved) {
            unnumbered++;
          } else {
            clue.number = saved;
          }
        }
      }

      puzzle._clueAt = null;

      // Difficulty floor: reject boards where too little information ended up
      // hidden (those play trivially). Counts hidden numbers + shapes we removed.
      const hiddenFacts = unnumbered + (freeformCount - baseFreeform);
      if (hiddenFacts < cfg.minHidden) continue;

      // Final guarantee: the board must be solvable by forced deductions only,
      // which also guarantees a unique solution (the test suite re-verifies
      // uniqueness independently with the brute-force countSolutions).
      if (!solve(puzzle).solved) continue;

      // Value-distribution window: every numbered clue within [minArea, maxArea].
      let ok = true;
      for (const clue of puzzle.clues) {
        if (clue.number !== null && (clue.number < cfg.minArea || clue.number > cfg.maxArea)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;

      delete puzzle._clueAt; // keep the returned object clean; rebuilt on demand
      return puzzle;
    }
  }

  const PatchesEngine = {
    generatePuzzle,
    validate,
    checkPlacement,
    hint,
    solve,
    countSolutions,
    TUNING,
    SIZE_TABLE,
    // Geometry helpers (handy for the UI / tests).
    rectWidth,
    rectHeight,
    rectArea,
    shapeOf,
    shapeMatches,
    rectCells,
    ownershipOf,
    // Private helpers exposed for the test suite.
    _generateTiling: generateTiling,
    _clueCandidates: clueCandidates,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = PatchesEngine;
  if (typeof window !== 'undefined') window.PatchesEngine = PatchesEngine;
})();
