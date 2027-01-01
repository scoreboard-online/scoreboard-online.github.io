const cacheName = 'stolny-tenis-v44';
const voiceRuntimeCache = 'scoreboard-offline-runtime-v1';
const voiceRuntime = new URL('./offline-model/', self.location.href).href;
const files = ['./', './index.html', './style.css', './app.js', './score.js', './matches.js', './language.js',
  './offline-voice.js', './offline-voice-worker.js', './offline-voice-capture.js', './install.html', './install.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('stolny-tenis-') && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (event.request.url.startsWith(voiceRuntime)) {
    event.respondWith(caches.open(voiceRuntimeCache).then(async cache => {
      const saved = await cache.match(event.request);
      if (saved) return saved;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    }));
    return;
  }
  if (url.origin !== self.location.origin || url.pathname.endsWith('/api/results')) return;
  event.respondWith(caches.open(cacheName).then(async cache => {
    try {
      return await fetch(event.request, { signal: AbortSignal.timeout(2500) });
    } catch {
      return await cache.match(event.request, { ignoreSearch: true })
        || (event.request.mode === 'navigate' && await cache.match('./index.html'))
        || Response.error();
    }
  }));
});
