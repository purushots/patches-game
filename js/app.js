/* Patches — UI layer. State machine, rendering, drag-to-draw input, timer,
 * undo, hint, win flow, persistence. All puzzle logic lives in js/engine.js
 * (window.PatchesEngine). */
(function () {
  'use strict';

  const E = window.PatchesEngine;

  const STATE_KEY = 'patches.state.v1';
  const NO_KEY = 'patches.puzzleNo';
  const SOLVES_KEY = 'patches.solves';
  const SEEN_KEY = 'patches.seenRules';

  const WIN_DELAY_MS = 700;      // let the flourish play before the overlay
  const DRAG_THRESHOLD = 6;      // px movement before a press counts as a drag

  const WIN_LINES = ['All patched up!', 'Tiled it!', 'Quilt complete!', 'Nicely pieced!'];

  // Ten vivid patch hues (aesthetic only), assigned per clue.
  const HUES = [
    '#1E90FF', '#6C4DF2', '#E23B3B', '#F07A1A', '#0E9BAE',
    '#0E8C7C', '#C49000', '#E03A78', '#1FA85A', '#A81E9E',
  ];

  // Shape badge mini-glyphs (white), drawn in the corner of shape-constrained clues.
  const SHAPE_BADGE = {
    square: '<svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" rx="1"/></svg>',
    wide: '<svg viewBox="0 0 10 10"><rect x="0.5" y="2.5" width="9" height="5" rx="1"/></svg>',
    tall: '<svg viewBox="0 0 10 10"><rect x="2.5" y="0.5" width="5" height="9" rx="1"/></svg>',
  };

  // ---------- DOM ----------

  const $ = (id) => document.getElementById(id);
  const boardEl = $('board');
  const messageEl = $('message');
  const timerEl = $('timer');
  const puzzleNoEl = $('puzzleNo');
  const chipEl = $('difficultyChip');
  const undoBtn = $('undoBtn');
  const hintBtn = $('hintBtn');
  const howBtn = $('howBtn');
  const menuBtn = $('menuBtn');
  const footerHowBtn = $('footerHowBtn');
  const resetBtn = $('resetBtn');
  const newBtn = $('newBtn');
  const cover = $('cover');
  const startBtn = $('startBtn');
  const coverHowBtn = $('coverHowBtn');
  const rulesOverlay = $('rulesOverlay');
  const rulesCloseBtn = $('rulesCloseBtn');
  const menuOverlay = $('menuOverlay');
  const menuNewBtn = $('menuNewBtn');
  const menuResetBtn = $('menuResetBtn');
  const menuHowBtn = $('menuHowBtn');
  const menuCloseBtn = $('menuCloseBtn');
  const menuStats = $('menuStats');
  const winOverlay = $('winOverlay');
  const winTitle = $('winTitle');
  const winTime = $('winTime');
  const winSolves = $('winSolves');
  const shareBtn = $('shareBtn');
  const newPuzzleBtn = $('newPuzzleBtn');

  // ---------- State ----------

  const state = {
    puzzle: null,
    regions: [],      // committed patches: { r0, c0, r1, c1, clueIndex }
    undo: [],         // action log: { type:'add'|'remove', region }
    elapsed: 0,
    puzzleNo: 1,
    won: false,
    started: false,
    hintUsed: false,
  };

  let hueByClue = [];      // clueIndex -> hue string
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
    if (!state.started) return;
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify({
        puzzle: state.puzzle,
        regions: state.regions,
        undo: state.undo,
        elapsed: state.elapsed,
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
    if (timerId !== null || state.won || !state.started) return;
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
    return !rulesOverlay.hidden || !menuOverlay.hidden || !winOverlay.hidden || !cover.hidden;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopTimer();
    else if (!state.won && !anyOverlayOpen()) startTimer();
  });

  // ---------- Rendering ----------

  function assignHues() {
    hueByClue = state.puzzle.clues.map((_, i) => HUES[i % HUES.length]);
  }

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
    const hue = hueByClue[i];
    const tile = document.createElement('div');
    const constrained = clue.shape !== 'freeform';
    tile.className = 'clue ' + (constrained ? 'solid' : 'dashed');
    tile.style.setProperty('--hue', hue);

    if (clue.number !== null) {
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(clue.number);
      tile.appendChild(num);
    } else {
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = '?';
      tile.appendChild(num);
    }

    if (constrained && SHAPE_BADGE[clue.shape]) {
      const badge = document.createElement('span');
      badge.className = 'shape-badge';
      badge.innerHTML = SHAPE_BADGE[clue.shape];
      tile.appendChild(badge);
    }

    const sizeTxt = clue.number !== null ? clue.number + ' cells' : 'any size';
    tile.setAttribute('aria-label', 'Clue: ' + shapeAria(clue.shape) + ', ' + sizeTxt);
    tile.setAttribute('role', 'img');
    return tile;
  }

  function cellIndex(r, c) { return r * cols() + c; }

  function renderRegions() {
    // Remove existing patch overlays.
    boardEl.querySelectorAll('.patch').forEach((el) => el.remove());
    state.regions.forEach((region, i) => {
      const hue = hueByClue[region.clueIndex];
      const el = document.createElement('div');
      el.className = 'patch';
      el.style.setProperty('--hue', hue);
      placeBox(el, region.r0, region.c0, region.r1, region.c1);
      el.dataset.index = String(i);

      const count = document.createElement('span');
      count.className = 'count';
      count.textContent = String((region.r1 - region.r0 + 1) * (region.c1 - region.c0 + 1));
      el.appendChild(count);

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
    if (state.won || !state.started || anyOverlayOpen()) return;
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
  }

  function commitDraw(rect) {
    const owner = ownershipGrid();
    const res = E.checkPlacement(rect, { ownership: owner, regions: state.regions }, state.puzzle);
    if (!res.valid) {
      // Brief reject nudge, then vanish (nothing is placed).
      if (previewEl) {
        previewEl.classList.add('nudge');
      }
      const reason = reasonText(res.rule);
      if (reason) setMessage(reason, 'error');
      return;
    }
    // Find the contained clue to adopt its hue/index.
    const clueIndex = clueInRect(rect);
    const region = { r0: rect.r0, c0: rect.c0, r1: rect.r1, c1: rect.c1, clueIndex };
    state.regions.push(region);
    state.undo.push({ type: 'add', region });
    renderRegions();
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
    renderRegions();
    updateUndoBtn();
    setMessage('', '');
    saveState();
  }

  function reasonText(rule) {
    switch (rule) {
      case 'noClue': return 'That rectangle has no clue — each patch needs exactly one.';
      case 'multiClue': return 'That rectangle covers more than one clue — each patch needs exactly one.';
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
    if (action.type === 'add') {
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

  // ---------- Reset ----------

  function resetBoard() {
    state.regions = [];
    state.undo = [];
    state.elapsed = 0;
    state.won = false;
    clearHint();
    renderRegions();
    updateUndoBtn();
    setMessage('', '');
    renderTimer();
    saveState();
    stopTimer();
    if (!anyOverlayOpen()) startTimer();
  }

  // ---------- Hint ----------

  function clearHint() {
    cellEls.forEach((cell) => cell.classList.remove('hint-clue'));
    if (hintOutlineEl) { hintOutlineEl.remove(); hintOutlineEl = null; }
    hintStage = 0;
    hintData = null;
  }

  function onHint() {
    if (state.won || !state.started) return;
    if (hintStage === 0) {
      const h = E.hint({ regions: state.regions, ownership: ownershipGrid() }, state.puzzle);
      if (!h) return;
      state.hintUsed = true;
      hintData = h;
      hintStage = 1;
      const clue = state.puzzle.clues[h.clueIndex];
      cellEls[cellIndex(clue.r, clue.c)].classList.add('hint-clue');
      setMessage(h.reason, 'hint');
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

    // Board flourish: staggered pulse over the patches.
    const patchEls = Array.from(boardEl.querySelectorAll('.patch'));
    patchEls.forEach((el, i) => {
      el.style.animationDelay = (i * 55) + 'ms';
      el.classList.add('win-pulse');
    });

    winTitle.textContent = WIN_LINES[Math.floor(Math.random() * WIN_LINES.length)];
    winTime.textContent = 'Solved in ' + fmtTime(state.elapsed);
    winSolves.textContent = solves === 1
      ? 'Your first solve — welcome to Patches.'
      : solves + ' puzzles solved';
    setMessage('', '');

    setTimeout(() => {
      winOverlay.hidden = false;
      newPuzzleBtn.focus();
    }, WIN_DELAY_MS);
  }

  // ---------- Share ----------

  // Build an emoji-grid representation of the solved quilt (spoiler-light:
  // shows the patch shapes by hue, not the clue numbers).
  const HUE_EMOJI = {
    '#1E90FF': '\u{1F7E6}', // blue
    '#6C4DF2': '\u{1F7EA}', // purple
    '#E23B3B': '\u{1F7E5}', // red
    '#F07A1A': '\u{1F7E7}', // orange
    '#0E9BAE': '\u{1F7E6}', // cyan -> blue square
    '#0E8C7C': '\u{1F7E9}', // teal -> green square
    '#C49000': '\u{1F7E8}', // amber -> yellow
    '#E03A78': '\u{1F7EA}', // pink -> purple
    '#1FA85A': '\u{1F7E9}', // green
    '#A81E9E': '\u{1F7EA}', // magenta -> purple
  };

  function shareText() {
    const owner = ownershipGrid();
    const lines = [];
    for (let r = 0; r < rows(); r++) {
      let line = '';
      for (let c = 0; c < cols(); c++) {
        const ridx = owner[cellIndex(r, c)];
        const hue = ridx === -1 ? null : hueByClue[state.regions[ridx].clueIndex];
        line += hue ? (HUE_EMOJI[hue] || '\u{2B1C}') : '\u{2B1C}';
      }
      lines.push(line);
    }
    const head = 'Patches #' + state.puzzleNo + ' — solved in ' + fmtTime(state.elapsed);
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

  function startPuzzle(puzzle, regions, undo, elapsed, puzzleNo, hintUsed, started) {
    state.puzzle = puzzle;
    state.puzzle._clueAt = null;
    state.regions = regions;
    state.undo = undo;
    state.elapsed = elapsed;
    state.puzzleNo = puzzleNo;
    state.won = false;
    state.hintUsed = !!hintUsed;
    state.started = !!started;

    assignHues();
    clearHint();
    hintBtn.disabled = false;
    winOverlay.hidden = true;
    puzzleNoEl.textContent = '#' + puzzleNo;
    if (chipEl) chipEl.textContent = puzzle.rows + '×' + puzzle.cols;
    buildBoard();
    setMessage('', '');
    updateUndoBtn();
    renderTimer();
    saveState();
    if (state.started && !document.hidden && !anyOverlayOpen()) startTimer();
  }

  function newPuzzle() {
    stopTimer();
    winOverlay.hidden = true;
    menuOverlay.hidden = true;
    let no = 1;
    try {
      no = (parseInt(localStorage.getItem(NO_KEY) || '0', 10) || 0) + 1;
      localStorage.setItem(NO_KEY, String(no));
    } catch (e) { /* ignore */ }
    const puzzle = E.generatePuzzle();
    // A fresh puzzle starts immediately playable (no cover replay).
    startPuzzle(puzzle, [], [], 0, no, false, true);
  }

  function init() {
    const saved = loadState();
    if (saved) {
      startPuzzle(saved.puzzle, saved.regions || [], saved.undo || [],
        saved.elapsed || 0, saved.puzzleNo || 1, saved.hintUsed, true);
      cover.hidden = true;
    } else {
      // First load (or no saved run): generate, show the cover until Start.
      stopTimer();
      let no = 1;
      try {
        no = (parseInt(localStorage.getItem(NO_KEY) || '0', 10) || 0) + 1;
        localStorage.setItem(NO_KEY, String(no));
      } catch (e) { /* ignore */ }
      const puzzle = E.generatePuzzle();
      startPuzzle(puzzle, [], [], 0, no, false, false);
      cover.hidden = false;
    }
  }

  // ---------- Overlays ----------

  function beginPlay() {
    cover.hidden = true;
    state.started = true;
    saveState();
    if (!document.hidden && !anyOverlayOpen()) startTimer();
  }

  function markSeenRules() {
    try { localStorage.setItem(SEEN_KEY, '1'); } catch (e) { /* ignore */ }
  }

  function openRules() {
    rulesOverlay.hidden = false;
    stopTimer();
    rulesCloseBtn.focus();
  }

  function closeRules() {
    rulesOverlay.hidden = true;
    markSeenRules();
    if (!state.won && !cover.hidden) return; // still on cover; timer waits for Start
    if (!state.won && !anyOverlayOpen()) startTimer();
  }

  function openMenu() {
    let solves = 0;
    try { solves = parseInt(localStorage.getItem(SOLVES_KEY) || '0', 10) || 0; } catch (e) { /* */ }
    menuStats.textContent = solves > 0
      ? solves + (solves === 1 ? ' puzzle solved' : ' puzzles solved')
      : 'No puzzles solved yet';
    menuOverlay.hidden = false;
    stopTimer();
    menuCloseBtn.focus();
  }

  function closeMenu() {
    menuOverlay.hidden = true;
    if (!state.won && !anyOverlayOpen()) startTimer();
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!rulesOverlay.hidden) closeRules();
      else if (!menuOverlay.hidden) closeMenu();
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
  footerHowBtn.addEventListener('click', openRules);
  menuHowBtn.addEventListener('click', () => { closeMenu(); openRules(); });
  coverHowBtn.addEventListener('click', openRules);
  rulesCloseBtn.addEventListener('click', closeRules);
  rulesOverlay.addEventListener('click', (e) => { if (e.target === rulesOverlay) closeRules(); });

  menuBtn.addEventListener('click', openMenu);
  menuCloseBtn.addEventListener('click', closeMenu);
  menuOverlay.addEventListener('click', (e) => { if (e.target === menuOverlay) closeMenu(); });
  menuNewBtn.addEventListener('click', newPuzzle);
  menuResetBtn.addEventListener('click', () => { closeMenu(); resetBoard(); });

  resetBtn.addEventListener('click', resetBoard);
  newBtn.addEventListener('click', newPuzzle);

  startBtn.addEventListener('click', beginPlay);
  newPuzzleBtn.addEventListener('click', newPuzzle);
  shareBtn.addEventListener('click', onShare);

  init();

  // Auto-show how-to-play on the very first visit (over the cover).
  try {
    if (!localStorage.getItem(SEEN_KEY)) openRules();
  } catch (e) { /* ignore */ }

  // ---------- Debug handle (automated testing only) ----------
  window.__patches = {
    getPuzzle: () => state.puzzle,
    getRegions: () => state.regions.slice(),
    draw: (r0, c0, r1, c1) => { beginPlay(); commitDraw({ r0, c0, r1, c1 }); },
    solveAll: () => {
      beginPlay();
      state.regions = [];
      for (const sol of state.puzzle.solution) {
        state.regions.push({ r0: sol.r0, c0: sol.c0, r1: sol.r1, c1: sol.c1, clueIndex: sol.clueIndex });
      }
      renderRegions();
      checkWin();
    },
    newPuzzle,
    start: beginPlay,
  };
})();
