'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../js/engine.js');

// Deterministic RNG for reproducible tests.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SIZE = 6;

// --- helpers --------------------------------------------------------------

// Verify a Rect[] partition covers every cell of an rows×cols grid exactly once.
function assertTiles(rects, rows, cols, label) {
  const cover = new Int32Array(rows * cols);
  for (const rect of rects) {
    assert.ok(rect.r0 >= 0 && rect.c0 >= 0, `${label}: in-bounds top-left`);
    assert.ok(rect.r1 < rows && rect.c1 < cols, `${label}: in-bounds bottom-right`);
    assert.ok(rect.r0 <= rect.r1 && rect.c0 <= rect.c1, `${label}: normalized box`);
    for (let r = rect.r0; r <= rect.r1; r++) {
      for (let c = rect.c0; c <= rect.c1; c++) cover[r * cols + c]++;
    }
  }
  for (let i = 0; i < cover.length; i++) {
    assert.equal(cover[i], 1, `${label}: cell ${i} covered exactly once`);
  }
}

// State helper: drawn regions from a list of plain rects.
function stateOf(rects) {
  return { regions: rects.map((r) => ({ r0: r.r0, c0: r.c0, r1: r.r1, c1: r.c1 })) };
}

// A puzzle with one big 2x2 freeform clue (for validator/placement unit tests)
// on a 2x2 board: cell (0,0) is the clue, area 4, freeform.
function tinyFreeformPuzzle() {
  return {
    rows: 2,
    cols: 2,
    clues: [{ r: 0, c: 0, shape: 'freeform', number: 4 }],
    solution: [{ r0: 0, c0: 0, r1: 1, c1: 1, clueIndex: 0 }],
  };
}

// --------------------------------------------------------------- tiling

test('tiling: 40 seeded tilings cover the grid exactly once, no 1x1', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const rects = engine._generateTiling(
      SIZE,
      SIZE,
      { minArea: 2, maxArea: 9 },
      mulberry32(seed * 7)
    );
    assert.ok(rects, `seed ${seed}: tiling produced`);
    assertTiles(rects, SIZE, SIZE, `seed ${seed}`);
    for (const rect of rects) {
      const area = engine.rectArea(rect);
      assert.ok(area >= 2, `seed ${seed}: no 1x1 patch`);
      assert.ok(area <= 9, `seed ${seed}: respects maxArea`);
    }
  }
});

// -------------------------------------------------------------- puzzles

test('generatePuzzle: 30 puzzles — varied sizes, tiling, uniqueness, logic-solvability', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const p = engine.generatePuzzle({ rng: mulberry32(seed * 101) });
    const sz = engine.SIZE_TABLE.find((e) => e.rows === p.rows && e.cols === p.cols);
    assert.ok(sz, `puzzle ${seed}: size ${p.rows}x${p.cols} is in the size table`);
    const minArea = sz.minArea, maxArea = sz.maxArea;

    // Clue count within this size's tuned window.
    assert.ok(
      p.clues.length >= sz.minClues && p.clues.length <= sz.maxClues,
      `puzzle ${seed}: clue count ${p.clues.length} for ${p.rows}x${p.cols}`
    );
    assert.equal(p.solution.length, p.clues.length, `puzzle ${seed}: one rect per clue`);

    // Solution is a true partition (no gaps, no overlaps).
    assertTiles(p.solution, p.rows, p.cols, `puzzle ${seed} solution`);

    // Each solution rect contains exactly its own clue and satisfies it.
    const clueAt = new Int32Array(p.rows * p.cols).fill(-1);
    p.clues.forEach((clue, i) => {
      assert.ok(clue.r >= 0 && clue.r < p.rows && clue.c >= 0 && clue.c < p.cols);
      assert.ok(['square', 'wide', 'tall', 'freeform'].includes(clue.shape));
      assert.ok(clue.number === null || (clue.number >= minArea && clue.number <= maxArea));
      clueAt[clue.r * p.cols + clue.c] = i;
    });
    for (const rect of p.solution) {
      const cells = engine.rectCells(rect, p.cols);
      const clueIdxs = cells.map((cell) => clueAt[cell]).filter((x) => x !== -1);
      assert.equal(clueIdxs.length, 1, `puzzle ${seed}: exactly one clue per rect`);
      assert.equal(clueIdxs[0], rect.clueIndex, `puzzle ${seed}: rect owns its clue`);
      const clue = p.clues[rect.clueIndex];
      if (clue.number !== null) {
        assert.equal(engine.rectArea(rect), clue.number, `puzzle ${seed}: area matches`);
      }
      assert.ok(engine.shapeMatches(clue.shape, rect), `puzzle ${seed}: shape matches`);
    }

    // Exactly one solution by brute force.
    assert.equal(engine.countSolutions(p), 1, `puzzle ${seed}: uniqueness`);

    // Solvable by forced deductions only, and the solver tiles the grid.
    const res = engine.solve(p);
    assert.ok(res.solved, `puzzle ${seed}: logic-solvable`);
    assert.equal(res.steps.length, p.clues.length, `puzzle ${seed}: one step per clue`);
    for (const step of res.steps) {
      assert.equal(typeof step.clueIndex, 'number');
      assert.ok(step.rect && typeof step.rect.r0 === 'number');
      assert.equal(typeof step.reason, 'string');
      assert.ok(step.reason.length > 0);
    }
    // Solver's chosen rects equal the stored solution.
    const byClue = new Array(p.clues.length).fill(null);
    for (const step of res.steps) byClue[step.clueIndex] = step.rect;
    for (const sol of p.solution) {
      const got = byClue[sol.clueIndex];
      assert.ok(got, `puzzle ${seed}: solver placed clue ${sol.clueIndex}`);
      assert.deepEqual(
        { r0: got.r0, c0: got.c0, r1: got.r1, c1: got.c1 },
        { r0: sol.r0, c0: sol.c0, r1: sol.r1, c1: sol.c1 },
        `puzzle ${seed}: solver matches solution for clue ${sol.clueIndex}`
      );
    }
  }
});

test('generatePuzzle: unnumbered clues stay within each size cap', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const p = engine.generatePuzzle({ rng: mulberry32(seed * 13) });
    const sz = engine.SIZE_TABLE.find((e) => e.rows === p.rows && e.cols === p.cols);
    const unnum = p.clues.filter((c) => c.number === null).length;
    assert.ok(unnum <= sz.maxUnnumbered, `seed ${seed}: ${unnum} unnumbered on ${p.rows}x${p.cols}`);
  }
});

test('generatePuzzle: default board size varies across the table', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const p = engine.generatePuzzle({ rng: mulberry32(seed * 257) });
    seen.add(p.rows + 'x' + p.cols);
  }
  assert.ok(seen.size >= 2, `expected multiple sizes, saw ${[...seen].join(', ')}`);
  for (const key of seen) {
    const [r, c] = key.split('x').map(Number);
    assert.ok(engine.SIZE_TABLE.some((e) => e.rows === r && e.cols === c), `size ${key} in table`);
  }
});

test('generatePuzzle: honors a custom grid size', () => {
  const p = engine.generatePuzzle({
    rows: 5,
    cols: 5,
    minClues: 4,
    maxClues: 8,
    rng: mulberry32(99),
  });
  assert.equal(p.rows, 5);
  assert.equal(p.cols, 5);
  assertTiles(p.solution, 5, 5, '5x5');
  assert.equal(engine.countSolutions(p), 1);
  assert.ok(engine.solve(p).solved);
});

// ----------------------------------------------------------------- solve

test('solve: returns not-solved for an ambiguous puzzle', () => {
  // Two number-only clues on a 1x4 strip, both "2": either ordering of the two
  // 1x2 patches tiles the strip — not forced.
  const ambiguous = {
    rows: 1,
    cols: 4,
    clues: [
      { r: 0, c: 0, shape: 'freeform', number: 2 },
      { r: 0, c: 2, shape: 'freeform', number: 2 },
    ],
    solution: [
      { r0: 0, c0: 0, r1: 0, c1: 1, clueIndex: 0 },
      { r0: 0, c0: 2, r1: 0, c1: 3, clueIndex: 1 },
    ],
  };
  // This particular split IS forced (clue at c0 can only go right to c1; clue at
  // c2 can only reach c2..c3), so it solves. Build a genuinely ambiguous one:
  // a 1x4 with a single "2" clue at c1 — the patch could be c0..c1 or c1..c2.
  const ambig2 = {
    rows: 1,
    cols: 4,
    clues: [
      { r: 0, c: 1, shape: 'freeform', number: 2 },
      { r: 0, c: 3, shape: 'freeform', number: 2 },
    ],
    solution: [
      { r0: 0, c0: 0, r1: 0, c1: 1, clueIndex: 0 },
      { r0: 0, c0: 2, r1: 0, c1: 3, clueIndex: 1 },
    ],
  };
  assert.equal(engine.countSolutions(ambig2), 1); // exact-cover still unique here
  // A truly multi-solution board: 2x2 with two "2" clues diagonally — splits
  // either as two rows or two columns.
  const twoSolutions = {
    rows: 2,
    cols: 2,
    clues: [
      { r: 0, c: 0, shape: 'freeform', number: 2 },
      { r: 1, c: 1, shape: 'freeform', number: 2 },
    ],
    solution: [
      { r0: 0, c0: 0, r1: 0, c1: 1, clueIndex: 0 },
      { r0: 1, c0: 0, r1: 1, c1: 1, clueIndex: 1 },
    ],
  };
  assert.equal(engine.countSolutions(twoSolutions), 2, 'two distinct partitions');
  assert.equal(engine.solve(twoSolutions).solved, false, 'not forced — needs a guess');
});

test('countSolutions: caps the count at the requested limit', () => {
  const twoSolutions = {
    rows: 2,
    cols: 2,
    clues: [
      { r: 0, c: 0, shape: 'freeform', number: 2 },
      { r: 1, c: 1, shape: 'freeform', number: 2 },
    ],
    solution: [],
  };
  assert.equal(engine.countSolutions(twoSolutions, 1), 1, 'short-circuits at cap');
  assert.equal(engine.countSolutions(twoSolutions, 5), 2, 'counts all under a high cap');
});

// -------------------------------------------------------------------- hint

test('hint: replaying hints from empty reaches a won board', () => {
  for (const seed of [11, 22, 33, 44, 55]) {
    const p = engine.generatePuzzle({ rng: mulberry32(seed) });
    const state = { regions: [] };
    let guard = 0;
    for (;;) {
      const v = engine.validate(state, p);
      if (v.won) break;
      const h = engine.hint(state, p);
      assert.ok(h, `seed ${seed}: hint available while unsolved`);
      assert.equal(typeof h.clueIndex, 'number');
      assert.equal(typeof h.reason, 'string');
      assert.ok(h.reason.length > 0);
      // The hinted rect is the solution rect for that clue.
      const sol = p.solution.find((s) => s.clueIndex === h.clueIndex);
      assert.deepEqual(
        { r0: h.rect.r0, c0: h.rect.c0, r1: h.rect.r1, c1: h.rect.c1 },
        { r0: sol.r0, c0: sol.c0, r1: sol.r1, c1: sol.c1 },
        `seed ${seed}: hint rect matches solution`
      );
      state.regions.push({ r0: h.rect.r0, c0: h.rect.c0, r1: h.rect.r1, c1: h.rect.c1 });
      assert.ok(++guard <= p.clues.length + 2, `seed ${seed}: hint loop terminates`);
    }
    assert.equal(engine.hint(state, p), null, `seed ${seed}: null when solved`);
  }
});

test('hint: null only on a solved board', () => {
  const p = engine.generatePuzzle({ rng: mulberry32(3) });
  const solved = stateOf(p.solution);
  assert.equal(engine.hint(solved, p), null);
  // One region short: a hint is available.
  const short = stateOf(p.solution.slice(0, -1));
  assert.notEqual(engine.hint(short, p), null);
});

test('hint: skips clues the player already placed correctly', () => {
  const p = engine.generatePuzzle({ rng: mulberry32(8) });
  // Place the first two solution rects; the hint must target a different clue.
  const placed = p.solution.slice(0, 2);
  const placedClues = new Set(placed.map((s) => s.clueIndex));
  const state = stateOf(placed);
  const h = engine.hint(state, p);
  assert.ok(h);
  assert.ok(!placedClues.has(h.clueIndex), 'hint targets an unplaced clue');
});

// ----------------------------------------------------------------- validate

test('validate: empty state is incomplete, not won, no errors', () => {
  const p = engine.generatePuzzle({ rng: mulberry32(5) });
  const v = engine.validate({ regions: [] }, p);
  assert.deepEqual(v.regionErrors, []);
  assert.equal(v.covered, 0);
  assert.deepEqual(v.overlaps, []);
  assert.equal(v.complete, false);
  assert.equal(v.won, false);
});

test('validate: full correct partition is complete and won', () => {
  const p = engine.generatePuzzle({ rng: mulberry32(5) });
  const v = engine.validate(stateOf(p.solution), p);
  assert.equal(v.covered, p.rows * p.cols);
  assert.deepEqual(v.overlaps, []);
  assert.deepEqual(v.regionErrors, []);
  assert.equal(v.complete, true);
  assert.equal(v.won, true);
});

test('validate: detects a no-clue region', () => {
  const p = tinyFreeformPuzzle();
  // A 1x2 region in the bottom row contains no clue (clue is at 0,0).
  const v = engine.validate(stateOf([{ r0: 1, c0: 0, r1: 1, c1: 1 }]), p);
  const e = v.regionErrors.find((x) => x.rule === 'noClue');
  assert.ok(e, 'noClue error present');
  assert.equal(v.won, false);
});

test('validate: detects a multi-clue region', () => {
  const p = {
    rows: 1,
    cols: 4,
    clues: [
      { r: 0, c: 0, shape: 'freeform', number: 2 },
      { r: 0, c: 1, shape: 'freeform', number: 2 },
    ],
    solution: [],
  };
  // A 1x3 region (c0..c2) swallows both clues.
  const v = engine.validate(stateOf([{ r0: 0, c0: 0, r1: 0, c1: 2 }]), p);
  const e = v.regionErrors.find((x) => x.rule === 'multiClue');
  assert.ok(e, 'multiClue error present');
});

test('validate: detects an area mismatch', () => {
  const p = tinyFreeformPuzzle(); // clue number is 4
  // A 1x2 region covering only the clue cell row: area 2 != 4.
  const v = engine.validate(stateOf([{ r0: 0, c0: 0, r1: 0, c1: 1 }]), p);
  const e = v.regionErrors.find((x) => x.rule === 'area');
  assert.ok(e, 'area error present');
  assert.match(e.message, /2 cells/);
});

test('validate: detects a shape mismatch (square clue, non-square region)', () => {
  const p = {
    rows: 2,
    cols: 4,
    clues: [{ r: 0, c: 0, shape: 'square', number: null }],
    solution: [],
  };
  // 1x2 region: not a square.
  const v = engine.validate(stateOf([{ r0: 0, c0: 0, r1: 0, c1: 1 }]), p);
  const e = v.regionErrors.find((x) => x.rule === 'shape');
  assert.ok(e, 'shape error present');
});

test('validate: detects overlap between two regions and lists overlap cells', () => {
  const p = {
    rows: 2,
    cols: 3,
    clues: [
      { r: 0, c: 0, shape: 'freeform', number: null },
      { r: 1, c: 2, shape: 'freeform', number: null },
    ],
    solution: [],
  };
  // Two regions sharing cell (0,1).
  const v = engine.validate(
    stateOf([
      { r0: 0, c0: 0, r1: 0, c1: 1 },
      { r0: 0, c0: 1, r1: 1, c1: 2 },
    ]),
    p
  );
  assert.ok(v.overlaps.includes(0 * 3 + 1), 'cell (0,1) flagged as overlap');
  const e = v.regionErrors.find((x) => x.rule === 'overlap');
  assert.ok(e, 'overlap error present');
  assert.equal(v.complete, false, 'overlap means not complete');
});

test('validate: detects an out-of-bounds region', () => {
  const p = tinyFreeformPuzzle();
  const v = engine.validate(stateOf([{ r0: 0, c0: 0, r1: 2, c1: 1 }]), p); // r1=2 on a 2-row board
  const e = v.regionErrors.find((x) => x.rule === 'outOfBounds');
  assert.ok(e, 'outOfBounds error present');
});

test('validate: a gap leaves the board incomplete but error-free', () => {
  const p = tinyFreeformPuzzle();
  // Place nothing covering the clue cell legally -> no errors, but incomplete.
  // Place only a valid 2x2 minus... actually any valid single 1x2 with the clue:
  const v = engine.validate(stateOf([{ r0: 0, c0: 0, r1: 1, c1: 0 }]), p);
  // area mismatch (2 != 4) yes — but to show gaps-not-errors use a numberless clue:
  const p2 = {
    rows: 2,
    cols: 2,
    clues: [{ r: 0, c: 0, shape: 'freeform', number: null }],
    solution: [],
  };
  const v2 = engine.validate(stateOf([{ r0: 0, c0: 0, r1: 0, c1: 1 }]), p2);
  assert.deepEqual(v2.regionErrors, [], 'no error for an uncovered cell');
  assert.equal(v2.complete, false, 'still incomplete');
  assert.equal(v2.won, false);
  // (v from p just exercises area; not asserted further.)
  void v;
});

test('validate: complete coverage with a wrong-shape region is not won', () => {
  const p = {
    rows: 2,
    cols: 2,
    clues: [
      { r: 0, c: 0, shape: 'square', number: 2 }, // impossible: 2 can't be a square
      { r: 1, c: 1, shape: 'freeform', number: 2 },
    ],
    solution: [],
  };
  // Cover the whole grid with two 1x2 rows (each area 2, freeform shape).
  const v = engine.validate(
    stateOf([
      { r0: 0, c0: 0, r1: 0, c1: 1 },
      { r0: 1, c0: 0, r1: 1, c1: 1 },
    ]),
    p
  );
  assert.equal(v.complete, true, 'all cells covered once');
  assert.ok(v.regionErrors.some((e) => e.rule === 'shape'), 'shape error on the square clue');
  assert.equal(v.won, false, 'complete but invalid is not won');
});

test('validate: rejects a 1x1 region', () => {
  const p = {
    rows: 2,
    cols: 2,
    clues: [{ r: 0, c: 0, shape: 'freeform', number: 1 }],
    solution: [],
  };
  const v = engine.validate(stateOf([{ r0: 0, c0: 0, r1: 0, c1: 0 }]), p);
  assert.ok(v.regionErrors.some((e) => e.rule === 'shape'), '1x1 flagged');
});

// ----------------------------------------------------------- checkPlacement

test('checkPlacement: valid solution rect on an empty board', () => {
  const p = engine.generatePuzzle({ rng: mulberry32(7) });
  const res = engine.checkPlacement(p.solution[0], { regions: [] }, p);
  assert.equal(res.valid, true);
  assert.equal(res.rule, null);
});

test('checkPlacement: flags each violation type', () => {
  const p = {
    rows: 3,
    cols: 3,
    clues: [
      { r: 0, c: 0, shape: 'square', number: 4 },
      { r: 2, c: 2, shape: 'freeform', number: null },
    ],
    solution: [],
  };
  const empty = { regions: [] };

  // noClue: a span with no clue cell.
  assert.deepEqual(engine.checkPlacement({ r0: 1, c0: 1, r1: 1, c1: 2 }, empty, p), {
    valid: false,
    rule: 'noClue',
  });
  // multiClue: a span containing both clues.
  assert.equal(
    engine.checkPlacement({ r0: 0, c0: 0, r1: 2, c1: 2 }, empty, p).rule,
    'multiClue'
  );
  // area: 2x3 (area 6) over the "4" clue.
  assert.equal(
    engine.checkPlacement({ r0: 0, c0: 0, r1: 1, c1: 2 }, empty, p).rule,
    'area'
  );
  // shape: 1x4 would be wide, but it's also wrong area; use a region that has
  // the right contained clue but wrong shape with a number-less clue.
  const pShape = {
    rows: 3,
    cols: 3,
    clues: [{ r: 0, c: 0, shape: 'square', number: null }],
    solution: [],
  };
  assert.equal(
    engine.checkPlacement({ r0: 0, c0: 0, r1: 0, c1: 1 }, empty, pShape).rule,
    'shape'
  );
  // outOfBounds.
  assert.equal(
    engine.checkPlacement({ r0: 0, c0: 0, r1: 3, c1: 0 }, empty, p).rule,
    'outOfBounds'
  );
  // 1x1.
  assert.equal(
    engine.checkPlacement({ r0: 0, c0: 0, r1: 0, c1: 0 }, empty, p).rule,
    'shape'
  );
});

test('checkPlacement: overlap with a committed region is rejected', () => {
  const p = {
    rows: 2,
    cols: 3,
    clues: [
      { r: 0, c: 0, shape: 'freeform', number: null },
      { r: 1, c: 2, shape: 'freeform', number: null },
    ],
    solution: [],
  };
  const state = stateOf([{ r0: 0, c0: 0, r1: 1, c1: 1 }]);
  const res = engine.checkPlacement({ r0: 0, c0: 1, r1: 1, c1: 2 }, state, p);
  assert.equal(res.valid, false);
  assert.equal(res.rule, 'overlap');
});

test('checkPlacement: normalizes an inverted (dragged up-left) selection', () => {
  const p = tinyFreeformPuzzle();
  // Dragged from (1,1) to (0,0): inverted box still spans the whole 2x2.
  const res = engine.checkPlacement({ r0: 1, c0: 1, r1: 0, c1: 0 }, { regions: [] }, p);
  assert.equal(res.valid, true, 'inverted drag is normalized and valid');
});

// -------------------------------------------------------------------- speed

test('speed: average generation well under 150ms over 30 puzzles', () => {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 30; i++) engine.generatePuzzle();
  const avgMs = Number(process.hrtime.bigint() - t0) / 1e6 / 30;
  assert.ok(avgMs < 150, `average ${avgMs.toFixed(2)}ms per puzzle`);
});
