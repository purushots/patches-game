/* Sound, confetti and arrow-key movement shared by Queens, Tango and Patches.
 * The same file ships in all three repos. Uses vendor/zzfx.js and vendor/confetti.js. */
(function () {
  'use strict';

  const SOUND_KEY = 'puzzles.sound'; // the games share an origin, so this covers all three
  const btn = document.getElementById('soundBtn');
  let on = true;
  try { on = localStorage.getItem(SOUND_KEY) !== 'off'; } catch (e) { /* default on */ }

  // ZzFX parameters: volume, randomness, frequency, attack, sustain, release, shape
  const SOUNDS = {
    mark: [[0.25, 0, 520, 0, 0.005, 0.03, 1]],
    place: [[0.5, 0, 392, 0.005, 0.03, 0.12, 1]],
    alt: [[0.5, 0, 294, 0.005, 0.03, 0.14, 1]],
    erase: [[0.3, 0, 240, 0, 0.01, 0.05, 1]],
    error: [[0.4, 0, 130, 0.01, 0.05, 0.12, 1]],
    hint: [[0.35, 0, 659, 0.01, 0.04, 0.2, 0]],
    win: [523, 659, 784, 1047].map((f) => [0.5, 0, f, 0.005, 0.08, 0.3, 1]),
  };

  function play(name) {
    if (!on) return;
    try {
      if (zzfxX.state !== 'running') zzfxX.resume();
      SOUNDS[name].forEach((p, i) => setTimeout(() => zzfx(...p), i * 110));
    } catch (e) { /* no audio available */ }
  }

  function celebrate(boardEl, colors) {
    play('win');
    const b = boardEl.getBoundingClientRect();
    window.confetti({
      particleCount: 90, spread: 80, startVelocity: 38, ticks: 160, colors,
      shapes: ['square'], disableForReducedMotion: true,
      origin: { x: (b.left + b.width / 2) / innerWidth, y: (b.top + b.height * 0.6) / innerHeight },
    });
  }

  function renderSound() {
    btn.setAttribute('aria-pressed', String(on));
    btn.querySelector('use').setAttribute('href', on ? '#i-sound' : '#i-mute');
  }

  btn.addEventListener('click', () => {
    on = !on;
    try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch (e) { /* ignore */ }
    renderSound();
    play('place');
  });
  renderSound();

  // Arrow keys move focus around a square grid of cell buttons.
  function arrowKeys(boardEl, getCells, getSize) {
    boardEl.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
      const i = getCells().indexOf(document.activeElement);
      if (!step || i < 0) return;
      e.preventDefault();
      const n = getSize();
      const r = Math.floor(i / n) + step[0];
      const c = (i % n) + step[1];
      if (r >= 0 && r < n && c >= 0 && c < n) getCells()[r * n + c].focus();
    });
  }

  window.Feel = { play, celebrate, arrowKeys };
})();
