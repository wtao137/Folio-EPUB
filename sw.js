// Folio app shell. Books live in IndexedDB and never enter Cache Storage.
const VERSION='v97.0-folio-crafted';
const PREFIX='folio-shell:'+encodeURIComponent(self.registration.scope)+':';
const CACHE=PREFIX+VERSION;
// Release-time SRI pins: an incomplete or mixed deployment cannot install.
const INTEGRITY={
 "./index.html": "sha256-mj1YwITRpHIpSHjQ0n0+L5+xxuweROa8LXtHZhWZNfY=",
 "./manifest.webmanifest": "sha256-7uFjGVWvj84mdWvboTh1syzXzFixkZ/8xo4gBEADeGw=",
 "./css/tokens.css": "sha256-asjpay07a4zbt1ZzhCfviL72qJwvNyqPfTJE2eSRQRs=",
 "./css/base.css": "sha256-rCWzbpXM+3PZfIAAZySeXQgb1D8PmA2CBetUkQTs3UM=",
 "./css/library.css": "sha256-RTrvNLiWhgNOD1IuhdUTBY4Ht3gzqwbaxj61lsK/Cb0=",
 "./css/reader.css": "sha256-ONSQU77F4gpoRJ2DeIfXIamC3nCQ0VxYwJ0O5DO+0aM=",
 "./css/overlays.css": "sha256-Wxb/FEnOHnBfeeeS5uOt72f6xbW6VdABfmqsEWXwTTM=",
 "./js/bounded-engine.js": "sha256-nVVTCj3zXEAGwckds20KCabYp+4kXHG3/vA1Vypibc8=",
 "./js/core.js": "sha256-JNLRKAUU9etMbHM4I7ihIwPfgrAJUlZq62QyJx+9r4I=",
 "./js/settings.js": "sha256-de5xmewBGZ87MYGYD54hiK7sxLJHLsIOMUQrdNXxiyg=",
 "./js/navigation.js": "sha256-5+W++JeRo2ejzDWLPgEk5GDws1jucJML5BncNX44Lio=",
 "./js/pagination.js": "sha256-qsU8FRbLl16O4F4ZF9waRohi7DzU58z8K8g2xx9tNXI=",
 "./js/toc-bookmarks.js": "sha256-AQyY0Icw42iEtV1/AlqeueC39WvByI/uQ8MxrA+R3Qs=",
 "./js/epub.js": "sha256-yFluQh/O2clGHPKc3VIW0+MS/fqtHIC2ILlEugq/LtU=",
 "./js/typography.js": "sha256-QJK/dpj936SxATtg66d4I4Swr0klmqY3SSVsPDJVvak=",
 "./js/reader.js": "sha256-haatiTh2hx444pfMGdCNLxDuvCOcmgdS3cp9q+r/1GA=",
 "./js/tts.js": "sha256-RuCCRagIheIzMzAbBARTiBy5d6JfYixaJVsUP8izZSA=",
 "./js/backup.js": "sha256-kcaIqxsygWLKFRwdIkGsHEjryQHSDaWSeVT9t+D1T50=",
 "./js/lookup.js": "sha256-HTQ8yiq6mKbFAgKB6MvUUCNIwLxdmsqxbBO/+W3RNMU=",
 "./js/search.js": "sha256-3kAmRp61t6lPNHQAMKb/z/hoWQ1JFAmTm0JJigLvW9A=",
 "./js/search-worker.js": "sha256-BPHIqsOtNb9gYlKniTaSLTw5SRzNpHbiHTqrI2Vy8SI=",
 "./js/bounded-trial.js": "sha256-7WWD/ErbLSGmkpl+StkEaHBT48H7Pt5gAID7fgssejg=",
 "./js/app.js": "sha256-Y7MG5apS5eYMlv2/JbtvRpkvY8VqdCwQuQrll1qoMnA=",
 "./engine/folio-hyphenation.js": "sha256-1TtUV/JSxq2gBZrSKodl0HiTBsCFk6e5DRI4dh8r8n8=",
 "./engine/folio-math-spacing.js": "sha256-A4hloUtFIpxsg+7i93hWe5uEfNFoyO47ADbjcT0rFZk=",
 "./engine/folio-knuth-plass.js": "sha256-CJ0cqqgBBUFjGIS0FYSXW8TPLjMx2GNVrkGVPOSz0Rc=",
 "./assets/jszip.min.js": "sha256-rMfkFFWoB2W1/Zx+4bgHim0WC7vKRVrq6FTeZclH1Z4=",
 "./assets/font-libertinus.css": "sha256-fR20Hsp3VBPPBrOK+0WYtX5UrtNR+qvmFSjZKp0Tl/8=",
 "./assets/font-ebgaramond.css": "sha256-tEB2KEqB43BMN/O16bJOvrXehaG6TZ5xE8CJwn9ImKQ=",
 "./icons/folio-192.png": "sha256-URVlnnYoVb8Hj0NsYXAyH47rzyU0iV+yaiJaWUWkAIg=",
 "./icons/folio-512.png": "sha256-rik/dtaEEBaw6/OyQM6z/vWGqelcWZuM9zXBMEQQLjo="
};
const SHELL=new Map(Object.entries(INTEGRITY).map(([path,integrity])=>[new URL(path,self.registration.scope).pathname,{url:new URL(path,self.registration.scope).href,integrity}]));
const ROOT=new URL('./',self.registration.scope).pathname;
const HOME=new URL('./index.html',self.registration.scope).pathname;
const pinned=entry=>new Request(entry.url,{cache:'reload',integrity:entry.integrity,redirect:'error'});
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const existed=(await caches.keys()).includes(CACHE);
 try{
  const cache=await caches.open(CACHE);
  await cache.addAll([...SHELL.values()].map(pinned));
 }catch(error){
  if(!existed)await caches.delete(CACHE);
  throw error;
 }
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const name of await caches.keys())if(name.startsWith(PREFIX)&&name!==CACHE)await caches.delete(name);
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const req=event.request;
 if(req.method!=='GET')return;
 const url=new URL(req.url);
 if(url.origin!==self.location.origin)return;
 const isHome=url.pathname===HOME||url.pathname===ROOT;
 if(req.mode==='navigate'&&!isHome)return;
 const entry=SHELL.get(req.mode==='navigate'?HOME:url.pathname);
 if(!entry)return;
 event.respondWith((async()=>{
  try{
   let cache=null;
   try{cache=await caches.open(CACHE);const cached=await cache.match(entry.url);if(cached)return cached}catch{}
   const response=await fetch(pinned(entry));
   if(!response.ok)return Response.error();
   try{if(cache)await cache.put(entry.url,response.clone())}catch{}
   return response;
  }catch{return Response.error()}
 })());
});
