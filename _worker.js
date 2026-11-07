// Proxy Info Player Free Fire untuk CLOUDFLARE PAGES (mode _worker.js / "advanced mode").
// Logika, API siambhau69, dan format respons sama dengan ff.js sebelumnya. Cocok untuk unggah manual (drag & drop) maupun Git.
// Hasil: { ok, uid, source, profile:{...} } -> dipakai halaman InfoPlayer di /api/ff?id=UID
//
// PASANG: simpan file ini dengan nama  _worker.js  di folder yang sama dengan index.html (akar situs), bersama _routes.json, lalu deploy ulang.
// Tes: buka  https://DOMAINMU/api/ff?id=260190210  -> harus muncul JSON {"ok":true,...}
//
// Variabel lingkungan (disarankan, Settings > Variables and Secrets):
//   FFINFO_KEY  = API key siambhau69 (jadikan Secret)
//   FFINFO_BASE = alamat API (default: http://siambhau69.eu.cc)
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

// Jalur /api/ff ditangani di sini; semua permintaan lain diteruskan ke file statis situs (index.html, gambar, dll).
export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === '/api/ff' || path === '/api/ff/') return handle(request, env, ctx);
    return env.ASSETS.fetch(request);
  }
};
