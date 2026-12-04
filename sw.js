const V = 'wia-v9';
const PUSH_API = 'https://where-im-at-push.yousefmuhammad217.workers.dev';

self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
function sdb(){ return new Promise((res,rej)=>{ const r=indexedDB.open('wia-files',1); r.onupgradeneeded=()=>{ const db=r.result; if(!db.objectStoreNames.contains('f')) db.createObjectStore('f'); }; r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
function sput(db,k,v){ return new Promise((res,rej)=>{ const t=db.transaction('f','readwrite'); t.objectStore('f').put(v,k); t.oncomplete=()=>res(); t.onerror=()=>rej(t.error); }); }
async function handleShare(req){
  const target = new URL('./#/save', self.registration.scope);
  try {
    const form = await req.formData();
    const id = 'sh' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const files = (form.getAll('files') || []).filter(f => f && typeof f !== 'string' && f.size);
    const meta = { id, title: String(form.get('title') || ''), text: String(form.get('text') || ''), link: String(form.get('url') || ''), files: [] };
    const db = await sdb();
    for (let i = 0; i < files.length; i++) {
      const f = files[i]; const key = 'share-' + id + '-' + i;
      await sput(db, key, f);
      meta.files.push({ key, name: f.name || ('image' + i), type: f.type || '', size: f.size });
    }
    await sput(db, 'share-meta-' + id, new Blob([JSON.stringify(meta)], { type: 'application/json' }));
    return Response.redirect(target.href + '?shared=' + id, 303);
  } catch (err) {
    return Response.redirect(target.href + '?shared=', 303);
  }
}

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method === 'POST' && r.url.startsWith(self.location.origin) && new URL(r.url).pathname.endsWith('/share')) { e.respondWith(handleShare(r)); return; }
  if (r.method !== 'GET' || !r.url.startsWith(self.location.origin)) return;
  if (r.headers.get('range') || /\.(webm|mp4)(\?|$)/.test(r.url)) return;
  const u = new URL(r.url);
  const shell = r.mode === 'navigate' || /\/(index\.html|sw\.js)?$/.test(u.pathname) || u.pathname.endsWith('/sw.js');
  const store = (res) => { if (res && res.status === 200) { const c = res.clone(); caches.open(V).then(ca => ca.put(r, c)); } return res; };
  if (shell) {
    // page shell: newest from network, but never wait more than 2.5s for it
    e.respondWith(new Promise(resolve => {
      let done = false;
      const t = setTimeout(() => { caches.match(r).then(m => { if (m && !done) { done = true; resolve(m); } }); }, 2500);
      fetch(r, { cache: 'no-cache' }).then(res => { clearTimeout(t); store(res); if (!done) { done = true; resolve(res); } })
        .catch(() => { clearTimeout(t); caches.match(r).then(m => m || caches.match('./index.html')).then(m => { if (!done) { done = true; resolve(m || Response.error()); } }); });
    }));
    return;
  }
  // assets: instant from cache, refreshed in the background
  e.respondWith(caches.match(r).then(m => {
    const net = fetch(r, { cache: 'no-cache' }).then(store).catch(() => m);
    return m || net.then(x => x || Response.error());
  }));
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
      if (j && j.item && j.item.id && j.item.t) {
        try {
          const db = await sdb();
          await sput(db, 'inbox-' + String(j.item.id).slice(0, 60), new Blob([JSON.stringify(j.item)], { type: 'application/json' }));
          const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
          for (const c of all) { if (c.url.indexOf(self.registration.scope) === 0) { try { c.postMessage({ type: 'wia-item' }); } catch (err) {} } }
        } catch (err) {}
      }
    } catch (err) {}
    await self.registration.showNotification(title, {
      body,
      icon: './icon-192.png',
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
