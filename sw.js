/* Patches service worker — cache-first, versioned, all paths relative so the
 * app works under a GitHub Pages subpath (e.g. /patches-game/). The install
 * step precaches EVERY asset, so after the first load the app runs fully
 * offline. Cache-first means instant loads; bump CACHE to ship an update. */
'use strict';

const CACHE = 'patches-v5';
const ASSETS = [
  './',
  './index.html',
  './css/shell.css',
  './css/game.css',
  './fonts/figtree.woff2',
  './js/engine.js',
  './js/vendor/zzfx.js',
  './js/vendor/confetti.js',
  './js/feel.js',
  './js/weekdays.js',
  './js/days.js',
  './js/app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      // cache: 'reload' bypasses the HTTP cache so a new SW never pins
      // stale files served under GitHub Pages' max-age.
      .then((cache) => cache.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      // Not precached (e.g. navigation under the scope): fetch, cache same-origin
      // GETs for next time, and fall back to the cached shell when offline.
      return fetch(event.request)
        .then((res) => {
          if (res.ok && new URL(event.request.url).origin === self.location.origin) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => {
          if (event.request.mode === 'navigate') return caches.match('./index.html');
          // Explicit offline response so respondWith never resolves to undefined.
          return new Response('', { status: 504, statusText: 'Offline' });
        });
    })
  );
});
