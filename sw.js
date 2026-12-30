/* ZUSMO service worker (v19): cache aset + halaman offline + push notification.
   Letakkan di root situs (sejajar index.html). Bagian push dan notificationclick tidak berubah dari v12. v19: halaman selalu diambil no-store; probe update (?kzv=) tidak di-cache. */
const V = 'v19';
const CACHE_PAGES = 'zusmo-pages-' + V;
const CACHE_ASSETS = 'zusmo-assets-' + V;
const ICON = '/webp-assets/lainnya/icon-192.png';
const BADGE = '/webp-assets/lainnya/badge-96.png'; // PNG monokrom transparan 96x96 (pengganti huruf "W")
const MAX_ASSETS = 200;
/* Hanya host statis ini yang boleh di-cache dari luar. Supabase, API, dan host lain tidak pernah disentuh. */
const CDN_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com', 'cdn.jsdelivr.net'];
const NO_CACHE_EXT = /\.(mp4|webm|mp3|m4a)$/i;

const OFFLINE_HTML = '<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title><style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;background:#0b0b0d;color:#fff;font:600 16px/1.5 system-ui,sans-serif;text-align:center;padding:24px;box-sizing:border-box}p{margin:0 0 6px;font-size:20px}small{display:block;color:#9a9aa2;font-weight:500;margin-bottom:18px}button{border:0;border-radius:12px;background:#ff2b2b;color:#fff;font:inherit;padding:11px 22px}</style></head><body><div><p>Kamu sedang offline</p><small>Periksa koneksi internet, lalu coba lagi.</small><button onclick="location.reload()">Coba lagi</button></div></body></html>';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const keep = [CACHE_PAGES, CACHE_ASSETS];
  const names = await caches.keys();
  await Promise.all(names.filter((n) => n.indexOf('zusmo-') === 0 && keep.indexOf(n) < 0).map((n) => caches.delete(n)));
  await self.clients.claim();
})()));

function pageKey(url) { return new Request(url.origin + url.pathname); }
function cacheable(res) { return res && (res.ok || res.type === 'opaque'); }

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_ASSETS; i++) await cache.delete(keys[i]);
}

/* Halaman: jaringan dulu (selalu versi terbaru), kalau gagal pakai salinan terakhir, terakhir halaman offline. */
async function handleNavigation(request) {
  const url = new URL(request.url);
  try {
    const res = await fetch(request, { cache: 'no-store' });
    if (res.ok && (res.headers.get('content-type') || '').indexOf('text/html') >= 0) {
      const cache = await caches.open(CACHE_PAGES);
      cache.put(pageKey(url), res.clone());
    }
    return res;
  } catch (err) {
    const cache = await caches.open(CACHE_PAGES);
    const hit = (await cache.match(pageKey(url))) || (await cache.match(new Request(url.origin + '/'))) || (await cache.match(new Request(url.origin + '/index.html')));
    return hit || new Response(OFFLINE_HTML, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
}

/* Aset: tampil dari cache dulu, diperbarui di belakang layar. */
async function handleAsset(request) {
  const cache = await caches.open(CACHE_ASSETS);
  const hit = await cache.match(request);
  const net = fetch(request).then((res) => {
    if (cacheable(res)) { cache.put(request, res.clone()).then(() => trim(cache)); }
    return res;
  });
  if (hit) { net.catch(() => {}); return hit; }
  return net;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.searchParams.has('kzv')) return; // probe cek versi baru: langsung ke jaringan, jangan di-cache
  if (request.mode === 'navigate') {
    if (url.origin === self.location.origin) event.respondWith(handleNavigation(request));
    return;
  }
  if (NO_CACHE_EXT.test(url.pathname)) return;
  if (url.origin === self.location.origin) {
    if (url.pathname === '/sw.js' || url.pathname.indexOf('/api/') === 0) return;
    event.respondWith(handleAsset(request));
  } else if (CDN_HOSTS.indexOf(url.hostname) >= 0) {
    event.respondWith(handleAsset(request));
  }
});

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; }
  catch (e) { d = { body: event.data ? event.data.text() : '' }; }

  const title = String(d.title || 'ZUSMO').slice(0, 80);
  const options = {
    body: String(d.body || '').slice(0, 200),
    icon: d.icon || ICON,
    badge: d.badge || BADGE,
    tag: d.tag || 'zusmo',
    renotify: true,
    data: { route: String(d.route || '') },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

function safeHttps(u) {
  try { const x = new URL(u); return x.protocol === 'https:' ? x.href : ''; } catch (e) { return ''; }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const route = (event.notification.data && event.notification.data.route) || '';
  event.waitUntil((async () => {
    // Link luar: buka langsung
    if (route.indexOf('url:') === 0) {
      const href = safeHttps(route.slice(4));
      if (href) { await self.clients.openWindow(href); return; }
    }
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if (new URL(c.url).origin === self.location.origin) {
        await c.focus();
        if (route && route.indexOf('url:') !== 0) c.postMessage({ type: 'zpush-open', route });
        return;
      }
    }
    const open = route && route.indexOf('url:') !== 0 ? '/?zpush=' + encodeURIComponent(route) : '/';
    await self.clients.openWindow(open);
  })());
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    list.forEach((c) => c.postMessage({ type: 'zpush-resubscribe' }));
  })());
});
