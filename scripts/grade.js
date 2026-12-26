/*
 * Grade a Patches puzzle: solve it the way a person would, always taking the
 * easiest deduction available, and count what was needed. Tiers:
 *   1 only one rectangle fits a clue
 *   2 only one clue can reach a cell
 *   3 every rectangle for a clue covers the same cells, so others can't
 * Every past daily we checked falls to these three without trial and error.
 */
'use strict';

const engine = require('../js/engine.js');

function analyze(puzzle) {
  const { rows, cols, clues } = puzzle;
  const n = clues.length;
  const cells = rows * cols;
  const all = (1n << BigInt(cells)) - 1n;
  // Candidate rectangles as cell masks.
  const cands = clues.map((_, i) => engine._clueCandidates(puzzle, i).map((rect) =>
    engine.rectCells(rect, cols).reduce((m, c) => m | (1n << BigInt(c)), 0n)));
  const options = cands.reduce((s, c) => s + c.length, 0) / n; // rectangles per clue at the start
  const placed = new Array(n).fill(false);
  const counts = [0, 0, 0, 0];
  let first = 0; // deductions before the first patch goes down
  let done = 0;

  // Drop every candidate of the other clues that overlaps `mask`.
  function claim(i, mask) {
    let hit = false;
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const keep = cands[k].filter((m) => !(m & mask));
      if (keep.length < cands[k].length) { cands[k] = keep; hit = true; }
    }
    return hit;
  }

  function step() {
    for (let i = 0; i < n; i++) {
      if (placed[i] || cands[i].length !== 1) continue;
      placed[i] = true;
      done++;
      claim(i, cands[i][0]);
      return 1;
    }
    const reach = cands.map((list) => list.reduce((a, m) => a | m, 0n));
    for (let c = 0; c < cells; c++) {
      const bit = 1n << BigInt(c);
      const who = [];
      for (let i = 0; i < n && who.length < 2; i++) if (reach[i] & bit) who.push(i);
      if (who.length !== 1) continue;
      const keep = cands[who[0]].filter((m) => m & bit);
      if (keep.length < cands[who[0]].length) { cands[who[0]] = keep; return 2; }
    }
    for (let i = 0; i < n; i++) {
      if (!placed[i] && cands[i].length && claim(i, cands[i].reduce((a, m) => a & m, all))) return 3;
    }
    return 0;
  }

  while (done < n) {
    const tier = step();
    if (!tier) return { solved: false };
    counts[tier]++;
    if (!done) first++;
  }
  // A dead end can empty a clue; a real solve covers the whole board.
  const covered = cands.every((c) => c.length === 1) && cands.reduce((a, c) => a | c[0], 0n) === all;
  const areas = cands.map((c) => c[0].toString(2).replace(/0/g, '').length).sort((a, b) => a - b);
  return { solved: covered, counts, first, options, areas };
}

// What makes one board play like another, as numbers. Used to compare generated
// boards with past LinkedIn ones.
function features(puzzle) {
  const a = analyze({ ...puzzle, _clueAt: null });
  if (!a.solved) return null;
  const count = (test) => puzzle.clues.filter(test).length;
  return {
    size: puzzle.rows,
    clues: puzzle.clues.length,
    noNumber: count((c) => c.number === null),
    anyShape: count((c) => c.shape === 'freeform'),
    blank: count((c) => c.number === null && c.shape === 'freeform'),
    reach: a.counts[2],   // deductions from a cell only one clue can reach
    overlap: a.counts[3], // deductions from cells a patch must cover
    first: a.first,       // deductions before the first patch
    options: a.options,
    biggest: a.areas[a.areas.length - 1],
  };
}

module.exports = { analyze, features };
