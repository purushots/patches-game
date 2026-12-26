/*
 * Build the weekday packs: js/weekdays.js, 100 boards for each day, Monday first.
 *
 *   node scripts/generate-weekdays.js
 *
 * scripts/weekday-profile.json describes past LinkedIn dailies as numbers only
 * (board size, how many clues, deductions needed), never the boards themselves.
 * Each day draws original boards shaped like that day's profiles, then keeps
 * the ones that play closest to them. Same seeds, same output.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const engine = require('../js/engine.js');
const { features } = require('./grade.js');
const PROFILE = require('./weekday-profile.json');

const PER_DAY = 100;
const POOL = 2500; // solvable boards drawn per day
const OUT = path.join(__dirname, '..', 'js', 'weekdays.js');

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
const pick = (list, rng) => list[Math.floor(rng() * list.length)];
function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Nearly every LinkedIn board has a symmetrical clue layout, mostly a half turn.
const FLIPS = {
  turn: (r, c, m) => [m - r, m - c],
  quarter: (r, c, m) => [c, m - r],
  sides: (r, c, m) => [r, m - c],
  diagonal: (r, c) => [c, r],
};
const LAYOUTS = [[], ['sides'], ['turn', 'sides'], ['turn', 'sides', 'diagonal'], ['quarter'],
  ...new Array(4).fill(['turn', 'diagonal']), ...new Array(11).fill(['turn'])];

const area = (t) => (t.r1 - t.r0 + 1) * (t.c1 - t.c0 + 1);

// Cut the board into exactly n rectangles: start from a random tiling, then join
// or split pieces until the count is right.
function cutBoard(size, n, biggest, rng) {
  const rects = engine._generateTiling(size, size, { minArea: 2, maxArea: Math.max(4, Math.min(biggest, 12)) }, rng);
  if (!rects) return null;
  for (let tries = 0; rects.length !== n && tries < 200; tries++) {
    const i = Math.floor(rng() * rects.length);
    const a = rects[i];
    if (rects.length < n) {
      const down = rng() < 0.5;
      const len = down ? a.r1 - a.r0 : a.c1 - a.c0;
      if (len === 0) continue;
      const cut = Math.floor(rng() * len);
      const one = down ? { ...a, r1: a.r0 + cut } : { ...a, c1: a.c0 + cut };
      const two = down ? { ...a, r0: a.r0 + cut + 1 } : { ...a, c0: a.c0 + cut + 1 };
      if (area(one) < 2 || area(two) < 2) continue;
      rects.splice(i, 1, one, two);
    } else {
      const j = rects.findIndex((b, k) => k !== i && area(a) + area(b) <= biggest &&
        ((a.r0 === b.r0 && a.r1 === b.r1 && (a.c1 + 1 === b.c0 || b.c1 + 1 === a.c0)) ||
         (a.c0 === b.c0 && a.c1 === b.c1 && (a.r1 + 1 === b.r0 || b.r1 + 1 === a.r0))));
      if (j === -1) continue;
      const b = rects[j];
      rects[i] = { r0: Math.min(a.r0, b.r0), c0: Math.min(a.c0, b.c0), r1: Math.max(a.r1, b.r1), c1: Math.max(a.c1, b.c1) };
      rects.splice(j, 1);
    }
  }
  return rects.length === n ? rects : null;
}

// Give each rectangle one clue square so that the whole set is symmetrical.
function placeClues(rects, size, layout, rng) {
  const owner = [];
  rects.forEach((t, i) => engine.rectCells(t, size).forEach((c) => { owner[c] = i; }));
  const at = new Array(rects.length).fill(-1);
  let budget = 300;
  const go = () => {
    const i = at.indexOf(-1);
    if (i === -1) return true;
    for (const cell of shuffle(engine.rectCells(rects[i], size), rng)) {
      if (--budget < 0) return false;
      const group = [cell];
      for (let k = 0; k < group.length; k++) for (const f of layout) {
        const [r, c] = FLIPS[f](Math.floor(group[k] / size), group[k] % size, size - 1);
        if (!group.includes(r * size + c)) group.push(r * size + c);
      }
      const ids = group.map((c) => owner[c]);
      if (new Set(ids).size !== ids.length || ids.some((id) => at[id] !== -1)) continue;
      ids.forEach((id, k) => { at[id] = group[k]; });
      if (go()) return true;
      ids.forEach((id) => { at[id] = -1; });
    }
    return false;
  };
  return go() ? at : null;
}

function drawPuzzle(p, rng) {
  const rects = cutBoard(p.size, p.clues, p.biggest, rng);
  if (!rects) return null;
  const cells = placeClues(rects, p.size, pick(LAYOUTS, rng), rng);
  if (!cells) return null;
  const solution = rects.map((t, clueIndex) => ({ ...t, clueIndex }));
  const order = rects.map((_, i) => i);
  for (let tries = 0; tries < 10; tries++) {
    shuffle(order, rng);
    // First the clues with nothing on them, then no number, then no shape.
    const noNumber = new Set(order.slice(0, p.noNumber));
    const anyShape = new Set([...order.slice(0, p.blank), ...order.slice(p.noNumber, p.noNumber + p.anyShape - p.blank)]);
    const clues = rects.map((t, i) => ({
      r: Math.floor(cells[i] / p.size),
      c: cells[i] % p.size,
      shape: anyShape.has(i) ? 'freeform' : engine.shapeOf(t),
      number: noNumber.has(i) ? null : area(t),
    }));
    const puzzle = { rows: p.size, cols: p.size, clues, solution };
    const f = features(puzzle); // null unless it solves by logic, so it is unique
    if (f && engine.solve({ ...puzzle }).solved) return { puzzle, f };
  }
  return null;
}

const KEYS = { clues: 2, noNumber: 1, anyShape: 1, blank: 1, reach: 2, overlap: 2, first: 1.5, options: 1.5, biggest: 0.5 };

function buildDay(day) {
  const rng = mulberry32(0x5b19 + day * 7919);
  const profiles = PROFILE[day];
  const everyone = PROFILE.flat();
  const sd = {};
  for (const k in KEYS) {
    const mean = everyone.reduce((s, p) => s + p[k], 0) / everyone.length;
    sd[k] = Math.sqrt(everyone.reduce((s, p) => s + (p[k] - mean) ** 2, 0) / everyone.length);
  }
  const pool = [];
  for (let i = 0; i < POOL; i++) {
    let drawn = null;
    for (let tries = 0; !drawn && tries < 500; tries++) drawn = drawPuzzle(profiles[i % profiles.length], rng);
    if (drawn) pool.push(drawn);
  }
  // Deal the day's profiles round and round; each takes its nearest unused board.
  const chosen = [];
  const used = new Set();
  const order = shuffle(profiles.slice(), rng);
  for (let i = 0; i < PER_DAY; i++) {
    const p = order[i % order.length];
    let best = -1, bestD = Infinity;
    pool.forEach((b, j) => {
      if (used.has(j) || b.f.size !== p.size) return;
      let d = 0;
      for (const k in KEYS) d += KEYS[k] * ((b.f[k] - p[k]) / sd[k]) ** 2;
      if (d < bestD) { bestD = d; best = j; }
    });
    used.add(best);
    chosen.push(pool[best].puzzle);
  }
  return shuffle(chosen, rng);
}

if (!isMainThread) {
  parentPort.postMessage(buildDay(workerData));
} else {
  const days = new Array(7);
  let next = 0;
  const run = () => {
    if (next > 6) return;
    const day = next++;
    new Worker(__filename, { workerData: day })
      .on('error', (e) => { throw e; })
      .on('message', (list) => {
        days[day] = list;
        console.log('day ' + (day + 1) + ' of 7 done');
        if (Object.keys(days).length === 7) {
          fs.writeFileSync(OUT, '/* Weekday boards, Monday first. Generated by scripts/generate-weekdays.js. Do not edit by hand. */\n' +
            'window.PATCHES_WEEKDAYS = [\n' + days.map((d) => '[\n' + d.map((p) => JSON.stringify(p)).join(',\n') + '\n]').join(',\n') + '\n];\n');
        }
        run();
      });
  };
  for (let i = 0; i < Math.max(1, Math.min(7, os.cpus().length - 2)); i++) run();
}
