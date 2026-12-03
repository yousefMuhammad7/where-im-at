const V = 'wia-v6';
const PUSH_API = 'https://where-im-at-push.yousefmuhammad217.workers.dev';

self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || !r.url.startsWith(self.location.origin)) return;
  e.respondWith(
    fetch(r, { cache: 'no-cache' }).then(res => { const c = res.clone(); caches.open(V).then(ca => ca.put(r, c)); return res; })
      .catch(() => caches.match(r).then(m => m || caches.match('./index.html')))
  );
});

// pushes arrive empty on purpose: fetch the line the worker prepared
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let title = "Where I'm At", body = 'افتح التطبيق وشوف مهامك.';
    try {
      const r = await fetch(PUSH_API + '/msg?t=' + Date.now(), { cache: 'no-store' });
      const j = await r.json();
      if (j && j.title) title = j.title;
      if (j && j.body) body = j.body;
    } catch (err) {}
    await self.registration.showNotification(title, {
      body,
      icon: './icons/icon-192-v2.png',
      badge: './icons/badge-96-v3.png',
      dir: 'rtl',
      lang: 'ar',
      tag: 'wia-nudge',
      renotify: true,
      data: { url: './#/' },
    });
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './#/';
  e.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (c.url.indexOf(self.registration.scope) === 0) { try { await c.focus(); } catch (err) {} return; }
    }
    await clients.openWindow(url);
  })());
});
