// Folio app shell. Books live in IndexedDB and never enter Cache Storage.
const VERSION='v95.488-document-shared-shape-cache';
const PREFIX='folio-shell:'+encodeURIComponent(self.registration.scope)+':';
const CACHE=PREFIX+VERSION;
// Release-time SRI pins: an incomplete or mixed deployment cannot install.
const INTEGRITY={
 "./folio-hyphenation.js": "sha256-1TtUV/JSxq2gBZrSKodl0HiTBsCFk6e5DRI4dh8r8n8=",
 "./folio-math-spacing.js": "sha256-A4hloUtFIpxsg+7i93hWe5uEfNFoyO47ADbjcT0rFZk=",
 "./folio-knuth-plass.js": "sha256-CJ0cqqgBBUFjGIS0FYSXW8TPLjMx2GNVrkGVPOSz0Rc=",
 "./index.html": "sha256-A5Pvp5MSbmEQNsyhNJf9dd7foWmdRRS2hUTjo+RBXbI=",
 "./manifest.webmanifest": "sha256-298Yo+5cED2wFFZvZk9r3orcxRHj5ZG+G+7MJUpgw2w=",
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
  // Cache.addAll commits the complete batch atomically, after SRI checks.
  await cache.addAll([...SHELL.values()].map(pinned));
 }catch(error){
  // Do not remove a previously valid cache if this is a reinstall.
  if(!existed)await caches.delete(CACHE);
  throw error;
 }
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 // Cache Storage is origin-wide: never delete another deployment's shell.
 // Legacy unscoped caches cannot safely be attributed to this scope.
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
 // Always use the canonical cache key, never cache arbitrary query variants.
 event.respondWith((async()=>{
  try{
   let cache=null;
   try{cache=await caches.open(CACHE);const cached=await cache.match(entry.url);if(cached)return cached}catch{}
   // Repair a missing entry only with the bytes of this exact release.
   const response=await fetch(pinned(entry));
   if(!response.ok)return Response.error();
   try{if(cache)await cache.put(entry.url,response.clone())}catch{} // storage pressure must not block reading
   return response;
  }catch{return Response.error()}
 })());
});
