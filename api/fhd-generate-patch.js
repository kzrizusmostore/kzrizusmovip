/* GANTI: di index.html, script Fake FF HD (yang berisi fhdSwitchTab/fhdShowResult/FHD_FILTERS),
   hapus seluruh blok `window.fhdGenerate=async function(mode){ ... };` (persis sebelum `})();</script>`)
   lalu tempel blok di bawah ini di tempat yang sama. Fungsi lain tidak diubah. */
var FHD_MIN=1,FHD_MAX=24,FHD_TIMEOUT=45000; /* naikkan FHD_MIN ke 2 jika upstream terbukti menolak 1 huruf */
function fhdClean(v){return String(v||"").replace(/[\u0000-\u001f\u007f]/g,"").replace(/\s+/g," ").trim()}
function fhdNickErr(n,label){
  var L=label.charAt(0).toUpperCase()+label.slice(1);
  if(!n)return"Masukkan "+label+" terlebih dahulu.";
  if(n.length<FHD_MIN)return L+" terlalu pendek (minimal "+FHD_MIN+" karakter).";
  if(n.length>FHD_MAX)return L+" terlalu panjang (maksimal "+FHD_MAX+" karakter).";
  return"";
}
function fhdUpMsg(t){
  if(!t)return"";
  try{var j=JSON.parse(t);t=j.message||j.error||j.msg||t}catch(e){}
  return String(t).replace(/\s+/g," ").slice(0,120);
}
async function fhdFail(res){
  var st=res.status,j=null;
  try{j=JSON.parse(await res.text())}catch(e){}
  var why=fhdUpMsg(j&&j.detail)||(j&&j.error)||"",er=new Error("http_"+st);
  if(st===404)er.fhdMsg="Server proxy belum terpasang (HTTP 404). File api/fakeff.js belum ada di hosting.";
  else if(st===400)er.fhdMsg="Input ditolak: "+(why||"data tidak lengkap")+".";
  else if(st===429)er.fhdMsg="Terlalu banyak permintaan (HTTP 429). Tunggu sebentar lalu coba lagi.";
  else if(st===502)er.fhdMsg="Layanan gambar menolak permintaan"+(why?": "+why:"")+". Coba nickname lain.";
  else if(st===504)er.fhdMsg="Layanan gambar terlalu lama merespons (HTTP 504). Coba lagi.";
  else if(st>=500)er.fhdMsg="Server sedang gangguan (HTTP "+st+")"+(why?": "+why:"")+".";
  else er.fhdMsg="Permintaan gagal (HTTP "+st+")"+(why?": "+why:"")+".";
  return er;
}
window.fhdGenerate=async function(mode){
  var btn=fhdEl(mode==="solo"?"fhdSoloBtn":"fhdDuoBtn"),url,msg;
  if(mode==="solo"){
    var usn=fhdClean(fhdEl("fhdSoloInput").value);
    msg=fhdNickErr(usn,"nickname");
    if(msg){fhdShowError(msg);return}
    url="/api/fakeff?mode=solo&usn="+encodeURIComponent(usn);
  }else{
    var n1=fhdClean(fhdEl("fhdDuoInput1").value),n2=fhdClean(fhdEl("fhdDuoInput2").value);
    msg=fhdNickErr(n1,"nickname 1")||fhdNickErr(n2,"nickname 2");
    if(msg){fhdShowError(msg);return}
    url="/api/fakeff?mode=duo&nickname1="+encodeURIComponent(n1)+"&nickname2="+encodeURIComponent(n2);
  }
  btn.disabled=true;
  fhdEl("fhdIdle").hidden=true;
  fhdEl("fhdError").hidden=true;
  fhdEl("fhdResult").hidden=true;
  fhdEl("fhdProgress").hidden=false;
  var ctl=typeof AbortController==="function"?new AbortController():null,tm=setTimeout(function(){if(ctl)ctl.abort()},FHD_TIMEOUT);
  try{
    var res=await fetch(url,{cache:"no-store",signal:ctl?ctl.signal:undefined});
    if(!res.ok)throw await fhdFail(res);
    var ct=res.headers.get("content-type")||"";
    if(ct.indexOf("image/")!==0){var e2=new Error("bad_response");e2.fhdMsg="Server membalas bukan gambar (HTTP "+res.status+"). Kemungkinan api/fakeff.js belum terpasang atau tertimpa rewrite.";throw e2}
    var blob=await res.blob();
    if(!blob.size){var e3=new Error("empty");e3.fhdMsg="Gambar yang diterima kosong. Coba lagi.";throw e3}
    try{fhdShowResult(blob)}catch(x){var e4=new Error("render");e4.fhdMsg="Gambar berhasil dibuat tetapi gagal ditampilkan ("+(x&&x.message||"error")+").";throw e4}
    /* Diamond: belum ada biaya di fitur ini. Jika nanti ada, potong DI SINI (setelah fhdShowResult berhasil). */
  }catch(e){
    fhdShowError(e&&e.fhdMsg?e.fhdMsg:e&&e.name==="AbortError"?"Server terlalu lama merespons (lebih dari 45 detik). Coba lagi.":e&&e.name==="TypeError"?"Tidak bisa menghubungi server. Periksa koneksi internet lalu coba lagi.":"Terjadi kesalahan: "+(e&&e.message||"tidak diketahui"));
  }finally{
    clearTimeout(tm);btn.disabled=false;
  }
};
