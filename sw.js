// Card Float service worker.
// Pages are fetched network-first so new versions show up right away;
// the cached copy is only used when you're offline.
const VERSION = 'cardfloat-v8';
const CORE = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== 'cardfloat-share').map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  // Share target: a backup file shared to the app arrives as a POST. Park it, then open the app to import it.
  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      try {
        const form = await req.formData();
        const file = form.get('backup');
        if (file && file.size) await (await caches.open('cardfloat-share')).put('shared-file', new Response(file));
      } catch (e) {}
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scopePath = new URL(self.registration.scope).pathname;
  // Leave other apps hosted in sub-folders (e.g. doable/) to their own service worker.
  if (url.origin === self.location.origin && url.pathname.startsWith(scopePath)) {
    const rest = url.pathname.slice(scopePath.length);
    if (rest.includes('/') && !rest.startsWith('icons/')) return;
  }

  // Pages: network first, fall back to cache when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(VERSION).then(c => c.put('./index.html', copy));
        return res;
      }).catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Fonts and own static files: cache first, refresh in the background.
  const sameOrigin = url.origin === self.location.origin;
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (sameOrigin || isFont) {
    event.respondWith(
      caches.match(req).then(hit => {
        const net = fetch(req).then(res => {
          if (res && (res.ok || res.type === 'opaque')) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
          return res;
        }).catch(() => hit);
        return hit || net;
      })
    );
  }
});

// Re-download the app shell so the offline copy stays current.
function refreshShell() {
  return caches.open(VERSION).then(c => c.addAll(CORE)).catch(() => {});
}

// Periodic Background Sync: the installed app refreshes itself about once a day.
self.addEventListener('periodicsync', event => {
  if (event.tag === 'refresh-app') event.waitUntil(refreshShell());
});

// Background Sync: if a refresh failed while offline, retry once the connection is back.
self.addEventListener('sync', event => {
  if (event.tag === 'refresh-app') event.waitUntil(refreshShell());
});

// Push notifications: shows a reminder when a push message arrives (needs a push server to send them).
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data && event.data.text() }; }
  event.waitUntil(self.registration.showNotification(data.title || 'Card Float', {
    body: data.body || 'A card payment is due soon.',
    icon: 'icons/icon-192.png',
    badge: 'icons/favicon-32.png',
    data: { url: data.url || './?tab=spends' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data && event.notification.data.url || './', self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if ('focus' in c) { c.navigate(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
