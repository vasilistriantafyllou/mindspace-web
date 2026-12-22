// Mind Space offline support: keeps the app's own files so it opens without a connection.
const CACHE = 'mindspace-v74';
const FILES = ['./', 'index.html', 'three.min.js', 'config.js', 'dropbox.js', 'providers.js', 'pro.js', 'collab-core.js', 'collab.js', 'mindnode.js', 'manifest.json', 'fonts/Inter-Regular.woff2', 'fonts/Inter-SemiBold.woff2', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;   // Dropbox, fonts, PDF library: straight to the network
  // network first so updates arrive, cache as the fallback when offline
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
