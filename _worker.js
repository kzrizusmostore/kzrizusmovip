// SATU _worker.js UNTUK CLOUDFLARE PAGES (mode "advanced"): menangani SEMUA endpoint /api/* yang dipakai index.html.
//   /api/ff       Info Player (Wishlist/Info Player/dll)  -> API siambhau69
//   /api/fakeff   Fake FF HD                              -> apii.nexadev.my.id (balas gambar)
//   /api/visits   Visit Profile                           -> endpoint utama, lalu cadangan
//   /api/splash   (opsional) proxy Splash
// Semua permintaan lain diteruskan ke file statis situs (index.html, gambar, dll).
//
// PASANG: taruh _worker.js dan _routes.json SEJAJAR dengan index.html (akar situs), lalu deploy ulang.
// PENTING: kalau unggah manual (drag & drop), ketiga file ini harus ikut diunggah bersama (jangan hanya index.html).
// Tes 1: buka  https://DOMAINMU/api/ping  -> harus muncul {"ok":true,"worker":"kz-api"}  (artinya worker terpasang)
// Tes 2: buka  https://DOMAINMU/api/ff?id=260190210  -> harus muncul JSON {"ok":true,...}
//
// Variabel lingkungan (opsional, Settings > Variables and Secrets):
//   FFINFO_KEY, FFINFO_BASE, FAKEFF_BASE, FAKEFF_APIKEY, VISITS_PRIMARY_BASE, VISITS_FALLBACK_BASE, VISITS_KEY, SPLASH_KEY
const DEFAULT_BASE = 'http://siambhau69.eu.cc';
const DEFAULT_KEY = 'kzrizusmo:FFINFO:XDI';   // cadangan; sebaiknya diisi lewat FFINFO_KEY lalu hapus baris ini
const REGIONS = ['ID', 'SG', 'BD', 'IND', 'TH', 'VN'];

// Cache di memori hanya berlaku sementara per server Cloudflare; cache utama memakai Cache API di bawah.
const regionCache = new Map();   // uid -> region yang berhasil
const missCache = new Map();     // uid -> waktu terakhir tidak ditemukan
const MISS_TTL = 10 * 60 * 1000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type',
  'Content-Type': 'application/json; charset=utf-8'
};
const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: Object.assign({}, CORS, extra) });

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : undefined; }
function icon(id) { return id ? { id: Number(id) } : null; }
function iso(sec) { const n = Number(sec); return n > 0 ? new Date(n * 1000).toISOString() : undefined; }
function dateText(sec, withTime) {
  const n = Number(sec); if (!(n > 0)) return undefined;
  const d = new Date(n * 1000);
  let t = d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
  if (withTime) t += ' ' + d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jakarta' }).replace(':', '.') + ' WIB';
  return t;
}
function age(sec) {
  const n = Number(sec); if (!(n > 0)) return {};
  const days = Math.floor((Date.now() - n * 1000) / 864e5);
  const y = Math.floor(days / 365), m = Math.floor((days % 365) / 30);
  return { accountAgeDays: days, accountAgeText: (y ? y + ' tahun ' : '') + m + ' bulan' };
}

function toProfile(j, uid, region) {
  const b = j.basicInfo || {}, pi = j.profileInfo || {}, cl = j.clanBasicInfo || {}, pt = j.petInfo || {};
  const so = j.socialInfo || {}, cs = j.creditScoreInfo || {}, dc = j.diamondCostRes || {};
  const prime = b.primeInfo && b.primeInfo.primeLevel ? Number(b.primeInfo.primeLevel) : undefined;
  const p = {
    uid: String(b.accountId || uid),
    nickname: b.nickname,
    level: num(b.level),
    exp: num(b.exp),
    region: b.region || region,
    server: b.region || region,
    releaseVersion: b.releaseVersion,
    seasonId: num(b.seasonId),
    accountType: num(b.accountType),
    likes: num(b.liked),
    prime: prime ? { level: prime } : undefined,
    ranks: {
      br: { points: num(b.rankingPoints), rankId: num(b.rank), maxRank: num(b.maxRank) },
      cs: { points: num(b.csRankingPoints), rankId: num(b.csRank), maxRank: num(b.csMaxRank) }
    },
    creditScore: cs.creditScore != null ? { value: num(cs.creditScore), rewardState: cs.rewardState } : undefined,
    signature: so.signature || '',
    clan: cl.clanId ? { id: String(cl.clanId), name: cl.clanName, level: num(cl.clanLevel), captainId: cl.captainId, memberNum: num(cl.memberNum), capacity: num(cl.capacity) } : null,
    pet: pt.id ? { id: pt.id, level: num(pt.level), exp: num(pt.exp), skinId: pt.skinId } : null,
    // Hanya ID. Gambar item dibangun oleh halaman dari ID ini.
    avatar: icon(pi.avatarId || b.headPic),
    assets: {
      avatar: icon(b.headPic), profileAvatar: icon(pi.avatarId), title: icon(b.title), pin: icon(b.pinId), banner: icon(b.bannerId),
      badge: b.badgeId ? { id: b.badgeId, count: num(b.badgeCnt) } : null,
      pet: icon(pt.skinId),
      clothes: (pi.clothes || []).map(icon).filter(Boolean),
      weaponSkins: (b.weaponSkinShows || []).map(icon).filter(Boolean)
    },
    skills: pi.equipedSkills || [],
    dates: Object.assign({
      createdAt: iso(b.createAt), createdAtText: dateText(b.createAt, false),
      lastLoginAt: iso(b.lastLoginAt), lastLoginAtText: dateText(b.lastLoginAt, true)
    }, age(b.createAt)),
    estimate: dc.diamondCost != null ? { diamonds: num(dc.diamondCost) } : undefined,
    social: { accountId: so.accountId, language: so.language, gender: so.gender, rankShow: so.rankShow }
  };
  if (p.likes != null) p.likesText = p.likes.toLocaleString('id-ID');
  return p;
}

// Kesalahan yang menandakan masalah key/kuota (bukan UID salah): jangan lanjut coba region lain.
const SERVICE_ERR = /key|quota|kuota|limit|expire|unauthor|forbidden|suspend|inactive/i;

async function ask(env, uid, region) {
  const BASE = String(env.FFINFO_BASE || DEFAULT_BASE).replace(/\/+$/, '');
  const KEY = env.FFINFO_KEY || DEFAULT_KEY;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const url = BASE + '/freefireinfo/bhau?uid=' + encodeURIComponent(uid) + '&region=' + encodeURIComponent(region) + '&key=' + encodeURIComponent(KEY);
    const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctl.signal });
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch (e) { return { err: 'Respons server data Free Fire bukan JSON (HTTP ' + r.status + ').', net: true }; }
    if (j && j.basicInfo && j.basicInfo.nickname) return { j };
    const msg = String((j && (j.error || j.message)) || 'Tidak ditemukan');
    if (r.status === 401 || r.status === 403 || r.status === 429 || SERVICE_ERR.test(msg)) {
      return { err: 'Layanan data Free Fire sedang tidak tersedia atau kuota harian habis. Coba lagi nanti.', service: true, status: r.status === 429 ? 429 : 503 };
    }
    return { err: msg, notFound: true };
  } catch (e) {
    return { err: 'Gagal menghubungi server data Free Fire.', net: true };
  } finally { clearTimeout(timer); }
}

async function handle(request, env, ctx) {
  env = env || {};
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ ok: false, error: 'Metode tidak didukung.' }, 405);

  const q = new URL(request.url).searchParams;
  const uid = String(q.get('id') || q.get('uid') || '').trim();
  if (!/^\d{5,15}$/.test(uid)) return json({ ok: false, error: 'UID tidak valid' }, 400);

  const want = String(q.get('region') || '').toUpperCase();
  const cache = (typeof caches !== 'undefined' && caches.default) ? caches.default : null;
  const cacheKey = new Request('https://ff-cache.invalid/api/ff?id=' + uid + (want ? '&region=' + want : ''));
  if (cache) {
    try { const hit = await cache.match(cacheKey); if (hit) return new Response(hit.body, { status: hit.status, headers: Object.assign({}, CORS, { 'X-Cache': 'HIT' }) }); } catch (e) {}
  }

  const miss = missCache.get(uid);
  if (miss && Date.now() - miss < MISS_TTL) return json({ ok: false, error: 'UID Free Fire tidak ditemukan.' }, 404);

  const order = [].concat(want ? [want] : [], regionCache.has(uid) ? [regionCache.get(uid)] : [], REGIONS)
    .filter((r, i, a) => /^[A-Z]{2,4}$/.test(r) && a.indexOf(r) === i);

  let last = null;
  for (const region of order) {
    const r = await ask(env, uid, region);
    if (r.j) {
      regionCache.set(uid, region);
      missCache.delete(uid);
      const resp = json({ ok: true, uid, source: 'siambhau', profile: toProfile(r.j, uid, region) }, 200, { 'Cache-Control': 'public, max-age=60, s-maxage=300' });
      if (cache) { try { const p = cache.put(cacheKey, resp.clone()); if (ctx && ctx.waitUntil) ctx.waitUntil(p); } catch (e) {} }
      return resp;
    }
    last = r;
    if (r.net || r.service) break;
  }
  if (last && (last.net || last.service)) {
    return json({ ok: false, error: last.err }, last.service ? last.status : 502);
  }
  missCache.set(uid, Date.now());
  return json({ ok: false, error: 'UID Free Fire tidak ditemukan.' }, 404);
}

// ---------- Fake FF HD ----------
async function fakeff(request, env) {
  try {
    const BASE = String(env.FAKEFF_BASE || 'https://apii.nexadev.my.id').replace(/\/+$/, '');
    const APIKEY = env.FAKEFF_APIKEY || 'kzrizusmo';
    const q = new URL(request.url).searchParams;
    const mode = String(q.get('mode') || 'solo').toLowerCase();
    let upstream;
    if (mode === 'duo') {
      const n1 = String(q.get('nickname1') || '').trim(), n2 = String(q.get('nickname2') || '').trim();
      if (!n1 || !n2) return json({ ok: false, error: 'nickname1 dan nickname2 wajib diisi' }, 400);
      upstream = BASE + '/fakeffduo?' + new URLSearchParams({ nickname1: n1, nickname2: n2, apikey: APIKEY }).toString();
    } else {
      const usn = String(q.get('usn') || '').trim();
      if (!usn) return json({ ok: false, error: 'usn wajib diisi' }, 400);
      upstream = BASE + '/fakeff?' + new URLSearchParams({ usn, apikey: APIKEY }).toString();
    }
    const r = await fetch(upstream);
    const ct = r.headers.get('content-type') || '';
    if (!r.ok) return json({ ok: false, error: 'Upstream API gagal (' + r.status + ')' }, r.status >= 400 && r.status < 600 ? r.status : 502);
    if (ct.indexOf('image/') !== 0) {
      const text = await r.text();
      return json({ ok: false, error: 'Upstream tidak mengembalikan gambar', detail: text.slice(0, 300) }, 502);
    }
    return new Response(r.body, { status: 200, headers: { 'Content-Type': ct, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
  } catch (err) {
    return json({ ok: false, error: 'Proxy error: ' + (err && err.message ? err.message : 'unknown') }, 500);
  }
}

// ---------- Visit Profile ----------
async function readBody(r) {
  const isJson = (r.headers.get('content-type') || '').indexOf('application/json') === 0;
  return { isJson, body: isJson ? await r.json() : await r.text() };
}
async function visits(request, env) {
  const PRIMARY = String(env.VISITS_PRIMARY_BASE || 'https://refresh-jwt-tokens-1.vercel.app/visits').replace(/\/+$/, '');
  const FALLBACK = String(env.VISITS_FALLBACK_BASE || 'https://ff.ggbluewhale.store/api/visits').replace(/\/+$/, '');
  const KEY = env.VISITS_KEY || 'kzrizusmo';
  const q = new URL(request.url).searchParams;
  const region = String(q.get('region') || '').trim(), uid = String(q.get('uid') || '').trim();
  if (!region || !/^\d{6,13}$/.test(uid)) return json({ ok: false, error: 'region dan uid (6-13 digit) wajib diisi' }, 400);
  const pack = (src, isJson, body) => json(isJson && body && typeof body === 'object' ? Object.assign({ ok: true, source: src }, body) : { ok: true, source: src, raw: String(isJson ? JSON.stringify(body) : body).slice(0, 500) }, 200, { 'Cache-Control': 'no-store' });
  try {
    const r1 = await fetch(PRIMARY + '/' + encodeURIComponent(region) + '?uid=' + encodeURIComponent(uid));
    if (r1.ok) { const b = await readBody(r1); return pack('primary', b.isJson, b.body); }
  } catch (e) { /* lanjut ke cadangan */ }
  try {
    const r2 = await fetch(FALLBACK + '?' + new URLSearchParams({ region, uid, key: KEY }).toString());
    const b = await readBody(r2);
    if (!r2.ok) return json({ ok: false, error: 'Kedua endpoint gagal (' + r2.status + ')', detail: b.isJson ? b.body : String(b.body).slice(0, 300) }, r2.status);
    return pack('fallback', b.isJson, b.body);
  } catch (err) {
    return json({ ok: false, error: 'Proxy error: ' + (err && err.message ? err.message : 'unknown') }, 500);
  }
}

// ---------- Splash (opsional) ----------
async function splash(request, env) {
  try {
    const r = await fetch('https://splash.ff.ggbluewhale.store/api/ind?key=' + encodeURIComponent(env.SPLASH_KEY || 'kzrizusmo'), { headers: { Accept: 'application/json' } });
    if (!r.ok) return json({ ok: false, error: 'upstream' }, 502);
    return json(await r.json(), 200, { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' });
  } catch (e) { return json({ ok: false, error: 'upstream' }, 502); }
}

// ---------- Anti-cache: halaman lama tidak boleh nyangkut ----------
// Service worker lama (/sw.js) bisa menyajikan index.html lama dari cache. Di sini sw.js disajikan selalu segar
// dan ditambah kode kecil: aktif langsung, hapus cache lama, dan halaman (navigate) selalu diambil dari jaringan.
const SW_PATCH = "/* kz-worker patch */\n" +
  "self.addEventListener('install',function(){self.skipWaiting();});\n" +
  "self.addEventListener('activate',function(e){e.waitUntil((async function(){try{var k=await caches.keys();await Promise.all(k.map(function(x){return caches.delete(x);}));}catch(_){}await self.clients.claim();})());});\n" +
  "self.addEventListener('fetch',function(e){var r=e.request;if(r.method==='GET'&&(r.mode==='navigate'||r.destination==='document')){e.respondWith(fetch(r,{cache:'no-store'}));}});\n";
async function serviceWorkerFile(request, env) {
  const res = await env.ASSETS.fetch(request);
  const ct = res.headers.get('content-type') || '';
  if (!res.ok || /text\/html/i.test(ct)) return res;           // sw.js tidak ada: biarkan apa adanya
  const body = SW_PATCH + await res.text();
  return new Response(body, { status: 200, headers: {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': 'no-store, max-age=0',
    'Service-Worker-Allowed': '/'
  } });
}
async function staticFile(request, env) {
  const res = await env.ASSETS.fetch(request);
  const ct = res.headers.get('content-type') || '';
  if (!/text\/html|manifest\+json|application\/json/i.test(ct)) return res;
  const h = new Headers(res.headers);
  h.set('Cache-Control', 'no-cache, must-revalidate');            // selalu cek versi terbaru ke server
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

// ---------- Router ----------
export default {
  async fetch(request, env, ctx) {
    env = env || {};
    const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/';
    if (path.indexOf('/api/') === 0) {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      if (path === '/api/ping') return json({ ok: true, worker: 'kz-api', v: 2, routes: ['ff', 'fakeff', 'visits', 'splash'] });
      if (path === '/api/ff') return handle(request, env, ctx);
      if (path === '/api/fakeff') return fakeff(request, env);
      if (path === '/api/visits') return visits(request, env);
      if (path === '/api/splash') return splash(request, env);
      return json({ ok: false, error: 'Endpoint tidak ditemukan.' }, 404);
    }
    if (path === '/sw.js') return serviceWorkerFile(request, env);
    return staticFile(request, env);
  }
};
