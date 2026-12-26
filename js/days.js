/* Weekday packs: which boards are solved, which comes next, and the chooser.
 * Shared by Queens, Tango and Patches; the same file ships in all three repos. */
(function () {
  'use strict';

  const NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  // pack: seven lists of boards, Monday first. key: where solved boards are kept.
  // The other options drive the sheet: current() gives { day, index }, play(day,
  // index) opens a board, and original (optional) is the older numbered campaign:
  // { total, max(), current(), play(level) }.
  window.Days = function (options) {
    const { pack, key, current, play, original } = options;
    const $ = (id) => document.getElementById(id);
    const tabs = $('dayTabs');
    const grid = $('levelsGrid');
    const playBtn = $('playDayBtn');
    let shown = 0; // 0..6, or 7 for the original levels

    function solved() {
      try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { return {}; }
    }
    function markSolved(day, index) {
      const all = solved();
      if ((all[day] || []).includes(index)) return;
      all[day] = (all[day] || []).concat(index);
      try { localStorage.setItem(key, JSON.stringify(all)); } catch (e) { /* play on */ }
    }

    // The next unsolved board after `from`, wrapping round; pass -1 to start at the top.
    function next(day, from) {
      const list = solved()[day] || [];
      const total = pack[day].length;
      for (let k = 1; k <= total; k++) {
        const i = (from + k) % total;
        if (!list.includes(i)) return i;
      }
      return (from + 1) % total;
    }

    function tile(n, label, state, onClick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'level-tile' + state.split(' ').filter(Boolean).map((s) => ' ' + s).join('');
      btn.textContent = String(n);
      btn.setAttribute('aria-label', label + ' ' + n + (state ? ', ' + state.replace(' ', ', ') : ''));
      btn.disabled = state === 'locked';
      btn.addEventListener('click', onClick);
      grid.appendChild(btn);
    }

    function show(day) {
      shown = day;
      [...tabs.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === day)));
      grid.innerHTML = '';
      if (day === 7) {
        const now = original.current();
        for (let n = 1; n <= original.total; n++) {
          tile(n, 'Level', n > original.max() ? 'locked' : n === now ? 'current' : '', () => original.play(n));
        }
        playBtn.textContent = 'Play level ' + original.max();
      } else {
        const now = current();
        const list = solved()[day] || [];
        pack[day].forEach((_, i) => {
          const state = [list.includes(i) ? 'solved' : '', now.day === day && now.index === i ? 'current' : ''].filter(Boolean).join(' ');
          tile(i + 1, NAMES[day], state, () => play(day, i));
        });
        playBtn.textContent = 'Play ' + NAMES[day] + ' ' + (next(day, -1) + 1);
      }
      const here = grid.querySelector('.current') ||
        (day === 7 ? grid.children[original.max() - 1] : grid.querySelector('.level-tile:not(.solved)'));
      grid.scrollTop = here ? here.offsetTop - (grid.clientHeight - here.clientHeight) / 2 : 0;
    }

    NAMES.concat(original ? 'Original levels' : []).forEach((name, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = i < 7 ? name.slice(0, 3) : name;
      btn.setAttribute('aria-label', name);
      btn.addEventListener('click', () => show(i));
      tabs.appendChild(btn);
    });
    playBtn.addEventListener('click', () => {
      if (shown === 7) original.play(original.max());
      else play(shown, next(shown, -1));
    });

    return {
      NAMES,
      today: () => (new Date().getDay() + 6) % 7,
      label: (day, index) => NAMES[day] + ' ' + (index + 1),
      markSolved,
      next,
      show,
    };
  };
})();
