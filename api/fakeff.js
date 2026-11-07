// Proxy Fake FF HD (Vercel serverless). Simpan PERSIS di: api/fakeff.js (folder "api" di root repo).
// Apikey tetap di server. Opsional isi env di Vercel: FAKEFF_BASE, FAKEFF_APIKEY.
//   /api/fakeff?mode=solo&usn=Nama
//   /api/fakeff?mode=duo&nickname1=Nama1&nickname2=Nama2
// Kode status: 400 input salah | 502 upstream gagal/bukan gambar (ada field upstreamStatus/detail) | 504 timeout | 500 error proxy.

const BASE = String(process.env.FAKEFF_BASE || 'https://apii.nexadev.my.id').replace(/\/+$/, '');
const APIKEY = process.env.FAKEFF_APIKEY || 'kzrizusmo';
const MAX_LEN = 40;
const TIMEOUT_MS = 25000;

function clean(v) {
  return String(v || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
}
function fail(res, code, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(code).json(Object.assign({ ok: false }, body));
}

module.exports = async function handler(req, res) {
  try {
    const mode = String(req.query.mode || 'solo').toLowerCase();
    let upstream;
    if (mode === 'duo') {
      const n1 = clean(req.query.nickname1);
      const n2 = clean(req.query.nickname2);
      if (!n1 || !n2) return fail(res, 400, { error: 'nickname1 dan nickname2 wajib diisi' });
      if (n1.length > MAX_LEN || n2.length > MAX_LEN) return fail(res, 400, { error: 'nickname terlalu panjang' });
      upstream = `${BASE}/fakeffduo?${new URLSearchParams({ nickname1: n1, nickname2: n2, apikey: APIKEY })}`;
    } else {
      const usn = clean(req.query.usn);
      if (!usn) return fail(res, 400, { error: 'usn wajib diisi' });
      if (usn.length > MAX_LEN) return fail(res, 400, { error: 'nickname terlalu panjang' });
      upstream = `${BASE}/fakeff?${new URLSearchParams({ usn, apikey: APIKEY })}`;
    }

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    let r;
    try {
      r = await fetch(upstream, { signal: ctl.signal });
    } finally {
      clearTimeout(timer);
    }

    const contentType = r.headers.get('content-type') || '';
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      return fail(res, 502, { error: 'Layanan gambar membalas HTTP ' + r.status, upstreamStatus: r.status, detail: text.slice(0, 300) });
    }
    if (contentType.indexOf('image/') !== 0) {
      const text = await r.text().catch(() => '');
      return fail(res, 502, { error: 'Layanan gambar tidak mengembalikan gambar', upstreamStatus: r.status, detail: text.slice(0, 300) });
    }

    const buffer = Buffer.from(await r.arrayBuffer());
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(buffer);
  } catch (err) {
    if (err && err.name === 'AbortError') return fail(res, 504, { error: 'Layanan gambar terlalu lama merespons' });
    fail(res, 500, { error: 'Proxy error: ' + (err && err.message ? err.message : 'unknown') });
  }
};
