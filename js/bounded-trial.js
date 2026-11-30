'use strict';
/* Explicit, session-only bounded reading trial. Native reader remains the
 * authoritative fallback; all incompatible controls stay outside the modal. */
let folioVirtualTrial=null;
// One tab-local, chapter-scoped warm plan cache. No page geometry is trusted
// across documents; exchangeLookup still compares the complete token vector.
let folioWarmTrialPlans=null;
// Bounded tab-local LRU: source/key/index payload in UTF-16 code units,
// plus an entry cap to bound object overhead. No DOM references.
const FOLIO_TRIAL_INDEX_ENTRIES=4,FOLIO_TRIAL_INDEX_UNITS=2*1024*1024,FOLIO_TRIAL_INDEX_BLOCKS=6000;
const folioWarmTrialIndexes=new Map();let folioWarmTrialIndexUnits=0;
function folioDropTrialIndex(key){
 const entry=folioWarmTrialIndexes.get(key);if(!entry)return;
 folioWarmTrialIndexes.delete(key);folioWarmTrialIndexUnits-=entry.units;
}
// Keep the large integer vectors in one compact, lossless allocation. The
// checkpoint/seam geometry remains JSON (including full floating precision).
// No bitwise narrowing is permitted until all values have been checked.
function folioPackTrialIndex(data){
 // A complete disk candidate has already been decoded into integer words.
 // Keep the cache's buffer independent of the active controller; copy it
 // without expanding range or witness arrays. Partial indexes stay mutable.
 if(data.packedWords instanceof Uint32Array){
  const {packedWords,...meta}=data,count=packedWords.length/5;
  if(!Number.isSafeInteger(count)||count<1||count>FOLIO_TRIAL_INDEX_BLOCKS||meta.resume||!folioCompleteTrialMetadata(meta))return null;
  for(let i=0;i<packedWords.length;i+=5)if(packedWords[i]>packedWords[i+1]||!packedWords[i+2])return null;
  const json=JSON.stringify(meta),units=json.length+packedWords.byteLength/2;
  return units<=256*1024?{count,words:packedWords.slice(),json,units}:null;
 }
 const count=data.ranges.length;
 if(count<1||count>FOLIO_TRIAL_INDEX_BLOCKS||data.witnesses.length!==count)return null;
 const words=new Uint32Array(count*5);
 const uint=v=>Number.isSafeInteger(v)&&v>=0&&v<=0xffffffff;
 for(let i=0;i<count;i++){
  const r=data.ranges[i],w=data.witnesses[i];
  if(!Array.isArray(r)||r.length!==2||!uint(r[0])||!uint(r[1])||r[0]>r[1]||!Array.isArray(w)||w.length!==3||!uint(w[0])||!uint(w[1])||!uint(w[2])||!w[0])return null;
  const j=i*5;words[j]=r[0];words[j+1]=r[1];words[j+2]=w[0];words[j+3]=w[1];words[j+4]=w[2];
 }
 const {ranges,witnesses,...rest}=data,json=JSON.stringify(rest);
 const units=json.length+words.byteLength/2;
 return units<=256*1024?{count,words,json,units}:null;
}
function folioCompleteTrialMetadata(index){
 return !!index&&typeof index==='object'&&!Array.isArray(index)&&Object.keys(index).every(k=>['windows','rects','checkpoints','maxBlocks','overlapComparisons','pages'].includes(k))&&Array.isArray(index.rects)&&index.rects.length===0&&Number.isSafeInteger(index.overlapComparisons)&&index.overlapComparisons>=0;
}
function folioUnpackTrialIndex(packed,compact=false){
 const {count,words,json}=packed;
 if(!Number.isSafeInteger(count)||count<1||count>FOLIO_TRIAL_INDEX_BLOCKS||!(words instanceof Uint32Array)||words.length!==count*5)return null;
 const index=JSON.parse(json);
 if(compact&&!index.resume){
  if(!folioCompleteTrialMetadata(index))return null;
  // Copy once: the controller owns the buffer independently of the LRU.
  return {...index,packedWords:words.slice()};
 }
 index.ranges=new Array(count);index.witnesses=new Array(count);
 for(let i=0;i<count;i++){const j=i*5;index.ranges[i]=[words[j],words[j+1]];index.witnesses[i]=[words[j+2],words[j+3],words[j+4]];}
 return index;
}
// EPUB serialization repeats the same namespace declaration on every block.
// A tagged, delimiter-separated source representation is injective: the
// exact known prefix/suffix are implicit only for that form, all other blocks
// are retained verbatim. NUL is excluded by the source alphabet and also
// rejected here. No normalization, hashing or modification of live XHTML.
const FOLIO_TRIAL_P_OPEN='<p xmlns="http://www.w3.org/1999/xhtml">',FOLIO_TRIAL_H_OPEN='<h1 xmlns="http://www.w3.org/1999/xhtml">';
function folioTrialSourcePart(b){
 if(b.startsWith(FOLIO_TRIAL_P_OPEN)&&b.endsWith('</p>'))return 'p'+b.slice(FOLIO_TRIAL_P_OPEN.length,-4);
 if(b.startsWith(FOLIO_TRIAL_H_OPEN)&&b.endsWith('</h1>'))return 'h'+b.slice(FOLIO_TRIAL_H_OPEN.length,-5);
 return 'r'+b;
}
function folioTrialSourcePartLength(b){
 if(b.startsWith(FOLIO_TRIAL_P_OPEN)&&b.endsWith('</p>'))return 1+b.length-FOLIO_TRIAL_P_OPEN.length-4;
 if(b.startsWith(FOLIO_TRIAL_H_OPEN)&&b.endsWith('</h1>'))return 1+b.length-FOLIO_TRIAL_H_OPEN.length-5;
 return 1+b.length;
}
function folioPackTrialSource(blocks){
 if(!blocks.length||blocks.length>FOLIO_TRIAL_INDEX_BLOCKS)return null;
 const parts=[];let units=0;
 for(const b of blocks){
  if(typeof b!=='string'||b.includes('\0'))return null;
  const part=folioTrialSourcePart(b);units+=part.length+1;if(units>FOLIO_TRIAL_INDEX_UNITS)return null;
  parts.push(part);
 }
 return parts.join('\0')+'\0';
}
function folioMatchTrialSource(entry,blocks){
 if(entry.sourceCount!==blocks.length)return false;
 if(folioTrialSourceIdentities.get(entry)?.deref()===blocks)return true;
 let offset=0;
 for(const b of blocks){
  if(typeof b!=='string'||b.includes('\0'))return false;
  const part=folioTrialSourcePart(b);
  if(!entry.source.startsWith(part,offset)||entry.source.charCodeAt(offset+part.length)!==0)return false;
  offset+=part.length+1;
 }
 return offset===entry.source.length;
}
const folioTrialSourceIdentities=new WeakMap();
function folioPutTrialIndex(t,data){
 const packed=folioPackTrialIndex(data);if(!packed)return;
 // The source is independent of page geometry. Reuse an existing canonical
 // string only for the identical immutable block array; never retain an extra
 // copy outside the bounded LRU or infer equality from a hash.
 let source=null;
 if(Object.isFrozen(t.blocks))for(const entry of folioWarmTrialIndexes.values()){
  if(entry.book===t.book&&entry.sourceCount===t.blocks.length&&folioTrialSourceIdentities.get(entry)?.deref()===t.blocks){source=entry.source;break;}
 }
 if(source===null)source=folioPackTrialSource(t.blocks);
 if(source===null)return;
 const units=t.indexKey.length+packed.units+source.length;
 if(units>FOLIO_TRIAL_INDEX_UNITS)return;
 const entry={book:t.book,key:t.indexKey,epoch:t.indexEpoch,diskEpoch:t.diskEpoch??null,source,sourceCount:t.blocks.length,packed,units};
 if(Object.isFrozen(t.blocks)&&typeof WeakRef==='function')folioTrialSourceIdentities.set(entry,new WeakRef(t.blocks));
 folioDropTrialIndex(t.indexKey);
 while(folioWarmTrialIndexes.size>=FOLIO_TRIAL_INDEX_ENTRIES||folioWarmTrialIndexUnits+units>FOLIO_TRIAL_INDEX_UNITS)folioDropTrialIndex(folioWarmTrialIndexes.keys().next().value);
 folioWarmTrialIndexes.set(entry.key,entry);folioWarmTrialIndexUnits+=units;return entry;
}
// Exact source comparison; bounded, multiple chapters in the tab-local LRU. A compact
// font witness is an additional rejection guard, not a proof of all glyphs.
// Restored windows always pass the existing per-block replay checks.
// Only strict plain prose with a bounded repertoire is eligible. Keep the
// complete source comparison; the font witness samples are rejection guards.
const folioTrialAlphabetCache=new WeakMap();
function folioTrialIndexAlphabet(t){
 const prior=folioTrialAlphabetCache.get(t.blocks);
 if(prior&&prior.han===t.han&&prior.richInline===!!t.richInline)return prior.value;
 const value=folioComputeTrialIndexAlphabet(t);
 if(Object.isFrozen(t.blocks))folioTrialAlphabetCache.set(t.blocks,{han:t.han,richInline:!!t.richInline,value});
 return value;
}
function folioComputeTrialIndexAlphabet(t){
 if(t.blocks.length>FOLIO_TRIAL_INDEX_BLOCKS)return null;
 let size=0;const repertoire=new Set(),allowed=t.han?FOLIO_TRIAL_MIXED:FOLIO_TRIAL_WESTERN;
 const outsideASCII=/[^\x20-\x7e\t\r\n]+/g;
 for(const b of t.blocks){
  size+=folioTrialSourcePartLength(b)+1;
  if(size>FOLIO_TRIAL_INDEX_UNITS)return null;
  // Scan only runs outside the common printable ASCII repertoire. Validate
  // each such run (including forbidden ASCII controls) with the original
  // full repertoire, then collect its non-ASCII characters. No second
  // traversal of the ordinary ASCII portions is needed.
  const first=b.search(/[^\x20-\x7e\t\r\n]/);
  if(first>=0){
   outsideASCII.lastIndex=first;
   let run;
   while((run=outsideASCII.exec(b))!==null){
    if(!allowed.test(run[0]))return null;
    for(const ch of run[0])repertoire.add(ch);
   }
  }
  if(b.includes('&')&&/&(?!amp;|lt;|gt;|quot;|apos;)/.test(b))return null;
  if(repertoire.size>4096)return null;
 }
 if(t.richInline&&repertoire.size>FOLIO_TRIAL_RICH_REPERTOIRE)return null;
 const all=[...repertoire].sort();
 const samples=all.length<=128?all:Array.from({length:128},(_,i)=>all[Math.floor(i*(all.length-1)/127)]);
 return {all:all.join(''),samples};
}
// A durable CJK witness is deliberately limited to local/system font contexts.
// A remote stylesheet (including a partially loaded unicode-range font) is
// not certified by the sampled metrics of a tab-local index.
function folioTrialLocalCjkContext(d){
 const remote=d?.getElementById('folioRemoteFonts');
 return !!d&&d.fonts?.status==='loaded'&&(!remote||(remote.tagName==='STYLE'&&remote.dataset.folioReady==='1'&&remote.dataset.folioProvider==='installed'));
}
function folioTrialDurableAlphabet(t,alphabet){return !!alphabet&&(!alphabet.all||t.durableCjk===true);}
// FontFaceSet.check can report false for an intentionally missing local
// alias even when the bundled next family has loaded. Only accept that
// specific failure for an exact Folio-generated font stylesheet, with
// settled local faces and a ready remaining stack. Unknown aliases fail.
function folioTrialEmphasisFontReady(d,cs,coverage){
 if(!cs.font||d.fonts.status!=='loaded')return false;
 if(d.fonts.check(cs.font,coverage))return true;
 const css=d.getElementById('folioFontStyle')?.textContent;
 if(!compactFontCanonicalCSS.has(css))return false;
 for(const [local,bundled] of [['Folio Local Libertinus Serif','Folio Built-in Libertinus'],['Folio Local EB Garamond','Folio Built-in EB Garamond']]){
  const prefix=JSON.stringify(local)+', '+JSON.stringify(bundled);
  if(!cs.fontFamily.startsWith(prefix)||!cs.font.includes(prefix))continue;
  const faces=[...d.fonts].filter(f=>f.family.replace(/^["']|["']$/g,'')===local);
  if(!faces.length||!faces.some(f=>f.status==='error')||faces.some(f=>!['loaded','error'].includes(f.status)))return false;
  const fallback=cs.font.replace(JSON.stringify(local)+', ','');
  return d.fonts.check(fallback,coverage);
 }
 return false;
}
function folioTrialIndexKey(t,d,p,kp,alphabet){
 if(!state.settings.qualityWrap||!kp||!alphabet||d.fonts.status!=='loaded')return null;
 const body=d.body,ctx=d.createElement('canvas').getContext('2d');if(!ctx||body.childNodes.length)return null;
 const probes=[],latinSamples=Array.from({length:95},(_,i)=>String.fromCharCode(i+32)).concat(['AVATAR To Wa fi fl ffi office','The quick brown fox jumps over the lazy dog.']);
 const mixed=!!t.han&&!!alphabet.all,western=!!alphabet.all&&!mixed,fullCjk=mixed&&t.durableCjk===true;
 if(western)latinSamples.push(...alphabet.all);
 // A mixed Latin run may contain precomposed accents or typographic punctuation.
 if(mixed)latinSamples.push(...Array.from(alphabet.all).filter(ch=>FOLIO_TRIAL_WESTERN.test(ch)));
 if((fullCjk||western||t.richInline)&&!folioTrialLocalCjkContext(d))return null;
 const cjkSamples=(fullCjk||t.richInline)?Array.from(alphabet.all):alphabet.samples;
 // This canvas is private to one synchronous fingerprint construction. Its
 // only mutable drawing setting is font; all other canvas controls remain
 // at their original defaults. Cache by the *effective* canvas font and
 // exact sample, never by tag or CSS family alone. Do not retain results
 // across documents, font-load events, or fingerprint calls. Each tag still
 // contributes its own computed-style and readiness witnesses to the key.
 const metricsByFont=new Map(),metricTable=[],sampleKeys=new WeakMap();
 const cjkProbeSamples=cjkSamples.concat(t.richInline?latinSamples:[],[t.han,'中文，标点。','「中文」']);
 const latinCoverage=latinSamples.join(''),cjkCoverage=alphabet.all+(t.richInline?latinCoverage:'');
 function metrics(samples){
  const font=ctx.font;
  let cache=metricsByFont.get(font);if(!cache){cache={vectors:new Map(),sequences:new Map()};metricsByFont.set(font,cache);}
  // An exact ordered sample sequence is represented only once per effective
  // canvas font. JSON encoding is unambiguous (including repeated samples).
  // Each probe retains the independent CSS/readiness witness and a table index.
  let sequence=sampleKeys.get(samples);if(sequence===undefined){sequence=JSON.stringify(samples);sampleKeys.set(samples,sequence);}
  if(cache.sequences.has(sequence))return cache.sequences.get(sequence);
  const row=samples.map(q=>{
   if(cache.vectors.has(q))return cache.vectors.get(q);
   const m=ctx.measureText(q),v=[m.width,m.actualBoundingBoxLeft,m.actualBoundingBoxRight,m.actualBoundingBoxAscent,m.actualBoundingBoxDescent];
   cache.vectors.set(q,v);return v;
  });
  const index=metricTable.length;metricTable.push(row);cache.sequences.set(sequence,index);return index;
 }
 function probe(el,samples,coverage,requireReady=false,cs=d.defaultView.getComputedStyle(el)){
  ctx.font=cs.font;
  // Refuse the warm index if any applicable font face is still unloaded.
  // In particular, a split webfont may have more subsets than the first page.
  if((requireReady||mixed||western)&&!folioTrialEmphasisFontReady(d,cs,coverage))return false;
  probes.push([cs.font,cs.letterSpacing,cs.lineHeight,cs.fontKerning,cs.fontFeatureSettings,cs.fontVariationSettings,metrics(samples)]);
  return true;
 }
 for(const tag of ['p','h1']){
  const el=d.createElement(tag);el.textContent=mixed?(t.han+'，。：「」 English AVATAR 0123456789'):'ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789';body.append(el);
  try{
   if(mixed){
    applyScriptFonts(d,el);
    const latin=el.querySelector('.folio-latin');if(!latin)return null;
    if(!probe(el,cjkProbeSamples,cjkCoverage)||!probe(latin,latinSamples,latinCoverage))return null;
   }else if(!probe(el,latinSamples,western?latinCoverage:''))return null;
  }finally{el.remove();}
 }
 if(t.richInline){
  // Independently certify both script contexts of every admitted emphasis.
  // A rich CJK repertoire is bounded and always checked in full.
  const coverage=latinCoverage;
  const paragraph=d.createElement('p');body.append(paragraph);
  try{
   for(const path of folioTrialEmphasisPaths(t)){
    const tag=path.join('>'),{root,leaf:run}=folioTrialEmphasisRun(d,path,mixed?alphabet.all+' '+coverage:coverage);paragraph.replaceChildren(root);
    if(mixed)applyScriptFonts(d,root);
    const latin=mixed?run.querySelector('.folio-latin'):run;
    if(!latin)return null;
    const variants=mixed?[[run,cjkProbeSamples,cjkCoverage,tag+'-cjk'],[latin,latinSamples,coverage,tag+'-latin']]:[[run,latinSamples,coverage,tag]];
    for(const [el,samples,text,label] of variants){
     const cs=d.defaultView.getComputedStyle(el);
     if(!probe(el,samples,text,true,cs))return null;
     // Canvas metrics alone cannot represent all CSS font controls.
     probes.push([label,...['font-family','font-size','font-style','font-weight','font-stretch','font-synthesis','font-size-adjust','font-optical-sizing','font-variant','font-variant-ligatures','font-variant-caps','font-variant-numeric','font-feature-settings','font-variation-settings','font-kerning','letter-spacing','word-spacing','line-height','text-rendering','text-transform','direction','writing-mode'].map(k=>cs.getPropertyValue(k))]);
    }
   }
  }finally{paragraph.remove();}
 }
 if(d.fonts.status!=='loaded')return null;
 const faces=Array.from(d.fonts,f=>[f.family,f.style,f.weight,f.stretch,f.status,f.unicodeRange]);
 const shell=d.documentElement.outerHTML;
 if(shell.length>256*1024)return null;
 return JSON.stringify([t.book,t.chapter,t.layoutKey,p.step,p.columns,kp.version,shell,faces,probes,metricTable,t.nestedInline?(mixed?"full-local-cjk-nested-v1":western?"western-nested-v1":"ascii-nested-v1"):t.richInline?(mixed?"full-local-cjk-emphasis-v1":western?"western-emphasis-v1":"ascii-emphasis-v1"):western?"western-v1":fullCjk?"full-local-cjk-v1":"sampled-v1"]);
}
async function folioTakeTrialIndex(t,measure,display,p,kp,alphabet=folioTrialIndexAlphabet(t)){
 // The optional plan-store generation was read before preparing this index.
 // Do not repopulate from a session predating a local clear, or trust a
 // previous in-memory index after a different tab cleared the shared store.
 const available=folioPlanStorageAvailable();
 if(t.localPlanEpoch!==folioPlanLocalEpoch||(available&&t.diskEpoch===null)){t.indexKey=null;return null;}
 const b=folioTrialIndexKey(t,display,p,kp,alphabet),a=measure?folioTrialIndexKey(t,measure,p,kp,alphabet):b;
 t.indexKey=a&&a===b?a:null;t.indexEpoch=folioPlanLocalEpoch;
 if(!t.indexKey)return null;
 const warm=folioWarmTrialIndexes.get(t.indexKey);if(!warm)return folioTakeDiskTrialIndex(t,alphabet);
 if(warm.epoch!==t.indexEpoch||(available&&warm.diskEpoch!==t.diskEpoch)||!folioMatchTrialSource(warm,t.blocks)){folioDropTrialIndex(t.indexKey);return null;}
 // Do not share mutable arrays with a live controller. Touch only this entry.
 const index=folioUnpackTrialIndex(warm.packed,warm.packed.count===t.blocks.length);if(!index){folioDropTrialIndex(t.indexKey);return null;}
 folioWarmTrialIndexes.delete(t.indexKey);folioWarmTrialIndexes.set(t.indexKey,warm);
 t.diskIndexInherited=!!warm.diskIndexPossible;
 return index;
}
function folioStoreTrialIndex(t,s,allowPartial=false){
 if((t.indexStored&&!allowPartial)||!t.indexKey||t.indexEpoch!==folioPlanLocalEpoch||s?.mode!=='virtual'||s.lastPage<0||s.virtual.status!=='active')return;
 const index=t.adapter?.controller.index;if(!index)return;
 const count=window.FolioCheckpointResearch.rangeCount(index),complete=s.virtual.pages!==null&&count===t.blocks.length;
 if(complete)t.indexStored=true;
 if(s.virtual.restoredIndex||!s.virtual.newMeasurementWindows||(!complete&&(!allowPartial||!index.resume||index.resume.start!==count)))return;
 // Never replace a longer verified prefix by a shorter one in the same context.
 const prior=folioWarmTrialIndexes.get(t.indexKey);
 if(prior&&prior.packed.count>=count&&prior.epoch===t.indexEpoch&&prior.diskEpoch===(t.diskEpoch??null)&&folioMatchTrialSource(prior,t.blocks)){
  if(prior.packed.count===count&&(complete||allowPartial))folioStoreDiskTrialIndex(t,prior);
  return;
 }
 // Compact numeric metadata only; partial indexes additionally retain the
 // bounded seam rectangles needed by the original exact overlap comparison.
 const data={windows:index.windows.map(({start,end,committed})=>({start,end,committed})),rects:[],ranges:index.ranges,witnesses:index.witnesses,checkpoints:index.checkpoints,maxBlocks:index.maxBlocks,overlapComparisons:index.overlapComparisons,pages:index.pages,...(!complete?{resume:index.resume}:{})};
 try{const entry=folioPutTrialIndex(t,data);if(entry&&(complete||allowPartial))folioStoreDiskTrialIndex(t,entry);}catch{}
}
// Save only committed prefixes, off the measurement notification stack. The
// first checkpoint is early; later ones require both progress and elapsed time.
// A pending optional write cannot cause an unbounded queue of snapshots.
const FOLIO_TRIAL_CHECKPOINT_INTERVAL=15000,FOLIO_TRIAL_CHECKPOINT_BLOCKS=256;
function folioTrialCheckpointReady(t,s,now=performance.now()){
 if(!s||s.mode!=='virtual'||s.lastPage<0||s.virtual.status!=='active'||s.virtual.pages!==null||!s.virtual.newMeasurementWindows||t.diskIndexPendingCount)return false;
 const count=s.virtual.measured,committed=Math.max(t.diskIndexCommittedCount||0,t.diskIndexHit?s.virtual.restoredBlocks||0:0),attempt=t.checkpointAttemptCount||0;
 // Only committed progress is durable. A failed attempt can retry after
 // the cooldown; a disk-restored prefix counts as already saved progress. A warm-only
 // prefix may never have reached storage.
 if(count<64||count<=committed||(attempt&&now-t.checkpointAttemptAt<FOLIO_TRIAL_CHECKPOINT_INTERVAL))return false;
 const retry=attempt>committed&&count>=attempt;
 if(committed&&!retry&&count-committed<FOLIO_TRIAL_CHECKPOINT_BLOCKS)return false;
 return folioDiskIndexEligible(t,t.indexAlphabet)&&folioTrialGeometryValid(t);
}
function folioScheduleTrialCheckpoint(t,s){
 if(t.checkpointJob||document.visibilityState==='hidden'||!folioTrialCheckpointReady(t,s))return;
 t.checkpointJob=folioScheduleBoundedWork(()=>{
  t.checkpointJob=null;
  const latest=t.adapter?.snapshot();
  if(document.visibilityState==='hidden'||!folioTrialCheckpointReady(t,latest))return;
  t.checkpointAttemptCount=latest.virtual.measured;t.checkpointAttemptAt=performance.now();
  folioStoreTrialIndex(t,latest,true);
 },false);
}
function folioCancelTrialCheckpoint(t){if(t.checkpointJob){folioCancelBoundedWork(t.checkpointJob);t.checkpointJob=null;}}
function folioForgetTrialIndex(book=null){for(const [key,entry] of folioWarmTrialIndexes)if(!book||entry.book===book)folioDropTrialIndex(key);}
function folioForgetTrialPlans(book=null){
 if(folioWarmTrialPlans&&(!book||folioWarmTrialPlans.book===book)){
  folioWarmTrialPlans.exchange.close();folioWarmTrialPlans=null;
 }
}
// Derived cache records in a separate IndexedDB database. One eligible
// complete index or verified prefix is retained with exact source/environment checks. All requests are serialized in this tab,
// optional, and never required to open a book or recover reading progress.
const FOLIO_PLAN_DISK='folio.layout-cache',FOLIO_PLAN_SCHEMA=1;
let folioPlanDiskQueue=Promise.resolve(),folioPlanLocalEpoch=0;
// A transaction-scoped generation prevents a session opened before a clear
// in another tab from repopulating the derived cache on close.
const folioPlanEpoch=value=>Number.isSafeInteger(value)&&value>=0?value:0;
function folioPlanStorageAvailable(){return !!(state.db&&window.indexedDB&&window.crypto?.subtle);}
function folioPlanDiskTask(fn){const job=folioPlanDiskQueue.then(fn,fn);folioPlanDiskQueue=job.catch(()=>{});return job;}
// Optional reads that expire in the queue must not open another database transaction.
async function folioPlanRead(fn,timeout=1600){
 let expired=false,timer;const deadline=performance.now()+timeout;
 try{return await Promise.race([folioPlanDiskTask(()=>expired||performance.now()>=deadline?null:folioPlanDisk('readonly',fn)),new Promise(resolve=>{timer=setTimeout(()=>{expired=true;resolve(null);},timeout);})]);}
 finally{expired=true;clearTimeout(timer);}
}
function folioPlanDisk(mode,fn,cleanup=false){return new Promise((resolve,reject)=>{
 if(!folioPlanStorageAvailable()&&!(cleanup&&window.isSecureContext&&window.indexedDB))return resolve(null);
 let expired=false;const req=indexedDB.open(FOLIO_PLAN_DISK,1),timer=setTimeout(()=>{expired=true;reject(Error('layout cache open timeout'));},1500);
 req.onupgradeneeded=()=>{if(expired){try{req.transaction.abort()}catch{}return;}if(!req.result.objectStoreNames.contains('cache'))req.result.createObjectStore('cache');};
 req.onerror=()=>{clearTimeout(timer);reject(req.error);};
 req.onsuccess=()=>{clearTimeout(timer);const db=req.result;if(expired){db.close();return;}
  let tx,result;try{tx=db.transaction('cache',mode);const q=fn(tx.objectStore('cache'));if(typeof q==='function')result=q;else if(q)q.onsuccess=()=>{result=q.result};}
  catch(e){try{tx?.abort()}catch{}db.close();reject(e);return;}
  const deadline=setTimeout(()=>{try{tx.abort()}catch{}db.close();reject(Error('layout cache transaction timeout'));},3000);
  tx.oncomplete=()=>{clearTimeout(deadline);db.close();try{resolve(typeof result==='function'?result():result);}catch(e){reject(e);}};tx.onabort=tx.onerror=()=>{clearTimeout(deadline);db.close();reject(tx.error||Error('layout cache transaction failed'));};
 };
});}
const FOLIO_PLAN_PAYLOAD_LIMIT=4*1024*1024;
// Exact TextEncoder-compatible UTF-8 size guard without allocating a temporary
// byte buffer before enqueueing a write. Unpaired surrogates encode as U+FFFD.
function folioPayloadFits(payload,limit=FOLIO_PLAN_PAYLOAD_LIMIT){
 if(typeof payload!=='string'||payload.length>limit)return false;
 if(payload.length<=Math.floor(limit/3))return true;
 let bytes=0;
 for(let i=0;i<payload.length;i++){
  const c=payload.charCodeAt(i);
  if(c<0x80)bytes++;
  else if(c<0x800)bytes+=2;
  else if(c>=0xd800&&c<=0xdbff&&i+1<payload.length&&payload.charCodeAt(i+1)>=0xdc00&&payload.charCodeAt(i+1)<=0xdfff){bytes+=4;i++;}
  else bytes+=3;
  if(bytes>limit)return false;
 }
 return true;
}
async function folioPlanDigest(payload,limit=FOLIO_PLAN_PAYLOAD_LIMIT){
 if(!window.crypto?.subtle||typeof payload!=='string'||payload.length>limit)return null;
 const encoded=new TextEncoder().encode(payload);if(encoded.byteLength>limit)return null;
 const bytes=await crypto.subtle.digest('SHA-256',encoded);return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
function folioEraseTrialDisk(book=null){
 folioForgetTrialIndex(book);folioPlanLocalEpoch++;
 // A targeted deletion must not invalidate unrelated cached books. The
 // generation still rejects writes from any already-open older session.
 if(book)for(const entry of folioWarmTrialIndexes.values())entry.epoch=folioPlanLocalEpoch;
 const localEpoch=folioPlanLocalEpoch;
 return folioPlanDiskTask(async()=>{
 let prior=null;
 try{await folioPlanDisk('readwrite',store=>{
  const generation=store.get('epoch');generation.addEventListener('success',()=>{
   const epoch=folioPlanEpoch(generation.result);prior=epoch;store.put(epoch+1,'epoch');
   for(const key of ['recent','page-index'])if(!book)store.delete(key);else {const q=store.get(key);q.addEventListener('success',()=>{if(q.result?.book===book)store.delete(key);});}
  });
 },true);
 // Rebase unrelated entries only after the actual transaction commits and
 // only when they matched the previous shared generation. A clear from a
 // different tab in the meantime must still invalidate stale entries.
 if(book&&prior!==null&&localEpoch===folioPlanLocalEpoch)for(const entry of folioWarmTrialIndexes.values())if(entry.diskEpoch===prior)entry.diskEpoch=prior+1;
 return true;}catch(e){console.debug('Layout cache cleanup unavailable',e);return false;}
 });
}
// Eligible indexes from saved books may retain a verified prefix and exact seam.
// Remote CJK fonts and temporary imports remain tab-local. A
// fingerprint is a rejection guard, not a guarantee of font equivalence;
// the controller still checks actual geometry on every displayed replay.
const FOLIO_PAGE_DISK_SCHEMA=5,FOLIO_PAGE_DISK_LIMIT=4*1024*1024;
function folioStableTrialIndexKey(key){
 // The warm LRU continues to use the exact document-specific key. Only the
 // durable context can replace the object URLs of trusted bundled fonts.
 let parts;try{parts=JSON.parse(key);}catch{return null;}
 if(!Array.isArray(parts)||typeof parts[6]!=='string')return null;
 const shell=parts[6];
 const stable=shell.replace(/(<style id="folioFontStyle">)([\s\S]*?)(<\/style>)/,(_,a,css,b)=>a+(compactFontCanonicalCSS.get(css)??css)+b);
 if(/blob:[^\s"'<>),;]+/.test(stable))return null;
 parts[6]=stable;
 return JSON.stringify(parts);
}
function folioDiskIndexContext(t){
 const stable=folioStableTrialIndexKey(t.indexKey);
 if(!stable)return null;
 return JSON.stringify([FOLIO_PAGE_DISK_SCHEMA,document.querySelector('meta[name="folio-version"]')?.content,navigator.userAgent,navigator.platform,devicePixelRatio,stable]);
}
function folioDiskIndexEligible(t,alphabet){
 return $('folioDiskIndexOptIn').checked&&folioPlanStorageAvailable()&&!!t.indexKey&&t.diskEpoch!=null&&t.indexEpoch===folioPlanLocalEpoch&&t.localPlanEpoch===folioPlanLocalEpoch&&folioTrialDurableAlphabet(t,alphabet)&&state.library.some(b=>b.id===t.book)&&!pendingBookRemovals.has(t.book);
}
// Canonical little-endian uint32 encoding: avoid boxed JSON number arrays.
const folioTrialLittleEndian=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;
function folioEncodeTrialWords(words){
 if(!(words instanceof Uint32Array)||!words.length||words.length%5||words.length>FOLIO_TRIAL_INDEX_BLOCKS*5)throw Error('invalid page index words');
 let bytes=new Uint8Array(words.buffer,words.byteOffset,words.byteLength);
 if(!folioTrialLittleEndian){bytes=new Uint8Array(words.byteLength);const view=new DataView(bytes.buffer);for(let i=0;i<words.length;i++)view.setUint32(i*4,words[i],true);}
 if(typeof bytes.toBase64==='function')return bytes.toBase64();
 let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(binary);
}
function folioDecodeTrialWords(encoded,count){
 if(!Number.isSafeInteger(count)||count<1||count>FOLIO_TRIAL_INDEX_BLOCKS||typeof encoded!=='string')return null;
 const size=count*20,pad=(3-size%3)%3;
 if(encoded.length!==Math.ceil(size/3)*4||!(/^[A-Za-z0-9+/]+={0,2}$/).test(encoded)||!encoded.endsWith('='.repeat(pad))||(pad===0&&encoded.endsWith('='))||(pad===1&&encoded.endsWith('==')))return null;
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
 if(pad&&(alphabet.indexOf(encoded[encoded.length-pad-1])&((1<<(pad*2))-1)))return null;
 let bytes;
 try{if(typeof Uint8Array.fromBase64==='function')bytes=Uint8Array.fromBase64(encoded,{lastChunkHandling:'strict'});
 else{const binary=atob(encoded);bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);}}catch{return null;}
 if(bytes.byteLength!==size)return null;
 let words;
 if(folioTrialLittleEndian&&bytes.byteOffset%4===0)words=new Uint32Array(bytes.buffer,bytes.byteOffset,count*5);
 else{words=new Uint32Array(count*5);const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);for(let i=0;i<words.length;i++)words[i]=view.getUint32(i*4,true);}
 for(let i=0;i<words.length;i+=5)if(words[i]>words[i+1]||!words[i+2])return null;
 return words;
}
function folioDiskIndexBytes(payload){return folioPayloadFits(payload,FOLIO_PAGE_DISK_LIMIT);}
function folioStoreDiskTrialIndex(t,entry){
 if(!$('folioDiskIndexOptIn').checked||!folioDiskIndexEligible(t,t.indexAlphabet)||entry.packed.count<=Math.max(t.diskIndexPendingCount||0,t.diskIndexCommittedCount||0)||entry.packed.count>t.blocks.length||(entry.packed.count<t.blocks.length&&entry.packed.count<64))return;
 const context=folioDiskIndexContext(t);if(!context)return;
 const {count,words,json}=entry.packed;
 const payload=JSON.stringify({context,source:entry.source,sourceCount:entry.sourceCount,count,words:folioEncodeTrialWords(words),json});
 if(!folioDiskIndexBytes(payload))return;
 const book=t.book,epoch=t.diskEpoch,localEpoch=t.localPlanEpoch;t.diskIndexQueued=true;t.diskIndexPendingCount=count;entry.diskIndexPossible=true;
 folioPlanDiskTask(async()=>{try{
  const eligible=()=> $('folioDiskIndexOptIn').checked&&localEpoch===folioPlanLocalEpoch&&state.library.some(b=>b.id===book)&&!pendingBookRemovals.has(book);
  if(!eligible())return;
  const digest=await folioPlanDigest(payload);
  if(!digest||!eligible())return;
  let wrote=false;
  await folioPlanDisk('readwrite',store=>{const q=store.get('epoch');q.addEventListener('success',()=>{
   if(eligible()&&folioPlanEpoch(q.result)===epoch){store.put({schema:FOLIO_PAGE_DISK_SCHEMA,book,payload,digest},'page-index');wrote=true;}
  });});
  if(wrote)t.diskIndexCommittedCount=Math.max(t.diskIndexCommittedCount||0,count);
 }catch(e){console.debug('Page index cache write skipped',e);}finally{if(t.diskIndexPendingCount===count)t.diskIndexPendingCount=0;}});
}
function folioDecodeDiskTrialIndex(t,payload){
 const x=JSON.parse(payload),context=folioDiskIndexContext(t);
 if(!context||!x||x.context!==context||typeof x.source!=='string'||x.sourceCount!==t.blocks.length||x.count>t.blocks.length||(x.count<t.blocks.length&&x.count<64)||x.count<1||x.count>FOLIO_TRIAL_INDEX_BLOCKS||typeof x.json!=='string'||typeof x.words!=='string'||!folioMatchTrialSource(x,t.blocks))return null;
 const words=folioDecodeTrialWords(x.words,x.count);if(!words)return null;
 const units=x.json.length+words.byteLength/2;
 if(units>256*1024||t.indexKey.length+x.source.length+units>FOLIO_TRIAL_INDEX_UNITS)return null;
 const meta=JSON.parse(x.json);
 if(x.count===t.blocks.length){
  if(!folioCompleteTrialMetadata(meta))return null;
  // Complete indexes remain compact and immutable.
  return {...meta,packedWords:words};
 }
 // A verified prefix is appendable. Retain the exact (not quantized) seam
 // rectangles and expand only its integer vectors. The checkpoint controller
 // independently validates the seam, range ordering, and window geometry.
 if(!meta||typeof meta!=='object'||Array.isArray(meta)||!Object.hasOwn(meta,'resume'))return null;
 const {resume,...rest}=meta;
 if(!folioCompleteTrialMetadata(rest)||!resume||typeof resume!=='object'||Array.isArray(resume)||
  !Object.keys(resume).every(k=>['start','cp','pending'].includes(k))||resume.start!==x.count||
  !resume.cp||!Array.isArray(resume.pending)||!resume.pending.length)return null;
 return folioUnpackTrialIndex({count:x.count,words,json:x.json},false);
}
async function folioTakeDiskTrialIndex(t,alphabet){
 if(!folioDiskIndexEligible(t,alphabet))return null;
 try{
  const prefetched=t.prefetchedPageIndex;delete t.prefetchedPageIndex;
  const snapshot=prefetched||await folioPlanRead(store=>{const epoch=store.get('epoch'),index=store.get('page-index');return ()=>({epoch:folioPlanEpoch(epoch.result),record:index.result});});
  const r=snapshot?.record;
  if(snapshot?.epoch!==t.diskEpoch||r?.schema!==FOLIO_PAGE_DISK_SCHEMA||r.book!==t.book||!folioDiskIndexEligible(t,alphabet)||!folioTrialGeometryValid(t)||typeof r.digest!=='string'||!/^[a-f0-9]{64}$/.test(r.digest)||await folioPlanDigest(r.payload,FOLIO_PAGE_DISK_LIMIT)!==r.digest||!folioDiskIndexEligible(t,alphabet)||!folioTrialGeometryValid(t))return null;
  // A clear may commit while the asynchronous digest is running. Recheck
  // the small generation, rather than re-reading the full index payload.
  const epoch=await folioPlanRead(store=>{const q=store.get('epoch');return ()=>folioPlanEpoch(q.result);});
  if(epoch!==t.diskEpoch||!folioDiskIndexEligible(t,alphabet)||!folioTrialGeometryValid(t))return null;
  const index=folioDecodeDiskTrialIndex(t,r.payload);if(!index)return null;
  // The checkpoint controller independently checks all seed invariants.
  // Do not install the candidate into the warm LRU until accepted there.
  t.diskIndexCandidate=true;return index;
 }catch(e){console.debug('Page index cache read skipped',e);return null;}
}
function folioRejectDiskTrialIndex(t){if(t.diskIndexCandidate||t.diskIndexQueued||t.diskIndexInherited){t.diskIndexCandidate=false;t.diskIndexQueued=false;t.diskIndexInherited=false;folioEraseTrialDisk(t.book);}}
// Weak keys cannot retain closed exchanges or their payloads. An import is
// not marked committed: the shared slot may have changed since that read.
let folioPlanCommittedRevisions=new WeakMap();
function folioStoreTrialPlans(t){
 if(!folioPlanStorageAvailable()||t.diskEpoch==null||t.localPlanEpoch!==folioPlanLocalEpoch||!getBookRecord(t.book)||pendingBookRemovals.has(t.book))return;
 const book=t.book,key=t.planKey,epoch=t.diskEpoch,localEpoch=t.localPlanEpoch,exchange=t.exchange;
 const revision=exchange.contentRevision?.();
 const alreadyCommitted=()=>{const stamp=folioPlanCommittedRevisions.get(exchange);return Number.isSafeInteger(revision)&&stamp?.revision===revision&&stamp.book===book&&stamp.key===key&&stamp.epoch===epoch&&stamp.localEpoch===localEpoch;};
 if(alreadyCommitted())return;
 let payload;try{payload=exchange.serializeRecords();}catch{return;}
 if(payload==='[]'||!folioPayloadFits(payload))return;
 folioPlanDiskTask(async()=>{try{const eligible=()=>!!getBookRecord(book)&&!pendingBookRemovals.has(book)&&localEpoch===folioPlanLocalEpoch;if(!eligible()||alreadyCommitted())return;const digest=await folioPlanDigest(payload);if(!digest||!eligible())return;
  // Compare and write in a single readwrite transaction. Checking in a
  // separate transaction would allow another tab to clear between them.
  let wrote=false;
  await folioPlanDisk('readwrite',store=>{const q=store.get('epoch');q.addEventListener('success',()=>{
   if(folioPlanEpoch(q.result)===epoch&&localEpoch===folioPlanLocalEpoch&&getBookRecord(book)&&!pendingBookRemovals.has(book)){store.put({schema:FOLIO_PLAN_SCHEMA,book,key,payload,digest},'recent');wrote=true;}
  });});
  // Only a committed transaction establishes a witness; a different writer
  // replaces it because the recent slot holds just one record.
  if(wrote){folioPlanCommittedRevisions=new WeakMap();if(Number.isSafeInteger(revision))folioPlanCommittedRevisions.set(exchange,{revision,book,key,epoch,localEpoch});}
 }catch(e){console.debug('Layout cache write skipped',e);}});
}
function folioTrialPlanKey(t,kp){return JSON.stringify([t.book,t.chapter,t.layoutKey,kp.version,FOLIO_PLAN_SCHEMA]);}
function folioWarmPlanMatches(warm,key,localEpoch){return !!(warm&&warm.key===key&&warm.localEpoch===localEpoch&&!warm.exchange.stats().closed);}
function folioPrefetchTrialPlans(includeIndex=false,planKey=null){
 const localEpoch=folioPlanLocalEpoch,available=folioPlanStorageAvailable();
 // A matching tab-local exchange only needs a shared generation check.
 // Page-index prefetch is independent: a plan hit does not imply an index hit.
 const warm=folioWarmTrialPlans,skipRecent=available&&planKey!==null&&folioWarmPlanMatches(warm,planKey,localEpoch)&&warm.diskEpoch!=null;
 const promise=available?(async()=>{try{
  return await folioPlanRead(store=>{const epoch=store.get('epoch'),recent=skipRecent?null:store.get('recent'),index=includeIndex?store.get('page-index'):null;return ()=>({epoch:folioPlanEpoch(epoch.result),record:recent?.result,...(includeIndex?{pageIndex:index.result}: {})});});
 }catch(e){console.debug('Layout cache read skipped',e);return null;}})():Promise.resolve(null);
 return {localEpoch,available,promise,includeIndex,skipRecent};
}
async function folioTakeTrialPlans(t,kp,prefetch=folioPrefetchTrialPlans()){
 const key=folioTrialPlanKey(t,kp);
 const warm=folioWarmTrialPlans;folioWarmTrialPlans=null;t.planKey=key;t.localPlanEpoch=folioPlanLocalEpoch;t.diskEpoch=null;
 const available=folioPlanStorageAvailable();
 // A clear or storage transition during iframe preparation invalidates the
 // prefetched generation. Read again rather than use a stale snapshot.
 if(prefetch.localEpoch!==t.localPlanEpoch||prefetch.available!==available||(prefetch.skipRecent&&!folioWarmPlanMatches(warm,key,t.localPlanEpoch)))prefetch=folioPrefetchTrialPlans(prefetch.includeIndex);
 let snapshot=await prefetch.promise;
 // A cross-tab clear could have happened during font preparation. Recheck
 // the small generation record at consumption, not the large plan payload.
 if(available&&snapshot){try{
  const epoch=await folioPlanRead(store=>{const q=store.get('epoch');return ()=>folioPlanEpoch(q.result);});
  if(epoch!==snapshot.epoch)snapshot=null;
 }catch{snapshot=null;}}
 if(available&&t.localPlanEpoch===folioPlanLocalEpoch&&snapshot){
  t.diskEpoch=snapshot.epoch;
  if(Object.hasOwn(snapshot,'pageIndex'))t.prefetchedPageIndex={epoch:snapshot.epoch,record:snapshot.pageIndex};
 }
 // Do not retain a tab-local warm entry across another tab's explicit clear.
 if(folioWarmPlanMatches(warm,key,t.localPlanEpoch)&&t.localPlanEpoch===folioPlanLocalEpoch&&(!available||t.diskEpoch!==null&&warm.diskEpoch===t.diskEpoch)){t.warmPlanHit=true;return warm.exchange;}
 warm?.exchange.close();const exchange=kp.createPlanExchange({reusePreparedText:true});
 try{
  // The warm entry can predate a clear already committed before prefetch.
  // In that case recover only a record of the newly verified generation.
  let record=snapshot?.record;
  if(prefetch.skipRecent&&t.diskEpoch!==null&&t.localPlanEpoch===folioPlanLocalEpoch&&folioTrialGeometryValid(t)){
   const fresh=await folioPlanRead(store=>{const epoch=store.get('epoch'),recent=store.get('recent');return ()=>({epoch:folioPlanEpoch(epoch.result),record:recent.result});});
   if(fresh?.epoch===t.diskEpoch&&t.localPlanEpoch===folioPlanLocalEpoch&&folioTrialGeometryValid(t))record=fresh.record;
   else{t.diskEpoch=null;delete t.prefetchedPageIndex;}
  }
  if(t.diskEpoch!==null&&record?.schema===FOLIO_PLAN_SCHEMA&&record.book===t.book&&record.key===key&&t.localPlanEpoch===folioPlanLocalEpoch&&folioTrialGeometryValid(t)&&typeof record.digest==='string'&&/^[a-f0-9]{64}$/.test(record.digest)&&await folioPlanDigest(record.payload)===record.digest&&t.localPlanEpoch===folioPlanLocalEpoch&&folioTrialGeometryValid(t)){
   const epoch=await folioPlanRead(store=>{const q=store.get('epoch');return ()=>folioPlanEpoch(q.result);});
   if(epoch===t.diskEpoch&&t.localPlanEpoch===folioPlanLocalEpoch&&folioTrialGeometryValid(t)){
    if(exchange.importRecords(JSON.parse(record.payload)))t.diskPlanHit=exchange.stats().entries;
   }else{t.diskEpoch=null;delete t.prefetchedPageIndex;}
  }
 }catch(e){console.debug('Layout cache import skipped',e);}
 return exchange;
}
const folioTrialSourceCache=new WeakMap(),folioTrialContainerCache=new WeakMap();
// Unstyled single-chain prose. Keep exact source text and bounded
// repertoire; non-ASCII sessions require a settled local font context.
// The quality cap matches the engine's maximum whole-chapter paragraph count.
function folioTrialContainerSource(prepared){
 const info=prepared?.containerCoordinates,path=info?.containerPath;
 if(!prepared||prepared.fixedViewport||prepared.css.trim()||!info?.previewInner||info.standardRichPrefix||!path?.length||info.blocks<480||info.blocks>2500||prepared.bodyHTML.length>2*1024*1024)return null;
 const quality=!!state.settings.qualityWrap;if(quality&&info.blocks>800)return null;
 const old=folioTrialContainerCache.get(prepared);if(old?.html===prepared.bodyHTML&&old.info===info)return quality&&!old.qualitySafe?null:old.blocks;
 const blocks=[];let latin=false,noLatinWrap=true;
 const add=(text,html)=>{const i=blocks.length;
  if(!(info.previewHan?FOLIO_TRIAL_MIXED:FOLIO_TRIAL_WESTERN).test(text)||/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/.test(text)||text.length!==info.lengths[i]||folioSourceTextHash(text)!==info.hashes[i]||html.length>4096)return false;
  if(!latin&&/\p{Script=Latin}/u.test(text))latin=true;
  if(noLatinWrap&&/[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/.test(text))noLatinWrap=false;
  blocks.push(html);return true;
 };
 const source=prepared.containerTrialSource;
 if(source?.html===prepared.bodyHTML&&source.info===info&&source.ranges.length===2*info.blocks){
  for(let i=0;i<source.ranges.length;i+=2){
   const start=source.ranges[i],end=source.ranges[i+1];
   const encoded=prepared.bodyHTML.slice(start+3,end-4);
   // Single pass: &amp;lt; represents literal &lt;, not a less-than sign.
   // Ranges are recorded only for exactly matched canonical serialization.
   const text=source.escaped&&encoded.includes('&')?encoded.replace(/&(?:amp|lt|gt);/g,e=>e==='&amp;'?'&':e==='&lt;'?'<':'>'):encoded;
   if(!add(text,prepared.bodyHTML.slice(start,end)))return null;
  }
 }else{
  const template=document.createElement('template');template.innerHTML=prepared.bodyHTML;let root=template.content;
  for(const tag of path){if(root.childElementCount!==1||!folioHasOnlyProseSeparators(root))return null;root=root.firstElementChild;if(root.localName!==tag||!folioTrialPlainAttrs(root))return null;}
  if(root.childElementCount!==info.blocks||!folioHasOnlyProseSeparators(root))return null;
  for(const e of root.children){if(e.localName!=='p'||!folioTrialPlainAttrs(e)||e.childNodes.length!==1||e.firstChild.nodeType!==3||!add(e.textContent,e.outerHTML))return null;}
 }
 Object.freeze(blocks);
 const alphabet=folioTrialIndexAlphabet({blocks,han:info.previewHan||'',richInline:false});
 if(!alphabet||alphabet.all.length>2048)return null;
 const firstHanIndex=info.previewHan?blocks.findIndex(b=>/[㐀-鿿]/.test(b)):-1;
 if(info.previewHan&&firstHanIndex<0)return null;
 // Mixed-script quality remains excluded until its complete-index cost and
 // equivalence are independently validated. Native mixed reading is unchanged.
 const qualitySafe=!alphabet.all||!!info.previewHan&&!latin;
 folioTrialContainerCache.set(prepared,{html:prepared.bodyHTML,info,blocks,alphabet,firstHanIndex,qualitySafe,noLatinWrap});return quality&&!qualitySafe?null:blocks;
}
function folioTrialLocation(t,block,text,offset){const loc=folioSourceBlockLocation(block,text,offset);return loc&&t?.tree!==undefined?{...loc,tree:t.tree}:loc;}

function folioTrialSource(prepared){
 if(!prepared?.plainProse)return folioTrialContainerSource(prepared);
 if(prepared.fixedViewport||prepared.plainProse.hasAnchorIds||!folioTrialSimplePublisherCSS(prepared.css))return null;
 const html=prepared.bodyHTML,info=prepared.plainProse,cached=folioTrialSourceCache.get(prepared);
 if(cached&&cached.html===html&&cached.count===info.blocks&&cached.firstHanIndex===info.firstHanIndex&&cached.richInline===info.richInline)return cached.blocks;
 // Only use the broader grammar for independently certified direct emphasis.
 const rx=info.richInline?/[\t\n\r ]*<(h1|p)(?:\s[^>]*)?>(?:[^<]|<(?:em|strong|i|b)>|<\/(?:em|strong|i|b)>)*<\/\1>/gy:/[\t\n\r ]*<(h1|p)(?:\s[^>]*)?>[^<]*<\/\1>/gy,blocks=[];
 let end=0,m;
 while((m=rx.exec(html))){
  // Eligibility guarantees a plain text h1/p, without publisher font rules.
  // Only normalize the text portion, never a tag or namespace attribute.
  const block=prepared.plainProse.firstHanIndex>=0?(info.richInline?m[0].split(/(<[^>]+>)/).map((part,i)=>i%2?part:folioHalfWidthLatin(part)).join(''):m[0].replace(/>([^<]*)<\/(h1|p)>$/,(_,text,tag)=>'>'+folioHalfWidthLatin(text)+'</'+tag+'>')):m[0];
  blocks.push(block);end=rx.lastIndex;
 }
 if(blocks.length!==info.blocks||html.slice(end).trim())return null;
 // A changed prepared body or structural certificate forces a new parse.
 if(blocks.length<=FOLIO_TRIAL_INDEX_BLOCKS&&html.length<=FOLIO_TRIAL_INDEX_UNITS+64*blocks.length){Object.freeze(blocks);folioTrialSourceCache.set(prepared,{html,count:info.blocks,firstHanIndex:info.firstHanIndex,richInline:info.richInline,blocks});}
 return blocks;
}
// A saved location may bypass native full layout only after checking the
// actual sanitized source, not its old fraction or DOM path.
function folioTrialResume(prepared,fraction,opts,index){
 if(!$('folioVirtualOptIn').checked||(prepared?.plainProse?.boundedOnly&&!state.settings.qualityWrap)||state.noteReturn||state.spine[index]?.folioDetached||!$('ttsDock').hidden||opts.hash||opts.searchMatch||Number.isInteger(opts.noteOriginIndex))return null;
 let location=folioSourceLocationValue(opts.location?.v===3?opts.location:opts.location?.source);
 const atEnd=opts.boundedEnd===true&&!opts.location&&Number(fraction)===1;
 if(!location&&!atEnd)return null;
 const tree=prepared?.plainProse?undefined:prepared?.containerCoordinates?.coordinateTree;
 if(location&&location.tree!==tree)return null;
 const blocks=folioTrialSource(prepared);if(!blocks?.length)return null;
 // A reverse chapter boundary requests the final physical spread, not the
 // start of the final paragraph. The source witness is only a fallback if
 // initialization is cancelled or the bounded geometry is rejected.
 if(atEnd){
  const template=document.createElement('template');template.innerHTML=blocks.at(-1);
  const text=template.content.firstElementChild?.textContent||'',end=text.trimEnd().length;
  if(!end)return null;
  location=folioTrialLocation({tree},blocks.length-1,text,end-1);
 }
 if(!location||location.block>=blocks.length)return null;
 const template=document.createElement('template');template.innerHTML=blocks[location.block];
 if(template.content.children.length!==1||!folioSourceBlockMatches(location,template.content.firstElementChild.textContent))return null;
 return {location,blocks,atEnd,fraction:clamp(Number(fraction)||0,0,1)};
}
function folioTrialHostCurrent(t){return folioVirtualTrial===t&&state.book?.id===t.book&&state.chapter===t.chapter;}
function folioTrialSave(t){
 if(!folioTrialHostCurrent(t))return false;
 const location=t.last||t.initial?.location;
 // Do not let native prefix progress overwrite a pending saved position.
 if(!location)return true;
 const s=t.adapter?.snapshot().virtual,frac=t.last?(s?.pages>1?clamp(t.page/(s.pages-1),0,1):clamp(location.block/Math.max(1,t.blocks.length-1),0,1)):t.initial.fraction;
 state.progress[t.book]={chapter:t.chapter,fraction:frac,percent:overallProgress(t.chapter,frac),updatedAt:Date.now(),location};
 deferFolioProgress();return true;
}
const folioSpeechDockHome=$('ttsDock').parentNode,folioSpeechDockNext=$('ttsDock').nextSibling;
function folioTrialSpeechPanel(open){const t=folioVirtualTrial;if(!t)return;
 if(open){hideWordCard();folioTrialCloseSearch(t);folioTrialCloseMarks();voicesAvailable();}
 $('ttsDock').hidden=!open;$('folioVirtualSpeech').setAttribute('aria-expanded',String(open));updateTTSUI();
}
function folioTrialClearSpeechPaint(t){for(const f of [t.display,t.standby]){const h=f?.contentDocument?.defaultView?.CSS?.highlights;h?.delete('folio-spoken-line');h?.delete('folio-spoken-word');}t.speechPaint=null;}
function folioTrialSpeechCancelPending(t){
 const wasPending=!!(t.speechGate||t.speechRequested);t.speechGate=null;t.speechGateReady=null;t.speechTarget=null;t.speechRequested=null;folioTrialClearSpeechPaint(t);
 const s=t.adapter?.snapshot();if(wasPending&&s?.mode==='virtual'&&s.virtual.current>=0&&(s.virtual.pendingAnchor||s.virtual.wanted!==s.virtual.current))t.adapter.requestPage(s.virtual.current);
}
function folioTrialSpeechReset(t){t.speechActive=false;t.speechNextBlockAvailable=t.speechPrevBlockAvailable=false;folioTrialSpeechCancelPending(t);}
function folioTrialSpeechBlock(t,block){
 const template=document.createElement('template');template.innerHTML=t.blocks[block];const text=template.content.firstElementChild?.textContent||'';
 const map={languageRuns:[]};return folioSpeechChunks(text).map(c=>({...c,trial:t,block,source:text,lang:folioSpeechChunkLanguage(map,c)}));
}
// Keep a small, reversible source-block window rather than retaining every
// utterance, word segmentation and source string from the start of a chapter.
// Skipping beyond either edge regenerates the exact same chunks from source.
const FOLIO_TRIAL_SPEECH_HISTORY=8;
function folioTrialSpeechPrune(t){
 if(t.speechGate||t.speechGateReady)return;
 const q=state.tts,block=q.segments[q.index]?.block;if(!Number.isInteger(block))return;
 const low=Math.max(t.speechLow,block-FOLIO_TRIAL_SPEECH_HISTORY),high=Math.min(t.speechHigh,block+FOLIO_TRIAL_SPEECH_HISTORY);
 if(low===t.speechLow&&high===t.speechHigh)return;
 let first=0,last=q.segments.length;
 while(first<q.index&&q.segments[first].block<low)first++;
 while(last>q.index+1&&q.segments[last-1].block>high)last--;
 q.segments=q.segments.slice(first,last);q.index-=first;
 if(q.recoveryIndex>=first&&q.recoveryIndex<last)q.recoveryIndex-=first;else q.recoveryIndex=-1;
 t.speechLow=low;t.speechHigh=high;folioTrialSpeechFlags(t);
}
function folioTrialSpeechFlags(t){t.speechNextBlockAvailable=t.speechHigh<t.blocks.length-1;t.speechPrevBlockAvailable=t.speechLow>0;}
function folioTrialSpeechFill(t){while(state.tts.index>=state.tts.segments.length&&t.speechHigh<t.blocks.length-1)state.tts.segments.push(...folioTrialSpeechBlock(t,++t.speechHigh));folioTrialSpeechFlags(t);}
function folioTrialSpeechExtend(t,direction){
 if(direction>0&&state.tts.index>=state.tts.segments.length-1){while(t.speechHigh<t.blocks.length-1){const items=folioTrialSpeechBlock(t,++t.speechHigh);if(items.length){state.tts.segments.push(...items);break;}}}
 if(direction<0&&state.tts.index===0){while(t.speechLow>0){const items=folioTrialSpeechBlock(t,--t.speechLow);if(items.length){state.tts.segments.unshift(...items);state.tts.index+=items.length;break;}}}folioTrialSpeechFlags(t);
}
function folioTrialStartSpeech(t){
 if(t.boundary)return;
 const s=t.adapter?.snapshot();if(!state.synth){updateTTSUI('Speech is not available in this browser');return;}
 if(!folioTrialCanBookmark(t,s))return;
 const loc=t.last;stopSpeech();hideWordCard();folioTrialClearSearchHit(t);
 t.speechActive=true;t.speechLow=t.speechHigh=loc.block;state.tts.segments=folioTrialSpeechBlock(t,loc.block);
 let i=state.tts.segments.findIndex(x=>x.end>loc.o);if(i<0)i=state.tts.segments.length;
 state.tts.index=i;state.tts.mode='playing';state.tts.resumeOffset=Math.max(0,loc.o-(state.tts.segments[i]?.start??loc.o));folioTrialSpeechFlags(t);folioTrialSpeechPanel(true);speakNext(state.tts.token);
}
function folioTrialSpeechTarget(item,offset,wordBoundary,length){
 const at=clamp(Math.floor(Number(offset)||0),0,item.text.length-1),word=wordBoundary&&!(length>0&&length<=item.text.length-at)?folioWordAt(item,at):null;
 const from=item.start+(word?.start??at),loc=folioTrialLocation(item.trial,item.block,item.source,from);if(!loc)return null;
 const end=Math.min(item.end,Math.max(loc.o+1,item.start+(word?.end??(at+(wordBoundary&&length>0?length:1)))));
 const g=folioSourceGraphemes(item.source).containing(end-1);return {loc,end:g.index+g.segment.length,item,wordBoundary};
}
function folioTrialSpeechGate(item,offset,token){
 const t=item.trial;if(!folioTrialHostCurrent(t)||!t.speechActive)return false;
 if(!state.settings.autoScroll||state.tts.followSuspended){t.speechGateReady=null;return true;}
 const target=folioTrialSpeechTarget(item,offset,false,0);if(!target)return true;
 if(t.adapter.controller.visibleSourceRange(target.loc,target.end)||t.speechGateReady===`${token}:${state.tts.index}:${offset}`){t.speechGateReady=null;return true;}
 t.speechGate={token,index:state.tts.index,offset,target};t.speechTarget=target;updateTTSUI('Preparing spoken passage…');folioTrialSpeechRefresh(t,t.adapter.snapshot());return false;
}
function folioTrialSpeechPaint(item,offset,wordBoundary,length){
 const t=item.trial;if(!folioTrialHostCurrent(t)||!t.speechActive||state.tts.mode==='stopped')return;
 const target=folioTrialSpeechTarget(item,offset,wordBoundary,length);if(!target)return;
 state.tts.lastSpeechPosition={item,index:target.loc.o};t.speechTarget=target;folioTrialSpeechRefresh(t,t.adapter.snapshot());
}
function folioTrialSpeechRefresh(t,s){
 if(!t.speechActive||!t.speechTarget||s?.mode!=='virtual'||s.virtual.pendingAnchor||s.virtual.current!==s.virtual.wanted)return;
 const target=t.speechTarget,loc=target.loc,gate=t.speechGate,follow=state.settings.autoScroll&&!state.tts.followSuspended;
 const requestKey=loc.block+':'+loc.o,matching=t.last?.block===loc.block&&t.last?.o===loc.o;
 const doc=t.display?.contentDocument,setting=state.settings.speechFocus;
 if(!gate&&t.speechPaint?.target===target&&t.speechPaint.doc===doc&&t.speechPaint.page===s.virtual.current)return;
 const hit=t.adapter.controller.visibleSourceRange(loc,target.end);
 if(!hit&&follow&&!matching){if(t.speechRequested!==requestKey){t.speechRequested=requestKey;if(!t.adapter.requestLocation(loc)){stopSpeech();updateTTSUI('Could not locate spoken passage');}}return;}
 t.speechRequested=null;
 if(gate&&(hit||matching||!follow)){t.speechGate=null;t.speechGateReady=`${gate.token}:${gate.index}:${gate.offset}`;queueMicrotask(()=>{if(folioTrialHostCurrent(t)&&t.speechActive&&state.tts.token===gate.token&&state.tts.index===gate.index&&state.tts.mode==='playing'&&!state.tts.utterance)speakNext(gate.token);});}
 folioTrialClearSpeechPaint(t);t.speechPaint={target,doc,page:s.virtual.current};if(!hit||setting==='off')return;
 const win=doc.defaultView;if(!win.CSS?.highlights||!win.Highlight)return;
 if(setting==='word'||setting==='word-line')if(target.wordBoundary)win.CSS.highlights.set('folio-spoken-word',new win.Highlight(hit.range));
 if(setting==='line'||setting==='word-line'){
  // A transient exact source map for the one displayed paragraph only.
  const positions=folioSpeechPositionBuilder(),walker=doc.createTreeWalker(hit.el,4);let node;while(node=walker.nextNode())positions.append(node,0,node.length);
  const map={...positions.finish(),normalized:hit.el.textContent},item={el:hit.el,map};const bounds=folioSpeechLineBounds(item,loc.o,hit.rect),range=bounds?chunkStartRange(doc,map,bounds.begin,bounds.end):null;
  if(range)win.CSS.highlights.set('folio-spoken-line',new win.Highlight(range));
 }
 t.speechPaint={target,doc,page:s.virtual.current};
}
function folioTrialSpeechBrowse(t){if(!t?.speechActive)return;folioSuspendNarrationFollow();const gate=t.speechGate;t.speechGate=null;t.speechGateReady=null;t.speechTarget=null;t.speechRequested=null;folioTrialClearSpeechPaint(t);
 if(gate&&state.tts.mode==='playing'&&!state.tts.utterance)queueMicrotask(()=>{if(folioTrialHostCurrent(t)&&state.tts.token===gate.token&&!state.tts.utterance)speakNext(gate.token);});
}
const folioWordCardHome=$('folioWordCard').parentNode;
const folioWordCardNext=$('folioWordCard').nextSibling;
function folioTrialWordClick(t,f,event){
 if(!folioTrialHostCurrent(t)||t.display!==f||t.restoring||t.boundary)return;
 const s=t.adapter?.snapshot(),v=s?.virtual,doc=f.contentDocument;
 if(s?.mode!=='virtual'||v.current<0||v.current!==v.wanted||v.pendingAnchor)return;
 if(!folioWordClickAllowed(event,doc))return;
 const hit=t.adapter.controller.wordAtPoint(event.clientX,event.clientY,folioWordRangeHit);
 if(!hit){if(!$('folioWordCard').hidden)hideWordCard();return;}
 if(t.speechActive&&state.tts.mode==='playing')pauseSpeech();folioTrialSpeechPanel(false);folioTrialCloseSearch(t);folioTrialCloseMarks();
 showWordLookup(hit.word,hit.rect,f);
 wordLookup.trialOwner={trial:t,frame:f,page:v.current};
}
function folioTrialClose(t,resume=false){
 if(folioVirtualTrial!==t)return;
 folioCancelTrialCheckpoint(t);
 const snapshot=t.adapter?.snapshot(),mode=snapshot?.mode,healthy=mode==='virtual'&&snapshot.lastPage>=0;
 if(healthy)folioStoreTrialIndex(t,snapshot,true);
 if(t.speechActive||state.tts.mode!=='stopped')stopSpeech();$('ttsDock').hidden=true;folioSpeechDockHome.insertBefore($('ttsDock'),folioSpeechDockNext);$('folioVirtualSpeech').setAttribute('aria-expanded','false');$('topTTS').classList.remove('on');
 hideWordCard();folioWordCardHome.insertBefore($('folioWordCard'),folioWordCardNext);
 folioVirtualTrial=null;t.frameAbort?.abort();updateTTSUI();t.adapter?.dispose();
 if(t.containerExchange){
  for(const f of [t.measure,t.display,t.standby])if(f?.contentDocument)t.containerExchange.detach(f.contentDocument);
  t.containerExchange.close();t.containerExchange=null;
 }
 if(t.exchange){
  for(const f of [t.measure,t.display,t.standby])if(f?.contentDocument)t.exchange.detach(f.contentDocument);
  // Retain only a successful reading session, never a failed/fallback one.
  if(healthy&&t.localPlanEpoch===folioPlanLocalEpoch){folioForgetTrialPlans();folioWarmTrialPlans={book:t.book,key:t.planKey,exchange:t.exchange,localEpoch:t.localPlanEpoch,diskEpoch:t.diskEpoch};folioStoreTrialPlans(t);}
  else {t.exchange.close();if(t.diskPlanHit)folioEraseTrialDisk(t.book);}
 }
 t.measure?.remove();t.display?.remove();t.standby?.remove();clearTimeout(t.timeout);
 folioTrialCloseSearch(t,true);folioTrialCloseMarks();folioTrialCloseJump(false);if($('folioVirtualDialog').open)$('folioVirtualDialog').close();
 $('folioVirtualSurface').replaceChildren();
 if(resume&&folioChapterMountJob?.doc===$('readerFrame').contentDocument){
  // Early exit/initialization failure must never expose a geometry-only
  // preview as the user's quality reading session.
  if(t.nativeQualityDeferred)folioDrainIncrementalPageJob();
  else folioScheduleChapterMount(state.renderToken);
 }
}
function folioTrialBookmarkIndex(t){
 const location=t.last;if(!location)return -1;
 const items=state.bookmarks[t.book]||[];
 return folioFindChapterBookmark(items,t.chapter,item=>{
  const x=folioSourceLocationValue(item.location?.v===3?item.location:item.location?.source);
  return x&&x.tree===t.tree&&x.block===location.block&&x.o===location.o&&x.hash===location.hash&&x.length===location.length;
 });
}
function folioTrialCanBookmark(t,s){return !!(t&&folioTrialHostCurrent(t)&&s?.mode==='virtual'&&s.virtual&&t.last&&s.virtual.current===s.lastPage&&s.virtual.wanted===s.lastPage&&!s.virtual.pendingAnchor);}
// Fold graphemes independently so UTF-16 expansions (ligatures, accents,
// full-width letters) retain exact original start/end offsets. No HTML search.
function folioTrialSearchFold(text,offsets=false){
 let value='';const starts=[],ends=[];
 for(const g of folioSourceGraphemes(text)||[]){const part=g.segment.normalize('NFKC').toLowerCase();value+=part;if(offsets)for(let j=0;j<part.length;j++){starts.push(g.index);ends.push(g.index+g.segment.length);}}
 return {value,starts,ends};
}
function folioTrialClearSearchHit(t){if(!t)return;t.searchTarget=null;t.searchPaint=null;t.adapter?.controller.clearSourceHighlight();}
function folioTrialCancelSearch(t){if(!t)return;t.searchSerial=(t.searchSerial||0)+1;clearTimeout(t.searchTimer);t.searchTimer=null;}
function folioTrialCloseSearch(t=folioVirtualTrial,reset=false){
 folioTrialCancelSearch(t);const panel=$('folioVirtualSearchPanel');if(panel.matches(':popover-open'))panel.hidePopover();
 if(reset){folioTrialClearSearchHit(t);$('folioVirtualSearchInput').value='';$('folioVirtualSearchResults').replaceChildren();$('folioVirtualSearchStatus').textContent='Search within this chapter.';}
}
function folioTrialOpenSearch(){const t=folioVirtualTrial,p=$('folioVirtualSearchPanel');if(!t||t.boundary||t.adapter?.snapshot().mode!=='virtual'||!t.last)return;
 if(p.matches(':popover-open')){ $('folioVirtualSearchInput').focus();return; }
 hideWordCard();folioTrialSpeechPanel(false);folioTrialCloseMarks();p.showPopover();$('folioVirtualSearchInput').focus({preventScroll:true});folioTrialBeginSearch(t);
}
function folioTrialBeginSearch(t){
 folioTrialCancelSearch(t);const serial=t.searchSerial,panel=$('folioVirtualSearchPanel'),list=$('folioVirtualSearchResults'),status=$('folioVirtualSearchStatus'),needle=folioTrialSearchFold($('folioVirtualSearchInput').value.trim()).value;
 list.replaceChildren();panel.scrollTop=0;
 if(!needle){status.textContent='Search within this chapter.';return;}
 let block=0,count=0;const limit=150,template=document.createElement('template');status.textContent='Searching chapter…';
 const alive=()=>folioTrialHostCurrent(t)&&t.adapter?.snapshot().mode==='virtual'&&serial===t.searchSerial&&panel.matches(':popover-open');
 const scan=()=>{t.searchTimer=null;if(!alive())return;const time=performance.now(),fragment=document.createDocumentFragment();let capped=false;
  while(block<t.blocks.length){const i=block++;template.innerHTML=t.blocks[i];const text=template.content.firstElementChild?.textContent||'',fold=folioTrialSearchFold(text,true);let from=0,lastEnd=-1;
   for(let at; (at=fold.value.indexOf(needle,from))>=0;){from=at+needle.length;const start=fold.starts[at],end=fold.ends[from-1];if(start<lastEnd||!Number.isInteger(start)||!Number.isInteger(end))continue;lastEnd=end;
    const loc=folioTrialLocation(t,i,text,start);if(!loc||loc.o!==start)continue;
    if(count===limit){capped=true;break;}count++;
    const row=document.createElement('button');row.type='button';row.className='search-hit';const label=document.createElement('div');label.className='search-hit-title';label.textContent=`Match ${count} · ${i===0?'Heading':'Text block '+(i+1)}`;
    const context=document.createElement('div');context.className='search-hit-context';const left=Math.max(0,start-54),right=Math.min(text.length,end+70);context.append((left?'…':'')+text.slice(left,start));const mark=document.createElement('mark');mark.textContent=text.slice(start,end);context.append(mark,text.slice(end,right)+(right<text.length?'…':''));row.append(label,context);
    const witness=text.slice(start,end);row.addEventListener('click',()=>{if(!alive())return;folioTrialSpeechBrowse(t);folioTrialClearSearchHit(t);t.searchTarget={loc,end,witness};if(t.adapter.requestLocation(loc)){folioTrialCloseSearch(t);t.display?.focus({preventScroll:true});folioTrialRefresh(t);}else{folioTrialClearSearchHit(t);status.textContent='Source no longer matches.';}});fragment.append(row);
   }
   if(capped||performance.now()-time>=8)break;
  }
  if(!alive())return;list.append(fragment);if(capped){status.textContent=`Showing first ${limit} matches · refine your search`;return;}
  if(block===t.blocks.length){status.textContent=count?`${count} match${count===1?'':'es'} in this chapter`:'No matches in this chapter.';return;}
  status.textContent=`Searching · ${block} / ${t.blocks.length} blocks · ${count} found`;t.searchTimer=setTimeout(scan,16);
 };
 t.searchTimer=setTimeout(scan,100);
}
function folioTrialPaintSearch(t,s){const target=t.searchTarget,v=s?.virtual;if(!target||s?.mode!=='virtual'||!v||v.pendingAnchor||v.current!==v.wanted)return;
 const a=t.last,l=target.loc;if(!a||a.block!==l.block||a.o!==l.o||a.hash!==l.hash)return;
 if(t.searchPaint?.doc===t.display?.contentDocument&&t.searchPaint?.page===v.current)return;
 if(t.adapter.controller.highlightSource(l,target.end,target.witness))t.searchPaint={doc:t.display.contentDocument,page:v.current};
}
function folioTrialCloseMarks(){const p=$('folioVirtualMarksPanel');if(p.matches(':popover-open'))p.hidePopover();}
function folioTrialRenderMarks(t){
 const panel=$('folioVirtualMarksPanel');if(!panel.matches(':popover-open')||!folioTrialHostCurrent(t))return;
 const source=state.bookmarks[t.book]||FOLIO_EMPTY_BOOKMARKS,ordinals=folioBookmarkChapterOrdinals(source,t.chapter);
 const candidates=ordinals?ordinals.map(i=>source[i]):source;
 const items=candidates.filter(x=>{if(x.chapter!==t.chapter)return false;const loc=folioSourceLocationValue(x.location?.v===3?x.location:x.location?.source);return loc&&loc.tree===t.tree;});
 const ordered=items.slice().sort((a,b)=>{const x=folioSourceLocationValue(a.location.v===3?a.location:a.location.source),y=folioSourceLocationValue(b.location.v===3?b.location:b.location.source);return x.block-y.block||x.o-y.o;});
 const list=$('folioVirtualMarksList');list.replaceChildren();
 if(!ordered.length){const p=document.createElement('p');p.className='drawer-empty';p.textContent='No character bookmarks in this chapter. Save a place using the bookmark icon.';list.append(p);return;}
 for(const item of ordered){const row=document.createElement('div');row.className='bookmark-item';const go=document.createElement('button');go.type='button';go.className='bookmark-main';go.setAttribute('aria-label','Go to bookmark: '+(item.excerpt||item.label));
  const title=document.createElement('strong');title.textContent=item.excerpt||item.label;const detail=document.createElement('small');detail.textContent=(item.estimatedFraction?'Saved character':Math.round(item.fraction*100)+'% of chapter')+' · '+shortDate(item.date);go.append(title,detail);
  go.addEventListener('click',()=>{if(!folioTrialHostCurrent(t))return;folioTrialSpeechBrowse(t);folioTrialClearSearchHit(t);const ok=t.adapter?.requestLocation(item.location);if(ok){folioTrialCloseMarks();t.display?.focus({preventScroll:true});}else{detail.textContent='Source no longer matches; open Standard view to locate this bookmark.';}});
  const del=document.createElement('button');del.type='button';del.className='ibtn remove-mark';del.title='Remove bookmark';del.setAttribute('aria-label','Remove bookmark');del.innerHTML=ICON('x','sm');del.addEventListener('click',()=>{if(!folioTrialHostCurrent(t))return;state.bookmarks[t.book]=(state.bookmarks[t.book]||[]).filter(x=>x!==item);safeSave(STORAGE.bookmarks,state.bookmarks);renderBookmarks();folioTrialRefresh(t);folioTrialRenderMarks(t);$('folioVirtualMarksClose').focus({preventScroll:true});});row.append(go,del);list.append(row);
 }
}
function folioTrialToggleBookmark(){
 const t=folioVirtualTrial,s=t?.adapter?.snapshot();
 if(!folioTrialCanBookmark(t,s))return;
 const items=(state.bookmarks[t.book]||[]).slice(),idx=folioTrialBookmarkIndex(t);
 if(idx>=0){items.splice(idx,1);$('folioVirtualBookmark').title='Bookmark removed';}
 else{
  const location={...t.last},estimatedFraction=s.virtual.pages===null,fraction=estimatedFraction?clamp(location.block/Math.max(1,t.blocks.length-1),0,1):s.virtual.pages>1?t.page/(s.virtual.pages-1):0;
  items.push({id:'m-'+Date.now()+'-'+Math.random().toString(36).slice(2,6),chapter:t.chapter,fraction,label:chapterTitle(t.chapter),date:Date.now(),location,excerpt:location.q.trim(),...(estimatedFraction?{estimatedFraction:true}:{})});
 }
 state.bookmarks[t.book]=items;safeSave(STORAGE.bookmarks,state.bookmarks);
 renderBookmarks();folioTrialRefresh(t);folioTrialRenderMarks(t);
}
function folioTrialRefresh(t){
 if(!folioTrialHostCurrent(t))return;
 const s=t.adapter?.snapshot(),v=s?.virtual,owner=wordLookup.trialOwner;
 $('folioVirtualSpeech').disabled=!!t.boundary||s?.mode!=='virtual'||v?.current<0;
 if(s?.mode!=='virtual'&&t.speechActive)stopSpeech();
 if(owner?.trial===t&&(s?.mode!=='virtual'||owner.frame!==t.display||owner.page!==v.current||v.current!==v.wanted||v.pendingAnchor))hideWordCard();
 $('folioVirtualPage').textContent=v?.current>=0?`${v.current+1} / ${v.pages??'…'}`:'Preparing…';
 $('folioVirtualPage').disabled=!!t.boundary||s?.mode!=='virtual'||!(v?.current>=0);
 $('folioVirtualPage').setAttribute('aria-label',v?.current>=0?`Jump to page (current ${v.current+1}${v.pages?' of '+v.pages:''})`:'Preparing pages');
 if(s?.mode!=='virtual')folioTrialCloseJump(false);
 $('folioVirtualStatus').textContent=t.boundary?'Preparing adjacent chapter…':s?.mode==='failed'?'Native recovery failed. Retry or return to the library.':s?.mode==='switching'?'Restoring standard reading…':v?.pages?'Chapter indexed':v?`${v.measured} / ${t.blocks.length} blocks indexed`:'Preparing fonts…';
 const atStart=v?.current===0,atEnd=v?.pages!=null&&v.current===v.pages-1;
 $('folioVirtualPrev').disabled=!!t.boundary||s?.mode!=='virtual'||v.current<0||atStart&&t.chapter===0;
 $('folioVirtualNext').disabled=!!t.boundary||s?.mode!=='virtual'||v.current<0||atEnd&&t.chapter>=state.spine.length-1;
 for(const [id,label] of [['folioVirtualPrev',atStart&&t.chapter>0?'Previous chapter':'Previous page'],['folioVirtualNext',atEnd&&t.chapter<state.spine.length-1?'Next chapter':'Next page']]){const b=$(id);b.title=label;b.setAttribute('aria-label',label);}
 $('folioVirtualExit').disabled=!!t.boundary||s?.mode==='switching';
 $('folioVirtualLibrary').disabled=s?.mode==='switching';
 const bookmark=$('folioVirtualBookmark'),marked=folioTrialBookmarkIndex(t)>=0;
 bookmark.disabled=!!t.boundary||!folioTrialCanBookmark(t,s);$('folioVirtualMarks').disabled=!!t.boundary||s?.mode!=='virtual'||v?.current<0;$('folioVirtualSearch').disabled=!!t.boundary||s?.mode!=='virtual'||v?.current<0;if(s?.mode!=='virtual'){folioTrialCloseMarks();folioTrialCloseSearch(t,true);}else {folioTrialPaintSearch(t,s);folioTrialSpeechRefresh(t,s);}
 bookmark.setAttribute('aria-pressed',String(marked));bookmark.classList.toggle('on',marked);
 bookmark.querySelector('use').setAttribute('href',marked?'#i-bookmark-fill':'#i-bookmark');
 bookmark.title=bookmark.disabled?'Bookmark available when the requested page is displayed':marked?'Remove bookmark':'Bookmark page';
 bookmark.setAttribute('aria-label',bookmark.title);
}
async function folioTrialRestore(t,request){
 if(!folioTrialHostCurrent(t)||!request.isCurrent())return false;
 const location=request.location||t.initial?.location;
 if(!location){folioTrialClose(t,true);return true;}
 // Finish the original prefix once, only when actually leaving the trial.
 // Native source and reading identity were never replaced by virtual spacers.
 t.restoring=true;
 try{
  folioDrainIncrementalPageJob();
  if(!request.isCurrent())return false;
  const doc=$('readerFrame').contentDocument;
  if(!folioRestoreSavedLocation(doc,location))return false;
  const resolved=folioResolveReadingLocation(doc,location);
  if(!resolved||pageForReadingAnchor(resolved,doc,doc.body,state.paging.step,state.paging.pages)!==state.paging.page)return false;
  if(!request.isCurrent())return false;
  folioTrialClose(t);saveProgress();flushFolioProgress();return true;
 }catch(e){console.warn('Bounded reading recovery',e);return false;}
 finally{t.restoring=false;}
}
function folioTrialExit(){const t=folioVirtualTrial;if(!t)return;
 if(!t.adapter){if(t.initial)folioTrialRestore(t,{location:t.initial.location,isCurrent:()=>folioTrialHostCurrent(t)}).then(ok=>{if(!ok)folioTrialRefresh(t)});else folioTrialClose(t,true);return;}
 if(t.adapter.snapshot().mode==='failed'){
  folioTrialRestore(t,{location:t.last,isCurrent:()=>folioTrialHostCurrent(t)}).then(ok=>{if(!ok)folioTrialRefresh(t)});return;
 }
 folioStoreTrialIndex(t,t.adapter.snapshot(),true);
 t.adapter.switchToNative();
}
// Cross-chapter handoff preserves the certified outgoing page while staging.
// If its geometry is stale, fall back to authoritative standard recovery.
async function folioTrialBoundary(t,delta,narrate=false){
 const s=t?.adapter?.snapshot(),v=s?.virtual;
 if(!folioTrialHostCurrent(t)||t.boundary||s?.mode!=='virtual'||!t.last)return;
 const from=t.chapter,target=from+Math.sign(delta),book=state.book;
 if(target<0||target>=state.spine.length)return;
 if(!narrate&&(v.pendingAnchor||v.current!==v.wanted||!(delta<0?v.current===0:v.pages!==null&&v.current===v.pages-1)))return;
 t.boundary=true;folioTrialRefresh(t);
 const speechToken=state.tts.token;
 if(narrate)state.tts.chapterTransitioning=true;
 try{
  if(folioTrialGeometryValid(t)){
   folioTrialCloseSearch(t);folioTrialCloseMarks();folioTrialCloseJump(false);hideWordCard();
   if(!narrate){await renderChapter(target,delta<0?1:0,{boundedHandoff:t,boundedEnd:delta<0});return;}
   const speech={token:speechToken,committedToken:null};
   updateTTSUI('Preparing next chapter…');
   await renderChapter(target,0,{boundedHandoff:t,boundedSpeech:speech,keepSpeech:true});
   if(state.book!==book)return;
   if(speech.committedToken===null){
    // Stop or Library may invalidate staging. Never resurrect old speech.
    if(folioTrialHostCurrent(t)&&state.tts.token===speechToken){stopSpeech();notify('Could not continue narration into the next chapter');}
    return;
   }
   const token=speech.committedToken;
   if(token!==state.tts.token||state.tts.mode==='stopped')return;
   if(state.chapter!==target){stopSpeech();notify('Could not continue narration into the next chapter');return;}
   state.tts.segments=currentSpeechSegments();state.tts.index=0;state.tts.resumeOffset=0;state.tts.chapterTransitioning=false;
   if(state.tts.mode==='playing')speakNext(token);else{state.tts.needsRestart=true;updateTTSUI();}
   return;
  }
  // A complete recovery is deliberately used here; if loading the next chapter
  // fails, the old reading location remains usable in standard reading.
  const ok=await folioTrialRestore(t,{location:t.last,isCurrent:()=>folioTrialHostCurrent(t)&&t.boundary===true&&(!narrate||state.tts.token===speechToken)});
  if(!ok){if(folioTrialHostCurrent(t)){t.boundary=false;if(narrate)stopSpeech();folioTrialRefresh(t);notify('Could not leave the current chapter safely');}return;}
  if(state.book!==book||state.chapter!==from||folioVirtualTrial)return;
  if(!narrate){await navigateBoundaryChapter(target,delta<0?1:0);return;}
  // Recovery stops the old utterance and destroys its source-window references.
  // Continue via the existing standard speech state machine in the new chapter.
  const token=state.tts.token;
  state.tts.mode='playing';state.tts.chapterTransitioning=true;
  state.tts.followSuspended=false;showDock();updateTTSUI('Preparing next chapter…');
  await renderChapter(target,0,{keepSpeech:true});
  if(state.book!==book||token!==state.tts.token||state.tts.mode==='stopped')return;
  if(state.chapter!==target){stopSpeech();notify('Could not continue narration into the next chapter');return;}
  state.tts.segments=currentSpeechSegments();state.tts.index=0;state.tts.resumeOffset=0;state.tts.chapterTransitioning=false;
  if(state.tts.mode==='playing')speakNext(token);else{state.tts.needsRestart=true;updateTTSUI();}
 }catch(e){console.warn('Bounded chapter transition',e);if(state.book===book&&state.tts.chapterTransitioning)stopSpeech();}
 finally{if(folioTrialHostCurrent(t)){t.boundary=false;folioTrialRefresh(t);if(narrate)updateTTSUI();}}
}
function folioTrialTurn(delta){const t=folioVirtualTrial,s=t?.adapter?.snapshot(),v=s?.virtual;if(s?.mode==='virtual'&&!t.boundary){if(!$('folioWordCard').hidden)hideWordCard();folioTrialSpeechBrowse(t);folioTrialClearSearchHit(t);if(!v.pendingAnchor&&v.current===v.wanted&&(delta<0?v.current===0:v.pages!==null&&v.current===v.pages-1)){void folioTrialBoundary(t,delta);return;}t.adapter.turn(delta);}}
function folioTrialOpenJump(){const s=folioVirtualTrial?.adapter?.snapshot();if(s?.mode!=='virtual'||s.virtual.current<0)return;const input=$('folioVirtualJump');input.value=String(s.virtual.current+1);$('folioVirtualPage').hidden=true;input.hidden=false;input.focus();input.select();}
function folioTrialCloseJump(commit=false,focus=true){const input=$('folioVirtualJump');if(input.hidden)return;const t=folioVirtualTrial,s=t?.adapter?.snapshot(),value=input.value.trim();input.hidden=true;$('folioVirtualPage').hidden=false;if(commit&&s?.mode==='virtual'&&/^[0-9]+$/.test(value)){const n=Number(value);if(Number.isSafeInteger(n)&&n>0){folioTrialSpeechBrowse(t);folioTrialClearSearchHit(t);t.adapter.requestPage(n-1);}}if(focus&&$('folioVirtualDialog').open&&s?.mode==='virtual')$('folioVirtualPage').focus({preventScroll:true});}
function folioTrialKey(e){if(!folioVirtualTrial)return;e.stopPropagation();if(folioVirtualTrial.boundary){if(!e.target?.closest?.('#ttsDock'))e.preventDefault();return;}if(e.key==='Escape'&&!$('ttsDock').hidden&&$('folioWordCard').hidden){e.preventDefault();folioTrialSpeechPanel(false);return;}if(e.target?.closest?.('#ttsDock'))return;if(!$('folioWordCard').hidden){if(e.key==='Escape'){e.preventDefault();hideWordCard();folioVirtualTrial.display?.focus({preventScroll:true});return;}if(e.target?.closest?.('#folioWordCard'))return;}if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.key.toLowerCase()==='f'){e.preventDefault();folioTrialOpenSearch();return;}if($('folioVirtualSearchPanel').matches(':popover-open')){if(e.isComposing)return;if(e.key==='Escape'){e.preventDefault();folioTrialCloseSearch();$('folioVirtualSearch').focus({preventScroll:true});}return;}if($('folioVirtualMarksPanel').matches(':popover-open')){if(e.key==='Escape'){e.preventDefault();folioTrialCloseMarks();$('folioVirtualMarks').focus();}return;}if(e.target===$('folioVirtualJump')){if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();folioTrialCloseJump(e.key==='Enter');}return;}if(e.ctrlKey||e.metaKey||e.altKey)return;const interactive=e.target?.closest?.('button,input,select,textarea,a');const s=folioVirtualTrial.adapter?.snapshot();const delta={ArrowRight:1,PageDown:1,ArrowLeft:-1,PageUp:-1}[e.key]??(e.key===' '&&!interactive?(e.shiftKey?-1:1):0);if(delta){e.preventDefault();folioTrialTurn(delta);}else if(e.key==='Home'&&s?.mode==='virtual'){e.preventDefault();folioTrialSpeechBrowse(folioVirtualTrial);folioTrialClearSearchHit(folioVirtualTrial);s.virtual.current>=0&&folioVirtualTrial.adapter.requestPage(0);}else if(e.key==='End'&&s?.mode==='virtual'&&s.virtual.pages!==null){e.preventDefault();folioTrialSpeechBrowse(folioVirtualTrial);folioTrialClearSearchHit(folioVirtualTrial);folioVirtualTrial.adapter.requestPage(s.virtual.pages-1);}else if(e.key==='b'){e.preventDefault();folioTrialToggleBookmark();}else if(e.key==='Escape'){e.preventDefault();folioTrialExit();}}

function folioTrialGeometryValid(t){return folioTrialHostCurrent(t)&&!t.restoring&&state.renderToken===t.token&&$('readerFrame').contentDocument===t.nativeDoc&&folioPageLayoutKey($('readerFrame'))===t.layoutKey&&folioLayoutVersion(t.nativeDoc)===t.revision;}
async function folioTrialMakeFrame(t,display,standby=false,initialHidden=false){
 if(!folioTrialGeometryValid(t))throw Error('reading session ended');
 const f=document.createElement('iframe');f.title=display?'Bounded chapter reading':'Hidden pagination measurement';f.className='reader-frame';f.setAttribute('sandbox','allow-same-origin');
 f.style.cssText=`position:${display?'absolute':'fixed'};left:${display?0:-10000}px;top:0;width:${t.width}px;height:${t.height}px;border:0;${display?'':'visibility:hidden;pointer-events:none;'}`;
 if(!display||standby||initialHidden){f.tabIndex=-1;f.setAttribute('aria-hidden','true');f.style.visibility='hidden';f.style.pointerEvents='none';}
 const signal=t.frameAbort.signal;
 let loadTimer,onLoad,onAbort;
 const aborted=new Promise((_,reject)=>{onAbort=()=>reject(Error('frame preparation cancelled'));signal.addEventListener('abort',onAbort,{once:true});});
 const loaded=new Promise((resolve,reject)=>{loadTimer=setTimeout(()=>reject(Error('frame load timed out')),2500);onLoad=resolve;f.addEventListener('load',onLoad,{once:true});});
 try{
 f.srcdoc=t.html;if(display){if(standby)t.standby=f;else t.display=f;$('folioVirtualSurface').prepend(f);}else{t.measure=f;document.body.append(f);}
 await Promise.race([loaded,aborted]);clearTimeout(loadTimer);f.removeEventListener('load',onLoad);
 if(!folioTrialGeometryValid(t))throw Error('reading layout changed');
 const d=f.contentDocument;folioChapterHanSamples.set(d.body,t.han);
 const template=d.createElement('template');
 const sample=t.blocks.slice(0,12);
 if(t.firstHanIndex>=12)sample.push(t.blocks[t.firstHanIndex]);
 template.innerHTML=sample.join('');
 const frameAlphabet=t.containerAlphabetCertified?{all:t.containerAlphabet}:!t.containerAlphabet&&(t.richInline||!t.han)?folioTrialIndexAlphabet(t):null;
 if(t.richInline||t.containerAlphabet||(!t.han&&frameAlphabet?.all)){
  // Emphasis may first occur thousands of blocks after the prefix. Request
  // all admitted variants before any window is measured. The sample
  // never becomes part of the reader source or an index.
  const probe=d.createElement('p'),ascii=Array.from({length:95},(_,i)=>String.fromCharCode(i+32)).join('');
  const coverage=(t.containerAlphabet||frameAlphabet?.all||t.han||'')+' '+ascii;
  probe.append(d.createTextNode(coverage+' '));
  if(t.richInline)for(const path of folioTrialEmphasisPaths(t)){const {root}=folioTrialEmphasisRun(d,path,coverage);probe.append(root,d.createTextNode(' '));}
  if(t.containerAlphabet)probe.style.cssText='position:absolute!important;inset-block-start:0;inset-inline-start:0;white-space:nowrap!important;text-wrap:nowrap!important;';
  template.content.append(probe);
 }
 applyScriptFonts(d,template.content);
 // The sample is solely for font loading. Keep its exact text, tags and
 // script-specific spans, but take the throwaway blocks out of multicol
 // flow: line breaking/fragmentation is not needed to request their fonts.
 // Remote subsets and non-quality mode retain their previous preparation.
 if(state.settings.qualityWrap){
  const elements=[...template.content.children];
  window.FolioCheckpointResearch.fastNative(d,elements);
  if(!d.getElementById('folioRemoteFonts')||folioTrialLocalCjkContext(d)){
   for(const el of elements)el.style.cssText+=';position:absolute!important;inset-block-start:0;inset-inline-start:0;white-space:nowrap!important;text-wrap:nowrap!important;';
  }
 }
 d.body.replaceChildren(template.content);void d.body.scrollWidth;
 let fontTimer;try{await Promise.race([d.fonts.ready,aborted,new Promise((_,reject)=>{fontTimer=setTimeout(()=>reject(Error('font preparation timed out')),3000);})]);}finally{clearTimeout(fontTimer);}
 if(!folioTrialGeometryValid(t)||d.fonts.status!=='loaded'||(t.containerAlphabet&&!folioTrialLocalCjkContext(d)))throw Error('fonts or layout changed');
 d.body.replaceChildren();
 // The native probe uses an isolated shadow tree. Independently validate the
 // actual layout in EACH dedicated frame before using any seed or replay.
 // This is safe here: the frame is private and its font sample is gone.
 if(t.calibratedColumns){
  const expected=t.calibratedColumns,actual=window.FolioCheckpointResearch.calibrateColumnStep(d,t.columns,t.containerPath);
  if(actual.step!==expected.step||actual.columnWidth!==expected.colWidth||actual.stride-actual.columnWidth!==expected.gap)
   throw Error('bounded frame column calibration differs');
 }
 return f;
 }catch(e){
  // An unsuccessful asynchronous preparation must never leave a hidden
  // iframe behind, including lazy/standby failures after the first page.
  f.remove();if(t.measure===f)t.measure=null;if(t.display===f)t.display=null;if(t.standby===f)t.standby=null;
  throw e;
 }finally{clearTimeout(loadTimer);f.removeEventListener('load',onLoad);signal.removeEventListener('abort',onAbort);}
}
function folioScheduleBoundedWork(fn,urgent){
 const job={id:null,idle:false,cancelled:false,ticket:0};
 const started=performance.now();
 const queue=()=>{
  if(job.cancelled)return;
  const ticket=++job.ticket;
  const fire=()=>{if(job.cancelled||ticket!==job.ticket)return;job.ticket++;job.id=null;fn();};
  if(!urgent&&typeof requestIdleCallback==='function'){
   job.idle=true;job.id=requestIdleCallback(deadline=>{
    if(job.cancelled||ticket!==job.ticket)return;
    if(!deadline.didTimeout&&deadline.timeRemaining()<2&&performance.now()-started<500){queue();return;}
    fire();
   },{timeout:Math.max(1,500-(performance.now()-started))});
  }else{job.idle=false;job.id=setTimeout(fire,urgent?0:20);}
 };
 queue();return job;
}
function folioCancelBoundedWork(job){
 if(!job||job.cancelled)return;job.cancelled=true;
 if(job.id!==null){if(job.idle)cancelIdleCallback(job.id);else clearTimeout(job.id);job.id=null;}
}
function folioTryVirtual(doc,prepared,token,initial=null,nativeQualityDeferred=false){
 if(folioVirtualTrial||!$('folioVirtualOptIn').checked||(prepared?.plainProse?.boundedOnly&&!state.settings.qualityWrap)||state.noteReturn||state.spine[state.chapter]?.folioDetached||!$('ttsDock').hidden||folioChapterMountJob?.doc!==doc||state.paging.page!==0||!(state.paging.step>0)||!window.FolioVirtualAdapterResearch||!window.Intl?.Segmenter||doc.fonts.status!=='loaded'||doc.getElementById('folioRemoteFonts')?.dataset.folioReady==='loading')return false;
 const blocks=initial?.blocks||folioTrialSource(prepared);if(!blocks)return false;
 const containerPath=prepared.plainProse?null:prepared.containerCoordinates?.containerPath;
 if(containerPath&&(!folioChapterMountJob.container||!folioTrialContainerSource(prepared)))return false;
 const containerSource=containerPath?folioTrialContainerCache.get(prepared):null;
 if(containerSource?.alphabet.all&&!folioTrialLocalCjkContext(doc))return false;
 const info=prepared.plainProse||{firstHanIndex:containerSource?.firstHanIndex??-1};
 if(info.richInline&&info.firstHanIndex>=0){
  if(!folioTrialLocalCjkContext(doc)||!folioTrialIndexAlphabet({blocks,han:folioChineseTextSample(doc),richInline:true}))return false;
 }
 const frame=$('readerFrame'),rect=frame.getBoundingClientRect(),p=state.paging;
 if(!(rect.width>0&&rect.height>0)||innerHeight-frame.clientHeight<96)return false;
 const cs=doc.defaultView.getComputedStyle(doc.body);if(cs.direction!=='ltr'||cs.writingMode!=='horizontal-tb')return false;
 // A certified unstyled trial must agree with the native calibrated spread.
 // Styled bounded-only sources retain their previous geometry policy.
 const calibratedColumns=info.boundedOnly?null:folioCalibratedNativeColumns(doc,doc.body,cs,doc.body.getBoundingClientRect().width,parseFloat(cs.columnGap)||0,p.columns);
 if(!info.boundedOnly&&(!calibratedColumns||calibratedColumns.step!==p.step||calibratedColumns.gap!==p.gap))return false;
 // Copy only the shell: cloning the already laid-out native prefix would
 // create thousands of nodes just to discard them before opening the trial.
 const clone=doc.documentElement.cloneNode(false);clone.append(doc.head.cloneNode(true),doc.body.cloneNode(false));
 const t={book:state.book.id,chapter:state.chapter,token,nativeDoc:doc,layoutKey:folioPageLayoutKey(frame),revision:folioLayoutVersion(doc),width:frame.clientWidth,height:frame.clientHeight,blocks,containerPath,containerAlphabet:containerSource?.alphabet.all||'',containerAlphabetCertified:!!(containerSource?.blocks===blocks&&Object.isFrozen(blocks)),tree:containerPath?prepared.containerCoordinates.coordinateTree:undefined,richInline:!!info.richInline,nestedInline:!!info.nestedInline,emphasisPaths:info.emphasisPaths,han:folioChineseTextSample(doc),firstHanIndex:info.firstHanIndex,html:'<!doctype html>'+clone.outerHTML,last:null,page:-1,restoring:false,initial,nativeQualityDeferred,calibratedColumns,columns:p.columns,frameAbort:new AbortController()};
 const surface=$('folioVirtualSurface'),dialog=$('folioVirtualDialog'),shell=$('readingShell');
 // The staged reader can be committed before its parent scroll origin settles.
 // Use viewport-relative centering instead of the transient frame top. Keep the
 // exact native iframe height and reserve the toolbar/footer space.
 surface.style.cssText=`position:absolute;overflow:hidden;left:${Math.max(0,Math.floor((innerWidth-t.width)/2))}px;top:${Math.floor((innerHeight-t.height)/2)}px;width:${t.width}px;height:${t.height}px;`;
 dialog.classList.toggle('two-column',p.columns===2);dialog.classList.toggle('three-column',p.columns===3);
 for(const name of ['--folio-divider-one','--folio-divider-two','--folio-optical-gutter'])surface.style.setProperty(name,shell.style.getPropertyValue(name));
 surface.replaceChildren();
 for(const id of ['folioLeftMask','folioRightMask']){const src=$(id),mask=src.cloneNode();mask.removeAttribute('id');mask.style.background=getComputedStyle(src).backgroundColor;surface.append(mask);}
 for(const [id,delta] of [['edgePrev',-1],['edgeNext',1]]){const edge=$(id).cloneNode();edge.removeAttribute('id');edge.addEventListener('click',()=>folioTrialTurn(delta));surface.append(edge);}
 folioVirtualTrial=t;folioCancelProgressiveWrap();cancelFolioAnchorJob();stopFolioHeldNavigation();cancelFolioWheelQueue();folioStopPointerNavigation(true);
 // Do not schedule the native deferred tail while the modal owns reading.
 folioCancelScheduledPagination();
 const trialTitle=containerPath?(state.settings.qualityWrap?'Bounded reading · container quality trial':'Bounded reading · container trial'):state.settings.qualityWrap?'Bounded reading · quality trial':'Bounded reading · trial';$('folioVirtualTitle').title=trialTitle;$('folioVirtualTitle').textContent=innerWidth<=480?'Bounded':trialTitle;hideWordCard();dialog.append($('folioWordCard'),$('ttsDock'));dialog.showModal();folioTrialRefresh(t);
 (async()=>{
  const quality=!!state.settings.qualityWrap;
  const indexAlphabet=quality&&!containerPath?folioTrialIndexAlphabet(t):null;
  // Capture the policy once for the life of this reading session. Switching
  // the opt-in off still blocks disk I/O, but cannot change a live key.
  t.durableCjk=!!(indexAlphabet?.all&&$('folioDiskIndexOptIn').checked&&folioTrialLocalCjkContext(doc));
  const warmCandidate=quality&&!!indexAlphabet&&[...folioWarmTrialIndexes.values()].some(e=>e.book===t.book&&e.key.startsWith(JSON.stringify([t.book,t.chapter]).slice(0,-1)+',')&&e.packed.count===blocks.length);
  const diskPrefetch=quality&&!warmCandidate&&$('folioDiskIndexOptIn').checked&&folioTrialDurableAlphabet(t,indexAlphabet)&&state.library.some(b=>b.id===t.book)&&!pendingBookRemovals.has(t.book);
  const planPrefetch=quality&&!containerPath?folioPrefetchTrialPlans(diskPrefetch,folioTrialPlanKey(t,window.FolioKnuthPlass)):null;
  // Start display immediately; wait at most 60 ms for a plausible disk record
  // before beginning the measurement frame. No candidate can bypass seed,
  // context, source, digest, epoch or replay validation below.
  const displayPromise=folioTrialMakeFrame(t,true,false,quality);
  async function initialMeasure(){
   if(warmCandidate)return null;
   if(diskPrefetch&&planPrefetch.available){let timer;try{
    const snap=await Promise.race([planPrefetch.promise,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),60);})]);
    const r=snap?.pageIndex;
    if(planPrefetch.localEpoch===folioPlanLocalEpoch&&$('folioDiskIndexOptIn').checked&&r?.book===t.book&&r.schema===FOLIO_PAGE_DISK_SCHEMA&&typeof r.payload==='string'&&r.payload.length<=FOLIO_PAGE_DISK_LIMIT&&typeof r.digest==='string')return null;
   }finally{clearTimeout(timer);}}
   return folioTrialMakeFrame(t,false);
  }
  let [measure,display]=await Promise.all([initialMeasure(),displayPromise]);
  if(!folioTrialGeometryValid(t))throw Error('reading layout changed');
  const identity=t.book+':'+t.chapter;
  const kp=window.FolioKnuthPlass;
  const qualityOptions={};
  if(quality&&containerPath){
   // Session-only numerical plan exchange; every receiver still measures
   // its own tokens and validates its own rendered geometry. Do not retain
   // these records in the direct-prose warm/disk index or clone DOM nodes.
   const api=window.FolioCheckpointResearch;
   const exchange=kp.createPlanExchange({reusePreparedText:true});
   t.containerExchange=exchange;
   if(measure)exchange.attach(measure.contentDocument);
   exchange.attach(display.contentDocument);
   const prepKey=JSON.stringify([state.settings.enFont,state.settings.zhFont,state.settings.forceBookFonts,state.settings.fontSize,doc.documentElement.lang||'',doc.fonts.status]);
   let sequence=0;
   const width=d=>Math.max(100,(d.body.getBoundingClientRect().width-(p.columns-1)*(parseFloat(d.defaultView.getComputedStyle(d.body).columnGap)||0))/p.columns);
   const compose=(d,e,signal)=>api.composeQuality(d,e,()=>width(d),{key:'container-quality-'+(++sequence),prepKey,budgetMs:8,signal,nativePreview:true,containerPath,valid:()=>folioTrialGeometryValid(t)});
   Object.assign(qualityOptions,{containerQuality:true,windowSize:32,overlap:8,maxMeasure:32,maxDisplay:48,composeAsync:compose,composeDisplayAsync:compose,
    createStandby:async()=>{const f=await folioTrialMakeFrame(t,true,true);if(!folioTrialGeometryValid(t))throw Error('stale container standby');exchange.attach(f.contentDocument);bindDisplay(f);bindFonts(f);return f.contentDocument;},
    activateInitial:d=>{if(!folioTrialGeometryValid(t)||d!==t.display?.contentDocument)throw Error('stale container display');const f=t.display;f.style.visibility='';f.style.pointerEvents='';f.removeAttribute('aria-hidden');f.removeAttribute('tabindex');},
    activateDisplay:(next,previous)=>{if(!folioTrialGeometryValid(t)||next!==t.standby?.contentDocument||previous!==t.display?.contentDocument)throw Error('stale container activation');const old=t.display,fresh=t.standby,focused=document.activeElement===old;old.style.visibility='hidden';old.style.pointerEvents='none';old.setAttribute('aria-hidden','true');old.tabIndex=-1;fresh.style.visibility='';fresh.style.pointerEvents='';fresh.removeAttribute('aria-hidden');fresh.removeAttribute('tabindex');t.display=fresh;t.standby=old;if(focused)fresh.focus({preventScroll:true});}
   });
  }else if(quality){
   const api=window.FolioCheckpointResearch;
   const exchange=await folioTakeTrialPlans(t,kp,planPrefetch);if(!folioTrialGeometryValid(t)){exchange.close();throw Error('reading layout changed during cache load');}t.exchange=exchange;if(measure)exchange.attach(measure.contentDocument);exchange.attach(display.contentDocument);
   const prepKey=JSON.stringify([state.settings.enFont,state.settings.zhFont,state.settings.forceBookFonts,state.settings.fontSize,doc.documentElement.lang||'',doc.fonts.status]);
   let sequence=0;
   const width=d=>Math.max(100,(d.body.getBoundingClientRect().width-(p.columns-1)*(parseFloat(d.defaultView.getComputedStyle(d.body).columnGap)||0))/p.columns);
   // Measurement yields between solver slices. Replay is still atomic so
   // the user cannot see unvalidated intermediate DOM. Reject expensive or
   // stale replay rather than publish an incomplete quality window.
   qualityOptions.windowSize=16;qualityOptions.overlap=4;qualityOptions.maxDisplay=48;
   // A wider batch is safe for simple ASCII prose within the existing
   // source-size budget; leave extra room for the display replay overlap.
   // Do not increase the first window or the CJK measurement cap.
   t.indexAlphabet=indexAlphabet;
   qualityOptions.maxMeasure=(indexAlphabet?!indexAlphabet.all:blocks.every(b=>/^[\x20-\x7e\t\r\n]*$/.test(b)))?40:32;qualityOptions.measureChars=16000;qualityOptions.adaptiveMeasure=true;
   try{qualityOptions.initialIndex=await folioTakeTrialIndex(t,measure?.contentDocument,display.contentDocument,p,kp,indexAlphabet);}catch(e){t.indexKey=null;console.debug('Optional page index lookup skipped',e);}
   delete t.prefetchedPageIndex;
   if(!folioTrialGeometryValid(t))throw Error('reading layout changed during index lookup');
   const replayFontDocs=new WeakSet();
   // Reuse the normal structural validator, without constructing a measurement
   // DOM. A complete session never measures a source window.
   if(!measure&&qualityOptions.initialIndex&&!qualityOptions.initialIndex.resume){
    const seed=api.create({doc:display.contentDocument,blocks,step:p.step,columns:p.columns,windowSize:qualityOptions.windowSize,overlap:qualityOptions.overlap,maxMeasure:qualityOptions.maxMeasure,measureChars:qualityOptions.measureChars,adaptiveMeasure:true,initialIndex:qualityOptions.initialIndex});
    if(seed.status==='complete')qualityOptions.initialSession=seed;
    else{seed.cancel();display.contentDocument.body.style.transform='';qualityOptions.initialIndex=null;folioRejectDiskTrialIndex(t);}
   }
   async function loadMeasure(strict){
    if(measure)return measure.contentDocument;
    const f=await folioTrialMakeFrame(t,false);
    if(!folioTrialGeometryValid(t))throw Error('stale measurement creation');
    const d=f.contentDocument;
    if(t.indexKey&&folioTrialIndexKey(t,d,p,kp,indexAlphabet)!==t.indexKey){
     if(strict)throw Error('lazy measurement font context differs');
     folioDropTrialIndex(t.indexKey);folioRejectDiskTrialIndex(t);t.indexKey=null;qualityOptions.initialIndex=null;
    }
    measure=f;exchange.attach(d);if(t.indexKey&&indexAlphabet?.all)replayFontDocs.add(d);
    if(strict)bindFonts(f);return d;
   }
   if(!measure&&!qualityOptions.initialSession)await loadMeasure(false);
   if(!folioTrialGeometryValid(t))throw Error('reading layout changed during measurement setup');
   if(!measure)qualityOptions.createMeasure=()=>loadMeasure(true);
   const replayAlphabet=t.indexKey?indexAlphabet:null;
   if(replayAlphabet?.all){if(measure)replayFontDocs.add(measure.contentDocument);replayFontDocs.add(display.contentDocument);}
   qualityOptions.composeAsync=(d,e,signal)=>api.composeQuality(d,e,()=>width(d),{key:'measure-'+(++sequence),prepKey,budgetMs:8,signal,nativePreview:true,valid:()=>folioTrialGeometryValid(t)});
   qualityOptions.cloneMeasured=(d,els)=>{
    // CJK replay requires the same certified document/font context and
    // independent destination ink and overflow validation after mounting.
    if(!folioTrialGeometryValid(t)||!els.length||t.richInline)return null;
    if(els.some(e=>/[^\x20-\x7e\t\r\n]/.test(e.textContent))&&
       (!replayFontDocs.has(d)||!replayFontDocs.has(measure.contentDocument)||!t.indexKey||d.fonts.status!=='loaded'||measure.contentDocument.fonts.status!=='loaded'))return null;
    const source=measure.contentDocument,style=source.getElementById('folio-kp-optical-visibility');
    if(!style||els.some(e=>e.ownerDocument!==source||e.parentNode!==source.body))return null;
    kp.releaseDetached(d);
    const previous=d.getElementById(style.id);
    if(previous&&previous.textContent!==style.textContent)return null;
    if(!previous)d.head.append(d.importNode(style,true));
    // Keep the text-only separators which belong to each serialized block.
    // Never import checkpoint spacers or unrelated trailing nodes.
    const nodes=[];
    for(const e of els){
     const separators=[];
     for(let q=e.previousSibling;q?.nodeType===3;q=q.previousSibling){
      if(!/^[\t\n\r ]*$/.test(q.nodeValue))return null;
      separators.unshift(q);
     }
     for(const q of separators)nodes.push(d.importNode(q,true));
     nodes.push(d.importNode(e,true));
    }
    return nodes;
   };
   qualityOptions.verifyMeasured=(d,els,source)=>{
    if(!els.some(e=>/[^\x20-\x7e\t\r\n]/.test(e.textContent)))return true;
    return replayFontDocs.has(d)&&replayFontDocs.has(measure.contentDocument)&&!!t.indexKey&&
     d.fonts.status==='loaded'&&measure.contentDocument.fonts.status==='loaded'&&kp.verifyClonedInk(d,els,source);
   };
   qualityOptions.createStandby=async()=>{
    const f=await folioTrialMakeFrame(t,true,true);
    if(!folioTrialGeometryValid(t))throw Error('stale standby creation');
    if(t.richInline&&t.indexKey){
     let same=false;try{same=folioTrialIndexKey(t,f.contentDocument,p,kp,replayAlphabet)===t.indexKey;}catch{}
     if(!same){folioDropTrialIndex(t.indexKey);folioRejectDiskTrialIndex(t);t.indexKey=null;f.remove();if(t.standby===f)t.standby=null;throw Error('emphasis standby font context differs');}
    }else if(replayAlphabet?.all&&t.indexKey){try{if(folioTrialIndexKey(t,f.contentDocument,p,kp,replayAlphabet)===t.indexKey)replayFontDocs.add(f.contentDocument);}catch(e){console.debug('Optional replay font check skipped',e);}}
    exchange.attach(f.contentDocument);bindDisplay(f);bindFonts(f);
    return f.contentDocument;
   };
   qualityOptions.activateInitial=d=>{
    if(!folioTrialGeometryValid(t)||d!==t.display?.contentDocument)throw Error('stale initial display');
    const f=t.display;f.style.visibility='';f.style.pointerEvents='';f.removeAttribute('aria-hidden');f.removeAttribute('tabindex');
   };
   qualityOptions.composeDisplayAsync=(d,e,signal)=>api.composeQuality(d,e,()=>width(d),{key:'display-'+(++sequence),prepKey,budgetMs:8,signal,nativePreview:true,valid:()=>folioTrialGeometryValid(t)});
   qualityOptions.activateDisplay=(next,previous)=>{
    if(!folioTrialGeometryValid(t)||next!==t.standby?.contentDocument||previous!==t.display?.contentDocument)throw Error('stale display activation');
    const old=t.display,fresh=t.standby,focused=document.activeElement===old;
    old.style.visibility='hidden';old.style.pointerEvents='none';old.setAttribute('aria-hidden','true');old.tabIndex=-1;
    fresh.style.visibility='';fresh.style.pointerEvents='';fresh.removeAttribute('aria-hidden');fresh.removeAttribute('tabindex');
    t.display=fresh;t.standby=old;
    if(focused)fresh.focus({preventScroll:true});
   };
   qualityOptions.compose=(d,e)=>{
    const start=performance.now(),original=e.map(n=>n.textContent);
    kp.typeset(d,width(d),{enabled:true,budgetMs:0,deferValidation:true,key:'replay-'+(++sequence),prepKey});
    if(kp.stats(d).progressiveRemaining||kp.stats(d).progressiveReady){let r;do{
     if(!folioTrialGeometryValid(t)||performance.now()-start>2500)throw Error('quality replay exceeded safe budget');
     r=kp.refine(d,{budgetMs:16});if(r.stale)throw Error('quality replay stale');
    }while(!r.done);if(kp.commitRefinement(d).stale)throw Error('quality replay commit stale');}
    kp.validate(d);if(e.some((n,i)=>n.textContent!==original[i]))throw Error('quality replay changed text');
   };
  }
  // The certificate is tied to the exact frozen source array returned by
  // folioTrialContainerSource, not a string heuristic or font sample.
  const certifiedNoLatinWrap=!!(containerSource?.blocks===blocks&&containerSource.noLatinWrap);
  const directNativeWindow=!containerPath&&!quality&&!t.han&&!info.boundedOnly&&folioOnlyReaderStyleRules(doc)&&
   window.FolioCheckpointResearch.directPlainSource(blocks);
  const options={measureDoc:measure?.contentDocument,displayDoc:display.contentDocument,blocks,step:p.step,columns:p.columns,sourceId:identity,
   locationCodec:{encode:(i,text,o)=>folioTrialLocation(t,i,text,o),validate:loc=>loc?.tree===t.tree?folioSourceLocationValue(loc):null,matches:(loc,text)=>loc.tree===t.tree&&folioSourceBlockMatches(loc,text)},
   ...(containerPath?{containerPath,windowSize:64,maxMeasure:64,maxDisplay:80,overlap:8,reusePlainOverlap:!t.han||certifiedNoLatinWrap}:
    {reusePlainOverlap:directNativeWindow,...(directNativeWindow?{maxMeasure:64,measureChars:16000,cooperativeNative:true}:{})}),
   ...qualityOptions,prepare:(d,f,discard)=>{if(quality){if(d!==measure?.contentDocument)kp.releaseDetached(d);else if(discard)kp.restoreMeasurementOverlap(d,discard);else kp.restore(d,null);}applyScriptFonts(d,f,certifiedNoLatinWrap);},valid:()=>folioTrialGeometryValid(t),schedule:folioScheduleBoundedWork,unschedule:folioCancelBoundedWork};
  t.adapter=FolioVirtualAdapterResearch.create({options,identity,valid:()=>folioTrialHostCurrent(t),restoreNative:r=>folioTrialRestore(t,r),notify:s=>{
   if(!folioTrialHostCurrent(t))return;
   if(s.mode==='virtual'){
    if(t.diskIndexHit&&!t.diskIndexPromoted&&qualityOptions.initialIndex?.packedWords&&t.indexEpoch===folioPlanLocalEpoch&&t.indexKey&&s.lastPage>=0){t.diskIndexPromoted=true;try{const entry=folioPutTrialIndex(t,qualityOptions.initialIndex);if(entry)entry.diskIndexPossible=true;}catch{}}
    folioStoreTrialIndex(t,s);
    folioScheduleTrialCheckpoint(t,s);
   }
   else if(s.error&&s.error!=='explicit native switch'){folioCancelTrialCheckpoint(t);folioDropTrialIndex(t.indexKey);t.indexKey=null;folioRejectDiskTrialIndex(t);}
   if(s.last&&(s.last!==t.last||s.lastPage!==t.page||s.virtual.pages!==t.total)){t.last=s.last;t.page=s.lastPage;t.total=s.virtual.pages;folioTrialSave(t);}
   folioTrialRefresh(t);
  }});
  if(t.diskIndexCandidate){
   const v=t.adapter.snapshot().virtual,seed=qualityOptions.initialIndex;
   const expected=seed?.packedWords?seed.packedWords.length/5:seed?.resume?.start;
   // Partial indexes are only accepted when the original controller restored
   // the exact committed prefix. A partial seed shares its mutable arrays
   // with the active controller, so never promote it as a complete snapshot.
   if(expected>0&&v.restoredBlocks===expected&&(seed.resume||v.restoredIndex))t.diskIndexHit=true;
   else folioRejectDiskTrialIndex(t);
  }
  let lastWheel=0;
  function bindDisplay(f){
   const d=f.contentDocument;
   d.addEventListener('keydown',e=>{if(t.display===f)folioTrialKey(e);});
   d.addEventListener('click',e=>folioTrialWordClick(t,f,e));
   for(const type of ['dragover','drop'])d.addEventListener(type,e=>e.preventDefault());
   d.addEventListener('wheel',e=>{if(t.display!==f||e.ctrlKey)return;e.preventDefault();if(performance.now()-lastWheel<110)return;const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;if(Math.abs(delta)>5){lastWheel=performance.now();folioTrialTurn(Math.sign(delta));}},{passive:false});
  }
  function bindFonts(f){f.contentDocument.fonts.addEventListener('loading',()=>{if(folioTrialHostCurrent(t)&&!t.restoring){folioForgetTrialIndex(t.book);folioRejectDiskTrialIndex(t);t.indexKey=null;t.adapter?.switchToNative();}});}
  bindDisplay(display);if(measure)bindFonts(measure);bindFonts(display);
  t.adapter.controller.setSuspended(document.visibilityState==='hidden');
  if(t.initial?.atEnd)t.adapter.requestPage(Number.MAX_SAFE_INTEGER);else if(t.initial)t.adapter.startAt(t.initial.location);else t.adapter.start();folioTrialRefresh(t);
 })().catch(async e=>{if(folioTrialHostCurrent(t)){
  console.warn('Bounded reading not started',e);
  if(t.initial){const ok=await folioTrialRestore(t,{location:t.initial.location,isCurrent:()=>folioTrialHostCurrent(t)});if(!ok){$('folioVirtualStatus').textContent='Standard recovery failed. Retry or return to Library.';return;}}
  else folioTrialClose(t,true);
  notify('Bounded reading unavailable; using standard layout.');
 }});
 return true;
}
$('folioVirtualSpeech').addEventListener('click',()=>folioTrialSpeechPanel($('ttsDock').hidden));
$('folioVirtualPrev').addEventListener('click',()=>folioTrialTurn(-1));$('folioVirtualNext').addEventListener('click',()=>folioTrialTurn(1));
$('folioVirtualExit').addEventListener('click',folioTrialExit);
$('folioVirtualPage').addEventListener('click',folioTrialOpenJump);
$('folioVirtualJump').addEventListener('blur',()=>folioTrialCloseJump(false,false));
$('folioVirtualBookmark').addEventListener('click',folioTrialToggleBookmark);
$('folioVirtualSearch').addEventListener('click',()=>{if($('folioVirtualSearchPanel').matches(':popover-open'))folioTrialCloseSearch();else folioTrialOpenSearch();});
$('folioVirtualSearchClose').addEventListener('click',()=>{folioTrialCloseSearch();$('folioVirtualSearch').focus({preventScroll:true});});
$('folioVirtualSearchPanel').addEventListener('toggle',()=>{const open=$('folioVirtualSearchPanel').matches(':popover-open');$('folioVirtualSearch').setAttribute('aria-expanded',String(open));if(!open)folioTrialCancelSearch(folioVirtualTrial);});
$('folioVirtualSearchInput').addEventListener('input',e=>{const t=folioVirtualTrial;if(t){folioTrialClearSearchHit(t);if(e.isComposing){folioTrialCancelSearch(t);$('folioVirtualSearchResults').replaceChildren();$('folioVirtualSearchStatus').textContent='Typing…';}else folioTrialBeginSearch(t);}});
$('folioVirtualSearchInput').addEventListener('compositionend',()=>{if(folioVirtualTrial)folioTrialBeginSearch(folioVirtualTrial);});
$('folioVirtualSearchInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){const first=$('folioVirtualSearchResults').querySelector('button');if(first){e.preventDefault();first.click();}}});
$('folioVirtualMarks').addEventListener('click',()=>{const t=folioVirtualTrial,p=$('folioVirtualMarksPanel');if(!t||t.adapter?.snapshot().mode!=='virtual')return;if(p.matches(':popover-open'))folioTrialCloseMarks();else{p.showPopover();folioTrialRenderMarks(t);$('folioVirtualMarksClose').focus({preventScroll:true});}});
$('folioVirtualMarksClose').addEventListener('click',()=>{folioTrialCloseMarks();$('folioVirtualMarks').focus({preventScroll:true});});
$('folioVirtualMarksPanel').addEventListener('toggle',e=>$('folioVirtualMarks').setAttribute('aria-expanded',String(e.newState==='open')));
$('folioVirtualLibrary').addEventListener('click',()=>{if(folioVirtualTrial)toLibrary();});
$('folioVirtualDialog').addEventListener('cancel',e=>{e.preventDefault();if(!$('folioWordCard').hidden){hideWordCard();return;}folioTrialExit();});
$('folioVirtualDialog').addEventListener('keydown',folioTrialKey);
for(const type of ['dragover','drop'])$('folioVirtualDialog').addEventListener(type,e=>{e.preventDefault();e.stopPropagation();});
window.addEventListener('resize',()=>{const t=folioVirtualTrial;if(t&&!t.restoring)folioTrialExit();});
document.addEventListener('visibilitychange',()=>folioVirtualTrial?.adapter?.controller.setSuspended(document.visibilityState==='hidden'));

