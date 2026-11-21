// Tes asap sebelum rilis: node tests/smoke.mjs   (butuh: npm i && npx playwright install chromium)
// Semua tes jalan offline: jaringan luar diblok, hanya index.html yang dibuka lewat file://.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const FILE = resolve(here, '..', process.env.INDEX_FILE || 'index.html');
const URL_ = pathToFileURL(FILE).href;
const html = readFileSync(FILE, 'utf8');
const body = html.replace(/<!--[\s\S]*?-->/, ''); // buang komentar aturan di kepala file (memuat nama registri)
const results = [];
const test = async (name, fn) => {
  try { await fn(); results.push([true, name]); console.log('  ok  ', name); }
  catch (e) { results.push([false, name]); console.log('  GAGAL', name, '\n       ', String(e.message || e).split('\n')[0]); }
};
const ok = (c, m) => { if (!c) throw new Error(m); };

// ---------- Tes statis (aturan file) ----------
await test('tidak ada blok style/script tambalan baru', () => {
  const known = new Set(JSON.parse(readFileSync(resolve(here, 'known-patch-ids.json'), 'utf8')));
  const re = /^<(?:script|style)\b[^>]*\bid="([^"]*)"/gm, bad = [];
  for (let m; (m = re.exec(html));) if (/fix|patch|override|-v\d|_v\d|old|backup|final|single|addon/i.test(m[1]) && !known.has(m[1])) bad.push(m[1]);
  ok(!bad.length, 'id tambalan baru: ' + bad.join(', '));
});
await test('tidak ada id script/style dobel', () => {
  const re = /^<(?:script|style)\b[^>]*\bid="([^"]*)"/gm, seen = new Set(), dup = [];
  for (let m; (m = re.exec(html));) { if (seen.has(m[1])) dup.push(m[1]); seen.add(m[1]); }
  ok(!dup.length, 'dobel: ' + dup.join(', '));
});
await test('registri dihapus tidak dihidupkan lagi', () => {
  for (const n of ['kz-fixes-v2', 'kz-nav-v2', 'kz-nav-single-controller', 'kzNavController', 'ZUSMO_SB_RESUME_AFTER'])
    ok(!body.includes(n), 'muncul lagi: ' + n);
});

// ---------- Tes browser ----------
const browser = await chromium.launch();
const SB = 'siqqdpnglqctyyaornmo.supabase.co';

async function open({ supabaseUp, preset } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e.message || e)));
  await page.route(/^(?!file:)/, route => {
    const u = route.request().url();
    if (u.includes(SB + '/auth/v1/health') && supabaseUp) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}', headers: { 'access-control-allow-origin': '*' } });
    return route.abort();
  });
  if (preset) await page.addInitScript(p => { try { if (!sessionStorage.getItem('__t')) { sessionStorage.setItem('__t', '1'); localStorage.setItem('kz_sb_health', JSON.stringify(p)); } } catch (e) {} }, preset);
  await page.goto(URL_, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  return { ctx, page, errors };
}

await test('Home terbuka tanpa error JS dan navbar punya 5 tab', async () => {
  const { ctx, page, errors } = await open({ supabaseUp: true });
  ok(await page.locator('#home.active').count() === 1, '#home tidak aktif');
  ok(await page.locator('.app-bottombar .tab').count() === 5, 'tab navbar bukan 5');
  ok(!errors.length, 'error JS: ' + errors.slice(0, 3).join(' | '));
  await ctx.close();
});

await test('Supabase sehat: tetap mode normal', async () => {
  const { ctx, page } = await open({ supabaseUp: true });
  await page.waitForTimeout(1500);
  ok(!(await page.evaluate(() => document.documentElement.classList.contains('kz-sb-paused'))), 'malah masuk mode tamu');
  ok(await page.evaluate(() => window.ZUSMO_SB_PAUSED === false), 'ZUSMO_SB_PAUSED bukan false');
  await ctx.close();
});

await test('Supabase mati: otomatis masuk mode tamu (dan memuat ulang sekali)', async () => {
  const { ctx, page } = await open({ supabaseUp: false });
  await page.waitForFunction(() => document.documentElement.classList.contains('kz-sb-paused'), null, { timeout: 15000 });
  ok(await page.evaluate(() => window.ZUSMO_SB_PAUSED === true), 'flag tidak true');
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('kz_sb_health')).down === true), 'status tidak tersimpan');
  await ctx.close();
});

await test('Status mode tamu tersimpan lalu pulih saat Supabase hidup', async () => {
  const { ctx, page } = await open({ supabaseUp: true, preset: { down: true, t: Date.now(), r: Date.now() } });
  await page.waitForFunction(() => window.ZUSMO_SB_PAUSED === false, null, { timeout: 15000 });
  ok(!(await page.evaluate(() => document.documentElement.classList.contains('kz-sb-paused'))), 'class kz-sb-paused masih ada');
  await ctx.close();
});

await test('5 tab navbar membuka halaman yang benar', async () => {
  const { ctx, page } = await open({ supabaseUp: true });
  for (const id of ['leaderboardTab', 'progressTab', 'communityTab', 'developerTab', 'home']) {
    await page.evaluate(i => window.showPage(i), id);
    await page.waitForTimeout(250);
    ok(await page.locator('.page.active').first().getAttribute('id') === id, 'showPage gagal: ' + id);
  }
  await ctx.close();
});

await test('navbar bersih dari sisa tambalan (ripple muncul dari satu sumber)', async () => {
  const { ctx, page } = await open({ supabaseUp: true });
  const h = await page.evaluate(() => getComputedStyle(document.querySelector('.app-bottombar')).height);
  ok(h === '60px', 'tinggi navbar ' + h + ' bukan 60px');
  await page.locator('.app-bottombar .tab').nth(1).dispatchEvent('pointerdown');
  ok(await page.locator('.kz-nav-rip').count() === 1, 'ripple tidak muncul tepat satu');
  await ctx.close();
});

await browser.close();
const fail = results.filter(r => !r[0]).length;
console.log(`\n${results.length - fail}/${results.length} lulus`);
process.exit(fail ? 1 : 0);
