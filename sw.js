/* Selalu ambil versi terbaru dari server; salinan di HP hanya dipakai saat offline */
const C='matik-data';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 const c=await caches.open(C),lama=await c.keys();
 await Promise.all(lama.map(k=>c.delete(k)));
 await self.clients.claim();
 if(lama.length)for(const w of await self.clients.matchAll({type:'window'}))w.navigate(w.url); /* jangan di-await */
})()));
self.addEventListener('fetch',e=>{
 if(e.request.mode!=='navigate')return; /* data model diurus lobi, tidak disentuh */
 e.respondWith((async()=>{
  const c=await caches.open(C),url=e.request.url.split(/[?#]/)[0];
  try{const r=await fetch(e.request,{cache:'no-cache'});
   if(r.ok&&await c.match(url))e.waitUntil(c.put(url,r.clone()));
   return r}
  catch(err){return await c.match(url)||Response.error()}
 })());
});
