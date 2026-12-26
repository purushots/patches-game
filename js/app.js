/* Patches — UI layer. State machine, rendering, drag-to-draw input, timer,
 * undo, hint, win flow, persistence. All puzzle logic lives in js/engine.js
 * (window.PatchesEngine). */
(function () {
  'use strict';

  const E = window.PatchesEngine;
  const PACK = window.PATCHES_WEEKDAYS;

  const STATE_KEY = 'patches.state.v1';
  const DAYS_KEY = 'patches.weekdays';
  const SOLVES_KEY = 'patches.solves';
  const SEEN_KEY = 'patches.seenRules';

  const WIN_DELAY_MS = 700;      // let the flourish play before the overlay
  const DRAG_THRESHOLD = 6;      // px movement before a press counts as a drag

  // Fabrics, assigned per clue (looks only, no rule meaning). The emoji stands in when sharing.
  const FABRICS = [
    ['#c8442f', '\u{1F7E5}'], ['#2f6fb5', '\u{1F7E6}'], ['#3b8553', '\u{1F7E9}'], ['#7a4fa3', '\u{1F7EA}'],
    ['#a86c12', '\u{1F7E8}'], ['#1b7d80', '\u{1F7E6}'], ['#c2497f', '\u{1F7E5}'], ['#8a5a3c', '\u{1F7EB}'],
    ['#4e5bb8', '\u{1F7EA}'], ['#5e7a2e', '\u{1F7E9}'],
  ];
  const WEAVES = ['stripe', 'dot', 'check'];
  const fabric = (clueIndex) => FABRICS[clueIndex % FABRICS.length];

  // ---------- DOM ----------

  const $ = (id) => document.getElementById(id);
  const boardEl = $('board');
  const messageEl = $('message');
  const timerEl = $('timer');
  const puzzleNoEl = $('puzzleNo');
  const boardSizeEl = $('boardSize');
  const dayBtn = $('dayBtn');
  const levelsOverlay = $('levelsOverlay');
  const levelsCloseBtn = $('levelsCloseBtn');
  const toolsEl = $('tools');
  const undoBtn = $('undoBtn');
  const hintBtn = $('hintBtn');
  const howBtn = $('howBtn');
  const clearBtn = $('clearBtn');
  const newBtn = $('newBtn');
  const newOverlay = $('newOverlay');
  const newConfirmBtn = $('newConfirmBtn');
  const newCancelBtn = $('newCancelBtn');
  const rulesOverlay = $('rulesOverlay');
  const rulesCloseBtn = $('rulesCloseBtn');
  const winPanel = $('winPanel');
  const winTitle = $('winTitle');
  const winSub = $('winSub');
  const shareBtn = $('shareBtn');
  const newPuzzleBtn = $('newPuzzleBtn');

  // ---------- State ----------

  const state = {
    puzzle: null,
    regions: [],      // committed patches: { r0, c0, r1, c1, clueIndex }
    undo: [],         // action log: { type:'add'|'remove', region } or { type:'clear', regions }
    elapsed: 0,
    day: null,        // 0..6, or null for a board saved before weekdays
    puzzleNo: 1,      // position in that weekday
    won: false,
    hintUsed: false,
  };

  let cellEls = [];        // grid cell <div>s
  let timerId = null;

  // Hint tiering: 0 none, 1 glow shown, 2 outline shown.
  let hintStage = 0;
  let hintData = null;     // current { clueIndex, rect, reason }
  let hintOutlineEl = null;

  // Drag/draw tracking.
  let drag = null;         // { pointerId, startCell, startX, startY, moved, curRect }
  let previewEl = null;

  // ---------- Geometry ----------

  function rows() { return state.puzzle.rows; }
  function cols() { return state.puzzle.cols; }

  // Convert a clientX/Y to a {r,c} cell on the board (clamped to bounds).
  function cellFromPoint(x, y) {
    const rect = boardEl.getBoundingClientRect();
    const fx = (x - rect.left) / rect.width;
    const fy = (y - rect.top) / rect.height;
    let c = Math.floor(fx * cols());
    let r = Math.floor(fy * rows());
    c = Math.max(0, Math.min(cols() - 1, c));
    r = Math.max(0, Math.min(rows() - 1, r));
    return { r, c };
  }

  // Percent-based absolute placement for an inclusive-bbox rect on the board.
  function placeBox(el, r0, c0, r1, c1) {
    el.style.left = (c0 / cols() * 100) + '%';
    el.style.top = (r0 / rows() * 100) + '%';
    el.style.width = ((c1 - c0 + 1) / cols() * 100) + '%';
    el.style.height = ((r1 - r0 + 1) / rows() * 100) + '%';
  }

  // ---------- Persistence ----------

  function saveState() {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify({
        puzzle: state.puzzle,
        regions: state.regions,
        undo: state.undo,
        elapsed: state.elapsed,
        day: state.day,
        puzzleNo: state.puzzleNo,
        hintUsed: state.hintUsed,
      }));
    } catch (e) { /* storage full/unavailable — play on */ }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (!s || !s.puzzle || !Array.isArray(s.puzzle.clues)) return null;
      if (!Array.isArray(s.regions)) return null;
      return s;
    } catch (e) {
      return null;
    }
  }

  // ---------- Timer ----------

  function fmtTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function renderTimer() { timerEl.textContent = fmtTime(state.elapsed); }

  function startTimer() {
    if (timerId !== null || state.won) return;
    timerId = setInterval(() => {
      state.elapsed++;
      renderTimer();
      saveState();
    }, 1000);
  }

  function stopTimer() {
    if (timerId !== null) { clearInterval(timerId); timerId = null; }
  }

  function anyOverlayOpen() {
    return !rulesOverlay.hidden || !newOverlay.hidden || !levelsOverlay.hidden;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopTimer();
    else if (!state.won && !anyOverlayOpen()) startTimer();
  });

  // ---------- Rendering ----------

  function shapeAria(shape) {
    if (shape === 'square') return 'square';
    if (shape === 'wide') return 'wide rectangle';
    if (shape === 'tall') return 'tall rectangle';
    return 'any shape';
  }

  function buildBoard() {
    boardEl.innerHTML = '';
    cellEls = [];
    previewEl = null;
    hintOutlineEl = null;
    boardEl.style.setProperty('--rows', rows());
    boardEl.style.setProperty('--cols', cols());

    const clueAt = {};
    state.puzzle.clues.forEach((clue, i) => { clueAt[clue.r * cols() + clue.c] = i; });

    for (let r = 0; r < rows(); r++) {
      for (let c = 0; c < cols(); c++) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        if (c === cols() - 1) cell.classList.add('col-last');
        if (r === rows() - 1) cell.classList.add('row-last');
        cell.setAttribute('role', 'gridcell');

        const ci = clueAt[r * cols() + c];
        if (ci != null) {
          cell.appendChild(buildClue(state.puzzle.clues[ci], ci));
        }
        boardEl.appendChild(cell);
        cellEls.push(cell);
      }
    }
    renderRegions();
  }

  function buildClue(clue, i) {
    const tile = document.createElement('div');
    tile.className = 'clue ' + clue.shape;
    tile.style.setProperty('--hue', fabric(i)[0]);
    tile.textContent = clue.number !== null ? String(clue.number) : '?';

    const sizeTxt = clue.number !== null ? clue.number + ' cells' : 'any size';
    tile.setAttribute('aria-label', 'Clue: ' + shapeAria(clue.shape) + ', ' + sizeTxt);
    tile.setAttribute('role', 'img');
    return tile;
  }

  function cellIndex(r, c) { return r * cols() + c; }

  function renderRegions(added) {
    boardEl.querySelectorAll('.patch').forEach((el) => el.remove());
    state.regions.forEach((region, i) => {
      const el = document.createElement('div');
      el.className = 'patch ' + WEAVES[region.clueIndex % WEAVES.length] + (region === added ? ' new' : '');
      el.style.setProperty('--hue', fabric(region.clueIndex)[0]);
      el.style.setProperty('--i', i);
      placeBox(el, region.r0, region.c0, region.r1, region.c1);
      boardEl.appendChild(el);
    });
  }

  function setMessage(text, kind) {
    messageEl.textContent = text;
    messageEl.className = 'message' + (kind ? ' ' + kind : '');
  }

  function updateUndoBtn() {
    undoBtn.disabled = state.undo.length === 0 || state.won;
  }

  // ---------- Drawing interaction ----------

  function ownershipGrid() {
    const owner = new Int32Array(rows() * cols()).fill(-1);
    state.regions.forEach((region, i) => {
      for (let r = region.r0; r <= region.r1; r++) {
        for (let c = region.c0; c <= region.c1; c++) owner[cellIndex(r, c)] = i;
      }
    });
    return owner;
  }

  function regionAtCell(r, c) {
    for (let i = 0; i < state.regions.length; i++) {
      const reg = state.regions[i];
      if (r >= reg.r0 && r <= reg.r1 && c >= reg.c0 && c <= reg.c1) return i;
    }
    return -1;
  }

  function onPointerDown(ev) {
    if (state.won || anyOverlayOpen()) return;
    if (ev.button != null && ev.button !== 0) return; // left/primary only
    clearHint();
    const { r, c } = cellFromPoint(ev.clientX, ev.clientY);
    drag = {
      pointerId: ev.pointerId,
      startR: r, startC: c,
      startX: ev.clientX, startY: ev.clientY,
      moved: false,
      curRect: null,
    };
    try { boardEl.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    ev.preventDefault();
  }

  function onPointerMove(ev) {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    const dx = ev.clientX - drag.startX;
    const dy = ev.clientY - drag.startY;
    const { r, c } = cellFromPoint(ev.clientX, ev.clientY);
    const crossedCell = r !== drag.startR || c !== drag.startC;
    if (!drag.moved && (Math.hypot(dx, dy) > DRAG_THRESHOLD || crossedCell)) {
      drag.moved = true;
    }
    if (!drag.moved) return;

    const r0 = Math.min(drag.startR, r);
    const r1 = Math.max(drag.startR, r);
    const c0 = Math.min(drag.startC, c);
    const c1 = Math.max(drag.startC, c);
    drag.curRect = { r0, c0, r1, c1 };
    showPreview(drag.curRect);
  }

  function showPreview(rect) {
    if (!previewEl) {
      previewEl = document.createElement('div');
      previewEl.className = 'preview';
      boardEl.appendChild(previewEl);
    }
    placeBox(previewEl, rect.r0, rect.c0, rect.r1, rect.c1);
    const owner = ownershipGrid();
    const res = E.checkPlacement(rect, { ownership: owner, regions: state.regions }, state.puzzle);
    previewEl.classList.toggle('invalid', !res.valid);
    const area = (rect.r1 - rect.r0 + 1) * (rect.c1 - rect.c0 + 1);
    setMessage(area + (area === 1 ? ' square' : ' squares'), '');
  }

  function removePreview() {
    if (previewEl) { previewEl.remove(); previewEl = null; }
  }

  function onPointerUp(ev) {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    const wasDrag = drag.moved;
    const rect = drag.curRect;
    const startR = drag.startR;
    const startC = drag.startC;
    try { boardEl.releasePointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    drag = null;

    if (wasDrag && rect) {
      commitDraw(rect);
      removePreview();
    } else {
      removePreview();
      // No movement: treat as a tap. Delete a patch under the press.
      const ridx = regionAtCell(startR, startC);
      if (ridx !== -1) removeRegion(ridx);
    }
  }

  function onPointerCancel(ev) {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    drag = null;
    removePreview();
    setMessage('', '');
  }

  function commitDraw(rect) {
    const owner = ownershipGrid();
    const res = E.checkPlacement(rect, { ownership: owner, regions: state.regions }, state.puzzle);
    if (!res.valid) {
      setMessage(reasonText(res.rule), 'error');
      Feel.play('error');
      return;
    }
    // Find the contained clue to adopt its hue/index.
    const clueIndex = clueInRect(rect);
    const region = { r0: rect.r0, c0: rect.c0, r1: rect.r1, c1: rect.c1, clueIndex };
    state.regions.push(region);
    state.undo.push({ type: 'add', region });
    renderRegions(region);
    Feel.play('place');
    updateUndoBtn();
    setMessage('', '');
    saveState();
    checkWin();
  }

  function clueInRect(rect) {
    for (let r = rect.r0; r <= rect.r1; r++) {
      for (let c = rect.c0; c <= rect.c1; c++) {
        const ci = state.puzzle.clues.findIndex((cl) => cl.r === r && cl.c === c);
        if (ci !== -1) return ci;
      }
    }
    return -1;
  }

  function removeRegion(idx) {
    const region = state.regions[idx];
    state.regions.splice(idx, 1);
    state.undo.push({ type: 'remove', region });
    Feel.play('erase');
    renderRegions();
    updateUndoBtn();
    setMessage('', '');
    saveState();
  }

  function reasonText(rule) {
    switch (rule) {
      case 'noClue': return 'That rectangle has no clue. Each patch needs exactly one.';
      case 'multiClue': return 'That rectangle covers more than one clue. Each patch needs exactly one.';
      case 'area': return "That size doesn't match the clue's number.";
      case 'shape': return "That shape doesn't match the clue.";
      case 'overlap': return 'That would overlap another patch.';
      case 'outOfBounds': return 'That extends past the board.';
      default: return '';
    }
  }

  // ---------- Undo ----------

  function onUndo() {
    if (state.won) return;
    const action = state.undo.pop();
    if (!action) return;
    Feel.play('erase');
    if (action.type === 'clear') {
      state.regions = action.regions;
    } else if (action.type === 'add') {
      // Remove the matching region.
      const i = state.regions.findIndex((rg) => sameRect(rg, action.region));
      if (i !== -1) state.regions.splice(i, 1);
    } else {
      state.regions.push(action.region);
    }
    clearHint();
    renderRegions();
    updateUndoBtn();
    setMessage('', '');
    saveState();
  }

  function sameRect(a, b) {
    return a.r0 === b.r0 && a.c0 === b.c0 && a.r1 === b.r1 && a.c1 === b.c1;
  }

  // ---------- Clear ----------

  function clearBoard() {
    if (state.won || state.regions.length === 0) return;
    state.undo.push({ type: 'clear', regions: state.regions });
    state.regions = [];
    clearHint();
    renderRegions();
    updateUndoBtn();
    setMessage('', '');
    Feel.play('erase');
    saveState();
  }

  // ---------- Hint ----------

  function clearHint() {
    cellEls.forEach((cell) => cell.classList.remove('hint-clue'));
    if (hintOutlineEl) { hintOutlineEl.remove(); hintOutlineEl = null; }
    hintStage = 0;
    hintData = null;
  }

  function onHint() {
    if (state.won) return;
    if (hintStage === 0) {
      const h = E.hint({ regions: state.regions, ownership: ownershipGrid() }, state.puzzle);
      if (!h) return;
      state.hintUsed = true;
      hintData = h;
      hintStage = 1;
      const clue = state.puzzle.clues[h.clueIndex];
      cellEls[cellIndex(clue.r, clue.c)].classList.add('hint-clue');
      setMessage(h.reason, 'hint');
      Feel.play('hint');
      saveState();
    } else if (hintStage === 1) {
      // Stage 2: show the exact rectangle outline.
      hintStage = 2;
      const rect = hintData.rect;
      hintOutlineEl = document.createElement('div');
      hintOutlineEl.className = 'hint-outline';
      placeBox(hintOutlineEl, rect.r0, rect.c0, rect.r1, rect.c1);
      boardEl.appendChild(hintOutlineEl);
    } else {
      // Stage 3: auto-place the patch.
      const rect = hintData.rect;
      // If the player already placed something overlapping, undo guard: only
      // place if the cells are free.
      const owner = ownershipGrid();
      let free = true;
      for (let r = rect.r0; r <= rect.r1 && free; r++) {
        for (let c = rect.c0; c <= rect.c1; c++) {
          if (owner[cellIndex(r, c)] !== -1) { free = false; break; }
        }
      }
      clearHint();
      if (free) commitDraw({ r0: rect.r0, c0: rect.c0, r1: rect.r1, c1: rect.c1 });
    }
  }

  // ---------- Win ----------

  function checkWin() {
    const res = E.validate({ regions: state.regions }, state.puzzle);
    if (res.won) win();
  }

  function win() {
    state.won = true;
    stopTimer();
    clearHint();
    updateUndoBtn();
    hintBtn.disabled = true;

    let solves = 1;
    try {
      solves = (parseInt(localStorage.getItem(SOLVES_KEY) || '0', 10) || 0) + 1;
      localStorage.setItem(SOLVES_KEY, String(solves));
      localStorage.removeItem(STATE_KEY);
    } catch (e) { /* ignore */ }

    if (state.day !== null) days.markSolved(state.day, state.puzzleNo - 1);
    winTitle.textContent = boardName() + ' solved';
    winSub.textContent = 'In ' + fmtTime(state.elapsed) + ', ' + (solves === 1 ? 'your first solve' : solves + ' solved so far');
    setMessage('', '');

    setTimeout(() => {
      boardEl.classList.add('won');
      Feel.celebrate(boardEl, FABRICS.map((f) => f[0]));
      toolsEl.hidden = true;
      winPanel.hidden = false;
      newPuzzleBtn.focus();
    }, WIN_DELAY_MS);
  }

  // ---------- Share ----------

  // Build an emoji-grid representation of the solved quilt (spoiler-light:
  // shows the patch shapes by hue, not the clue numbers).
  function shareText() {
    const owner = ownershipGrid();
    const lines = [];
    for (let r = 0; r < rows(); r++) {
      let line = '';
      for (let c = 0; c < cols(); c++) {
        const ridx = owner[cellIndex(r, c)];
        line += ridx === -1 ? '\u{2B1C}' : fabric(state.regions[ridx].clueIndex)[1];
      }
      lines.push(line);
    }
    const head = 'Patches, ' + boardName() + ', solved in ' + fmtTime(state.elapsed);
    return head + '\n' + lines.join('\n');
  }

  function onShare() {
    const text = shareText();
    if (navigator.share) {
      navigator.share({ text }).catch(() => {});
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        const old = shareBtn.innerHTML;
        shareBtn.textContent = 'Copied!';
        setTimeout(() => { shareBtn.innerHTML = old; }, 1400);
      }).catch(() => {});
    }
  }

  // ---------- Puzzle lifecycle ----------

  const boardName = () => (state.day === null ? 'Puzzle ' + state.puzzleNo : days.label(state.day, state.puzzleNo - 1));

  function startPuzzle(puzzle, regions, undo, elapsed, day, puzzleNo, hintUsed) {
    state.puzzle = puzzle;
    state.day = day;
    state.puzzle._clueAt = null;
    state.regions = regions;
    state.undo = undo;
    state.elapsed = elapsed;
    state.puzzleNo = puzzleNo;
    state.won = false;
    state.hintUsed = !!hintUsed;

    clearHint();
    hintBtn.disabled = false;
    winPanel.hidden = true;
    toolsEl.hidden = false;
    boardEl.classList.remove('won');
    puzzleNoEl.textContent = boardName();
    newPuzzleBtn.textContent = 'Next ' + days.NAMES[day === null ? days.today() : day];
    boardSizeEl.textContent = puzzle.rows + ' by ' + puzzle.cols;
    buildBoard();
    setMessage('', '');
    updateUndoBtn();
    renderTimer();
    saveState();
    if (!document.hidden && !anyOverlayOpen()) startTimer();
  }

  function playDay(day, index) {
    stopTimer();
    newOverlay.hidden = true;
    levelsOverlay.hidden = true;
    startPuzzle({ ...PACK[day][index] }, [], [], 0, day, index + 1, false);
  }

  function newPuzzle() {
    if (state.day === null) playDay(days.today(), days.next(days.today(), -1));
    else playDay(state.day, days.next(state.day, state.puzzleNo - 1));
  }

  const days = window.Days({
    pack: PACK,
    key: DAYS_KEY,
    current: () => ({ day: state.day, index: state.puzzleNo - 1 }),
    play: playDay,
  });

  // Pick up a board that's under way; otherwise open today's weekday.
  function init() {
    const saved = loadState();
    if (saved && saved.regions.length) {
      startPuzzle(saved.puzzle, saved.regions, saved.undo || [], saved.elapsed || 0,
        Number.isInteger(saved.day) ? saved.day : null, saved.puzzleNo || 1, saved.hintUsed);
    } else {
      playDay(days.today(), days.next(days.today(), -1));
    }
  }

  // ---------- Overlays ----------

  function markSeenRules() {
    try { localStorage.setItem(SEEN_KEY, '1'); } catch (e) { /* ignore */ }
  }

  function openRules() {
    rulesOverlay.hidden = false;
    stopTimer();
    rulesOverlay.firstElementChild.focus();
  }

  function closeRules() {
    rulesOverlay.hidden = true;
    markSeenRules();
    if (!state.won && !anyOverlayOpen()) startTimer();
  }

  // Starting another board clears this one, so check first if it's under way.
  function askNew() {
    if (state.regions.length === 0) { newPuzzle(); return; }
    newOverlay.hidden = false;
    stopTimer();
    newCancelBtn.focus();
  }

  function closeNew() {
    newOverlay.hidden = true;
    if (!state.won && !anyOverlayOpen()) startTimer();
    newBtn.focus();
  }

  function openLevels() {
    levelsOverlay.hidden = false;
    days.show(state.day === null ? days.today() : state.day);
    stopTimer();
    levelsCloseBtn.focus({ preventScroll: true });
  }

  function closeLevels() {
    levelsOverlay.hidden = true;
    if (!state.won && !anyOverlayOpen()) startTimer();
    dayBtn.focus();
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!levelsOverlay.hidden) closeLevels();
      else if (!rulesOverlay.hidden) closeRules();
      else if (!newOverlay.hidden) closeNew();
    }
  });

  // ---------- Wiring ----------

  boardEl.addEventListener('pointerdown', onPointerDown);
  boardEl.addEventListener('pointermove', onPointerMove);
  boardEl.addEventListener('pointerup', onPointerUp);
  boardEl.addEventListener('pointercancel', onPointerCancel);
  // Suppress the native context menu on long-press (mobile).
  boardEl.addEventListener('contextmenu', (e) => e.preventDefault());

  undoBtn.addEventListener('click', onUndo);
  hintBtn.addEventListener('click', onHint);

  howBtn.addEventListener('click', openRules);
  rulesCloseBtn.addEventListener('click', closeRules);
  rulesOverlay.addEventListener('click', (e) => { if (e.target === rulesOverlay) closeRules(); });

  dayBtn.addEventListener('click', openLevels);
  levelsCloseBtn.addEventListener('click', closeLevels);
  levelsOverlay.addEventListener('click', (e) => { if (e.target === levelsOverlay) closeLevels(); });

  clearBtn.addEventListener('click', clearBoard);
  newBtn.addEventListener('click', askNew);
  newConfirmBtn.addEventListener('click', newPuzzle);
  newCancelBtn.addEventListener('click', closeNew);
  newOverlay.addEventListener('click', (e) => { if (e.target === newOverlay) closeNew(); });

  newPuzzleBtn.addEventListener('click', newPuzzle);
  shareBtn.addEventListener('click', onShare);

  init();

  // Show how to play on the very first visit.
  try {
    if (!localStorage.getItem(SEEN_KEY)) openRules();
  } catch (e) { /* ignore */ }

  // ---------- Debug handle (automated testing only) ----------
  window.__patches = {
    getPuzzle: () => state.puzzle,
    getRegions: () => state.regions.slice(),
    draw: (r0, c0, r1, c1) => commitDraw({ r0, c0, r1, c1 }),
    solveAll: () => {
      state.regions = [];
      for (const sol of state.puzzle.solution) {
        state.regions.push({ r0: sol.r0, c0: sol.c0, r1: sol.r1, c1: sol.c1, clueIndex: sol.clueIndex });
      }
      renderRegions();
      checkWin();
    },
    newPuzzle,
    playDay,
  };
})();
