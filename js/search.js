'use strict';
// EPUB search runs in a Web Worker. The existing embedded JSZip implementation is
// reused, so neither a WASM download nor an external index is required.
const folioSearch={worker:null,workerURL:null,ready:false,bookId:null,run:0,debounce:0,
  results:[],found:0,done:false,running:false,scanned:0,skipped:0,limit:260,term:'',scope:-1,paintTimer:0,activeIndex:-1};
function resetFolioSearch(){
 clearTimeout(folioSearch.debounce);clearTimeout(folioSearch.paintTimer);
 if(folioSearch.worker)folioSearch.worker.terminate();
 if(folioSearch.workerURL)URL.revokeObjectURL(folioSearch.workerURL);
 clearFolioSearchHighlight();
 Object.assign(folioSearch,{worker:null,workerURL:null,ready:false,bookId:null,run:0,debounce:0,
  results:[],found:0,done:false,running:false,scanned:0,skipped:0,term:'',scope:-1,paintTimer:0,activeIndex:-1});
 const input=$('folioSearchInput');if(input)input.value='';
 $('folioSearchChapter').checked=false;$('folioSearchClear').hidden=true;$('folioSearchRetry').hidden=true;$('folioSearchResults').removeAttribute('aria-busy');
 const results=$('folioSearchResults');if(results)results.innerHTML='';
 const status=$('folioSearchStatus');if(status)status.textContent='';
}
function pauseFolioSearch(){
 clearTimeout(folioSearch.debounce);folioSearch.debounce=0;
 if(folioSearch.done&&folioSearch.paintTimer)paintFolioSearchResults();
 clearTimeout(folioSearch.paintTimer);folioSearch.paintTimer=0;
 if(!folioSearch.done){folioSearch.run++;folioSearch.worker?.postMessage({type:'cancel'});}
 folioSearch.running=false;
 $('folioSearchResults').removeAttribute('aria-busy');
}
function folioSearchQuery(){return {term:$('folioSearchInput').value.trim().slice(0,160),scope:$('folioSearchChapter').checked?state.chapter:-1};}
function folioSearchQueryCurrent(){const q=folioSearchQuery();return q.term===folioSearch.term&&q.scope===folioSearch.scope;}
function folioInvalidateSearchQuery(q){
 pauseFolioSearch();folioSearch.run++;folioSearch.worker?.postMessage({type:'cancel'});
 Object.assign(folioSearch,q,{activeIndex:-1,results:[],found:0,scanned:0,skipped:0,done:false,running:false});
 clearFolioSearchHighlight();const list=$('folioSearchResults');list.replaceChildren();delete list.dataset.count;delete list.dataset.run;
 $('folioSearchStatus').textContent=q.term?'Preparing search…':'';
 $('folioSearchClear').hidden=!$('folioSearchInput').value;$('folioSearchRetry').hidden=true;
 if(q.term)list.setAttribute('aria-busy','true');
}

function onOpenFolioSearch(){
 if(!state.book)return;
 // Drawer focus is owned by showDrawer's guarded animation frame.
 folioRevealScrollItem($('folioSearchResults'),$('folioSearchResults').querySelector('[aria-current="true"]'));
 // Retain completed results when reopening the panel. The worker is cancelled
 // on drawer close, so restart only interrupted or changed searches.
 const term=$('folioSearchInput').value.trim().slice(0,160);
 const scope=$('folioSearchChapter').checked?state.chapter:-1;
 if(term&&(!folioSearch.done||folioSearch.term!==term||folioSearch.scope!==scope))scheduleFolioSearch(0);
}
function openFolioSearch(){if(!state.book)return;showDrawer('search')}
function scheduleFolioSearch(delay=200){
 const q=folioSearchQuery();$('folioSearchClear').hidden=!$('folioSearchInput').value;
 clearTimeout(folioSearch.debounce);folioSearch.debounce=0;
 if(!folioSearchQueryCurrent())folioInvalidateSearchQuery(q);
 if(!q.term||folioSearch.done||folioSearch.running||state.drawer!=='search')return;
 folioSearch.debounce=setTimeout(beginFolioSearch,delay);
}
function ensureFolioSearchWorker(){
 if(folioSearch.worker&&folioSearch.bookId===state.book?.id)return true;
 if(!state.book)return false;
 if(folioSearch.worker)folioSearch.worker.terminate();
 if(folioSearch.workerURL)URL.revokeObjectURL(folioSearch.workerURL);
 try{
  const library=folioZipSourceText;
  const code=folioSearch.workerCode;
  if(!library||!code){
   Promise.all([
    folioEnsureZipSource(),
    code?Promise.resolve(code):fetch('./js/search-worker.js').then(r=>{if(!r.ok)throw Error('Worker unavailable');return r.text()}).then(t=>(folioSearch.workerCode=t))
   ]).then(()=>beginFolioSearch()).catch(()=>folioSearchWorkerFailed('Search archive engine unavailable.'));
   return false;
  }
  folioSearch.workerURL=URL.createObjectURL(new Blob([library,'\n',code],{type:'text/javascript'}));
  folioSearch.worker=new Worker(folioSearch.workerURL);
  folioSearch.ready=false;
  folioSearch.bookId=state.book.id;
  const worker=folioSearch.worker;
  worker.onmessage=event=>{if(worker===folioSearch.worker)handleFolioSearchMessage(event)};
  worker.onerror=event=>{if(worker!==folioSearch.worker)return;console.warn('EPUB search worker error:',event.message);folioSearchWorkerFailed('Search is unavailable in this browser.')};
  folioSearch.worker.postMessage({type:'init',epub:state.book.epub,paths:state.spine.map(x=>x.path)});
  return true;
 }catch(error){console.warn('Could not start search worker',error);folioSearchWorkerFailed('Search requires Web Worker support.');return false}
}
function folioSearchWorkerFailed(message){
 folioSearch.worker?.terminate();if(folioSearch.workerURL)URL.revokeObjectURL(folioSearch.workerURL);
 Object.assign(folioSearch,{worker:null,workerURL:null,ready:false,bookId:null,done:false,running:false});
 clearTimeout(folioSearch.paintTimer);folioSearch.paintTimer=0;$('folioSearchResults').removeAttribute('aria-busy');$('folioSearchStatus').textContent=message;$('folioSearchRetry').hidden=!folioSearch.term;
}
function beginFolioSearch(){
 folioSearch.debounce=0;
 if(!state.book||state.drawer!=='search'||folioSearch.running)return;
 const term=$('folioSearchInput').value.trim().slice(0,160);
 const scope=$('folioSearchChapter').checked?state.chapter:-1;
 folioSearch.term=term;folioSearch.scope=scope;folioSearch.activeIndex=-1;folioSearch.results=[];folioSearch.found=0;
 folioSearch.scanned=0;folioSearch.skipped=0;folioSearch.done=false;folioSearch.run++;$('folioSearchRetry').hidden=true;
 clearFolioSearchHighlight();
 if(!term){
  folioSearch.worker?.postMessage({type:'cancel'});
  $('folioSearchStatus').textContent='';$('folioSearchResults').innerHTML='';return;
 }
 if(!ensureFolioSearchWorker()){$('folioSearchResults').removeAttribute('aria-busy');return;}
 folioSearch.running=true;
 $('folioSearchResults').innerHTML='';$('folioSearchResults').setAttribute('aria-busy','true');
 $('folioSearchStatus').textContent='Preparing search…';
 if(folioSearch.ready)folioSearch.worker.postMessage({type:'search',seq:folioSearch.run,term,scope,limit:folioSearch.limit});
}
function handleFolioSearchMessage(event){
 const data=event.data;
 if(data.type==='ready'){
  folioSearch.ready=true;
  if(state.drawer==='search'&&folioSearch.running&&!folioSearch.debounce&&folioSearch.term&&folioSearchQueryCurrent()&&state.book?.id===folioSearch.bookId)
   folioSearch.worker?.postMessage({type:'search',seq:folioSearch.run,term:folioSearch.term,scope:folioSearch.scope,limit:folioSearch.limit});
  return;
 }
 if(data.type==='failure'){
  if(data.phase==='init'||data.seq===folioSearch.run)folioSearchWorkerFailed('Could not search this EPUB. Try searching again.');
  return;
 }
 if(data.seq!==folioSearch.run||!state.book||state.book.id!==folioSearch.bookId||state.drawer!=='search'||!folioSearchQueryCurrent())return;
 if(data.type==='batch'||data.type==='done'){
  if(data.matches?.length)folioSearch.results.push(...data.matches);
  folioSearch.scanned=data.scanned;folioSearch.skipped=data.skipped||0;
  folioSearch.found=data.found;
  folioSearch.done=data.type==='done';if(folioSearch.done){folioSearch.running=false;$('folioSearchResults').removeAttribute('aria-busy');}
  clearTimeout(folioSearch.paintTimer);
  folioSearch.paintTimer=setTimeout(()=>{folioSearch.paintTimer=0;paintFolioSearchResults()},data.type==='done'?0:70);
 }
}
function folioSearchSnippet(snippet,term,matchStart,matchEnd){
 // The worker has the actual occurrence, not merely the first equal text in
 // the snippet. Keep its raw UTF-16 boundaries when available.
 if(Number.isInteger(matchStart)&&Number.isInteger(matchEnd)&&matchStart>=0&&matchEnd>matchStart&&matchEnd<=snippet.length)
  return escapeHTML(snippet.slice(0,matchStart))+'<mark>'+escapeHTML(snippet.slice(matchStart,matchEnd))+'</mark>'+escapeHTML(snippet.slice(matchEnd));
 const low=snippet.normalize('NFKC').toLocaleLowerCase();
 const needle=term.normalize('NFKC').toLocaleLowerCase();
 const at=low.indexOf(needle);
 if(at<0||!needle)return escapeHTML(snippet);
 // Map normalized offsets to original UTF-16 positions so typographic
 // ligatures and full-width characters are highlighted rather than missed.
 const rawIndex=offset=>{
  if(low.length===snippet.length)return offset;
  let lo=0,hi=snippet.length;
  while(lo<hi){const mid=(lo+hi+1)>>1;
   if(snippet.slice(0,mid).normalize('NFKC').toLocaleLowerCase().length<=offset)lo=mid;
   else hi=mid-1;
  }
  return lo;
 };
 const start=rawIndex(at),boundary=at+needle.length;
 let end=Math.max(start+1,rawIndex(boundary));
 if(snippet.slice(0,end).normalize('NFKC').toLocaleLowerCase().length<boundary)end++;
 // Never split a surrogate pair at a highlight boundary.
 if(end<snippet.length&&/[\uDC00-\uDFFF]/.test(snippet[end]))end++;

 return escapeHTML(snippet.slice(0,start))+'<mark>'+escapeHTML(snippet.slice(start,end))+'</mark>'+escapeHTML(snippet.slice(end));
}
function paintFolioSearchResults(){
 const list=$('folioSearchResults'),count=folioSearch.results.length;
 const scoped=folioSearch.scope>=0,skipped=folioSearch.skipped;
 const status=folioSearch.done
  ?count?`${count} result${count===1?'':'s'}${folioSearch.found>=folioSearch.limit?' · limit reached; narrow your search':''}`:skipped?'No matches in readable text':'No matches found'
  :`Searching · ${folioSearch.scanned}/${scoped?1:state.spine.length} chapters · ${count} found`;
 $('folioSearchStatus').textContent=status+(skipped?` · ${skipped} chapter${skipped===1?'':'s'} unavailable`:'');
 $('folioSearchRetry').hidden=!(folioSearch.done&&skipped);
 if(!count){list.innerHTML=folioSearch.done?`<div class="search-empty">${skipped?'Search incomplete. Some chapter text could not be read.':'No matches in '+(scoped?'this chapter':'this book')+'.'}</div>`:'<div class="search-empty">Searching chapters…</div>';list.dataset.count='0';list.dataset.run=folioSearch.run;return}
 const row=(r,i)=>`<button type="button" class="search-hit" data-search-result="${i}" ${folioSearch.activeIndex===i?'aria-current="true"':''} aria-label="Result ${i+1}, ${escapeHTML(chapterTitle(r.chapter))}: ${escapeHTML(r.snippet)}"><div class="search-hit-meta"><div class="search-hit-title">${escapeHTML(chapterTitle(r.chapter))}</div><span class="search-hit-number" aria-hidden="true">${i+1}</span></div><div class="search-hit-context">${folioSearchSnippet(r.snippet,folioSearch.term,r.matchStart,r.matchEnd)}</div></button>`;
 const previous=Number(list.dataset.count)||0;
 // Incrementally append batches. Replacing every result after each message
 // would discard keyboard focus and could jolt the scroll position.
 if(list.dataset.run===String(folioSearch.run)&&previous>0&&previous<=count){
  if(previous<count)list.insertAdjacentHTML('beforeend',folioSearch.results.slice(previous).map((r,i)=>row(r,i+previous)).join(''));
 }else list.innerHTML=folioSearch.results.map(row).join('');
 list.dataset.count=String(count);list.dataset.run=String(folioSearch.run);
}
async function goToFolioSearchResult(index){
 const r=folioSearch.results[index];if(!r||!state.book||!folioSearchQueryCurrent())return;
 folioSearch.activeIndex=index;
 const target={term:folioSearch.term,ratio:r.ratio,ordinal:r.ordinal,
  before:r.before,after:r.after};
 const previous=$('folioSearchResults').querySelector('[aria-current="true"]');
 previous?.removeAttribute('aria-current');
 $('folioSearchResults').querySelector(`[data-search-result="${index}"]`)?.setAttribute('aria-current','true');
 closeDrawer();
 folioRecordReadingJump();
 if(r.chapter===state.chapter&&!folioChapterRequestPending()){focusFolioSearchMatch(target);return}
 await renderChapter(r.chapter,0,{searchMatch:target});
}
// Folio v69: the worker's approximate chapter fraction is not a unique match
// identifier. Rebuild a bounded, canonical view of the *rendered* text only
// when a search hit is selected. Preserve node/offset mapping across inline
// tags, treat block boundaries as whitespace, and rank repeated matches using
// their source occurrence number and surrounding-text witness. This does not
// run on normal page turns or while typing in the search box.
const FOLIO_SEARCH_BLOCKS=new Set('p div h1 h2 h3 h4 h5 h6 li br hr section article aside ul ol blockquote table tr td th dt dd figcaption figure'.split(' '));
const FOLIO_SEARCH_SKIP=new Set('script style svg math head template noscript'.split(' '));
// Cache only moderately sized chapters, and let the document's lifetime own
// its index. Real text mutations invalidate it; CSS changes and image-source
// updates do not require another traversal of the same text nodes.
const folioSearchDocumentCache=new WeakMap();
const FOLIO_SEARCH_CACHE_RUN_LIMIT=100000;
function folioDropSearchDocumentIndex(doc,entry){
 if(folioSearchDocumentCache.get(doc)!==entry)return;
 entry.observer.disconnect();folioSearchDocumentCache.delete(doc);
 folioSearchPaintCache.delete(doc);
}
function folioCurrentSearchDocumentIndex(doc){
 const entry=folioSearchDocumentCache.get(doc);
 if(!entry)return null;
 // A mutation can precede its asynchronous observer callback in the same task.
 if(entry.body!==doc.body||entry.observer.takeRecords().length){folioDropSearchDocumentIndex(doc,entry);return null;}
 return entry;
}
function folioCanonicalSearchText(doc){
 const prior=folioCurrentSearchDocumentIndex(doc);
 if(prior)return prior.result;
 const chunks=[],runs=[];let length=0,lastSpace=true;
 const space=()=>{if(!lastSpace){chunks.push(' ');length++;lastSpace=true}};
 const tokenize=(node)=>{
  const normalized=node.nodeValue.normalize('NFKC').toLocaleLowerCase();
  // Match text spans only. Gaps between matches are exactly the whitespace
  // runs previously returned as separate match objects.
  const pattern=/[^\s\u00a0\u200b\ufeff]+/gu;
  let cursor=0;
  for(let part;(part=pattern.exec(normalized));){
   if(part.index>cursor)space();
   const start=length,end=start+part[0].length;
   chunks.push(part[0]);runs.push({start,end,node,offset:part.index});
   length=end;lastSpace=false;cursor=pattern.lastIndex;
  }
  if(cursor<normalized.length)space();
 };
 // Traverse in source order using DOM links. No pending record per sibling
 // (or per ancestor) is needed, including for very wide or deep chapters.
 const root=doc.body;
 let node=root;
 while(node){
  if(node.nodeType===Node.TEXT_NODE){if(node.nodeValue)tokenize(node);}
  else if(node.nodeType===Node.ELEMENT_NODE){
   const tag=node.localName?.toLowerCase();
   if(!FOLIO_SEARCH_SKIP.has(tag)){
    const block=FOLIO_SEARCH_BLOCKS.has(tag);
    if(block)space();
    if(node.firstChild){node=node.firstChild;continue;}
    if(block)space();
   }
  }
  // Exit completed ancestors, preserving their block separator semantics.
  while(node!==root&&!node.nextSibling){
   node=node.parentNode;
   if(node?.nodeType===Node.ELEMENT_NODE&&FOLIO_SEARCH_BLOCKS.has(node.localName?.toLowerCase()))space();
  }
  if(node===root)break;
  node=node.nextSibling;
 }
 const result={text:chunks.join('').trimEnd(),runs};
 if(result.text.length<=1_000_000&&runs.length<=FOLIO_SEARCH_CACHE_RUN_LIMIT){
  const entry={result,body:doc.body,observer:null,revision:{}};
  entry.observer=new MutationObserver(()=>folioDropSearchDocumentIndex(doc,entry));
  entry.observer.observe(doc.body,{subtree:true,childList:true,characterData:true});
  folioSearchDocumentCache.set(doc,entry);
 }
 return result;
}
function folioSearchHitPositions(doc,text,needle){
 const entry=folioCurrentSearchDocumentIndex(doc);
 const reusable=entry?.result.text===text;
 if(reusable&&entry.matchCache?.needle===needle)return entry.matchCache.positions;
 const positions=[];
 for(let at=text.indexOf(needle);at>=0;at=text.indexOf(needle,at+Math.max(1,needle.length))){
  positions.push(at);
  if(positions.length>=10000)break;
 }
 if(reusable)entry.matchCache={needle,positions};
 return positions;
}
function folioSearchNodeOffset(node,foldedOffset,ceil=false,offsetCache=null){
 const raw=node.nodeValue;
 // A highlight batch can map hundreds of endpoints in the same text node.
 // Cache only within this synchronous batch; no persistent text or DOM map.
 let entry=offsetCache?.get(node);
 if(!entry){
  const normalized=raw.normalize('NFKC');
  const direct=normalized===raw&&raw.length===normalized.toLocaleLowerCase().length;
  entry={direct,prefixLengths:null};
  offsetCache?.set(node,entry);
 }
 if(entry.direct){
  let at=Math.min(raw.length,foldedOffset);if(at>0&&at<raw.length&&/[\uDC00-\uDFFF]/.test(raw[at]))at+=ceil?1:-1;return at;
 }
 // Reuse only exact prefix-length probes, not a guessed character map.
 // Preserve the previous binary search even for contextual normalization.
 // A bounded memo avoids retaining a per-character array for large nodes.
 const prefixLengths=offsetCache?(entry.prefixLengths??=new Map()):null;
 const prefixLength=at=>{
  const cached=prefixLengths?.get(at);
  if(cached!==undefined)return cached;
  const length=raw.slice(0,at).normalize('NFKC').toLocaleLowerCase().length;
  if(prefixLengths&&prefixLengths.size<1024)prefixLengths.set(at,length);
  return length;
 };
 let lo=0,hi=raw.length;
 while(lo<hi){
  const mid=(lo+hi+1)>>1;
  if(prefixLength(mid)<=foldedOffset)lo=mid;
  else hi=mid-1;
 }
 if(ceil&&prefixLength(lo)<foldedOffset)lo++;
 if(lo>0&&lo<raw.length&&/[\uDC00-\uDFFF]/.test(raw[lo]))lo+=ceil?1:-1;
 return lo;
}
function folioSearchWitnessScore(actual,expected,reverse){
 if(!expected)return 0;
 let count=0;
 const a=String(actual),b=String(expected);
 while(count<a.length&&count<b.length&&count<48&&
  (reverse?a[a.length-1-count]===b[b.length-1-count]:a[count]===b[count]))count++;
 return count;
}
function folioRangeFromSearchPosition(doc,runs,at,length,offsetCache=null){
 const locate=(index,exclusive=false)=>{
  let lo=0,hi=runs.length-1;
  while(lo<hi){const mid=(lo+hi)>>1;if(runs[mid].end<=index)lo=mid+1;else hi=mid}
  const r=runs[lo];
  const offset=r.offset+Math.max(0,Math.min(r.end,index+(exclusive?1:0))-r.start);
  return {node:r.node,offset:folioSearchNodeOffset(r.node,offset,exclusive,offsetCache)};
 };
 if(!runs.length)return null;
 const first=locate(at),last=locate(at+length-1,true);
 const range=doc.createRange();
 try{
  range.setStart(first.node,Math.min(first.offset,first.node.length));
  range.setEnd(last.node,Math.min(last.node.length,Math.max(last.offset,first.node===last.node?first.offset+1:0)));
  return range;
 }catch{return null}
}
function folioFindRenderedSearchRange(doc,target){
 if(!doc?.body||!target?.term)return null;
 const needle=target.term.normalize('NFKC').toLocaleLowerCase().replace(/[\s\u00a0\u200b\ufeff]+/gu,' ').trim();
 if(!needle)return null;
 const {text,runs}=folioCanonicalSearchText(doc);
 if(!text.length||!runs.length)return null;
 const hits=folioSearchHitPositions(doc,text,needle);
 if(!hits.length)return null;
 const ratio=Math.min(1,Math.max(0,Number(target.ratio)||0));
 const ordinal=Number.isInteger(target.ordinal)?target.ordinal:null;
 let bestIndex=0,bestScore=-Infinity;
 const penalty=i=>ordinal===null?0:Math.abs(i-ordinal)*5;
 const distance=at=>Math.abs(at/Math.max(1,text.length)-ratio)*12;
 const score=(at,ordinalPenalty,ratioPenalty)=>{
  const before=folioSearchWitnessScore(text.slice(Math.max(0,at-48),at),target.before,true);
  const after=folioSearchWitnessScore(text.slice(at+needle.length,at+needle.length+48),target.after,false);
  return before*3+after*3-ordinalPenalty-ratioPenalty;
 };
 // A known source ordinal provides a strong initial candidate. Each witness
 // contributes at most 48*3 points, so a candidate whose upper bound cannot
 // win needs no text slicing or witness scan. Preserve earliest-hit ties.
 if(ordinal!==null){
  bestIndex=Math.max(0,Math.min(hits.length-1,ordinal));
  bestScore=score(hits[bestIndex],penalty(bestIndex),distance(hits[bestIndex]));
 }
 for(let i=0;i<hits.length;i++){
  const at=hits[i],ordinalPenalty=penalty(i),ratioPenalty=distance(at);
  const upper=288-ordinalPenalty-ratioPenalty;
  if(upper<bestScore||upper===bestScore&&i>=bestIndex)continue;
  const candidate=score(at,ordinalPenalty,ratioPenalty);
  if(candidate>bestScore||candidate===bestScore&&i<bestIndex){bestScore=candidate;bestIndex=i;}
 }
 const best=hits[bestIndex];
 const range=folioRangeFromSearchPosition(doc,runs,best,needle.length);
 return range?{range,ordinal:bestIndex,count:hits.length,needle,hits,runs}:null;
}
// Paint-only CSS highlights do not wrap publisher text, affect column geometry,
// or scan text while the user turns pages. Limit the number of DOM Ranges in
// pathological very-common-term searches. Always include the selected match.
const folioSearchPaintCache=new WeakMap();
function folioPaintRenderedSearchHighlights(doc,hit){
 const win=doc.defaultView;
 if(!win?.CSS?.highlights||!win.Highlight)return;
 const term=hit.needle,from=Math.max(0,hit.ordinal-80),to=Math.min(hit.hits.length,from+161);
 const cached=folioSearchPaintCache.get(doc);
 const textEntry=folioCurrentSearchDocumentIndex(doc);
 const revision=textEntry?.result.runs===hit.runs?textEntry.revision:null;
 if(revision&&cached?.term===term&&cached?.ordinal===hit.ordinal&&cached?.revision===revision)return;
 const ranges=[],offsetCache=new WeakMap();
 for(let i=from;i<to;i++){
  if(i===hit.ordinal)continue;
  const range=folioRangeFromSearchPosition(doc,hit.runs,hit.hits[i],term.length,offsetCache);
  if(range)ranges.push(range);
 }
 const others=new win.Highlight(...ranges);others.priority=0;
 const selected=new win.Highlight(hit.range);selected.priority=1;
 win.CSS.highlights.set('folio-search-matches',others);
 win.CSS.highlights.set('folio-search-hit',selected);
 if(revision)folioSearchPaintCache.set(doc,{term,ordinal:hit.ordinal,revision});
 else folioSearchPaintCache.delete(doc);
}
function clearFolioSearchHighlight(){
 try{
  const win=$('readerFrame').contentDocument?.defaultView;
  win?.CSS?.highlights?.delete('folio-search-hit');
  win?.CSS?.highlights?.delete('folio-search-matches');
  const doc=$('readerFrame').contentDocument;if(doc)folioSearchPaintCache.delete(doc);
 }catch{}
}
// Search placement is a one-shot navigation. Only retry missing geometry,
// never a successful jump; keep the exact matched character as reflow anchor.
function folioScheduleSearchLocation(doc,token,target){
 const witness=folioNavigationWitness(doc,token);
 const selected=folioSearch.results[folioSearch.activeIndex],term=folioSearch.term;
 const valid=()=>folioNavigationWitnessCurrent(witness)&&folioSearch.term===term&&
  folioSearch.results[folioSearch.activeIndex]===selected;
 requestAnimationFrame(()=>{
  if(!valid()||focusFolioSearchMatch(target,true))return;
  setTimeout(()=>{if(valid())focusFolioSearchMatch(target);},180);
 });
}
function focusFolioSearchMatch(target,quiet=false){
 folioDrainIncrementalPageJob();
 const doc=$('readerFrame').contentDocument;
 if(!doc?.body||!target?.term||folioPageIndexPending(doc))return false;
 const hit=folioFindRenderedSearchRange(doc,target);
 if(!hit){if(!quiet)notify('The matching passage could not be located');return false}
 const range=hit.range,rect=[...range.getClientRects()].find(r=>r.width>0&&r.height>0);
 if(!rect)return false;
 const anchor={doc,node:range.startContainer,offset:range.startOffset,kind:'text'};
 const page=pageForReadingAnchor(anchor,doc,doc.body,state.paging.step,state.paging.pages);
 if(page===null)return false;
 folioSuspendNarrationFollow();
 state.readingAnchor={...anchor,folioPage:page,folioChapter:state.chapter};
 goToPage(page,true,true);
 try{folioPaintRenderedSearchHighlights(doc,hit)}
 catch(e){console.debug('Search highlighting unavailable',e)}
 return true;
}
// F3 and Shift+F3 use the familiar find-next/find-previous convention.
// Index lookup and painting run only when the user requests another match,
// never within the fast wheel / held-arrow page-turn path.
function folioGoToAdjacentSearchResult(direction){
 if(!state.book||!folioSearch.results.length||!folioSearch.term||!folioSearchQueryCurrent())return false;
 const count=folioSearch.results.length;
 const current=folioSearch.activeIndex;
 const next=current<0?(direction>0?0:count-1):(current+direction+count)%count;
 void goToFolioSearchResult(next);
 return true;
}
$('topSearch').addEventListener('click',openFolioSearch);
$('navSearch').addEventListener('click',openFolioSearch);
$('closeSearch').addEventListener('click',closeDrawer);
$('folioSearchInput').addEventListener('input',event=>{
 if(event.isComposing){folioInvalidateSearchQuery(folioSearchQuery());return;}
 scheduleFolioSearch();
});
$('folioSearchInput').addEventListener('compositionend',()=>scheduleFolioSearch());
$('folioSearchClear').addEventListener('click',()=>{$('folioSearchInput').value='';scheduleFolioSearch(0);$('folioSearchInput').focus({preventScroll:true})});
$('folioSearchInput').addEventListener('keydown',event=>{
 if(event.isComposing||event.keyCode===229)return;
 if(event.key==='Escape'&&event.target.value){event.preventDefault();event.stopPropagation();event.target.value='';scheduleFolioSearch(0);return}
 if(event.key==='Enter'){event.preventDefault();scheduleFolioSearch(0)}
 if(event.key==='ArrowDown'){
  const first=$('folioSearchResults').querySelector('button.search-hit');
  if(first){event.preventDefault();folioFocusScrollItem($('folioSearchResults'),first);}
 }
});
$('folioSearchChapter').addEventListener('change',()=>scheduleFolioSearch(0));
$('folioSearchRetry').addEventListener('click',()=>{
 if(!state.book||state.drawer!=='search'||!folioSearch.term)return;
 $('folioSearchInput').focus({preventScroll:true});
 folioInvalidateSearchQuery(folioSearchQuery());scheduleFolioSearch(0);
});
$('folioSearchResults').addEventListener('click',event=>{
 const item=event.target.closest('[data-search-result]');if(item)void goToFolioSearchResult(Number(item.dataset.searchResult));
});
// Arrow keys browse search hits without 260 separate Tab presses. The active
// hit retains native button semantics for Enter/Space and visible focus.
$('folioSearchResults').addEventListener('keydown',event=>{
 if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
 const items=Array.from($('folioSearchResults').querySelectorAll('button.search-hit'));
 const index=items.indexOf(event.target.closest('button.search-hit'));
 if(index<0||!items.length)return;
 if(event.key==='ArrowUp'&&index===0){event.preventDefault();event.stopPropagation();$('folioSearchInput').focus({preventScroll:true});return}
 const next=event.key==='Home'?0:event.key==='End'?items.length-1:
  Math.max(0,Math.min(items.length-1,index+(event.key==='ArrowDown'?1:-1)));
 event.preventDefault();event.stopPropagation();
 folioFocusScrollItem($('folioSearchResults'),items[next]);
});
document.addEventListener('keydown',event=>{
 if(event.defaultPrevented||event.isComposing||state.drawer||document.querySelector('dialog[open]')||!$('folioShortcuts').hidden||!$('folioImageViewer').hidden||!$('folioTableViewer').hidden)return;
 if(event.target?.closest?.('input,textarea,select,[contenteditable="true"],[role="dialog"]'))return;
 if(event.key==='F3'&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&state.book){
  if(folioGoToAdjacentSearchResult(event.shiftKey?-1:1))event.preventDefault();
 }
});
document.addEventListener('keydown',event=>{
 if(event.defaultPrevented||event.isComposing||document.querySelector('dialog[open]')||!$('folioShortcuts').hidden||!$('folioImageViewer').hidden||!$('folioTableViewer').hidden)return;
 if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='f'&&state.book){
  if(state.drawer==='search'){event.preventDefault();$('folioSearchInput').focus({preventScroll:true});$('folioSearchInput').select()}
  else if(state.drawer==='toc'&&!event.target?.closest?.('input,textarea,select,[contenteditable="true"]')){event.preventDefault();showDrawer('search')}
 }
});

// v80: Browser-only PWA diagnostics. No local executable or proxy.
function folioAppStandalone(){
 return window.matchMedia?.('(display-mode: standalone)').matches||
  !!window.navigator.standalone;
}
async function folioUpdateAppStatus(){
 const label=$('folioAppStatus'),check=$('folioCheckUpdates');
 if(!label||!check)return;
 if(location.protocol==='file:'){
  label.textContent='Standalone file · use HTTPS hosting to install as a PWA';
  check.disabled=true;return;
 }
 if(!window.isSecureContext||!('serviceWorker' in navigator)){
  label.textContent='PWA offline installation is unavailable in this context';
  check.disabled=true;return;
 }
 check.disabled=false;
 let registration=null;
 try{registration=await navigator.serviceWorker.getRegistration('./')}catch{}
 const shell=!!navigator.serviceWorker.controller||!!registration?.active;
 const where=folioAppStandalone()?'Installed app':'Browser tab';
 const status=shell?'offline app shell ready':'offline app shell not active';
 const network=navigator.onLine?'online':'offline';
 label.textContent=`${where} · ${status} · ${network}`;
}
$('folioCheckUpdates').addEventListener('click',async()=>{
 const btn=$('folioCheckUpdates');btn.disabled=true;
 try{
  const reg=await navigator.serviceWorker?.getRegistration('./');
  if(!reg){notify('Open Folio on HTTPS to enable offline installation');return}
  await reg.update();
  if(reg.waiting)$('folioUpdateNotice').hidden=false;
  notify('App update check completed');
 }catch(e){notify('Could not check for app updates while offline')}
 finally{folioUpdateAppStatus().catch(()=>{})}
});
window.addEventListener('online',()=>folioUpdateAppStatus().catch(()=>{}));
window.addEventListener('offline',()=>folioUpdateAppStatus().catch(()=>{}));
window.addEventListener('appinstalled',()=>folioUpdateAppStatus().catch(()=>{}));

// Install prompt only on a hosted index.html; standalone file:// is still usable.
let folioInstallPrompt=null;
function folioSyncInstallActions(){
 const enabled=!!folioInstallPrompt&&!folioAppStandalone();
 $('installFolio').hidden=!enabled;
 $('folioInstallFromSettings').hidden=!enabled;
}
window.addEventListener('beforeinstallprompt',event=>{
 event.preventDefault();folioInstallPrompt=event;folioSyncInstallActions();
});
async function folioOfferInstall(){
 if(!folioInstallPrompt)return;
 const event=folioInstallPrompt;folioInstallPrompt=null;folioSyncInstallActions();
 try{await event.prompt();await event.userChoice}
 catch(e){console.debug('PWA install cancelled:',e)}
 folioUpdateAppStatus().catch(()=>{});
}
$('installFolio').addEventListener('click',folioOfferInstall);
$('folioInstallFromSettings').addEventListener('click',folioOfferInstall);
window.addEventListener('appinstalled',()=>{
 folioInstallPrompt=null;folioSyncInstallActions();folioUpdateAppStatus().catch(()=>{});
});
if('serviceWorker' in navigator&&(/^https:$/.test(location.protocol)||/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname))&&/\/(?:index\.html)?$/.test(location.pathname)){
 window.addEventListener('load',async()=>{
  const hadController=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(hadController)$('folioUpdateNotice').hidden=false;folioUpdateAppStatus().catch(()=>{})});
  $('folioUpdateNow').addEventListener('click',()=>location.reload());
  try{const registration=await navigator.serviceWorker.register('./sw.js',{scope:'./'});
   if(hadController)registration.update().catch(()=>{});
   folioUpdateAppStatus().catch(()=>{});
  }catch(e){console.debug('Offline app shell not registered:',e)}
 });
}
