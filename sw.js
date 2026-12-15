// Landscape service worker: the app shell loads offline; API calls always go to the network.
const CACHE = 'landscape-v6';
const SHELL = ['/', '/index.html', '/finance.js', '/value-screen.js', '/return-screen.js', '/compare-screen.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/') || url.origin !== location.origin) return;
  // Legal pages must load as themselves, with no sign-in and no app-shell fallback.
  if (/^\/(privacy|terms)(\.html)?\/?$/.test(url.pathname)) return;
  // OAuth returns carry a one-time code. Do not cache that URL or serve a stale shell for it.
  if (url.searchParams.get('auth') === 'callback' || url.searchParams.has('code') || url.searchParams.has('access_token') || url.searchParams.has('error')) return;
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request).then(m => m || caches.match('/index.html'))));
});
