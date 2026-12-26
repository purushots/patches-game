'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const engine = require('../js/engine.js');

const win = {};
new Function('window', fs.readFileSync(path.join(__dirname, '..', 'js', 'weekdays.js'), 'utf8'))(win);
const PACK = win.PATCHES_WEEKDAYS;

test('weekdays: 100 different boards for each of the seven days', () => {
  assert.deepEqual(PACK.map((d) => d.length), new Array(7).fill(100));
  assert.equal(new Set(PACK.flat().map((p) => JSON.stringify(p))).size, 700);
});

test('weekdays: every board has one solution, reachable without guessing', () => {
  PACK.forEach((day, d) => day.forEach((p, i) => {
    const label = 'day ' + (d + 1) + ' board ' + (i + 1);
    assert.equal(engine.countSolutions({ ...p }, 2), 1, label + ': one solution');
    assert.ok(engine.solve({ ...p }).solved, label + ': solvable by logic');
    assert.ok(engine.validate({ regions: p.solution }, { ...p }).won, label + ': stored solution');
  }));
});
