'use strict';
function parseXML(xml){const d=new DOMParser().parseFromString(xml,'application/xml');if(d.querySelector('parsererror'))throw new Error('Invalid EPUB metadata XML');return d}
async function parseBook(zip,filename,options={}){const container=zipFile(zip,'META-INF/container.xml');if(!container)throw new Error('Not a valid EPUB (missing container.xml)');const rootDoc=parseXML(await container.async('string'));const rootfiles=getElements(rootDoc,'rootfile');const rootfile=rootfiles.find(el=>el.getAttribute('media-type')==='application/oebps-package+xml')||rootfiles[0];const opfPath=rootfile?.getAttribute('full-path');if(!opfPath)throw new Error('EPUB package file missing');const opfFile=zipFile(zip,opfPath);if(!opfFile)throw new Error('Could not find EPUB package');const opf=parseXML(await opfFile.async('string'));
 const metadata=firstLocal(opf,'metadata'),title=metadata?firstLocal(metadata,'title')?.textContent?.trim():null,author=metadata?firstLocal(metadata,'creator')?.textContent?.trim():null;
 const bookLayout=metadata?getElements(metadata,'meta').find(el=>el.getAttribute('property')==='rendition:layout')?.textContent?.trim().toLowerCase():null;
 const fixedByDefault=bookLayout==='pre-paginated';
 const manifest=new Map();for(const el of getElements(firstLocal(opf,'manifest')||opf,'item')){const id=el.getAttribute('id'),href=el.getAttribute('href');if(!id||!href)continue;const ref=splitRef(opfPath,href);manifest.set(id,{id,path:ref.path,href,mediaType:el.getAttribute('media-type')||'',properties:el.getAttribute('properties')||'',fallback:el.getAttribute('fallback')||''})}
  // A non-linear item is a valid jump destination (answer keys, side material,
  // appendices), but must not become an automatic next/previous chapter.
  // Resolve a foreign spine resource through its explicit manifest fallback;
  // never hand arbitrary binaries to the XHTML renderer.
  const readableItem=item=>{
   const seen=new Set();
   while(item&&!seen.has(item.id)&&seen.size<12){
    seen.add(item.id);
    if(item.mediaType==='application/xhtml+xml'||item.mediaType==='image/svg+xml')return item;
    item=manifest.get(item.fallback);
   }
   return null;
  };
  const spine=[],auxiliary=new Map(),pathAliases=new Map(),sp=firstLocal(opf,'spine');
  for(const el of getElements(sp||opf,'itemref')){
   const referenced=manifest.get(el.getAttribute('idref'));
   const item=readableItem(referenced);
   if(!item||!zipFile(zip,item.path))continue;
   // A TOC or body link can legally use the original manifest href even if
   // the item is only displayed via a fallback resource.
   if(referenced.path!==item.path)pathAliases.set(referenced.path,item.path);
   const spineProperties=(el.getAttribute('properties')||'').split(/\s+/);
   const fixedLayout=spineProperties.includes('rendition:layout-pre-paginated')?true:
    spineProperties.includes('rendition:layout-reflowable')?false:fixedByDefault;
   if((el.getAttribute('linear')||'').toLowerCase()==='no'){
    auxiliary.set(referenced.path,{...item,label:referenced.id,linear:false,fixedLayout});
    auxiliary.set(item.path,{...item,label:referenced.id,linear:false,fixedLayout});
   }else{
    const file=zipFile(zip,item.path);
    spine.push({...item,fixedLayout,weight:Math.max(100,(file?._data?.uncompressedSize||file?._data?.length||2000))});
   }
  }
 if(!spine.length)throw new Error('No readable EPUB chapters were found');
 let nav=[...manifest.values()].find(item=>item.properties.split(/\s+/).includes('nav')),toc=[];
 if(nav){try{
  const navFile=zipFile(zip,nav.path);if(!navFile)throw Error('Navigation file missing');
  const navText=await navFile.async('string');
  let doc=new DOMParser().parseFromString(navText,'application/xhtml+xml');
  if(doc.querySelector('parsererror'))doc=new DOMParser().parseFromString(navText,'text/html');
  const nodes=getElements(doc,'nav');
  const navType=n=>(folioEpubType(n)||n.getAttribute('type')||'').split(/\s+/);
  // A page-list or landmarks nav must never be mistaken for the book TOC.
  const tocNav=nodes.find(n=>navType(n).includes('toc'));
  if(tocNav){
   const label=node=>{
    // Prefer image alt text to an empty image-only navigation label.
    let text='';
    const walk=n=>{
     if(n.nodeType===3){text+=n.nodeValue||'';return}
     if(n.nodeType!==1)return;
     const tag=n.localName?.toLowerCase();
     if(tag==='img'){text+=n.getAttribute('alt')||n.getAttribute('title')||'';return}
     if(tag==='ol'||tag==='ul')return;
     for(const ch of n.childNodes)walk(ch);
    };
    walk(node);return text.replace(/\s+/g,' ').trim().slice(0,240)||'Untitled';
   };
   const walkList=(list,depth)=>{
    for(const li of [...list.children].filter(x=>x.localName?.toLowerCase()==='li')){
     const elems=[...li.children];
     let entry=elems.find(x=>['a','span'].includes(x.localName?.toLowerCase()));
     if(!entry)entry=elems.filter(x=>!['ol','ul'].includes(x.localName?.toLowerCase())).find(x=>x.querySelector?.('a,span'))?.querySelector('a,span');
     if(entry){
      const href=entry.localName?.toLowerCase()==='a'?entry.getAttribute('href'):null;
      if(href){const ref=splitRef(nav.path,href);if(!ref.external)toc.push({label:label(entry),path:ref.path,hash:ref.hash,depth})}
      else toc.push({label:label(entry),heading:true,path:'',hash:'',depth});
     }
     for(const sub of elems.filter(x=>['ol','ul'].includes(x.localName?.toLowerCase())))walkList(sub,depth+1);
    }
   };
   for(const list of [...tocNav.children].filter(x=>['ol','ul'].includes(x.localName?.toLowerCase())))walkList(list,0);
  }
 }catch(e){console.warn('EPUB toc:',e)}}
 if(!toc.some(item=>!item.heading)){
  const tocId=sp?.getAttribute('toc'),ncx=manifest.get(tocId)||[...manifest.values()].find(x=>x.mediaType==='application/x-dtbncx+xml');
  if(ncx){try{
   const ncxFile=zipFile(zip,ncx.path);
   if(!ncxFile)throw Error('NCX navigation file missing');
   const doc=parseXML(await ncxFile.async('string'));
   const direct=(parent,name)=>[...(parent?.children||[])].find(el=>el.localName?.toLowerCase()===name.toLowerCase());
   function walk(point,depth){
    const labelNode=direct(point,'navLabel');
    const label=(labelNode?firstLocal(labelNode,'text')?.textContent?.trim():null)||'Untitled';
    const src=direct(point,'content')?.getAttribute('src');
    if(src){const ref=splitRef(ncx.path,src);if(!ref.external)toc.push({label,path:ref.path,hash:ref.hash,depth})}
    else toc.push({label,path:'',hash:'',depth,heading:true});
    for(const child of [...point.children].filter(el=>el.localName?.toLowerCase()==='navpoint'))walk(child,depth+1);
   }
   const navMap=firstLocal(doc,'navMap');
   for(const child of [...(navMap?.children||[])].filter(x=>x.localName?.toLowerCase()==='navpoint'))walk(child,0);
  }catch(e){console.warn('NCX:',e)}}
 }
 if(!toc.some(item=>!item.heading))toc=spine.map((x,i)=>({label:`Chapter ${i+1}`,path:x.path,depth:0,hash:''}));
 let cover=[...manifest.values()].find(x=>x.properties.split(/\s+/).includes('cover-image'));
 if(!cover){const m=metadata?getElements(metadata,'meta').find(x=>x.getAttribute('name')==='cover'):null;cover=manifest.get(m?.getAttribute('content'))}
 if(!cover)cover=[...manifest.values()].find(x=>/^image\//.test(x.mediaType)&&/cover/i.test(x.id+' '+x.href));
 let coverBlob=null;if(options.includeCover!==false&&cover&&zipFile(zip,cover.path)){try{coverBlob=new Blob([await zipFile(zip,cover.path).async('uint8array')],{type:cover.mediaType||mime(cover.path)})}catch{}}
 return {opfPath,title:title||filename.replace(/\.epub$/i,''),author:author||'',manifest,spine,auxiliary,pathAliases,toc,coverBlob,bookLayout}}
// EPUB package metadata does not change after import. Preserve its native Maps
// in IndexedDB so reopening can avoid repeated XML parsing, large navigation
// DOM walks and cover inflation. Old backups/books simply fall back to parseBook.
const FOLIO_PARSED_METADATA_VERSION=1;
function folioStoredBookMetadata(parsed){
 const {coverBlob,...metadata}=parsed;
 return metadata;
}
function folioReusableBookMetadata(record,zip){
 const data=record?.parsedMeta;
 if(record.parsedMetaVersion!==FOLIO_PARSED_METADATA_VERSION||!data||!(data.manifest instanceof Map)||!Array.isArray(data.spine)||
    !Array.isArray(data.toc)||!data.spine.length||!(data.auxiliary instanceof Map)||
    !(data.pathAliases instanceof Map)||!data.spine.every(item=>typeof item.path==='string'&&zipFile(zip,item.path)))return null;
 return data;
}
// Reuse one recent ZIP directory in memory after import or library return.
// Bounded by original EPUB size and an idle deadline; never persisted.
const FOLIO_HOT_ZIP_BYTES=(Number(navigator.deviceMemory||8)<4?8:24)*1024*1024,FOLIO_HOT_ZIP_IDLE_MS=120000;
let folioHotZip=null,folioHotZipTimer=0,folioHotZipEpoch=0;
function folioForgetHotZip(){folioHotZipEpoch++;folioHotZip=null;clearTimeout(folioHotZipTimer);folioHotZipTimer=0}
// Do not retain extra archive buffers when the tab is backgrounded or leaves.
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')folioForgetHotZip()});
window.addEventListener('pagehide',folioForgetHotZip);
function folioRememberHotZip(record,zip){
 if(document.visibilityState==='hidden'||!record?.epub||record.epub.size>FOLIO_HOT_ZIP_BYTES){folioForgetHotZip();return}
 folioHotZip={id:record.id,epub:record.epub,zip,expires:Date.now()+FOLIO_HOT_ZIP_IDLE_MS};
 clearTimeout(folioHotZipTimer);
 folioHotZipTimer=setTimeout(folioForgetHotZip,FOLIO_HOT_ZIP_IDLE_MS);
}
async function folioOpenZip(record,token=state.loadToken){
 // Timers can be throttled while a tab is suspended; check the real deadline.
 if(folioHotZip&&Date.now()>=folioHotZip.expires)folioForgetHotZip();
 if(folioHotZip?.id===record.id&&folioHotZip.epub===record.epub){
  const zip=folioHotZip.zip;
  folioRememberHotZip(record,zip);
  return zip;
 }
 const epoch=folioHotZipEpoch;
 const zip=await (await folioEnsureZipLibrary()).loadAsync(record.epub);
 // The caller still receives its archive, but a stale load must not evict
 // another book's warm archive or repopulate it after an explicit release.
 if(token===state.loadToken&&epoch===folioHotZipEpoch&&getBookRecord(record.id)===record&&!pendingBookRemovals.has(record.id))folioRememberHotZip(record,zip);
 return zip;
}
async function hashFile(data,filename){if(globalThis.crypto?.subtle){try{const hash=await crypto.subtle.digest('SHA-256',data);return 'b-'+[...new Uint8Array(hash)].slice(0,16).map(x=>x.toString(16).padStart(2,'0')).join('')}catch{}}const u=new Uint8Array(data),step=Math.max(1,Math.floor(u.length/4096));let h=2166136261;for(let i=0;i<u.length;i+=step){h^=u[i];h=Math.imul(h,16777619)}for(const c of filename){h^=c.charCodeAt(0);h=Math.imul(h,16777619)}return 'b-'+(h>>>0).toString(16)+'-'+u.length}
async function importFiles(files){const valid=[...files].filter(f=>/\.epub$/i.test(f.name)||f.type==='application/epub+zip');if(!valid.length){notify('Please choose a .epub book');return}loading(true,'Importing EPUB books…');let first=null,done=0;try{for(const file of valid){try{if(file.size>700*1024*1024)throw new Error('EPUB is too large to open safely (700 MB limit)');
 const buffer=await file.arrayBuffer();
 const zip=await (await folioEnsureZipLibrary()).loadAsync(buffer);
 const entries=Object.values(zip.files);if(entries.length>30000)throw new Error('EPUB contains too many files');
 const inflated=entries.reduce((sum,e)=>sum+(e._data?.uncompressedSize||0),0);
 if(inflated>1.5*1024*1024*1024)throw new Error('EPUB expands beyond the safety limit');
 const parsed=await parseBook(zip,file.name);const id=await hashFile(buffer,file.name),prior=getBookRecord(id);folioForgetHotReader(id);const record={id,title:parsed.title,author:parsed.author,filename:file.name,size:file.size,createdAt:prior?.createdAt||Date.now(),lastOpened:Date.now(),cover:parsed.coverBlob,parsedMeta:folioStoredBookMetadata(parsed),parsedMetaVersion:FOLIO_PARSED_METADATA_VERSION,epub:file};if(state.db){await database('readwrite',s=>s.put(record))}else state.temporary.set(id,record);
 folioRememberHotZip(record,zip);
 const oldCover=state.coverUrls.get(id);if(oldCover){URL.revokeObjectURL(oldCover);state.coverUrls.delete(id)}
 done++;if(!first)first=id}catch(e){console.error(e);notify(`${file.name}: ${e.message}`)}}await refreshLibrary();if(first)await openBook(first);if(done>1)notify(`Imported ${done} books`)}finally{loading(false)}}
async function openBook(id){if(folioVirtualTrial)return;if(pendingBookRemovals.has(id))return;folioCancelProgressiveWrap();folioCancelCodeFocusJob();folioResetReadingHistory();$('folioTocFilter').value='';folioStopPointerNavigation(true);stopFolioHeldNavigation();cancelFolioWheelQueue();cancelNeighborPreparation();folioBoundaryNavigation=null;resetFolioSearch();const record=getBookRecord(id);if(!record){notify('Could not find that book');return}if(state.book){folioDrainIncrementalPageJob();flushFolioAnchor();saveProgress();flushFolioProgress()}state.noteReturn=null;$('noteBack').hidden=true;stopSpeech();closeDrawer();closeIllustration(false);closeTablePreview(false);hideNotePopup();if(!$('folioWordCard').hidden)hideWordCard();folioCancelChapterMount();folioCancelIncrementalPageJob();state.renderToken++;folioCancelScheduledPagination();folioSetPageIndexPending($('readerFrame').contentDocument,false);folioRetireChapterRequest();cancelPendingChapterStage();folioClearNativePlanExchanges();const token=++state.loadToken;folioCancelStaleZipJobs(state.zip);loading(true,'Preparing your reading space…');try{const [zip]=await Promise.all([folioOpenZip(record,token),folioEnsureTypesetter(),folioEnsureBundledFont(state.settings.enFont)]);const cachedMetadata=folioReusableBookMetadata(record,zip);const parsed=cachedMetadata||await parseBook(zip,record.filename||record.title,{includeCover:false});if(token!==state.loadToken||pendingBookRemovals.has(id))return;folioCancelAssetSweep();const warm=folioTakeHotReader(record,zip);for(const u of state.urls.values())URL.revokeObjectURL(u);state.urls.clear();folioAssetByteSizes.clear();folioAssetPins.clear();state.chapterCache.clear();if(warm){for(const [key,value] of warm.chapters)state.chapterCache.set(key,value);for(const [key,url] of warm.urls)state.urls.set(key,url);for(const [key,bytes] of warm.bytes)folioAssetByteSizes.set(key,bytes)}state.noteDocCache.clear();folioClearNoteSources?.();folioDiscardSuspendedReader?.();state.preparePromises.clear();state.styleCache.clear();folioReleaseToc();state.zip=zip;state.book=record;state.chapter=-1;state.readingAnchor=null;state.meta=parsed;state.manifest=parsed.manifest;state.svgResourcePaths=new Set([...parsed.manifest.values()].filter(item=>item.mediaType==='image/svg+xml').map(item=>item.path));state.spine=parsed.spine;state.toc=parsed.toc;record.lastOpened=Date.now();if(!cachedMetadata){record.parsedMeta=folioStoredBookMetadata(parsed);record.parsedMetaVersion=FOLIO_PARSED_METADATA_VERSION;}if(!state.db)state.temporary.set(id,record);
 $('emptyView').hidden=true;$('readerView').hidden=false;$('app').classList.add('reader-active');setRail(false);$('topTitle').textContent=record.title;$('topTitle').title=record.title;$('topSubtitle').textContent=record.author||'Enjoy your reading';$('topSubtitle').title=record.author||'';setButtonState();const pos=state.progress[id];await renderChapter(Math.max(0,Math.min(state.spine.length-1,pos?.chapter??0)),pos?.fraction||0,{location:pos?.location});if(token!==state.loadToken)return;if(state.chapter<0)throw new Error("No readable chapter could be displayed");renderLibrary(true);if(window.innerWidth<=950)setRail(false);
 // Updating last-opened time and upgrading old records is maintenance work.
 // It cannot delay the first readable frame; an in-flight stale book must not
 // resurrect a deleted entry. Keep the original error handling.
 if(state.db&&getBookRecord(id)===record){
  const saveRecord=()=>{if(getBookRecord(id)===record&&!pendingBookRemovals.has(id))
   void database('readwrite',s=>s.put(record)).catch(e=>console.warn('Could not update book metadata',e));};
  setTimeout(saveRecord,0);
 }}catch(e){if(token===state.loadToken){console.error(e);notify(`Could not open book: ${e.message}`);toLibrary()}else console.debug("Cancelled book opening:",e)}finally{if(token===state.loadToken)loading(false)}}
// Keep EPUB decompression bounded, even when the chapter has hundreds of images.
// A per-archive in-flight map also prevents duplicate inflation of shared assets.
const folioAssetRequests=new WeakMap();
const folioAssetQueues=new WeakMap();
// A chapter's cached HTML may include Blob URLs, so resources cannot be revoked
// merely because the visible chapter changed. A conservative idle sweep retains
// everything reachable from the active document, cached chapters, or previews.
// Keep exact byte accounting on mutation, not on every resource arrival.
class FolioAssetByteLedger extends Map{
 constructor(){super();this.total=0;}
 set(key,size){this.total+=size-(this.get(key)||0);return super.set(key,size);}
 delete(key){if(!this.has(key))return false;this.total-=this.get(key);return super.delete(key);}
 clear(){super.clear();this.total=0;}
}
const folioAssetByteSizes=new FolioAssetByteLedger();
// Cache references in immutable prepared source without retaining evicted chapters.
const folioPreparedAssetRefs=new WeakMap();
const folioFrameAssetRefs=new WeakMap();
const folioAssetPins=new Map();
function folioMarkAssetReferences(text,target){
 if(!text||!text.includes('blob:'))return;
 // Stop at fragment and srcset delimiters, CSS/HTML quotes and space.
 for(const match of text.matchAll(/blob:[^\s"'<>),#]+/g))target.add(match[0]);
}
function folioMarkPreparedAssetReferences(prepared,target){
 let cached=folioPreparedAssetRefs.get(prepared);
 if(!cached||cached.css!==prepared.css||cached.body!==prepared.bodyHTML){
  const refs=new Set();folioMarkAssetReferences(prepared.css,refs);folioMarkAssetReferences(prepared.bodyHTML,refs);
  cached={css:prepared.css,body:prepared.bodyHTML,refs};folioPreparedAssetRefs.set(prepared,cached);
 }
 for(const url of cached.refs)target.add(url);
}
function folioMarkFrameAssetReferences(frame,target){
 if(!frame)return;
 const source=frame.srcdoc;
 let cached=folioFrameAssetRefs.get(frame);
 if(!cached||cached.source!==source){
  const refs=new Set();folioMarkAssetReferences(source,refs);
  cached={source,refs};folioFrameAssetRefs.set(frame,cached);
 }
 for(const url of cached.refs)target.add(url);
}
function folioPinAsset(url){
 let entry=folioAssetPins.get(url);
 if(!entry){entry={count:0};folioAssetPins.set(url,entry);}
 entry.count++;
 let released=false;
 return ()=>{if(released)return;released=true;
  if(folioAssetPins.get(url)!==entry)return;
  if(--entry.count===0){folioAssetPins.delete(url);folioEnsureAssetSweep();}};
}
const FOLIO_LOW_MEMORY=Number(navigator.deviceMemory||8)<4;
const FOLIO_CONTAINER_GROW_LIMIT=FOLIO_LOW_MEMORY?192:384;
const FOLIO_CONTAINER_GROW_BATCH=FOLIO_LOW_MEMORY?32:48;

const FOLIO_CHAPTER_CACHE_MAX_BYTES=(FOLIO_LOW_MEMORY?4:12)*1024*1024;
const FOLIO_CHAPTER_PREFETCH_MAX_BYTES=(FOLIO_LOW_MEMORY?1:3)*1024*1024;
function folioPreparedChapterBytes(value){
 // The plain-prose descriptor holds one small integer per original block.
 // Account for that in the bounded book/chapter cache as well.
 return 2*((value?.css?.length||0)+(value?.bodyHTML?.length||0))+
  8*((value?.plainProse?.lengths?.length||0)+(value?.containerCoordinates?.lengths?.length||0))+2*(value?.containerCoordinates?.coordinateShape?.length||0)+
  8*(value?.containerCoordinates?.hashes?.length||0)+16*(value?.containerPreviewCuts?.length||0)+8*((value?.containerCoordinates?.nativePreviewCounts?.length||0)+(value?.containerCoordinates?.standardPreviewCounts?.length||0))+8*(value?.containerPreviewCuts?.[0]?.boundaries?.length||0)+8*(value?.containerTrialSource?.ranges?.length||0);
}
function folioChapterCacheBytes(){
 let bytes=0;for(const chapter of state.chapterCache.values())bytes+=folioPreparedChapterBytes(chapter);
 return bytes;
}
function folioTrimChapterCache(protectedPath){
 let bytes=folioChapterCacheBytes();
 while((bytes>FOLIO_CHAPTER_CACHE_MAX_BYTES||state.chapterCache.size>6)&&state.chapterCache.size>1){
  const oldest=[...state.chapterCache.keys()].find(path=>path!==protectedPath);
  if(!oldest)break;
  bytes-=folioPreparedChapterBytes(state.chapterCache.get(oldest));
  state.chapterCache.delete(oldest);
 }
}
// When returning to the shelf, keep only one recent book's already prepared
// chapters and their Blob URLs, and only when the aggregate retained bytes fit.
// The cache does NOT persist in IndexedDB and is discarded on a different book,
// deletion, memory-constrained device, expiration or a full reload.
const FOLIO_HOT_READER_IDLE_MS=45000;
const FOLIO_HOT_READER_MAX_BYTES=(FOLIO_LOW_MEMORY?4:12)*1024*1024;
let folioHotReader=null,folioHotReaderTimer=0;
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')folioForgetHotReader()});
window.addEventListener('pagehide',()=>folioForgetHotReader());
function folioForgetHotReader(id=null){
 if(id!==null&&folioHotReader?.id!==id)return;
 clearTimeout(folioHotReaderTimer);folioHotReaderTimer=0;
 if(folioHotReader)for(const url of folioHotReader.urls.values())URL.revokeObjectURL(url);
 folioHotReader=null;
}
function folioStageHotReader(){
 if(document.visibilityState==='hidden'||!state.zip||!state.book||!state.chapterCache.size)return false;
 // A bounded single warm book is cheaper than keeping whole EPUB render trees.
 const assets=folioAssetBytes();
 const bytes=assets+folioChapterCacheBytes();
 if(bytes>FOLIO_HOT_READER_MAX_BYTES||state.urls.size>64||
    state.book.epub?.size>FOLIO_HOT_ZIP_BYTES)return false;
 folioForgetHotReader();
 const hot={id:state.book.id,epub:state.book.epub,zip:state.zip,
  chapters:new Map(state.chapterCache),urls:new Map(state.urls),
  bytes:new Map(folioAssetByteSizes),expires:Date.now()+FOLIO_HOT_READER_IDLE_MS};
 folioHotReader=hot;
 folioHotReaderTimer=setTimeout(()=>folioForgetHotReader(),FOLIO_HOT_READER_IDLE_MS);
 return true;
}
function folioTakeHotReader(record,zip){
 if(!folioHotReader)return null;
 const hot=folioHotReader;
 if(hot.id!==record.id||hot.epub!==record.epub||hot.zip!==zip||Date.now()>=hot.expires){
  folioForgetHotReader();return null;
 }
 clearTimeout(folioHotReaderTimer);folioHotReaderTimer=0;folioHotReader=null;
 return hot;
}
let folioActiveContentBuilds=0,folioAssetSweepTimer=0;
function folioCancelAssetSweep(){clearTimeout(folioAssetSweepTimer);folioAssetSweepTimer=0}
function folioScheduleAssetSweep(){
 if(!state.zip||folioAssetSweepTimer)return;
 folioAssetSweepTimer=setTimeout(()=>{folioAssetSweepTimer=0;folioReclaimUnusedAssets()},1250);
}
function folioAssetBytes(){return folioAssetByteSizes.total;}
function folioEnsureAssetSweep(){
 // Deferred images can arrive long after the chapter preparation sweep.
 // Do not reset an already scheduled deadline, or scan text-only books.
 if(!state.zip||!state.book||folioAssetSweepTimer)return;
 if(state.urls.size>=72||folioAssetBytes()>=24*1024*1024)folioScheduleAssetSweep();
}
function folioReclaimUnusedAssets(){
 if(!state.zip||!state.book)return 0;
 const sum=folioAssetBytes();
 // Skip even scanning the large chapter documents in ordinary text-only books.
 if(sum<24*1024*1024&&state.urls.size<72)return 0;
 // A busy stage is not a permanent reason to abandon cleanup. Keep one
 // retry armed; cancellation on book change still clears the timer.
 if(folioActiveContentBuilds||state.preparePromises.size||pendingChapterStage){folioEnsureAssetSweep();return 0;}
 // If the illustrations alone exceed 96 MiB, keep fewer prepared chapters.
 // The active srcdoc remains protected independently of this HTML cache.
 if(sum>96*1024*1024&&state.chapterCache.size>4){
  const keep=new Set([state.spine[state.chapter-1]?.path,state.spine[state.chapter]?.path,state.spine[state.chapter+1]?.path]);
  for(const path of [...state.chapterCache.keys()]){
   if(state.chapterCache.size<=4)break;
   if(!keep.has(path))state.chapterCache.delete(path);
  }
 }
 // Keep decoded-but-not-yet-installed illustrations alive during their
 // asynchronous decode deadline, including multiple consumers of one URL.
 const retained=new Set(folioAssetPins.keys());
 const mark=text=>folioMarkAssetReferences(text,retained);
 for(const value of state.chapterCache.values())folioMarkPreparedAssetReferences(value,retained);
 const frame=document.getElementById('readerFrame');
 folioMarkFrameAssetReferences(frame,retained);
 // Deferred image URLs are installed in the live iframe, not its original
 // srcdoc string. They must remain reachable while the image is on screen.
 const liveDoc=frame?.contentDocument;
 if(liveDoc)for(const img of liveDoc.querySelectorAll('img[src^="blob:"]'))mark(img.getAttribute('src'));
 const image=document.getElementById('folioImageLarge');if(image?.hasAttribute('src'))mark(image.getAttribute('src'));
 // Image-heavy tables and note previews may remain open across transitions.
 for(const id of ['folioTableViewer','folioNotePopup']){
  const element=document.getElementById(id);if(element&&!element.hidden)mark(element.innerHTML);
 }
 let removed=0;
 for(const [key,url] of state.urls){
  if(retained.has(url))continue;
  URL.revokeObjectURL(url);state.urls.delete(key);folioAssetByteSizes.delete(key);removed++;
 }
 // Resolved CSS may contain revoked URLs. Invalidate it only when a URL
 // was actually reclaimed; a no-op sweep need not lose the warm stylesheet.
 if(removed)state.styleCache.clear();
 return removed;
}
// Foreground chapter loads must not wait behind speculative prefetch images.
// Retain a six-job overall decompression limit, but allow background work to
// occupy at most two slots. Foreground jobs always leave the queue first.
const FOLIO_ZIP_MAX_ACTIVE=6,FOLIO_ZIP_MAX_BACKGROUND=2;
// ZIP identity alone is insufficient: hot reopen may reuse the same object.
function folioZipSessionCurrent(zip,token){return zip===state.zip&&token===state.loadToken}
function folioCancelStaleZipJobs(zip){
 if(!zip)return;
 const pool=folioAssetQueues.get(zip);if(!pool)return;
 const activeZip=zip===state.zip;
 if(pool.prunedToken===state.loadToken&&pool.prunedCurrent===activeZip)return;
 pool.prunedToken=state.loadToken;pool.prunedCurrent=activeZip;
 for(const name of ['foreground','background']){
  const keep=[];
  for(const job of pool[name]){
   if(job.current())keep.push(job);else job.resolve(null);
  }
  pool[name]=keep;
 }
}
function folioPumpZipPool(pool){
 while(pool.active<FOLIO_ZIP_MAX_ACTIVE){
  const job=pool.foreground.shift()||
   (document.visibilityState!=='hidden'&&pool.backgroundActive<FOLIO_ZIP_MAX_BACKGROUND?pool.background.shift():null);
  if(!job)break;
  if(!job.current()){job.resolve(null);continue}
  pool.active++;
  if(job.background)pool.backgroundActive++;
  Promise.resolve().then(()=>job.current()?job.work():null).then(job.resolve,job.reject).finally(()=>{
   pool.active--;
   if(job.background)pool.backgroundActive--;
   folioPumpZipPool(pool);
  });
 }
}
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState==='hidden'||!state.zip)return;
 folioCancelStaleZipJobs(state.zip);
 const pool=folioAssetQueues.get(state.zip);if(pool)folioPumpZipPool(pool);
});
function folioWithZipSlot(zip,work,priority='foreground',key=null,ownerCurrent=()=>true){
 const token=state.loadToken,current=()=>folioZipSessionCurrent(zip,token)&&ownerCurrent();
 if(!current())return Promise.resolve(null);
 folioCancelStaleZipJobs(zip);
 let pool=folioAssetQueues.get(zip);
 if(!pool){pool={active:0,backgroundActive:0,foreground:[],background:[]};folioAssetQueues.set(zip,pool)}
 return new Promise((resolve,reject)=>{
  const job={work,resolve,reject,key,current,background:priority==='background'};
  (job.background?pool.background:pool.foreground).push(job);
  folioPumpZipPool(pool);
 });
}
// Promote only the requested illustration; promoting an entire background
// queue would make rapid page turns compete with obsolete speculative assets.
function folioPromotePendingZipAsset(zip,key){
 const pool=folioAssetQueues.get(zip);
 if(!pool)return;
 folioCancelStaleZipJobs(zip);
 const index=pool.background.findIndex(job=>job.key===key);
 if(index<0)return; // Already inflating or finished.
 const [job]=pool.background.splice(index,1);
 job.background=false;
 pool.foreground.unshift(job);
 folioPumpZipPool(pool);
}
// If a prefetched chapter becomes the visible chapter, promote its queued
// resources rather than waiting for the original low-priority budget.
function folioPromotePendingZipAssets(zip){
 const pool=folioAssetQueues.get(zip);
 if(!pool)return;
 folioCancelStaleZipJobs(zip);
 if(!pool.background.length)return;
 for(const job of pool.background)job.background=false;
 pool.foreground.push(...pool.background.splice(0));
 folioPumpZipPool(pool);
}
async function assetURL(path,zip=state.zip,priority='foreground'){
 const key=normalize(path);
 if(!zip||zip!==state.zip)return null;
 if(state.urls.has(key))return state.urls.get(key);
 const token=state.loadToken;
 let session=folioAssetRequests.get(zip);
 if(!session||session.token!==token){session={token,requests:new Map()};folioAssetRequests.set(zip,session)}
 const requests=session.requests;
 if(requests.has(key)){
  if(priority!=='background')folioPromotePendingZipAsset(zip,key);
  return requests.get(key);
 }
 const entry=zipFile(zip,key);
 if(!entry)return null;
 const task=folioWithZipSlot(zip,async()=>{
  const bytes=await entry.async('uint8array');
  if(!folioZipSessionCurrent(zip,token))return null; // Includes a hot reopen of the same ZIP.
  const url=URL.createObjectURL(new Blob([bytes],{type:mime(key)}));
  state.urls.set(key,url);
  folioAssetByteSizes.set(key,bytes.byteLength);
  // Active chapter builders already arrange a sweep when they finish.
  if(!folioActiveContentBuilds)folioEnsureAssetSweep();
  return url;
 },priority,key);
 requests.set(key,task);
 try{return await task}finally{requests.delete(key)}
}
// v95.41: Limit decompressed publisher CSS caching to the active archive.  A
// shared @import can be referenced by dozens of chapter stylesheets; unlike
// completed bookStyles(), those nested imports used to inflate every time.
// In-flight work shares the same promise, including foreground promotion.
// The small LRU is bounded separately from the prepared HTML chapter cache.
const folioCSSSourceCaches=new WeakMap();
const FOLIO_CSS_SOURCE_CACHE_LIMIT=(FOLIO_LOW_MEMORY?192:768)*1024;
const FOLIO_CSS_SOURCE_ITEM_LIMIT=192*1024;
function folioReadCSSSource(path,zip=state.zip,priority='foreground'){
 if(!zip||zip!==state.zip)return Promise.resolve('');
 const key=normalize(path),entry=zipFile(zip,key);
 if(!entry)return Promise.resolve('');
 let cache=folioCSSSourceCaches.get(zip);
 const token=state.loadToken;
 if(!cache){cache={ready:new Map(),pending:new Map(),bytes:0,token};folioCSSSourceCaches.set(zip,cache)}
 // Decompressed source CSS is immutable; resolved in-flight promises are not
 // reusable across cancelled reading sessions. Keep only the ready LRU.
 if(cache.token!==token){cache.token=token;cache.pending=new Map()}
 if(cache.ready.has(key)){
  const saved=cache.ready.get(key);
  cache.ready.delete(key);cache.ready.set(key,saved);
  return Promise.resolve(saved);
 }
 if(cache.pending.has(key)){
  if(priority!=='background')folioPromotePendingZipAsset(zip,'css:'+key);
  return cache.pending.get(key);
 }
 const work=folioWithZipSlot(zip,()=>entry.async('string'),priority,'css:'+key);
 const shared=work.then(text=>{
  if(!folioZipSessionCurrent(zip,token)||typeof text!=='string')return '';
  const size=text.length*2;
  if(size>0&&size<=FOLIO_CSS_SOURCE_ITEM_LIMIT){
   cache.ready.set(key,text);cache.bytes+=size;
   while(cache.bytes>FOLIO_CSS_SOURCE_CACHE_LIMIT&&cache.ready.size){
    const oldest=cache.ready.keys().next().value;
    cache.bytes-=cache.ready.get(oldest).length*2;cache.ready.delete(oldest);
   }
  }
  return text;
 }).finally(()=>{if(cache.pending.get(key)===shared)cache.pending.delete(key)});
 cache.pending.set(key,shared);
 return shared;
}
// Resolve HTML resources in small groups. One enormous Promise.all() can
// saturate memory and delay user input on illustration-heavy EPUBs.
async function folioRunResourceJobs(jobs,current=()=>true,limit=10,onFailure=null){
 if(!current())return;
 const iterator=jobs[Symbol.iterator](),first=iterator.next();
 if(first.done)return;
 let initial=first.value,exhausted=false,failed=false,error;
 // A failed worker must not leave the chapter builder while its siblings
 // still own detached DOM nodes or are writing Blob URLs. Stop pulling new
 // jobs, drain the work already started, then propagate the first failure.
 await Promise.all(Array.from({length:limit},async()=>{
  try{
   while(!failed&&current()&&!exhausted){
    let job;
    if(initial){job=initial;initial=null;}
    else{const item=iterator.next();if(item.done){exhausted=true;return;}job=item.value;}
    await job();
   }
  }catch(e){if(!failed){failed=true;error=e;if(onFailure)onFailure(e);}}
 }));
 if(failed)throw error;
}
// Replacing thousands of CSS imports/URL references must not spawn thousands
// of concurrent promises. Keep cascade order exactly, with at most eight
// replacement jobs active; ZIP inflation has its own independent 6-job limit.
async function asyncReplace(source,regex,fn,current=()=>true){
 if(!current())return '';
 // Pull at most eight match objects at a time; the iterator owns a clone
 // of the regex. Reserve output positions synchronously before each await.
 const matches=source.matchAll(regex),chunks=[];
 let end=0,next=0;
 function* replacements(){
  for(const match of matches){
   const i=next;next+=2;
   chunks[i]=source.slice(end,match.index);
   end=match.index+match[0].length;
   yield async()=>{chunks[i+1]=await fn(match)};
  }
 }
 await folioRunResourceJobs(replacements(),current,8);
 // Never publish a partial replacement after the owning book session ends.
 if(!current())return '';
 // Retain String conversion semantics, including null and undefined, and
 // convert only after every replacement has completed (as before).
 for(let i=1;i<chunks.length;i+=2)chunks[i]=String(chunks[i]);
 chunks.push(source.slice(end));
 return chunks.join('');
}
// EPUB CSS can contain quoted file names with spaces, fragment-only SVG paint
// references, external sprite fragments and media-qualified @imports. Keep the
// original cascade order; imported declarations remain at their import site.
const folioCSSURL=/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi;
const folioCSSImport=/@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)|"([^"]*)"|'([^']*)')\s*([^;]*);/gi;
function folioCSSImportConditions(css,tail){
 let remainder=tail.trim(),result=css;
 if(!remainder)return result;
 // A malformed condition must not leave an unhandled remote @import behind.
 if(remainder.length>2000||/[{}]/.test(remainder))return '';
 // CSS Cascade Layers: @import 'a.css' layer(foo) screen;
 const layer=/^layer(?:\(\s*([\w.-]+)\s*\))?(?=\s|$)/i.exec(remainder);
 if(layer){result=`@layer${layer[1]?' '+layer[1]:''}{\n${result}\n}`;remainder=remainder.slice(layer[0].length).trim()}
 // Supports conditions can include nested parentheses; scan to their matching
 // close rather than truncating at the first ')' character.
 if(/^supports\(/i.test(remainder)){
  let depth=0,end=-1;
  for(let i=remainder.indexOf('(');i<remainder.length;i++){
   if(remainder[i]==='(')depth++;
   else if(remainder[i]===')'&&!--depth){end=i;break}
  }
  if(end<0)return '';
  const condition=remainder.slice(remainder.indexOf('(')+1,end).trim();
  if(!condition)return '';
  result=`@supports (${condition}){\n${result}\n}`;
  remainder=remainder.slice(end+1).trim();
 }
 if(remainder)result=`@media ${remainder}{\n${result}\n}`;
 return result;
}
async function rewriteCSS(css,base,depth=0,priority='foreground',zip=state.zip,token=state.loadToken,ownerCurrent=()=>true,ancestors=new Set()){ 
 const current=()=>folioZipSessionCurrent(zip,token)&&ownerCurrent();
 if(!current())return '';
 // Track only the active import chain, not a global visited set: repeated
 // imports at different cascade positions (or media conditions) are legal.
 // Even at the depth limit, resolve local url() values and remove imports.
 if(!/@import\b|url\s*\(/i.test(css))return css;
 css=await asyncReplace(css,folioCSSImport,async m=>{
  const name=m[1]??m[2]??m[3]??m[4]??m[5]??'';
  const ref=splitRef(base,name.trim());
  if(!current()||ref.external||depth>=6)return '';
  const entry=zipFile(zip,ref.path);if(!entry)return '';
  const identity=entry.name||normalize(ref.path);
  if(ancestors.has(identity))return '';
  const chain=new Set(ancestors);chain.add(identity);
  try{
   const nested=await folioReadCSSSource(ref.path,zip,priority);
   if(!current())return '';
   const content=await rewriteCSS(nested,identity,depth+1,priority,zip,token,ownerCurrent,chain);
   return folioCSSImportConditions(content,m[6]||'');
  }catch{return ''}
 },current);
 if(!current())return '';
 return asyncReplace(css,folioCSSURL,async m=>{
  if(!current())return 'url("")';
  const v=(m[1]??m[2]??m[3]??'').trim();
  if(!v||v[0]==='#'||/^(?:data:|blob:)/i.test(v))return m[0];
  const ref=splitRef(base,v);
  if(ref.external)return 'url("")';
  const url=await assetURL(ref.path,zip,priority);
  return current()&&url?`url("${url}${ref.hash?'#'+encodeURIComponent(ref.hash):''}")`:'url("")';
 },current);
}
// Follow the HTML srcset candidate tokenizer: a comma inside a data: URL is
// part of the URL, while commas after descriptors separate candidates. The
// previous String.split(',') corrupted otherwise valid embedded fallback art.
function* folioParseSrcset(value){
 let pos=0;
 while(pos<value.length){
  while(pos<value.length&&(/[\s,]/.test(value[pos])))pos++;
  if(pos>=value.length)break;
  const start=pos;
  while(pos<value.length&&!/\s/.test(value[pos]))pos++;
  let url=value.slice(start,pos),descriptor='';
  if(/,+$/.test(url)){url=url.replace(/,+$/,'')}
  else{
   while(pos<value.length&&/\s/.test(value[pos]))pos++;
   const begin=pos;let depth=0;
   while(pos<value.length){
    if(value[pos]==='(')depth++;
    else if(value[pos]===')'&&depth)depth--;
    else if(value[pos]===','&&!depth)break;
    pos++;
   }
   descriptor=value.slice(begin,pos).trim();
  }
  if(url)yield {url,descriptor};
  if(value[pos]===',')pos++;
 }
}
// Negative discovery hints: use the mandatory sanitation walk to prove that
// later chapter-wide selector scans cannot find a match. Positive hints are
// deliberately conservative; the original selectors still decide membership.
const FOLIO_SCAN_RESOURCES=1,FOLIO_SCAN_STYLES=2,FOLIO_SCAN_IMAGES=4,
 FOLIO_SCAN_ASIDES=8,FOLIO_SCAN_SEMANTICS=16,FOLIO_SCAN_VIEWPORT=32;
function sanitize(doc,collectChapterHints=false){
 let hints=0;
 // The former querySelectorAll('*') + [...el.attributes] allocated arrays for
 // EVERY element in giant XHTML chapters, even when nodes had no attributes.
 // Walk elements once; inspect the live NamedNodeMap backwards so deletions
 // preserve exactly the previous security policy without allocations per node.
 for(const el of doc.querySelectorAll('script,iframe,object,embed,form,base,link[rel="preload"],link[rel="prefetch"],meta[http-equiv="refresh"]'))el.remove();
 const walk=doc.createTreeWalker(doc.documentElement,NodeFilter.SHOW_ELEMENT);
 for(let el=doc.documentElement;el;el=walk.nextNode()){
  const attrs=el.attributes;
  if(collectChapterHints){
   const tag=el.localName.toLowerCase();
   if(tag==='style'||tag==='link')hints|=FOLIO_SCAN_STYLES;
   else if(tag==='img')hints|=FOLIO_SCAN_IMAGES;
   else if(tag==='aside')hints|=FOLIO_SCAN_ASIDES;
   else if(tag==='meta')hints|=FOLIO_SCAN_VIEWPORT;
   else if(tag==='blockquote'||tag==='pre'||tag==='dl')hints|=FOLIO_SCAN_SEMANTICS;
  }
  for(let i=attrs.length-1;i>=0;i--){
   const attr=attrs.item(i),k=attr.name.toLowerCase();
   if(collectChapterHints){
    // Namespaced href/type attributes also participate in wildcard selectors.
    if(k==='src'||k==='poster'||k==='data'||k==='srcset'||k==='style'||attr.localName.toLowerCase()==='href')hints|=FOLIO_SCAN_RESOURCES;
    if(k==='class'||k==='role'||k==='data-folio-special'||attr.localName.toLowerCase()==='type')hints|=FOLIO_SCAN_SEMANTICS;
   }
   // Only fetch attribute text if its name can be unsafe. This especially
   // avoids copying multi-kilobyte style/class values on ordinary nodes.
   if(k.startsWith('on')||k==='srcdoc')el.removeAttributeNode(attr);
   else if(k==='style'&&/expression\s*\(|javascript\s*:/i.test(attr.value.trim()))el.removeAttributeNode(attr);
   else if((k==='href'||k==='src')&&/^javascript:/i.test(attr.value.trim()))el.removeAttributeNode(attr);
  }
 }
 return hints;
}
async function bookStyles(path,priority='foreground'){
 let result=state.styleCache.get(path);
 if(result){
  // Refresh recency on actual reuse.
  state.styleCache.delete(path);state.styleCache.set(path,result);
  if(priority!=='background')folioPromotePendingZipAsset(state.zip,'css:'+normalize(path));
  return result;
 }
 const sourceZip=state.zip,sourceLoadToken=state.loadToken;
 result=(async()=>{const file=zipFile(sourceZip,path);if(!file)return '';const raw=await folioReadCSSSource(path,sourceZip,priority);if(!folioZipSessionCurrent(sourceZip,sourceLoadToken))return '';const actual=file.name||normalize(path);return rewriteCSS(raw,actual,0,priority,sourceZip,sourceLoadToken,()=>true,new Set([actual]))})();
 state.styleCache.set(path,result);
 if(state.styleCache.size>24)state.styleCache.delete(state.styleCache.keys().next().value);
 try{return await result}catch(e){
  // A stale rejection cannot evict a newer promise for the same path.
  if(state.styleCache.get(path)===result)state.styleCache.delete(path);
  throw e;
 }
}
// Identify typographic blocks by EPUB/HTML semantics, not by guessed content.
// Marker attributes are cacheable and do not change the source EPUB or its links.
function annotateFolioSpecialElements(root){
 const recognized=/^(?:quote|quotation|pull[-_]?quote|pullquote|epigraph|poem|poetry|verse|verseblock|stanza|sidebar|aside|letter|correspondence|attribution|signature|verse[-_]line|poem[-_]line)$/i;
 // Negative filter only; actual class tokenization stays unchanged.
 const semanticCandidate=/(?:^|[\s,])(?:epigraph|doc-epigraph|pullquote|pull-quote|pull_quote|doc-pullquote|quotation|quote|poem|poetry|verse|verseblock|doc-poem|stanza|sidebar|doc-sidebar|letter|correspondence|attribution|signature)(?=$|[\s,])/;
 let count=0;
 // Semantics arise only from a special element or semantic attributes.
 // Do not enumerate every plain <p>, <section>, or <div> in a huge chapter.
 // The wildcard namespace catches both standard epub:type and custom prefixes.
 const nodes=root.querySelectorAll('blockquote,pre,dl,[role],[class],[*|type]');
 for(const el of nodes){
  const tag=el.localName.toLowerCase();
  // Plain prose with no semantic attributes cannot match any decoration.
  // This is the overwhelmingly common case in long literary chapters.
  if(!el.attributes.length&&tag!=='blockquote'&&tag!=='pre'&&tag!=='dl')continue;
  const epub=folioEpubType(el).toLowerCase();
  const role=(el.getAttribute('role')||'').toLowerCase();
  const rawClass=(el.getAttribute('class')||'').toLowerCase();
  if(tag!=='blockquote'&&tag!=='pre'&&tag!=='dl'&&
     !semanticCandidate.test(epub)&&!semanticCandidate.test(role)&&!semanticCandidate.test(rawClass))continue;
  const classes=[...el.classList].map(c=>c.toLowerCase());
  // Parse the semantic tokens once, instead of splitting their strings for
  // every one of the eight style categories below.
  const tokens=new Set([...epub.split(/[\s,]+/),...role.split(/[\s,]+/),...classes]);
  const has=(...names)=>names.some(name=>tokens.has(name));
  let kind='';
  if(has('epigraph','doc-epigraph'))kind='epigraph';
  else if(has('pullquote','pull-quote','pull_quote','doc-pullquote'))kind='pullquote';
  else if(tag==='blockquote'||has('quotation','quote'))kind='quote';
  else if(has('poem','poetry','verse','verseblock','doc-poem'))kind='poetry';
  else if(has('stanza'))kind='stanza';
  else if(has('sidebar','doc-sidebar')&&!el.hasAttribute('data-folio-popup-note'))kind='sidebar';
  else if(has('letter','correspondence'))kind='letter';
  else if(has('attribution','signature'))kind='attribution';
  else if(tag==='pre')kind='preformatted';
  else if(tag==='dl')kind='definitions';
  if(!kind)continue;
  // Never decorate notes that Folio has deliberately removed from the prose flow.
  if(el.closest('[data-folio-popup-note="true"]'))continue;
  el.dataset.folioSpecial=kind;
  // Keep small literary/technical passages together, but allow lengthy ones to
  // paginate normally rather than creating an oversized unbreakable box.
  if(['epigraph','stanza','preformatted','pullquote'].includes(kind)&&
     (el.textContent||'').length<360&&!el.querySelector('img,svg,table'))
    el.dataset.folioKeep='true';
  // Existing publisher decoration takes precedence over Folio's defaults.
  const inline=el.getAttribute('style')||'';
  if(/(?:^|;)\s*(?:border(?:-[\w-]+)?|background(?:-[\w-]+)?|box-shadow|padding(?:-[\w-]+)?)\s*:/i.test(inline)||
     classes.some(c=>!recognized.test(c))){el.dataset.folioAuthorAccent='true'}
  count++;
 }
 // Line-level formatting is only inferred within clearly marked verse blocks.
 for(const stanza of root.querySelectorAll('[data-folio-special="poetry"], [data-folio-special="stanza"]')){
  for(const line of stanza.querySelectorAll('p,div,span')){
   if(line===stanza||line.closest('[data-folio-special]')!==stanza)continue;
   if([...line.classList].some(c=>/^(?:line|verse[-_]?line|poem[-_]?line)$/i.test(c))){
    line.dataset.folioVerseLine='true';
   }
  }
 }
 return count;
}

// The promise stays in preparePromises for compatibility; the associated
// speculative context can be adopted synchronously by an explicit request.
const folioNeighborContexts=new WeakMap();
async function renderContent(path,chapterToken,returnPrepared=false,speculation=null,sliceHash=''){
 folioActiveContentBuilds++;
 try{return await folioBuildChapterContent(path,chapterToken,returnPrepared,speculation,sliceHash)}
 catch(error){
  if(speculation&&speculation.generation!==chapterPrefetch.version&&
     speculation.adoptedToken!==state.renderToken)return null;
  throw error;
 }
 finally{folioActiveContentBuilds--;if(!folioActiveContentBuilds)folioEnsureAssetSweep()}
}
async function folioBuildChapterContent(path,chapterToken,returnPrepared=false,speculation=null,sliceHash=''){
 // Capture the session before awaiting a neighbor. A new book can use the
 // same chapter path or even reuse the same hot ZIP object.
 const sourceZip=state.zip,sourceLoadToken=state.loadToken;
 const current=()=>{
  const valid=sourceZip===state.zip&&sourceLoadToken===state.loadToken&&
   (chapterToken===null||chapterToken===state.renderToken)&&
   (!speculation||!speculation.cancelled&&(speculation.generation===chapterPrefetch.version||
    speculation.adoptedToken===state.renderToken));
  // Once a resource worker has skipped work, this build cannot be revived:
  // the foreground must restart rather than commit a partially rewritten DOM.
  if(!valid&&speculation)speculation.cancelled=true;
  return valid;
 };
 if(!sourceZip||!current())return null;
 // For large detached glossaries/notes (e.g. a 2+ MB all-in-one glossary),
 // slice only the chapter section containing sliceHash so jumping is instant.
 let cacheKey=path,slicedHTML='';
 if(sliceHash&&typeof folioExtractGlossarySectionHTML==='function'&&typeof folioNoteSourceCache!=='undefined'){
  const warmSrc=folioNoteSourceCache.get(path);
  if(typeof warmSrc==='string'){
   const sliced=folioExtractGlossarySectionHTML(warmSrc,sliceHash);
   if(sliced){cacheKey=path+'#slice:'+sliced.sliceKey;slicedHTML=sliced.html;}
  }
 }
 const cached=state.chapterCache.get(cacheKey);
 if(cached){state.chapterCache.delete(cacheKey);state.chapterCache.set(cacheKey,cached);return chapterToken===null?null:(returnPrepared?cached:makeChapterDocument(cached))}
 // Reuse low-priority background preparation when the user turns the page.
 const preparing=state.preparePromises.get(cacheKey);
 if(preparing){
  // A chapter requested by the reader is no longer speculative.
  if(chapterToken!==null){
   const context=folioNeighborContexts.get(preparing);
   if(context&&!context.cancelled)context.adoptedToken=chapterToken;
   folioPromotePendingZipAssets(state.zip);
  }
  try{await preparing}catch(e){
   if(!current())return null;
   // A failed speculative load must not prevent explicit navigation.
   if(chapterToken===null)throw e;
  }
  if(!current())return null;
  const prepared=state.chapterCache.get(cacheKey);
  if(prepared){state.chapterCache.delete(cacheKey);state.chapterCache.set(cacheKey,prepared);return chapterToken===null?null:(returnPrepared?prepared:makeChapterDocument(prepared))}
 }
 const priority=chapterToken===null?'background':'foreground';
 const file=zipFile(sourceZip,path);if(!file)throw new Error(`Missing chapter: ${path}`);
 let xhtml=slicedHTML;
 if(!xhtml){
  const raw=sliceHash&&typeof folioLoadNoteSource==='function'
   ?await folioLoadNoteSource(path,priority)
   :await folioWithZipSlot(sourceZip,()=>file.async('string'),priority,'chapter:'+path,current);
  // Do not parse a large, obsolete XHTML tree or schedule its resource jobs.
  if(!current()||typeof raw!=='string')return null;
  if(sliceHash&&typeof folioExtractGlossarySectionHTML==='function'){
   const sliced=folioExtractGlossarySectionHTML(raw,sliceHash);
   if(sliced){
    cacheKey=path+'#slice:'+sliced.sliceKey;
    const hit=state.chapterCache.get(cacheKey);
    if(hit){state.chapterCache.delete(cacheKey);state.chapterCache.set(cacheKey,hit);return chapterToken===null?null:(returnPrepared?hit:makeChapterDocument(hit))}
    xhtml=sliced.html;
   }else xhtml=raw;
  }else xhtml=raw;
 }
  // Resolve SVG spine media types from the manifest index prepared once per book.
  // A 5,000-item illustrated EPUB must not rebuild its manifest array for
  // every chapter/neighbor prefetch. Auxiliary SVG spine paths also work.
  const isSVG=state.svgResourcePaths.has(path);
  let doc;
  if(isSVG){
   const vector=new DOMParser().parseFromString(xhtml,'image/svg+xml');
   if(vector.querySelector('parsererror')||vector.documentElement.localName?.toLowerCase()!=='svg')throw Error('Invalid SVG spine document');
   const root=vector.documentElement;
   const wrapper=new DOMParser().parseFromString('<!doctype html><html><body><div class="folio-svg-spine"></div></body></html>','text/html');
   wrapper.querySelector('.folio-svg-spine').appendChild(wrapper.importNode(root,true));
   doc=wrapper;
  }else{
   doc=new DOMParser().parseFromString(xhtml,'application/xhtml+xml');
   if(doc.querySelector('parsererror')||!firstLocal(doc,'body'))doc=new DOMParser().parseFromString(xhtml,'text/html');
  }
  const scanHints=sanitize(doc,true);
  // Fixed-layout XHTML pages define their authored canvas in a viewport meta.
  // If the dimensions are missing/malformed, keep the readable reflow path
  // rather than clipping arbitrary book content to a guessed canvas size.
  const declaredFixed=Boolean(state.spine.find(x=>x.path===path)?.fixedLayout);
  const viewportMeta=declaredFixed&&!isSVG&&(scanHints&FOLIO_SCAN_VIEWPORT)?Array.from(doc.querySelectorAll('meta')).find(m=>(m.getAttribute('name')||'').toLowerCase()==='viewport'):null;
  const viewportContent=viewportMeta?.getAttribute('content')||'';
  const dimension=name=>{const m=viewportContent.match(new RegExp('(?:^|[,;\\s])'+name+'\\s*=\\s*[\"\']?([0-9]+(?:\\.[0-9]+)?)','i'));return m?Number(m[1]):0};
  let fixedViewport=declaredFixed&&!isSVG?{width:dimension('width'),height:dimension('height')}:null;
  // SVG spine resources are legal fixed-layout content documents. Unlike
  // XHTML, they carry their own native viewBox or pixel dimensions. Do not
  // infer a viewport from percentages, auto sizes, ems or a missing viewBox.
  if(declaredFixed&&isSVG){
   const vector=doc.querySelector('.folio-svg-spine > svg');
   const rawBox=(vector?.getAttribute('viewBox')||'').trim().split(/[\s,]+/).map(Number);
   const finiteSize=rawBox.length===4&&rawBox.every(Number.isFinite)&&rawBox[2]>0&&rawBox[3]>0;
   const pixelSize=value=>/^[1-9]\d*(?:\.\d+)?(?:px)?$/i.test((value||'').trim())?parseFloat(value):0;
   const width=finiteSize?rawBox[2]:pixelSize(vector?.getAttribute('width'));
   const height=finiteSize?rawBox[3]:pixelSize(vector?.getAttribute('height'));
   fixedViewport={width,height,svg:true};
  }
  const fixedLayout=Boolean(fixedViewport&&Number.isFinite(fixedViewport.width)&&Number.isFinite(fixedViewport.height)&&
   fixedViewport.width>=100&&fixedViewport.height>=100&&fixedViewport.width<=10000&&fixedViewport.height<=10000);
 // The candidate list is static and captured before asynchronous rewriting.
 // Resource jobs skip link elements entirely and never change style textContent
 // or media attributes. Consequently descriptors can be discovered on demand
 // without losing the original authored cascade or racing URL rewriting.
 const publisherStyles=scanHints&FOLIO_SCAN_STYLES?doc.querySelectorAll('style,link[rel]'):[];
 // Limit independent stylesheet pipelines as well as each pipeline's URL
 // workers. Keep source order independently of completion order. Private
 // styles stop with the chapter; a shared stylesheet keeps its book owner.
 const cssParts=[];
 let chapterResourceFailed=false,chapterResourceError;
 const resourceCurrent=()=>!chapterResourceFailed&&current();
 function* stylesheetJobs(){
  let i=0;
  for(const el of publisherStyles){
   const tag=el.localName?.toLowerCase();
   let item;
   if(tag==='style')item={kind:'inline',text:el.textContent||''};
   else if(tag==='link'){
    const rel=(el.getAttribute('rel')||'').toLowerCase().split(/\s+/);
    if(!rel.includes('stylesheet')||rel.includes('alternate'))continue;
    const ref=splitRef(path,el.getAttribute('href')||'');
    if(ref.external||!zipFile(sourceZip,ref.path))continue;
    item={kind:'file',path:ref.path};
   }else continue;
   const slot=i++,media=(el.getAttribute('media')||'').trim();
   yield async()=>{
    const css=item.kind==='inline'
     ?await rewriteCSS(item.text,path,0,priority,sourceZip,sourceLoadToken,resourceCurrent)
     :await bookStyles(item.path,priority);
    cssParts[slot]=media?`@media ${media}{\n${css}\n}`:css;
   };
  }
 }
 // Both branches must settle before releasing the content-build guard.
 // Preserve the first rejection even if another branch fails during drain.
 const markResourceFailure=error=>{if(!chapterResourceFailed){chapterResourceFailed=true;chapterResourceError=error;}};
 const guardResources=async work=>{try{await work()}catch(error){markResourceFailure(error)}};
 // On long illustrated chapters only, leave *later* large raster images as
 // aspect-ratio-correct placeholders until their pages are near the viewport.
 // Explicit HTML dimensions are required: guessing an intrinsic size would
 // cause column shifts. The first four images, figures inside tables/notes,
 // responsive <picture>/srcset images, and unmeasured media stay eager.
 const chapterImages=scanHints&FOLIO_SCAN_IMAGES?doc.querySelectorAll('img[src]'):[];
 // Reserve our private attributes for the live loader; publisher markup must
 // not be able to leave an image in an artificial pending/failed state.
 for(const img of chapterImages){
  img.removeAttribute('data-folio-deferred-image');
  img.removeAttribute('data-folio-image-pending');
  img.removeAttribute('data-folio-image-failed');
  img.removeAttribute('data-folio-image-decode-pending');
  img.removeAttribute('data-folio-image-promoted');
 }
 const deferredImages=new WeakMap();
 if(chapterImages.length>=10){
  for(let i=4;i<chapterImages.length;i++){
   const img=chapterImages[i],source=img.getAttribute('src')||'';
   if(!source||img.hasAttribute('srcset')||img.closest('picture,table,aside,[role="doc-footnote"],[role="doc-endnote"]'))continue;
   let insideNote=false;
   for(let ancestor=img.parentElement;ancestor&&ancestor!==doc.body;ancestor=ancestor.parentElement){
    if(/(?:^|\s)(?:footnote|endnote)(?:\s|$)/.test(folioEpubType(ancestor))){insideNote=true;break}
   }
   if(insideNote)continue;
   const width=img.getAttribute('width')||'',height=img.getAttribute('height')||'';
   if(!/^[1-9]\d{0,4}$/.test(width)||!/^[1-9]\d{0,4}$/.test(height)||Number(width)*Number(height)>5e7)continue;
   const ref=splitRef(path,source);
   if(ref.external||!/\.(?:png|jpe?g|webp|gif|avif)$/i.test(ref.path))continue;
   const entry=zipFile(sourceZip,ref.path),bytes=entry?._data?.uncompressedSize||0;
   // A visual EPUB with dozens of moderately sized illustrations pays for
   // all their ZIP inflation during the first page even when only four can
   // be visible. Require explicit intrinsic dimensions to defer safely.
   // For short illustrated chapters retain the original conservative limit.
   const deferFloor=chapterImages.length>=24?24*1024:128*1024;
   if(bytes<deferFloor)continue;
   deferredImages.set(img,{path:ref.path,width:Number(width),height:Number(height)});
  }
 }
 // Discover resource references on demand, retaining at most ten pending
 // job closures rather than one closure per attribute in the entire chapter.
 // The detached document and static candidate NodeList preserve DOM order;
 // each yielded task owns only its attribute, and cannot change discovery
 // of the other attributes. Stop traversal when the chapter becomes stale.
 function* resourceJobs(){
 // Most EPUB prose elements have no URL-bearing attributes. In large text
 // chapters, visiting every p/span/em and asking for seven absent attributes
 // blocks the main thread needlessly. Select the same potential candidates
 // in DOM order. [*|href] catches BOTH plain href and SVG xlink:href (whose
 // namespace would be missed by a plain [href] selector).
 // Include all [style] elements: we still check for url()/@import below.
 const resourceElements=scanHints&FOLIO_SCAN_RESOURCES?doc.querySelectorAll('[src],[poster],[data],[*|href],[srcset],[style]'):[];
 for(const el of resourceElements){
  // The linked publisher stylesheets have already been consumed above.
  // They aren't copied into the chapter's final document, so inflating them
  // again as generic href assets wastes ZIP slots and Blob memory.
  if(el.localName?.toLowerCase()==='link')continue;
  for(const attr of ['src','poster','data']){
   const raw=el.getAttribute(attr);
   if(!raw||raw.startsWith('data:')||raw.startsWith('blob:'))continue;
   if(attr==='src'&&deferredImages.has(el)){
    const media=deferredImages.get(el);
    // The SVG only reserves the image's *intrinsic* dimensions. It has no
    // external references or scripts, and is never presented as book content.
    el.setAttribute('data-folio-deferred-image',media.path);
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${media.width}" height="${media.height}"/>`;
    el.setAttribute('src','data:image/svg+xml,'+encodeURIComponent(svg));
    continue;
   }
   const ref=splitRef(path,raw);
   if(ref.external){el.removeAttribute(attr);continue}
   yield async()=>{
    const url=await assetURL(ref.path,sourceZip,priority);
    if(!resourceCurrent())return;
    if(url)el.setAttribute(attr,url+(ref.hash?'#'+encodeURIComponent(ref.hash):''));else el.removeAttribute(attr);
   };
  }
  for(const attr of ['href','xlink:href']){
   if(!el.hasAttribute(attr))continue;
   const raw=el.getAttribute(attr);
   if(el.localName?.toLowerCase()==='a'&&(attr==='href'||attr==='xlink:href')){
    el.setAttribute('data-book-href',raw);el.setAttribute('href','#');continue;
   }
   if(!raw||raw[0]==='#')continue;
   const ref=splitRef(path,raw);
   if(ref.external){el.removeAttribute(attr);continue}
   yield async()=>{
    const url=await assetURL(ref.path,sourceZip,priority);
    if(!resourceCurrent())return;
    if(url)el.setAttribute(attr,url+(ref.hash?'#'+encodeURIComponent(ref.hash):''));else el.removeAttribute(attr);
   };
  }
  if(el.hasAttribute('srcset')){
   const srcset=el.getAttribute('srcset');
   yield async()=>{
    const newSet=[];
    for(const item of folioParseSrcset(srcset)){
     if(!resourceCurrent())return;
     const src=item.url;
     if(/^(?:data:|blob:)/i.test(src)){newSet.push([src,item.descriptor].filter(Boolean).join(' '));continue}
     const ref=splitRef(path,src),url=!ref.external?await assetURL(ref.path,sourceZip,priority):null;
     if(url)newSet.push([url+(ref.hash?'#'+encodeURIComponent(ref.hash):''),item.descriptor].filter(Boolean).join(' '));
    }
    if(resourceCurrent())el.setAttribute('srcset',newSet.join(', '));
   };
  }
  if(el.hasAttribute('style')&&/url\s*\(|@import/i.test(el.getAttribute('style'))){
   const original=el.getAttribute('style');
   yield async()=>{
    const value=await rewriteCSS(original,path,0,priority,sourceZip,sourceLoadToken,resourceCurrent);
    if(resourceCurrent())el.setAttribute('style',value);
   };
  }
 }
 }
 // Publisher CSS and the chapter's images/media are independent. Resolve
 // them together; don't require all image decompression to wait for styles.
 // The sanitation hints are conservative: skip only a proven empty branch.
 // Drain all started work before releasing the content-build guard.
 const resourceWork=[];
 if(scanHints&FOLIO_SCAN_STYLES)resourceWork.push(guardResources(()=>folioRunResourceJobs(stylesheetJobs(),resourceCurrent,4,markResourceFailure)));
 if(scanHints&FOLIO_SCAN_RESOURCES)resourceWork.push(guardResources(()=>folioRunResourceJobs(resourceJobs(),resourceCurrent,10,markResourceFailure)));
 if(resourceWork.length)await Promise.all(resourceWork);
 if(chapterResourceFailed)throw chapterResourceError;
 if(!current())return null;
 const css=cssParts.join('\n');
 const body=firstLocal(doc,'body');
 // Inline EPUB 3 aside notes are accessed through their references, not flowed
 // into the page. Leave a dedicated all-notes chapter visible for navigation.
 const asides=scanHints&FOLIO_SCAN_ASIDES?Array.from(body?.querySelectorAll('aside')||[]).filter(isSemanticNote):[];
 // A book without semantic asides has nothing to remove from prose flow.
 // Previously this read textContent from *every body child* regardless,
 // which repeatedly flattened thousands of large paragraphs on cold load.
 if(asides.length){
  const proseOutside=[...(body?.children||[])].some(el=>
   !asides.some(a=>a===el||a.contains(el))&&el.textContent.trim().length>30);
  if(proseOutside)for(const aside of asides)aside.setAttribute('data-folio-popup-note','true');
 }
  if(scanHints&FOLIO_SCAN_SEMANTICS)annotateFolioSpecialElements(body);
 const lang=doc.documentElement.getAttribute('lang')||doc.documentElement.getAttribute('xml:lang')||'';
 const plainProse=folioInspectPreparedProse(body,css,fixedLayout);
 const sectionPrefix=!plainProse&&!fixedLayout&&!css.trim()?folioInspectRichSectionPrefix(body):null;
 const containerCoordinates=!plainProse&&!sectionPrefix&&!fixedLayout?folioInspectContainerCoordinates(body,!css.trim()):null;
 const bodyHTML=body?.innerHTML||'';
 const containerTrialSource=containerCoordinates?.previewInner&&!containerCoordinates.standardRichPrefix?{}:null;
 const containerPreviewCuts=containerCoordinates&&!css.trim()&&folioContainerPreviewCuts(body,bodyHTML,containerCoordinates,containerTrialSource);
 const noPublisherFontDeclarations=!/(?:^|[;{\s])font(?:-family)?\s*:/i.test(css)&&
  !/(?:^|[;{\s])font(?:-family)?\s*:/i.test(bodyHTML)&&
  !/(?:^|\s)(?:font|font-family)\s*=/i.test(bodyHTML);
 const prepared={css,lang,bodyHTML,fixedViewport:fixedLayout?fixedViewport:null,noPublisherFontDeclarations,plainProse,sectionPrefix,containerCoordinates,containerPreviewCuts,containerTrialSource:containerTrialSource?.ranges?Object.freeze(containerTrialSource):null};
 // An unrequested result can expand greatly after sanitization/resource URL
 // rewriting. Do not let it evict the visible chapter or monopolize the LRU.
 if(speculation&&speculation.adoptedToken!==state.renderToken){
  const activePath=state.spine[state.chapter]?.path;
  const active=activePath===path?null:state.chapterCache.get(activePath);
  const size=folioPreparedChapterBytes(prepared);
  if(size>FOLIO_CHAPTER_PREFETCH_MAX_BYTES||
     size+folioPreparedChapterBytes(active)>FOLIO_CHAPTER_CACHE_MAX_BYTES)return null;
  if(active){state.chapterCache.delete(activePath);state.chapterCache.set(activePath,active)}
 }
 state.chapterCache.delete(cacheKey);state.chapterCache.set(cacheKey,prepared);
 folioTrimChapterCache(cacheKey);
 if(speculation&&speculation.adoptedToken!==state.renderToken&&!fixedLayout&&
    current()&&state.chapterCache.get(cacheKey)===prepared)folioWarmNextChapterText(path,body,lang);
 // Background preparation only needs the sanitized, asset-resolved chapter
 // in chapterCache. Avoid assembling a full srcdoc string that would be
 // thrown away: the foreground request produces it from the same cache.
 return chapterToken===null?null:(returnPrepared?prepared:makeChapterDocument(prepared));
}
// Compute the initial CSS topology in the parent BEFORE srcdoc is parsed.
// The same pure calculation is used by the iframe staging and by pagination:
// no default two-column layout is needed to discover that the page needs 1/3.

// Prove the simple, interruption-free chapter shape while the EPUB is still
// in its already-sanitized source DOM. This is before the iframe parses any
// XHTML: the previous strategy constructed its entire tree and only then
// detached 95% of the nodes. Source metadata contains no live DOM references.
// Unrecognized publisher markup/styles must take the original full path.
function folioHasOnlyProseSeparators(body){
 for(const node of body.childNodes){
  if(node.nodeType===Node.ELEMENT_NODE)continue;
  if(node.nodeType!==Node.TEXT_NODE||/[^\t\n\r ]/u.test(node.nodeValue||''))return false;
 }
 return true;
}
// Only explicitly recognized, non-semantic publisher class tokens. Never
// admit arbitrary classes (e.g. verse, notes, hidden or reader internals).
const FOLIO_TRIAL_PLAIN_CLASS=/^(?:calibre[0-9]{0,4}|prose|para|paragraph|bodytext|body-text|chapter-title|chaptertitle)$/i;
function folioTrialPlainAttrs(el,allowClass=false){
 // Inspect the live attribute list synchronously without constructing a
 // temporary array and predicate closure for every plain prose paragraph.
 const attrs=el.attributes;
 for(let i=0;i<attrs.length;i++){
  const a=attrs.item(i);
  if(a.name==='xmlns'||a.name.startsWith('xmlns:'))continue;
  if(!allowClass||a.name!=='class'||a.value.length>128||el.classList.length>4)return false;
  for(const c of el.classList)if(!FOLIO_TRIAL_PLAIN_CLASS.test(c))return false;
 }
 return true;
}
function folioTrialSimplePublisherCSS(css){
 if(typeof css!=='string'||css.length>8192)return false;
 if(!css.trim())return true;
 // A strict grammar rather than CSSOM recovery: every character must be
 // accounted for. Only p/h1/class targets, with optional body ancestor.
 // No selector can match the synthetic checkpoint spacer divs or line spans.
 const text=css.replace(/\/\*[^]*?\*\//g,'');
 const rule=/\s*([^{}]+)\{([^{}]*)\}/gy;
 const leaf=/^(?:(p|h1)(?:\.([a-z0-9_-]+))?|\.([a-z0-9_-]+))$/i;
 let end=0,m,count=0,properties=0;
 while((m=rule.exec(text))){
  if(++count>32)return false;
  for(const raw of m[1].split(',')){
   const sel=raw.trim().replace(/^body\s+/i,'');const match=leaf.exec(sel);
   if(!match||((match[2]||match[3])&&!FOLIO_TRIAL_PLAIN_CLASS.test(match[2]||match[3])))return false;
  }
  for(const raw of m[2].split(';')){
   if(!raw.trim())continue;
   if(++properties>96)return false;
   const decl=/^\s*([a-z-]+)\s*:\s*([^:;]+?)\s*$/i.exec(raw);
   if(!decl)return false;
   const name=decl[1].toLowerCase(),value=decl[2];
   if(name==='color'){
    if(!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)&&!/^currentcolor$/i.test(value))return false;
   }else if(['margin-top','margin-bottom','margin-block-start','margin-block-end','text-indent'].includes(name)){
    const len=/^(0|(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(em|rem|px))$/i.exec(value);
    if(!len||parseFloat(len[1])>(len[2]?.toLowerCase()==='px'?32:2))return false;
   }else return false;
  }
  end=rule.lastIndex;
 }
 return !text.slice(end).trim();
}
// No combining marks, controls, or non-Latin shaping scripts in the
// additional Western repertoire. Precomposed Latin-1 letters only.
const FOLIO_TRIAL_WESTERN=/^[\x20-\x7e\t\r\n\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff\u2010-\u2015\u2018-\u201f\u2022\u2026]*$/u;
const FOLIO_TRIAL_MIXED=/^[\x20-\x7e\t\r\n\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff\u2010-\u2027\u3000-\u303f\u3400-\u9fff\uff01-\uff60]*$/u;
const FOLIO_TRIAL_RICH_REPERTOIRE=2048;
const FOLIO_TRIAL_EMPHASIS_TAGS=['em','strong','i','b'];
function folioTrialEmphasisAxis(tag){return tag==='em'||tag==='i'?'italic':'bold';}
function folioTrialEmphasisPaths(t){
 const paths=FOLIO_TRIAL_EMPHASIS_TAGS.map(tag=>[tag]);
 for(const a of FOLIO_TRIAL_EMPHASIS_TAGS)for(const b of FOLIO_TRIAL_EMPHASIS_TAGS){
  if(folioTrialEmphasisAxis(a)!==folioTrialEmphasisAxis(b)&&t.nestedInline)paths.push([a,b]);
 }
 // The source certificate records paths over the whole untouched chapter,
 // not the first paint prefix. Keep a conservative all-path fallback for
 // callers without a certificate, or a malformed/inconsistent descriptor.
 const actual=t.emphasisPaths;
 if(Array.isArray(actual)&&actual.length&&new Set(actual).size===actual.length&&actual.every(key=>paths.some(path=>path.join('>')===key))){
  const selected=new Set(actual);
  return paths.filter(path=>selected.has(path.join('>')));
 }
 return paths;
}
function folioTrialEmphasisRun(d,path,text){
 const root=d.createElement(path[0]),leaf=path.length===1?root:d.createElement(path[1]);
 if(leaf!==root)root.append(leaf);leaf.textContent=text;return {root,leaf};
}
// Standard-reader staging only: fully consume a restricted publisher grammar.
// Leaf selectors cannot see sibling count, generated lines or absent tail nodes.
// Nonnegative bounded lengths do not certify continuous pages or width reuse.
// Do not infer safety from CSSOM's error recovery or remove comments.
function folioStandardPrefixPublisherCSS(css){
 if(typeof css!=='string'||css.length>8192||!css.trim())return null;
 const rule=/[\t\n\r\f ]*((?:body[\t\n\r\f ]+)?(?:p|h1)(?:\.[a-z0-9_-]+)?(?:[\t\n\r\f ]*,[\t\n\r\f ]*(?:body[\t\n\r\f ]+)?(?:p|h1)(?:\.[a-z0-9_-]+)?)*)[\t\n\r\f ]*\{([^{}]*)\}/giy;
 const lengths=new Set(['margin-top','margin-bottom','margin-block-start','margin-block-end','text-indent']);
 let end=0,count=0,properties=0,geometry=false,m;
 while((m=rule.exec(css))){
  if(++count>32)return null;
  for(const sel of m[1].split(',')){
   const dot=sel.indexOf('.');
   if(dot>=0&&!FOLIO_TRIAL_PLAIN_CLASS.test(sel.slice(dot+1).trim()))return null;
  }
  const declarations=m[2].split(';'),seen=new Set();
  for(let i=0;i<declarations.length;i++){
   const raw=declarations[i];
   if(i===declarations.length-1&&/^[\t\n\r\f ]*$/.test(raw))continue;
   const d=/^[\t\n\r\f ]*([a-z-]+)[\t\n\r\f ]*:[\t\n\r\f ]*([^:;]+?)[\t\n\r\f ]*$/i.exec(raw);
   if(!d||++properties>96)return null;
   const name=d[1].toLowerCase(),value=d[2];
   if(seen.has(name))return null;seen.add(name);
   if(name==='color'){
    if(!/^(?:#[0-9a-f]{3}(?:[0-9a-f]{3})?|currentcolor)$/i.test(value))return null;
   }else if(lengths.has(name)){
    const len=/^(0|(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(em|rem|px))$/i.exec(value);
    if(!len||parseFloat(len[1])>(len[2]?.toLowerCase()==='px'?32:2))return null;
    geometry=true;
   }else return null;
  }
  if(!seen.size)return null;
  end=rule.lastIndex;
 }
 return count>0&&/^[\t\n\r\f ]*$/.test(css.slice(end))?(geometry?'geometry':'paint'):null;
}
function folioInspectPreparedProse(body,css,fixedLayout,alphabet=null){
 if(!body||fixedLayout||body.childElementCount<480||!folioTrialSimplePublisherCSS(css))return null;
 const publisherMode=folioStandardPrefixPublisherCSS(css),publisherCSS=!!publisherMode;
 let anchorIds=null;
 const safeAttrs=el=>{
  if(!el.hasAttribute('id'))return folioTrialPlainAttrs(el,true);
  // IDs are inert in the reader only under the unstyled, bounded
  // source grammar. Never admit reserved reader IDs, duplicates, or extra attrs.
  const id=el.getAttribute('id');
  if((css.trim()&&!publisherCSS)||! /^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(id)||/^folio/i.test(id)||anchorIds?.has(id))return false;
  for(const a of el.attributes){
   if(a.name==='id'||a.name==='xmlns'||a.name.startsWith('xmlns:'))continue;
   if(!publisherCSS||a.name!=='class'||a.value.length>128||el.classList.length>4)return false;
   for(const c of el.classList)if(!FOLIO_TRIAL_PLAIN_CLASS.test(c))return false;
  }
  (anchorIds||(anchorIds=new Set())).add(id);return true;
 };
 if(!folioTrialPlainAttrs(body))return null;
 // Extended certificates are used only by the explicit bounded trial.
 let boundedOnly=!!css.trim(),richInline=false,nestedInline=false,asciiText=true,anchorMixedText=true,westernText=true,fullWidthLatin=false;
 // The leaf grammar already validates all inter-block separators as ASCII.
 // Character-repertoire predicates can therefore be accumulated per leaf,
 // without allocating a second concatenated chapter string.
 // Every printable ASCII leaf satisfies both repertoires and cannot
 // contain Han, full-width Latin or a bidi control. Once a non-ASCII
 // leaf has made the chapter-wide flag false, keep testing individual
 // leaves rather than repeating all Unicode probes on subsequent ASCII.
 const noteAlphabet=(value,leafASCII)=>{
  if(leafASCII)return;
  if(!hanSample&&westernText)westernText=FOLIO_TRIAL_WESTERN.test(value);
  if(alphabet&&!fullWidthLatin)fullWidthLatin=/[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/u.test(value);
 };
 let hasBlockClass=false,primeCount=0,primeChars=0,sparseHanUpperBound=0;
 let paragraphs=0,characters=0,firstHanIndex=-1,hanSample='',hanAtBoundary=false;
 const lengths=[],emphasisPaths=new Set();let hasHeading=false;
 // Validate separators and leaf structure in a single sibling walk.
 let i=-1;
 for(let el=body.firstChild;el;el=el.nextSibling){
  if(el.nodeType!==Node.ELEMENT_NODE){
   if(el.nodeType!==Node.TEXT_NODE||/[^\t\n\r ]/u.test(el.nodeValue||''))return null;
   continue;
  }
  i++;
  if(el.namespaceURI!=='http://www.w3.org/1999/xhtml')return null;
  hasBlockClass||=el.hasAttribute('class');
  boundedOnly||=hasBlockClass;
  if(el.tagName.toUpperCase()==='H1'&&i===0&&safeAttrs(el)&&el.childNodes.length===1&&
     el.firstChild.nodeType===Node.TEXT_NODE){
   const value=el.firstChild.nodeValue;
   if(value.length>2200||!value.trim())return null;
   asciiText=/^[\x20-\x7e\t\r\n]*$/.test(value);
   anchorMixedText=asciiText||FOLIO_TRIAL_MIXED.test(value);
   noteAlphabet(value,asciiText);
   if(!asciiText&&/[\u0590-\u08ff\u202a-\u202e\u2066-\u2069]/u.test(value))return null;
   lengths.push(value.length);hasHeading=true;
   const match=asciiText?null:folioHanSampleMatch(value);
   if(match){hanSample=match[0];firstHanIndex=i;hanAtBoundary=folioHanSampleCount(hanSample)<12&&match.index+hanSample.length===value.length;}continue;
  }
  if(el.tagName.toUpperCase()!=='P'||!safeAttrs(el))return null;
  let value;
  const plainLeaf=el.childNodes.length===1&&el.firstChild.nodeType===Node.TEXT_NODE;
  if(plainLeaf)value=el.firstChild.nodeValue||'';
  else{
   // Attribute-free emphasis with at most two levels. Mixed axes only:
   // repeated bolder semantics and arbitrary nesting remain native.
   if(!el.childElementCount||el.childElementCount>8)return null;
   let count=0;
   const checkRun=(node,outer=null)=>{
    if(node.nodeType!==Node.ELEMENT_NODE||node.namespaceURI!=='http://www.w3.org/1999/xhtml'||
       !FOLIO_TRIAL_EMPHASIS_TAGS.includes(node.localName)||node.attributes.length||!node.textContent.trim()||++count>16)return false;
    if(outer&&(folioTrialEmphasisAxis(outer)===folioTrialEmphasisAxis(node.localName)||node.childElementCount))return false;
    emphasisPaths.add(outer?outer+'>'+node.localName:node.localName);
    for(const child of node.childNodes){
     if(child.nodeType===Node.TEXT_NODE)continue;
     if(outer||!checkRun(child,node.localName))return false;
     nestedInline=true;
    }
    return true;
   };
   for(const node of el.childNodes){if(node.nodeType!==Node.TEXT_NODE&&!checkRun(node))return null;}
   richInline=true;boundedOnly=true;value=el.textContent;
  }
  const leafASCII=/^[\x20-\x7e\t\r\n]*$/.test(value);
  asciiText&&=leafASCII;
  if(!leafASCII&&anchorMixedText)anchorMixedText=FOLIO_TRIAL_MIXED.test(value);
  noteAlphabet(value,leafASCII);
  if(value.length<45||value.length>2200||!value.trim()||(!leafASCII&&/[\u0590-\u08ff\u202a-\u202e\u2066-\u2069]/u.test(value)))return null;
  if(paragraphs<FOLIO_INITIAL_PROSE_LIMIT&&plainLeaf&&!el.hasAttribute('class')&&value.length>=50&&value.length<=2100){primeCount++;primeChars+=value.length;}
  if(plainLeaf&&value.length>=400&&value.length<=2100)sparseHanUpperBound+=value.length;
  paragraphs++;characters+=value.length;lengths.push(value.length);
  if(!leafASCII&&!hanSample){const match=folioHanSampleMatch(value);
   if(match){hanSample=match[0];firstHanIndex=i;hanAtBoundary=folioHanSampleCount(hanSample)<12&&match.index+hanSample.length===value.length;}}
 }
 if(paragraphs<480||characters<75000)return null;
 if(richInline&&!asciiText&&!(hanSample?anchorMixedText:westernText))return null;
 if(hanAtBoundary)hanSample=folioFirstHanSample(body);
 // A separate standard-reader certificate: the bounded trial's richer
 // geometry and composition guarantees must not be inherited by this path.
 // Unstyled ASCII or certified Han emphasis, with the original dense native primer
 // applicable to the full chapter. Block IDs do not authorize any plain
 // continuity, append-width, or experimental bounded-trial shortcuts.
 // Restricted publisher CSS shares the conservative rich-prefix lifecycle.
 // A separate live stylesheet witness gates measurement-only reuse; never continuity.
 const densePrimer=primeCount>=80&&primeChars>=16000;
 // Classed paragraphs are excluded by the full dense primer. Admit a
 // no-primer prefix only if the full sparse Han proof must also fail:
 // it rejects emphasis, IDs, >800 paragraphs, or <1600 qualifying Han
 // characters. The upper bound counts UTF-16 units, never undercounts Han.
 const classPublisher=publisherCSS&&hasBlockClass;
 const sparseImpossible=asciiText||richInline||!!anchorIds?.size||paragraphs>FOLIO_INITIAL_PROSE_LIMIT||sparseHanUpperBound<1600;
 const noNativePrimer=classPublisher&&!densePrimer&&sparseImpossible;
 const standardEmphasisPrefix=(richInline||publisherCSS)&&(asciiText||(anchorMixedText&&!!hanSample))&&(!hasBlockClass||classPublisher)&&(!css.trim()||publisherCSS)&&(densePrimer||noNativePrimer);
 if(anchorIds?.size&&boundedOnly&&!standardEmphasisPrefix)return null;
 if(alphabet)Object.assign(alphabet,{asciiText,mixedText:anchorMixedText,fullWidthLatin});
 return {blocks:lengths.length,paragraphs,characters,firstHanIndex,hanSample,lengths,hasHeading,boundedOnly,richInline,nestedInline,...(standardEmphasisPrefix?{standardEmphasisPrefix:true}:{}),...(publisherMode==='paint'?{standardPaintCSS:true}:publisherMode==='geometry'?{standardGeometryCSS:true}:{}),...(noNativePrimer?{noNativePrimer:true}:{}),...(anchorIds?.size?{hasAnchorIds:true,anchorQualitySafe:!publisherCSS&&!richInline&&asciiText&&lengths.every((n,i)=>(hasHeading&&i===0)||(n>=50&&n<=2100)),anchorHanPrefixSafe:!publisherCSS&&!richInline&&!asciiText&&anchorMixedText&&!!hanSample&&lengths.every((n,i)=>(hasHeading&&i===0)||(n>=50&&n<=2100))}:{}),emphasisPaths:Object.freeze([...emphasisPaths])};
}
// Build only the exact source prefix into srcdoc. No scripts or publisher
// elements can be swallowed: the source proof above restricts this to one
// optional H1 plus text-only P blocks, without authored CSS; anchored
// sources also admit strictly checked inert IDs on those leaves.
// Preserve the unparsed remainder as plain serialized HTML until after the
// browser has painted the first spread; it is parsed once on completion.
// Native-only prefix staging for complete, unstyled top-level container units.
// The whole-source font sample is fixed before a prefix can be displayed.
// This is NOT a fragmentation certificate: only the ordinary preview can use
// these cuts. Single-chain ancestors remain in the prefix; only complete
// children of the deepest wrapper are deferred.
function folioContainerPreviewCuts(body,html,info,trialSource=null){
 const counts=info?.standardPreviewCounts||info?.nativePreviewCounts;
 if(!counts?.length)return null;
 let root=body,start=0,end=html.length;
 if(info.previewInner){
  // Walk the exact serialized ancestor chain. XMLSerializer inserts a
  // namespace declaration on standalone elements but usually not on their
  // descendants in the complete body serialization. Admit only attribute-
  // free wrappers/leaves and the exact generated XHTML namespace spelling.
  let suffix='';
  for(const tag of info.containerPath){
   const child=root.firstElementChild;
   if(root.childElementCount!==1||child?.localName!==tag||child.attributes.length)return null;
   let before='',after='',seen=false;
   for(const node of root.childNodes){if(node===child){seen=true;continue;}if(node.nodeType!==Node.TEXT_NODE)return null;if(seen)after+=node.nodeValue;else before+=node.nodeValue;}
   if(!html.startsWith(before,start))return null;start+=before.length;
   const opening=[`<${tag}>`,`<${tag} xmlns="http://www.w3.org/1999/xhtml">`].find(x=>html.startsWith(x,start));
   if(!opening)return null;start+=opening.length;suffix=`</${tag}>`+after+suffix;root=child;
  }
  if(!html.endsWith(suffix))return null;end=html.length-suffix.length;
 }
 let top=0,offset=start,lastBoundary=start;const cuts=[],ends=[];
 const cap=FOLIO_LOW_MEMORY?64:96;
 // A source range is useful only for the existing bounded container grammar.
 // Do not retain an additional per-block index for larger native chapters.
 let escaped=false;
 let ranges=trialSource&&info.previewInner&&info.blocks>=480&&info.blocks<=2500&&html.length<=2*1024*1024?[]:null;
 for(const node of root.childNodes){
  const element=node.nodeType===Node.ELEMENT_NODE,begin=offset;
  let direct=false;
  if(info.previewInner&&element){
   if(node.attributes.length&&!info.standardRichPrefix)return null;
   const tag=node.localName,text=node.childNodes.length===1&&node.firstChild.nodeType===Node.TEXT_NODE?node.firstChild.data:null;
   // Ordinary p leaves avoid a tag regexp and temporary tag strings. A
   // canonical escape is constructed only when raw text cannot be used.
   if(text!==null&&(tag==='p'||/^h[1-6]$/.test(tag))){
    const opening=tag==='p'?'<p>':`<${tag}>`,closing=tag==='p'?'</p>':`</${tag}>`,at=offset+opening.length;
    if(!/[<>&\r\x00\u00a0]/.test(text)){
     if(html.startsWith(opening,offset)&&html.startsWith(text,at)&&html.startsWith(closing,at+text.length)){
      offset=at+text.length+closing.length;direct=true;
     }
    }else if(!/[\r\x00\u00a0]/.test(text)){
     const serialized=text.replace(/[<>&]/g,c=>c==='&'?'&amp;':c==='<'?'&lt;':'&gt;');
     if(html.startsWith(opening,offset)&&html.startsWith(serialized,at)&&html.startsWith(closing,at+serialized.length)){
      offset=at+serialized.length+closing.length;direct=true;escaped=true;
     }
    }
   }
   if(ranges){if(direct&&tag==='p')ranges.push(begin,offset);else ranges=null;}
  }
  if(!direct){
   let serialized=element?node.outerHTML:node.nodeValue;
   if(info.previewInner&&element&&!html.startsWith(serialized,offset))serialized=serialized.replace(/^<(p|h[1-6]) xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"(?=[ >])/,'<$1');
   if(!html.startsWith(serialized,offset))return null;
   offset+=serialized.length;
  }
  if(node.nodeType!==Node.ELEMENT_NODE)continue;
  const blocks=counts[top++];
  if(blocks>=24&&blocks<=cap&&blocks*3<info.blocks&&offset<end)cuts.push({blocks,offset});
  if(offset-lastBoundary>=FOLIO_TAIL_PARSE_CHUNK_CHARS){ends.push(offset);lastBoundary=offset;}
 }
 if(top!==info.previewTopCount||offset!==end||!cuts.length)return null;
 if(ends.at(-1)!==end)ends.push(end);
 const boundaries=Object.freeze(ends);
 if(ranges?.length===2*info.blocks){trialSource.html=html;trialSource.info=info;trialSource.escaped=escaped;trialSource.ranges=Object.freeze(ranges);}
 return Object.freeze(cuts.map(c=>Object.freeze({...c,end,boundaries})));
}
function folioContainerPreviewRoot(body,path){
 let root=body;
 for(const tag of path||[]){
  if(root.childElementCount!==1||root.firstElementChild.localName!==tag)return null;
  root=root.firstElementChild;
 }
 return root;
}
function folioContainerPreviewStage(prepared,fraction,opts){
 const info=prepared?.containerCoordinates,cuts=prepared?.containerPreviewCuts;
 const atomicQuality=!!(state.settings.qualityWrap&&$('folioVirtualOptIn').checked&&
  !opts.keepSpeech&&state.tts.mode==='stopped'&&$('ttsDock').hidden);
 const standardQuality=!!(state.settings.qualityWrap&&!$('folioVirtualOptIn').checked&&info?.standardQualityPrefix&&
  !opts.keepSpeech&&state.tts.mode==='stopped'&&$('ttsDock').hidden);
 if((info?.standardRichPrefix&&!info.nativePreviewCounts&&!standardQuality)||(state.settings.qualityWrap&&!atomicQuality&&!standardQuality)||!prepared.noPublisherFontDeclarations||!cuts?.length||Math.abs(Number(fraction)||0)>1e-8||opts.hash||opts.location||opts.searchMatch||Number.isInteger(opts.noteOriginIndex)||state.noteReturn)return null;
 // The trial prefix is native, not a synchronous quality solver window.
 const keep=folioProsePreviewCount(null,info,$('readerFrame').clientWidth,$('readerFrame').clientHeight,atomicQuality);
 const cut=cuts.find(c=>c.blocks>=keep);if(!cut)return null;
 return {html:makeChapterDocument({...prepared,bodyHTML:prepared.bodyHTML.slice(0,cut.offset)+prepared.bodyHTML.slice(cut.end)}),
  preStage:{container:true,atomicQuality,standardQuality,keep:cut.blocks,info,tailHTML:prepared.bodyHTML.slice(cut.offset,cut.end),tailBase:cut.offset,tailBoundaries:cut.boundaries}};
}
// Separate preview proof: the dense native primer considers only the first
// FOLIO_INITIAL_PROSE_LIMIT paragraphs and requires both 80 eligible leaves
// and 16000 characters. Count conservative upper bounds in that same ordinal
// window. A dense prefix uses the full-source decision, then re-primes
// the restored complete source at attachment. The complete chapter exceeds
// the sparse Han primer cap; never run it on a truncated section prefix.
// Never grants plain-prose continuity shortcuts.
function folioInspectRichSectionPrefix(body){
 if(!body||body.childElementCount<=800||!folioTrialPlainAttrs(body))return null;
 const ids=new Set();let paragraphs=0,characters=0,blocks=0,plainParagraphs=0,plainCharacters=0,ambiguousPrimer=false,asciiOnly=true,hanOnly=true,firstHanIndex=-1,hanSample='',hanAtBoundary=false;
 for(let el=body.firstChild;el;el=el.nextSibling){
  if(el.nodeType!==1){if(el.nodeType!==3||/[^\t\n\r ]/u.test(el.nodeValue||''))return null;continue;}
  if(el.namespaceURI!=='http://www.w3.org/1999/xhtml'||!folioWindowSourceBlockAttrs(el))return null;
  if(el.hasAttribute('id')){const id=el.getAttribute('id');if(!/^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(id)||/^folio/i.test(id)||ids.has(id))return null;ids.add(id);}
  const paragraph=el.localName==='p';
  if(!paragraph&&!/^h[1-6]$/.test(el.localName))return null;
  const text=folioWindowSourceText(el,true);
  if(text===null)return null;
  asciiOnly&&=/^[\x20-\x7e\t\r\n]+$/.test(text);
  // Mixed ASCII/Han uses the same source grammar; dense primer eligibility
  // for mounted plain leaves is recorded before generated Latin wrappers.
  hanOnly&&=/^[\x20-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e\t\r\n\u2010-\u2027\u3000-\u303f\u3400-\u9fff\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff60]+$/u.test(text);
  if(!/^[\x20-\x7e\t\r\n\u2010-\u2027\u3000-\u303f\u3400-\u9fff\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff60]+$/u.test(text))return null;
  if(firstHanIndex<0){
   const match=folioHanSampleMatch(text);
   if(match){firstHanIndex=blocks;hanSample=match[0];hanAtBoundary=folioHanSampleCount(hanSample)<12&&match.index+hanSample.length===text.length;}
  }
  if(paragraph){
   if(text.length<50||text.length>2100)return null;
   // Count every element-free leaf in the primer's ordinal window, even
   // if its text nodes would later fail the actual primer. This is an upper
   // bound on the eligible count and character total, not a new primer.
   if(paragraphs<FOLIO_INITIAL_PROSE_LIMIT&&!el.childElementCount){
    plainParagraphs++;plainCharacters+=text.length;
    if(el.firstChild!==el.lastChild||el.firstChild?.nodeType!==3||text.includes('\r'))ambiguousPrimer=true;
   }
   paragraphs++;characters+=text.length;
  }
  blocks++;
 }
 if(paragraphs<=800||characters<75000||(!asciiOnly&&firstHanIndex<0))return null;
 const densePrimer=plainParagraphs>=80&&plainCharacters>=16000;
 if(densePrimer&&ambiguousPrimer)return null;
 return {blocks,paragraphs,characters,firstHanIndex,hanSample:hanAtBoundary?folioFirstHanSample(body):hanSample,hasAnchorIds:ids.size>0,densePrimer,mixedScript:firstHanIndex>=0&&!hanOnly};
}
function folioSourceFirstPaintStage(prepared,fraction,opts={},deferQuality=false,prefixOnly=false){
 const rich=prepared?.sectionPrefix;
 if(rich&&state.settings.qualityWrap&&!deferQuality&&!prefixOnly&&!$('folioVirtualOptIn').checked&&
    Math.abs(Number(fraction)||0)<=1e-8&&!opts.hash&&!opts.location&&!opts.searchMatch&&!Number.isInteger(opts.noteOriginIndex)&&!state.noteReturn){
  const keep=folioProsePreviewCount(null,rich,$('readerFrame').clientWidth,$('readerFrame').clientHeight);
  const html=prepared.bodyHTML,ends=/<\/(?:p|h[1-6])>/g;let cut=0,count=0,m;
  while((m=ends.exec(html))){if(++count===keep)cut=ends.lastIndex;}
  // Count every complete leaf in the serialized source before cutting.
  // Inline text cannot contain literal closing tags (it is escaped).
  if(count===rich.blocks&&cut>0&&cut<html.length&&rich.blocks>keep*3)
   return {html:makeChapterDocument({...prepared,bodyHTML:html.slice(0,cut)}),preStage:{sectionPrefix:true,info:rich,keep,qualityAtStage:true,tailHTML:html.slice(cut)}};
 }
 const containerStage=folioContainerPreviewStage(prepared,fraction,opts);if(containerStage)return containerStage;
 const info=prepared?.plainProse;
 // A speculative resume needs a prefix, not a fully serialized fallback.
 const complete=()=>prefixOnly?null:makeChapterDocument(prepared);
 const emphasisPrefix=!!(info?.standardEmphasisPrefix&&state.settings.qualityWrap&&!deferQuality&&!$('folioVirtualOptIn').checked);
 if(!info||(info.hasAnchorIds&&state.settings.qualityWrap&&!info.anchorQualitySafe&&!info.anchorHanPrefixSafe&&!emphasisPrefix)||(info.boundedOnly&&!deferQuality&&!emphasisPrefix)||Math.abs(Number(fraction)||0)>1e-8||opts.hash||opts.location||
    opts.searchMatch||Number.isInteger(opts.noteOriginIndex)||state.noteReturn)return complete();
 const keep=folioProsePreviewCount(null,info,$('readerFrame').clientWidth,$('readerFrame').clientHeight,deferQuality);
 // The source-proven chapter-wide Han sample fixes the script policy
 // before layout. Standard quality may stage late-Han plain prose too;
 // extended (styled or rich) trial certificates keep the old restriction.
 if((state.settings.qualityWrap&&info.firstHanIndex>=keep&&info.boundedOnly)||info.blocks<=keep*3)return complete();
 const bodyHTML=prepared.bodyHTML;
 // Validate the exact same text-only paragraph cut as v95.47, directly in
 // the cached sanitized body. Avoid assembling then discarding a 1 MB+ srcdoc
 // just to trim the final body string: only the prefix is serialized into
 // srcdoc, while the deferred tail stays in prepared source text.
 const n=keep-(info.hasHeading?1:0);
 let cut=0;
 for(let i=0;i<n;i++){
  const end=bodyHTML.indexOf('</p>',cut);
  if(end<0)return complete();
  cut=end+4;
 }
 if(cut<=0||cut>=bodyHTML.length)return complete();
 return {html:makeChapterDocument({...prepared,bodyHTML:bodyHTML.slice(0,cut)}),
  preStage:{keep,info,emphasisPrefix,publisherCSS:emphasisPrefix&&(info.standardPaintCSS||info.standardGeometryCSS)?prepared.css:null,qualityAtStage:!!state.settings.qualityWrap,tailHTML:bodyHTML.slice(cut)}};
}

function folioColumnPlan(frameWidth){
 if(!(frameWidth>0))return null;
 const gap=frameWidth<=920?12:Math.min(82,Math.max(32,frameWidth*.05));
 const side=frameWidth<=920?Math.min(64,Math.max(40,frameWidth*.07)):
  Math.min(112,Math.max(76,frameWidth*.055));
 const baseWidth=Math.min(state.settings.pageWidth,Math.max(0,frameWidth-2*side));
 const minWidth=Math.max(440,Math.ceil(state.settings.fontSize*22));
 const expandedMax=Math.min(2400,Math.round(state.settings.pageWidth*1.43));
 const sideGutter=Math.max(70,Math.min(104,frameWidth*.05));
 const expandedWidth=Math.min(expandedMax,Math.max(0,frameWidth-2*sideGutter));
 const three=frameWidth>920&&expandedWidth>=3*minWidth+2*gap;
 const two=frameWidth>920&&baseWidth>=2*minWidth+gap;
 return {columns:three?3:two?2:1,maxWidth:three?expandedMax:state.settings.pageWidth};
}
function folioColumnPlanCSS(plan){
 return `:root{--folio-max:${plan.maxWidth}px}body{--folio-columns:${plan.columns}}`;
}
// One CSS rule in <head>, after the ordinary reader CSS, is present before the
// browser parses <body>. No post-load mutation on the common viewport path.
// It is Folio-owned, so the safe plain-prose fast path still recognizes
// completely unstyled publisher XHTML.
function folioSetColumnPlan(doc,frameWidth){
 const plan=folioColumnPlan(frameWidth);
 if(!plan||!doc?.body||folioIsFixedPage(doc))return plan;
 const style=doc.getElementById('folioInitialTopology');
 if(style){
  if(style.dataset.columns!==String(plan.columns)||style.dataset.maxWidth!==String(plan.maxWidth)){
   style.textContent=folioColumnPlanCSS(plan);
   style.dataset.columns=String(plan.columns);
   style.dataset.maxWidth=String(plan.maxWidth);
  }
 }else{
  // Robust fallback for legacy documents, iframes without our initial rule.
  const rootStyle=doc.documentElement.style,bodyStyle=doc.body.style;
  const maxWidth=plan.maxWidth+'px',columns=String(plan.columns);
  if(rootStyle.getPropertyValue('--folio-max')!==maxWidth)rootStyle.setProperty('--folio-max',maxWidth);
  if(bodyStyle.getPropertyValue('--folio-columns')!==columns)bodyStyle.setProperty('--folio-columns',columns);
 }
 return plan;
}
function makeChapterDocument(prepared){
  // A fixed-layout page is an authored canvas, not prose to be reflowed into
  // columns. Retain publisher element positions and typography; only scale
  // the entire page in paginateChapter(). The iframe CSP remains identical.
  if(prepared.fixedViewport){
   const {width,height}=prepared.fixedViewport;
   const tone=folioEffectiveTheme();
   const paper=tone==='dark'?'#242b29':tone==='sepia'?'#f1e7d4':'#fbfaf7';
   const fixedCSS=`html{width:100%;height:100%;overflow:hidden;background:${paper}}
    html,body{margin:0!important;padding:0!important;max-width:none!important}
    body{position:absolute!important;left:0!important;top:0!important;width:${width}px!important;
    height:${height}px!important;min-width:${width}px!important;min-height:${height}px!important;
    overflow:hidden!important;transform-origin:0 0!important;box-sizing:border-box}
    img,svg,video{max-width:none}
    /* The imported SVG keeps its publisher viewBox, gradients, and absolute
       geometry. Scaling happens to the whole page, not its internal objects. */
    .folio-svg-spine{width:100%!important;height:100%!important;margin:0!important;padding:0!important}
    .folio-svg-spine>svg{display:block!important;width:100%!important;height:100%!important;
     max-width:none!important;max-height:none!important;overflow:hidden}`;
   return `<!doctype html><html lang="${escapeHTML(prepared.lang)}" data-folio-fixed-layout="true" data-folio-fixed-width="${width}" data-folio-fixed-height="${height}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob: data:; style-src blob: 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net; font-src blob: data: https://fonts.gstatic.com https://cdn.jsdelivr.net; media-src blob: data:; connect-src 'none'; script-src 'none'; frame-src 'none'; form-action 'none'"><style>${prepared.css.replace(/<\/style/gi,'<\\/style')}</style><style id="folioFixedStyle">${fixedCSS}</style></head><body>${prepared.bodyHTML}</body></html>`;
  }
  const parts=readerStyleParts();
  // In a hidden first iframe the viewport can be unavailable (0px); normal
  // visible openings know the actual reader width at HTML construction time.
  // Staging rechecks if the viewport changed during async preparation.
  const initialPlan=folioColumnPlan($('readerFrame').clientWidth);
  const initialTopology=initialPlan?`<style id="folioInitialTopology" data-columns="${initialPlan.columns}" data-max-width="${initialPlan.maxWidth}">${folioColumnPlanCSS(initialPlan)}</style>`:'<style id="folioInitialTopology"></style>';
  // Keep compatibility rules separate from dynamic typography styles:
  // updateReaderTheme() replaces #folioReaderStyle on every settings change.
  const compatibilityCSS=`
   .folio-svg-spine{width:100%;min-width:0;max-width:100%;break-inside:avoid-page}
   .folio-svg-spine>svg{display:block;max-width:100%;height:auto;margin-inline:auto}
   /* Wide equations must remain inspectable rather than silently clipping.
      Do not alter the math tree or shrink scientific symbols to unreadable sizes. */
   math[display="block"]{max-inline-size:100%;overflow-x:auto;overflow-y:hidden;scrollbar-width:thin}
   math[display="block"]::-webkit-scrollbar{height:5px}
   /* Code is an independently scrollable, column-sized viewport. Hard line
      breaks and indentation are meaningful in source code: NEVER force a
      long physical line to wrap to the reading column. A bounded block height
      also keeps a large listing on one physical page; its own vertical scroll
      makes the remainder accessible without changing Folio's page rhythm.
      Column masks are safe because both scrollbars and ink are inset inside
      the pre box rather than protruding into adjacent pages. */
   body pre{box-sizing:border-box!important;display:block!important;
    inline-size:auto!important;min-inline-size:0!important;
    max-inline-size:100%!important;
    max-block-size:calc(100vh - var(--folio-top) - var(--folio-bottom) - 1.5em)!important;
    white-space:pre!important;overflow-wrap:normal!important;
    word-break:normal!important;hyphens:none!important;
    overflow-x:auto!important;overflow-y:auto!important;
    overscroll-behavior:contain!important;
    scrollbar-width:thin;scrollbar-gutter:stable;
    touch-action:pan-x pan-y!important;
    text-indent:0!important;break-inside:avoid-column!important;
    -webkit-box-decoration-break:clone;box-decoration-break:clone;}
   body pre :is(code,kbd,samp,span,em,strong,b,i){white-space:inherit!important;
    overflow-wrap:normal!important;word-break:normal!important;hyphens:none!important;}
   /* The global monospace rule applies to both pre and code. Without this,
      a nested <pre><code> is shrunk to .88em twice. */
   body pre :is(code,kbd,samp){font-size:inherit!important;}
   /* A quotation can start/end across a CSS column. Repeat its border and
      padding at each fragment instead of slicing off its decorated edge. */
   body blockquote{-webkit-box-decoration-break:clone;box-decoration-break:clone;}
   table :is(th,td){vertical-align:top}
   table :is(thead,tfoot){break-inside:avoid}
   table tr{break-inside:avoid}
  `;

 return `<!doctype html><html lang="${escapeHTML(prepared.lang)}"${prepared.noPublisherFontDeclarations?' data-folio-no-publisher-fonts="1"':''}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob: data:; style-src blob: 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net; font-src blob: data: https://fonts.gstatic.com https://cdn.jsdelivr.net; media-src blob: data:; connect-src 'none'; script-src 'none'; frame-src 'none'; form-action 'none'"><style>${prepared.css.replace(/<\/style/gi,'<\\/style')}</style><style id="folioFontStyle">${compactReaderFontRules(parts.fonts)}</style><style id="folioReaderStyle">${parts.layout}</style><style id="folioCompatibilityStyle">${compatibilityCSS}</style>${initialTopology}</head><body>${prepared.bodyHTML}</body></html>`;
}

function fontStack(name,kind){const base=kind==='en'?'Georgia, "Times New Roman", serif':'"Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", "SimSun", "Microsoft YaHei", serif';const clean=String(name||'').replace(/["\\;]/g,'');return `"${clean}", ${base}`}
// Only wrap Latin runs: Chinese characters retain the selected Chinese typeface.
// Works in mixed-language paragraphs and respects EPUB links, emphasis and headings.
// Fullwidth Latin letters/numbers are normalized so they do not retain CJK fullwidth forms.
// Preserve font families explicitly chosen by the EPUB (e.g. sans-serif
// chapter headings and the Phaedrus voice in Zen and the Art). Folio's
// language-specific choices are only defaults for otherwise unstyled text.
function publisherBodyFont(doc){
 let value='';
 const matchesBody=selector=>{
  try{return doc.body.matches(selector)}catch{return false}
 };
 const visit=rules=>{
  for(const rule of rules){
   if(rule.type===1&&rule.style?.fontFamily){
    // EPUB styles may include comma-separated selectors, including headings.
    // Only accept rules that actually target the body.
    if((rule.selectorText||'').split(',').some(s=>matchesBody(s.trim())))
     value=rule.style.fontFamily;
   }else if(rule.cssRules){try{visit(rule.cssRules)}catch{}}
  }
 };
 for(const style of doc.querySelectorAll('style:not(#folioFontStyle):not(#folioReaderStyle)')){
  try{if(style.sheet)visit(style.sheet.cssRules)}catch{}
 }
 return doc.body.style.fontFamily||value;
}
function sansFamilyIsExplicit(family){
 return /(?:sans-serif|(?:noto|source han|lxgw)[ -]?sans|pingfang|heiti|yahei|jhenghei|simhei|dengxian|arial|helvetica|inter|segoe|roboto|黑体|雅黑|苹方|思源黑)/i.test(family||'');
}
function removePublisherFontFamilies(doc){
 const clearRules=rules=>{
  for(const rule of rules){
   if(rule.type===CSSRule.STYLE_RULE){
    rule.style?.removeProperty('font-family');
   }else if(rule.cssRules){
    try{clearRules(rule.cssRules)}catch{}
   }
  }
 };
 for(const sheet of doc.styleSheets){
  const owner=sheet.ownerNode;
  if(owner?.id==='folioFontStyle'||owner?.id==='folioReaderStyle'||owner?.id==='folioRemoteFonts')continue;
  try{clearRules(sheet.cssRules)}catch{}
 }
 for(const el of doc.querySelectorAll('[style]')){
  if(el.style.fontFamily)el.style.removeProperty('font-family');
 }
}
// A chapter's source text does not change while its staged document is being
// prepared. Check its text nodes once rather than flattening the entire DOM
// every time a font-preparation/status path needs a Chinese sample. A WeakMap
// attached to the body (not the book or spine path) cannot leak across
// reconstructed iframes and is collected with their documents.
const folioChapterHanSamples=new WeakMap();
// Keep the existing BMP repertoire and include supplementary unified Han.
// A sample is limited to 12 code points, not 12 UTF-16 code units.
function folioHanSampleMatch(text){return /[㐀-鿿\p{Unified_Ideograph}]{1,12}/u.exec(text);}
function folioHanSampleCount(text){return Array.from(text).length;}
function folioFirstHanSample(body){
 if(!body)return '';
 // Ignore ruby annotations (e.g. Chinese Word Wise glosses over English prose)
 // so English chapters are not misclassified as Chinese prose and do not get
 // hundreds of redundant <span class="folio-latin"> wrappers or CJK font stalls.
 const walker=body.ownerDocument.createTreeWalker(body,NodeFilter.SHOW_TEXT,{
  acceptNode(n){return n.parentElement?.closest('rt,rp,script,style')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT;}
 });
 let sample='',node;
 while((node=walker.nextNode())){
  const text=node.nodeValue||'';
  const match=folioHanSampleMatch(text);
  if(!match)continue;
  sample=match[0];let count=folioHanSampleCount(sample);
  // Match a contiguous run across inline text nodes; empty nodes do not
  // break the run. Never split a supplementary ideograph when trimming.
  if(count<12&&match.index+sample.length===text.length){
   let next;
   while(count<12&&(next=walker.nextNode())){
    const following=next.nodeValue||'';
    if(!following)continue;
    const initial=/^[㐀-鿿\p{Unified_Ideograph}]{1,12}/u.exec(following);
    if(!initial)break;
    const chars=Array.from(initial[0]).slice(0,12-count);
    sample+=chars.join('');count+=chars.length;
    if(initial[0].length<following.length)break;
   }
  }
  break;
 }
 return sample;
}
function folioChineseTextSample(doc){
 const body=doc?.body;
 if(!body)return '';
 if(folioChapterHanSamples.has(body))return folioChapterHanSamples.get(body);
 const sample=folioFirstHanSample(body);
 folioChapterHanSamples.set(body,sample);
 return sample;
}
// The established mixed-script typography policy uses half-width Latin/digits.
// Share the conversion with the portable source codec so it sees exactly the
// same text as the reader, without changing the original UTF-16 offsets.
function folioHalfWidthLatin(text){return text.replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g,x=>String.fromCharCode(x.charCodeAt(0)-65248));}
function applyScriptFonts(doc,scope=doc.body,certifiedNoLatinWrap=false){
 const force=!!state.settings.forceBookFonts;
 if(force){
  // The staged tail is intentionally detached and source-verified to contain
  // no author styling. Repeating a full-tree publisher font wipe here would
  // traverse the already prepared first spread for no purpose.
  if(scope===doc.body)removePublisherFontFamilies(doc);
  doc.documentElement.classList.add('folio-force-fonts');
 }
 const authorBody=force?'':publisherBodyFont(doc);
 const authorBodySans=sansFamilyIsExplicit(authorBody);
 if(authorBodySans){
  // An explicit book-wide sans-serif choice takes priority over the default
  // serif selections. Keep the exact publisher stack, including embedded fonts.
  doc.body.style.setProperty('font-family',authorBody,'important');
  doc.documentElement.classList.add('folio-book-body-sans');
 }
 if(!folioChineseTextSample(doc)){
  doc.documentElement.classList.add('folio-english-chapter');
  return;
 }
 doc.documentElement.classList.remove('folio-english-chapter');
 // With a book-wide sans setting we leave its typography intact. For normal
 // mixed-script prose, Latin uses the selected English family, unless the
 // EPUB explicitly styles the containing text (headings, voices, captions...).
 if(authorBodySans)return;
 // A frozen, independently decoded and certified container source cannot
 // contain a Latin-wrap target. Only its detached window templates qualify;
 // the initial font-load probe, ordinary chapters and mixed text do not.
 if(certifiedNoLatinWrap&&scope.nodeType===11)return;
 // The prepared publisher CSS and HTML contain no font-family/font shorthand:
 // inheriting the book's base family is guaranteed. Skip a forced computed-
 // style read for every text-bearing parent in this common mixed-script case.
 // Chapters with any author font declaration retain the original per-parent
 // verification, including nested selectors and inline voice styling.
 const canHavePublisherOverrides=!force&&doc.documentElement.dataset.folioNoPublisherFonts!=='1';
 const baseFamily=canHavePublisherOverrides?doc.defaultView.getComputedStyle(doc.body).fontFamily:'';
 const hasPublisherFont=parent=>doc.defaultView.getComputedStyle(parent).fontFamily!==baseFamily;
 const re=/[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]+(?:[ \t\u00A0.,:;!?'’‘“”()\[\]{}\/+_&=\-–—]*[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]+)*/g;
 const textNodes=[],eligibleParents=new WeakMap();
 const detachedFast=scope.nodeType===11&&!canHavePublisherOverrides;
 const walk=doc.createTreeWalker(scope,NodeFilter.SHOW_TEXT);
 for(let node;node=walk.nextNode();){
  const firstLatin=(node.nodeValue||'').search(/[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/);
  if(firstLatin<0)continue;
  const parent=node.parentElement;
  if(!parent)continue;
  let eligible=eligibleParents.get(parent);
  if(eligible===undefined){
   const directDetached=detachedFast&&parent.parentNode===scope&&parent.localName==='p'&&!parent.classList.contains('folio-latin');
   eligible=directDetached||(!parent.closest('script,style,textarea,pre,code,kbd,samp,svg,math,rt,rp,.folio-latin')&&
    !(canHavePublisherOverrides&&hasPublisherFont(parent)));
   eligibleParents.set(parent,eligible);
  }
  if(!eligible)continue;
  // The full run pattern starts with exactly the same character class.
  // Retain its first possible offset to avoid rescanning long Han prefixes.
  textNodes.push(node,firstLatin);
 }
 // Record only Folio's own deterministic full-width Latin conversion. A
 // same-length publisher/user edit cannot acquire a fresh source witness.
 const coord=folioCoordinateTreeBindings.get(doc),normalized=new Map();
 for(let i=0;i<textNodes.length;i+=2){
  const node=textNodes[i],text=node.nodeValue;
  re.lastIndex=textNodes[i+1];let m=re.exec(text);if(!m)continue;
  if(coord&&!coord.invalid&&/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/.test(text)){
   let leaf=node.parentElement;
   while(leaf&&leaf!==coord.body&&!coord.ordinals.has(leaf))leaf=leaf.parentElement;
   const i=coord.ordinals.get(leaf);
   if(i!==undefined&&!normalized.has(i)){
    const expected=coord.normalizedHashes.get(i)??coord.info.hashes[i];
    normalized.set(i,folioSourceTextHash(leaf.textContent)===expected?leaf:null);
   }
  }
  // A single run covering the entire node requires no intermediate fragment.
  if(m.index===0&&m[0].length===text.length){
   const span=doc.createElement('span');span.className='folio-latin';
   span.textContent=folioHalfWidthLatin(m[0]);node.replaceWith(span);continue;
  }
  const fragment=doc.createDocumentFragment();let pos=0;
  do{
   if(m.index>pos)fragment.append(doc.createTextNode(text.slice(pos,m.index)));
   const span=doc.createElement('span');span.className='folio-latin';
   span.textContent=folioHalfWidthLatin(m[0]);
   fragment.append(span);pos=m.index+m[0].length;
  }while((m=re.exec(text)));
  if(pos<text.length)fragment.append(doc.createTextNode(text.slice(pos)));
  node.replaceWith(fragment);
 }
 for(const [i,leaf] of normalized)if(leaf)coord.normalizedHashes.set(i,folioSourceTextHash(leaf.textContent));
}

