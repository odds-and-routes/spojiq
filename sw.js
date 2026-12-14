const CACHE_NAME = 'spojiq-shell-v4';
const SHELL = ['./', './index.html', './css/style.css', './js/core.js', './js/app.js', './manifest.webmanifest', './assets/icon.svg'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Geocoding is always network-only. Never leave a stale "searching" response
  // or an old API result in the shell cache.
  if (url.pathname.endsWith('/api/geocode')) {
    event.respondWith(fetch(request));
    return;
  }
  // Timetable status is network-first so the expiration monitor is never hidden by a stale cache.
  if (url.pathname.endsWith('/schedule-status.json')) {
    const stableStatusKey = new Request(new URL('./data/schedule-status.json', self.registration.scope).href);
    event.respondWith(fetch(request).then(response => {
      if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put(stableStatusKey, response.clone()));
      return response;
    }).catch(() => caches.match(stableStatusKey)));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put('./index.html', response.clone()));
      return response;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  // Network-first for app assets: new GitHub Pages deployments must not be hidden by old cached JS/CSS.
  if (/\.(css|js|svg|webmanifest)$/.test(url.pathname)) {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
      return response;
    }).catch(() => caches.match(request)));
    return;
  }
  event.respondWith(caches.match(request).then(cached => cached || fetch(request)));
});
