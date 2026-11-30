/* Folio book search worker · browser-native JS, no external dependencies. */
'use strict';
let folioZip=null,folioPaths=[],generation=0,archivePaths=null;
let textCache=new Map(),activeDecode=null,units=0;
// Recent cached chapters can share exact normalization probes across searches.
// Keep this independent of the text budget, with at most 4 × 4096 entries.
let offsetProbeCache=new Map();
const MAX_PROBE_CHAPTERS=4,MAX_OFFSET_PROBES=4096;
function offsetProbes(entry,key){
 if(textCache.get(key)!==entry)return new Map(); // oversized, uncached chapter
 let probes=offsetProbeCache.get(entry);
 if(probes)offsetProbeCache.delete(entry);else probes=new Map();
 offsetProbeCache.set(entry,probes);
 while(offsetProbeCache.size>MAX_PROBE_CHAPTERS)offsetProbeCache.delete(offsetProbeCache.keys().next().value);
 return probes;
}
const MAX_CACHE_ENTRIES=512;
const MAX_CACHE_UNITS=4_000_000; // combined raw and folded UTF-16 code units
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',hellip:'…',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”'};
function decodeEntities(v){return v.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi,(_,name)=>{
 if(name[0]==='#'){
  const cp=name[1].toLowerCase()==='x'?parseInt(name.slice(2),16):parseInt(name.slice(1),10);
  try{return String.fromCodePoint(cp)}catch{return ' '}
 }
 return entities[name.toLowerCase()]??' ';
})}
function chapterText(source){
 let html=source.replace(/<!--[\s\S]*?-->/g,' ')
 .replace(/<\s*(script|style|svg|math|head)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,' ');
 const match=/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(html);
 if(match)html=match[1];
 html=html.replace(/<\s*\/?\s*(?:p|div|h[1-6]|li|br|hr|section|article|aside|ul|ol|blockquote|table|tr|td|th|dt|dd|figcaption|figure)\b[^>]*>/gi,' ')
  .replace(/<[^>]*>/g,'');
 return decodeEntities(html).replace(/[\s\u00a0\u200b\ufeff]+/g,' ').trim();
}
async function getText(i,ticket=generation){
 const key=folioPaths[i],zip=folioZip,cache=textCache;
 // Only one chapter may inflate at a time per archive. Cancelled queries
 // waiting for this slot must not start another decode when it becomes free.
 for(;;){
  if(ticket!==generation||cache!==textCache||zip!==folioZip)return null;
  if(cache.has(key)){
   const v=cache.get(key);cache.delete(key);cache.set(key,v);return v;
  }
  const active=activeDecode;
  if(!active)break;
  // Join an already-running decode even if its initiating query was cancelled.
  if(active.key===key)return active.task;
  try{await active.task}catch{} // another chapter's failure must not block us
 }
 let item=zip?.file(key);
 if(!item&&zip){
  // Match the reader's case-insensitive archive fallback without rebuilding
  // the index per chapter; exact names always take precedence.
  if(!archivePaths){archivePaths=new Map();for(const name of Object.keys(zip.files||{}))archivePaths.set(name.toLowerCase(),name)}
  const actual=archivePaths.get(String(key).toLowerCase());if(actual)item=zip.file(actual);
 }
 if(!item)throw Error('Missing chapter: '+key);
 const task=(async()=>{
  const text=chapterText(await item.async('string'));
  const normalized=text.normalize('NFKC'),folded=normalized.toLocaleLowerCase(),size=text.length+folded.length;
  // A net-zero length change can hide offset shifts (ligature + combining mark).
  const directOffsets=normalized===text&&text.length===folded.length;
  const entry={text,folded,size,directOffsets};
  // An old in-flight decode must never populate a replacement book's cache.
  if(cache===textCache&&zip===folioZip&&size<=MAX_CACHE_UNITS){
   cache.set(key,entry);units+=size;
   while(units>MAX_CACHE_UNITS||cache.size>MAX_CACHE_ENTRIES){const oldest=cache.keys().next().value;const evicted=cache.get(oldest);units-=evicted.size;offsetProbeCache.delete(evicted);cache.delete(oldest)}
  }
  return entry;
 })();
 const slot={key,task};activeDecode=slot;
 try{return await task}finally{if(activeDecode===slot)activeDecode=null}
}
function rawOffset(entry,offset,ceil=false,probes){
 const {text,directOffsets}=entry;
 if(directOffsets)return offset;
 // Shared prefix lengths amortize binary-search probes within a chapter,
 // without a chapter-sized array. Limit retained probes to 4096 integers.
 const lengthAt=i=>{let n=probes.get(i);if(n===undefined){n=text.slice(0,i).normalize('NFKC').toLocaleLowerCase().length;if(probes.size<MAX_OFFSET_PROBES)probes.set(i,n);}return n;};
 let lo=0,hi=text.length;
 while(lo<hi){const mid=(lo+hi+1)>>1;if(lengthAt(mid)<=offset)lo=mid;else hi=mid-1;}
 if(ceil&&lengthAt(lo)<offset)lo++;
 if(lo>0&&lo<text.length&&/[\uDC00-\uDFFF]/.test(text[lo]))lo+=ceil?1:-1;
 return lo;
}
async function scan(data){
 const {seq,term,scope,limit}=data;
 const ticket=++generation;
 const folded=term.normalize('NFKC').toLocaleLowerCase().replace(/[\s\u00a0\u200b\ufeff]+/gu,' ').trim();
 const first=scope>=0?scope:0,endChapter=scope>=0?scope+1:folioPaths.length;
 let scanned=0,found=0,skipped=0,pending=[],lastFlush=performance.now(),lastYield=lastFlush;
 try{
  if(!folded){self.postMessage({type:'done',seq,matches:[],scanned,found,skipped});return;}
  for(let chapter=first;chapter<endChapter;chapter++){
   if(ticket!==generation)return;
   let entry;
   try{entry=await getText(chapter,ticket)}catch(e){skipped++;entry={text:'',folded:''}}
   if(ticket!==generation)return;
   const {text,folded:haystack}=entry;
   let idx=haystack.indexOf(folded),ordinal=0;
   const probes=idx>=0&&!entry.directOffsets?offsetProbes(entry,folioPaths[chapter]):null;
   while(idx>=0){
    found++;
    const rawStart=rawOffset(entry,idx,false,probes),rawEnd=rawOffset(entry,idx+folded.length,true,probes);
    let start=Math.max(0,rawStart-68),end=Math.min(text.length,rawEnd+125);
    if(start>0&&/[\uDC00-\uDFFF]/.test(text[start]))start--;
    if(end<text.length&&/[\uDC00-\uDFFF]/.test(text[end]))end++;
    const prefix=start>0?'…':'';
    const snippet=prefix+text.slice(start,end)+(end<text.length?'…':'');
    // Keep this small: book text stays in the worker, never in the UI state.
    pending.push({chapter,snippet,matchStart:rawStart-start+prefix.length,matchEnd:rawEnd-start+prefix.length,ratio:idx/Math.max(1,haystack.length),
      ordinal:ordinal++,before:haystack.slice(Math.max(0,idx-48),idx),
      after:haystack.slice(idx+folded.length,idx+folded.length+48)});
    if(found>=limit)break;
    idx=haystack.indexOf(folded,idx+Math.max(1,folded.length));
    // Frequent matches in ONE long chapter must also yield to cancel/search.
    if(ordinal%16===0&&performance.now()-lastYield>12){
     if(performance.now()-lastFlush>120){self.postMessage({type:'batch',seq,matches:pending,scanned,found,skipped});pending=[];lastFlush=performance.now();}
     await new Promise(resolve=>setTimeout(resolve,0));lastYield=performance.now();
     if(ticket!==generation)return;
    }
   }
   scanned++;
   if(pending.length>=12||performance.now()-lastFlush>120){
    self.postMessage({type:'batch',seq,matches:pending,scanned,found,skipped});pending=[];lastFlush=performance.now();
   }
   if(found>=limit)break; // bounded output and work for very common terms
   // Let newer queries/cancel messages interrupt long book scans.
   await new Promise(resolve=>setTimeout(resolve,0));
  }
  if(ticket===generation)self.postMessage({type:'done',seq,matches:pending,scanned,found,skipped});
 }catch(error){if(ticket===generation)self.postMessage({type:'failure',seq,message:String(error)})}
}
self.addEventListener('message',async event=>{
 const data=event.data||{};
 if(data.type==='cancel'){generation++;return}
 if(data.type==='init'){
  generation++;textCache=new Map();offsetProbeCache=new Map();activeDecode=null;units=0;folioZip=null;archivePaths=null;
  const cache=textCache;folioPaths=data.paths;
  try{const zip=await self.JSZip.loadAsync(data.epub);if(cache===textCache){folioZip=zip;self.postMessage({type:'ready'})}}
  catch(error){if(cache===textCache)self.postMessage({type:'failure',phase:'init',seq:0,message:String(error)})}
  return;
 }
 if(data.type==='search'&&folioZip)void scan(data);
});
