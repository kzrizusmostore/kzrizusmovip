// Tes: buka /api/ping, harus muncul {"ok":true,...}
export function onRequest() {
  return new Response(JSON.stringify({ ok: true, worker: "pages-functions", routes: ["ff"] }), { headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" } });
}
