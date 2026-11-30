'use strict';
// Pagination is horizontal CSS multi-column flow. Every visible spread comprises
// one to three fixed-height columns; overflow always creates another spread to the right.
// The body is translated by exactly one spread stride, never vertically scrolled.
function clamp(v,min,max){return Math.max(min,Math.min(max,v))}
// A prefix page index is a local geometry map, never a chapter denominator.
// Keep an exact source witness for a deliberate preview turn, including when
// returning to the library cancels the tail before saving progress.
const folioPreviewReadingPositions=new WeakMap();
function folioPreviewReadingPosition(doc=$('readerFrame').contentDocument){
 const r=doc&&folioPreviewReadingPositions.get(doc);
 return r&&r.token===state.renderToken&&r.chapter===state.chapter&&r.page===state.paging.page?r:null;
}
function pageFraction(){const p=state.paging;return folioPreviewReadingPosition()?0:p.pages<=1?0:p.page/(p.pages-1)}
// Page turns update progress in memory immediately. Serialize the library-wide
// progress record once per brief burst rather than blocking each GPU transform
// with JSON.stringify/localStorage I/O. Flush synchronously when the tab closes,
// loses visibility, or returns to the library.
let folioProgressWriteTimer=0,folioProgressDirty=false;
function flushFolioProgress(){
 clearTimeout(folioProgressWriteTimer);folioProgressWriteTimer=0;
 if(!folioProgressDirty)return;
 folioProgressDirty=false;
 if(!safeSave(STORAGE.progress,state.progress))folioProgressDirty=true;
}
function deferFolioProgress(){
 folioProgressDirty=true;
 clearTimeout(folioProgressWriteTimer);
 folioProgressWriteTimer=setTimeout(flushFolioProgress,350);
}
// A hidden PWA may be frozen immediately, so the next animation frame or
// debounced localStorage write is not guaranteed to run. Capture the latest
// visible text first, then commit the progress record synchronously.
function folioPersistOnSuspend(){
 if(!state.book)return;
 // A certified preview turn already has a portable source witness. Save it
 // without blocking pagehide on a giant occupancy scan; resume verification
 // when the tab is visible.
 flushFolioAnchor(false);
 saveProgress();
 flushFolioProgress();
}
function saveProgress(discardPriorLocation=false){
 if(!state.book||state.chapter<0)return;
 if(folioVirtualTrial&&folioTrialSave(folioVirtualTrial))return;
 const frac=pageFraction();
 if(state.noteReturn){updateProgressUI(frac,state.noteReturn.percent);return}
 if(state.spine[state.chapter]?.folioDetached)return; // Never persist a temporary auxiliary spine index.
 const percent=overallProgress(state.chapter,frac);
 const prior=state.progress[state.book.id];
 const samePage=state.readingAnchor?.doc===$('readerFrame').contentDocument&&
   state.readingAnchor.folioPage===state.paging.page&&state.readingAnchor.folioChapter===state.chapter;
 const preview=folioPreviewReadingPosition();
 const location=preview?.location||(samePage?folioSerializeReadingLocation(state.readingAnchor):
   !discardPriorLocation&&prior?.chapter===state.chapter&&Math.abs((prior.fraction??-1)-frac)<1e-7?prior.location:null);
 state.progress[state.book.id]={chapter:state.chapter,fraction:frac,percent,updatedAt:Date.now(),
  ...(location?{location}:{})};
 deferFolioProgress();updateProgressUI(frac,percent);
}
// Reuse the cumulative chapter weights instead of scanning the entire spine
// on every page turn. A new/extended spine receives its own index.
const folioSpineWeightCache=new WeakMap();
function overallProgress(index,fraction){
 const spine=state.spine;
 if(!spine.length)return 0;
 let data=folioSpineWeightCache.get(spine);
 if(!data||data.length!==spine.length||data.first!==spine[0]||data.last!==spine[spine.length-1]){
  const prefix=[0],weights=[];
  for(const entry of spine){const weight=entry.weight||1000;weights.push(weight);prefix.push(prefix[prefix.length-1]+weight)}
  data={prefix,weights,total:prefix[prefix.length-1]||1,length:spine.length,first:spine[0],last:spine[spine.length-1]};
  folioSpineWeightCache.set(spine,data);
 }
 const i=clamp(index,0,spine.length-1);
 return clamp((data.prefix[i]+data.weights[i]*fraction)/data.total*100,0,100);
}

// v81: whole-book progress navigation. This intentionally navigates by EPUB
// chapter weights, NOT unstable page numbers or publisher page-list metadata.
// Progress preview is called on every pointer/keyboard slider movement. Keep
// the EPUB's original clamped weight semantics but build the cumulative index
// once per spine instead of allocating + summing the entire spine per event.
// A WeakMap ensures a discarded book cannot be retained by this index.
const folioProgressNavigationIndex=new WeakMap();
function folioPositionForPercent(value){
 const spine=state.spine;
 if(!spine.length)return {chapter:0,fraction:0};
 let index=folioProgressNavigationIndex.get(spine);
 if(!index||index.length!==spine.length||index.first!==spine[0]||index.last!==spine[spine.length-1]){
  const prefix=[0],weights=[];
  for(const entry of spine){
   const weight=Math.max(1,Number(entry.weight)||1000);
   weights.push(weight);prefix.push(prefix[prefix.length-1]+weight);
  }
  index={prefix,weights,length:spine.length,first:spine[0],last:spine[spine.length-1]};
  folioProgressNavigationIndex.set(spine,index);
 }
 const offset=clamp(Number(value)||0,0,100)/100*index.prefix[index.length];
 // Lower bound: an exact chapter boundary belongs to the preceding chapter,
 // exactly as in the original sequential implementation.
 let lo=1,hi=index.length;
 while(lo<hi){const mid=(lo+hi)>>1;if(index.prefix[mid]<offset)lo=mid+1;else hi=mid}
 const chapter=lo-1;
 return {chapter,fraction:clamp((offset-index.prefix[chapter])/index.weights[chapter],0,1)};
}
// A rounded slider value is only a display approximation. Opening and
// confirming without changing it must never move the reader (including a
// staged preview whose chapter fraction is not yet authoritative).
let folioProgressReturnFocus=null,folioProgressOpening=null;
function folioProgressPreview(){
 const range=$('folioProgressRange'),percent=Number(range.value)||0;
 const opening=folioProgressOpening;
 const unchanged=!!opening&&opening.book===state.book&&range.value===opening.value;
 const at=unchanged?opening:folioPositionForPercent(percent);
 const formatted=percent.toFixed(percent%1?1:0)+'%';
 const section=`Section ${at.chapter+1} of ${state.spine.length} · `+
  (unchanged?(opening.pending?'page count being verified':`Page ${opening.page+1} of ${opening.pages}`):`approx. ${Math.round(at.fraction*100)}% through section`);
 const title=chapterTitle(at.chapter);
 folioSetText('folioProgressValue',formatted);
 folioSetText('folioProgressKicker',unchanged?'Current position':'Destination');
 folioSetText('folioProgressChapter',title);
 folioSetText('folioProgressDetail',section);
 folioSetAttr('folioProgressRange','aria-valuetext',`${formatted}; ${unchanged?'Current position; ':''}${title}; ${section}`);
 folioSetDisabled('folioProgressGo',!opening||opening.book!==state.book||unchanged);
}
function folioCloseProgressNavigator(focus=false){
 const panel=$('folioProgressNavigator');
 if(panel.hidden)return;
 panel.hidden=true;folioProgressOpening=null;
 folioSetAttr('progressText','aria-expanded','false');
 const target=folioProgressReturnFocus;folioProgressReturnFocus=null;
 if(focus)folioRestorePreviewFocus(target,$('progressText'));
}
function folioOpenProgressNavigator(){
 if(!state.book||state.noteReturn)return;
 if(!$('folioProgressNavigator').hidden){folioCloseProgressNavigator(true);return}
 folioProgressReturnFocus=document.activeElement;
 folioStopPointerNavigation(true);stopFolioHeldNavigation();cancelFolioWheelQueue();
 if(state.drawer)closeDrawer();
 const fraction=pageFraction(),percent=overallProgress(state.chapter,fraction);
 // Keep endpoints available for deliberate selection even when the real
 // position lies within one display increment of the start/end.
 const rounded=percent<=0?0:percent>=100?100:clamp(Math.round(percent*10)/10,.1,99.9);
 const range=$('folioProgressRange');range.value=String(rounded);
 const doc=$('readerFrame').contentDocument;
 folioProgressOpening={book:state.book,chapter:state.chapter,fraction,page:state.paging.page,pages:state.paging.pages,value:range.value,
  pending:folioPageIndexPending(doc)||folioChapterMountJob?.doc===doc};
 const panel=$('folioProgressNavigator');panel.hidden=false;panel.scrollTop=0;
 folioSetAttr('progressText','aria-expanded','true');
 folioProgressPreview();range.focus({preventScroll:true});
}
// A small, in-memory history of deliberate reading jumps (TOC, bookmarks,
// search, and book-wide progress). Ordinary page turns and note returns do not
// enter this stack. Locations remain anchored to EPUB content when available.
const folioReadingHistory={back:[],forward:[],busy:false};
const FOLIO_HISTORY_LIMIT=24;
function folioRefreshReadingHistory(){
 const blocked=!state.book||!!state.noteReturn||folioReadingHistory.busy;
 folioSetDisabled('folioHistoryBack',blocked||!folioReadingHistory.back.length);
 folioSetDisabled('folioHistoryForward',blocked||!folioReadingHistory.forward.length);
 folioSetAttr('folioHistoryBack','title',folioReadingHistory.back.length?'Back to previous jump':'No previous jump');
 folioSetAttr('folioHistoryForward','title',folioReadingHistory.forward.length?'Forward to next jump':'No forward jump');
}
function folioResetReadingHistory(){
 folioReadingHistory.back=[];folioReadingHistory.forward=[];folioReadingHistory.busy=false;
 folioRefreshReadingHistory();
}
function folioCaptureHistoryPosition(){
 if(!state.book||state.noteReturn||state.chapter<0)return null;
 flushFolioAnchor();
 const doc=$('readerFrame').contentDocument;
 const preview=folioPreviewReadingPosition(doc);
 if(preview)return {chapter:state.chapter,fraction:0,location:preview.location};
 let anchor=state.readingAnchor;
 if(anchor?.doc!==doc||anchor?.folioPage!==state.paging.page||anchor?.folioChapter!==state.chapter)anchor=visibleReadingAnchor();
 const location=anchor?folioSerializeReadingLocation(anchor):null;
 return {chapter:state.chapter,fraction:pageFraction(),...(location?{location}:{})};
}
// Fractions are not unique during staged previews, and change on reflow.
// Compare portable source witnesses first, then exact DOM path witnesses.
function folioSameHistoryLocation(a,b){
 if(!a||!b)return false;
 const x=folioSourceLocationValue(a.v===3?a:a.source),y=folioSourceLocationValue(b.v===3?b:b.source);
 if(x&&y)return x.block===y.block&&x.length===y.length&&x.o===y.o&&x.hash===y.hash&&x.tree===y.tree&&x.q===y.q&&x.b===y.b;
 return (a.v===1||a.v===2)&&(b.v===1||b.v===2)&&a.t===b.t&&a.o===b.o&&a.q===b.q&&a.b===b.b&&
  Array.isArray(a.p)&&Array.isArray(b.p)&&a.p.length===b.p.length&&a.p.every((n,i)=>n===b.p[i]);
}
function folioPushReadingHistory(stack,entry){
 if(!entry)return;
 const last=stack.at(-1);
 if(last?.chapter===entry.chapter&&(last.location||entry.location?
   folioSameHistoryLocation(last.location,entry.location):Math.abs(last.fraction-entry.fraction)<1e-7))return;
 stack.push(entry);
 if(stack.length>FOLIO_HISTORY_LIMIT)stack.shift();
}
function folioRecordReadingJump(chapter=null,fraction=null,location=null){
 if(folioReadingHistory.busy||state.noteReturn)return false;
 if(!location&&!folioPreviewReadingPosition()&&chapter===state.chapter&&Number.isFinite(fraction)&&Math.abs(fraction-pageFraction())<1e-7)return false;
 const here=folioCaptureHistoryPosition();if(!here)return false;
 if(chapter===here.chapter&&location&&folioSameHistoryLocation(here.location,location))return false;
 folioSuspendNarrationFollow();
 folioPushReadingHistory(folioReadingHistory.back,here);
 folioReadingHistory.forward=[];
 folioRefreshReadingHistory();return true;
}
async function folioTravelReadingHistory(direction){
 if(folioReadingHistory.busy||!state.book||state.noteReturn)return;
 const source=direction<0?folioReadingHistory.back:folioReadingHistory.forward;
 const destination=direction<0?folioReadingHistory.forward:folioReadingHistory.back;
 if(!source.length)return;
 folioDrainIncrementalPageJob();
 const current=folioCaptureHistoryPosition();
 const target=source.pop();
 folioPushReadingHistory(destination,current);
 folioReadingHistory.busy=true;folioRefreshReadingHistory();
 try{
  folioStopPointerNavigation(true);stopFolioHeldNavigation();cancelFolioWheelQueue();stopSpeech();
  folioCloseProgressNavigator();if(state.drawer)closeDrawer();
  if(target.chapter===state.chapter&&!folioChapterRequestPending()){
   // Resolve the exact location before moving; avoid an intermediate fraction
   // jump, its progress write and a second hydration/anchor job.
   if(target.location&&folioRestoreSavedLocation($('readerFrame').contentDocument,target.location))saveProgress();
   else goToPage(Math.round(target.fraction*Math.max(0,state.paging.pages-1)));
  }else await renderChapter(target.chapter,target.fraction,{location:target.location});
 }finally{folioReadingHistory.busy=false;folioRefreshReadingHistory()}
}
async function folioGoToOverallPercent(){
 if(!state.book||state.noteReturn||$('folioProgressNavigator').hidden||folioProgressOpening?.book!==state.book)return;
 if($('folioProgressRange').value===folioProgressOpening.value){folioCloseProgressNavigator(true);return;}
 const at=folioPositionForPercent($('folioProgressRange').value);
 folioCloseProgressNavigator(true);
 folioDrainIncrementalPageJob();
 if(folioPageIndexPending($('readerFrame').contentDocument)){notify('Page count is not ready. Try again when layout is available.');return;}
 const page=Math.round(at.fraction*Math.max(0,state.paging.pages-1));
 if(at.chapter===state.chapter&&page===state.paging.page&&!folioChapterRequestPending())return;
 folioRecordReadingJump(at.chapter,at.fraction);
 if(at.chapter===state.chapter){folioNavigateVisiblePage(page);return}
 await renderChapter(at.chapter,at.fraction);
}
function updateProgressUI(frac,percent){
 if(state.noteReturn)percent=state.noteReturn.percent;
 const indexDoc=$('readerFrame').contentDocument,indexPending=folioPageIndexPending(indexDoc)||folioChapterMountJob?.doc===indexDoc;
 const fill=$('progressFill'),width=percent+'%';if(fill.style.width!==width)fill.style.width=width;
 folioSetText('progressText',state.noteReturn?'Viewing note':`${Math.round(percent)}%`);
 folioSetDisabled('progressText',!!state.noteReturn);
 folioSetText('chapterInfo',chapterTitle(state.chapter));
 folioReflectPageIndex(indexDoc,indexPending);
 folioSetText('pageIndicator',indexPending?`${state.paging.page+1} / …`:`${state.paging.page+1} / ${state.paging.pages}`);
 setButtonState(indexPending);
}
function getPageFraction(){return pageFraction()}
// Keep the first visible text rather than an approximate chapter fraction when
// type size, available width, or the font metrics change. Text-node anchors are
// cheap, don't alter the EPUB DOM, and survive CSS-only repagination.
// Preserve an element at the start of a page when the first visible content
// is not ordinary text (illustrations, diagrams, tables, preformatted blocks).
// Avoid scanning elements on routine text-only page turns: only consider media
// if the first text is noticeably below the top of the current column, or no
// text was found. This limits work on long, text-heavy EPUBs.
// v68: Portable within-book reading locations. A bounded child-node path and a
// tiny text witness can identify the same passage after reflow or reopening.
// Invalid/changed publisher markup safely falls back to the saved page fraction.
// v95.61: portable plain-prose source coordinates shared with the virtual
// reader experiment. Use UTF-16 offsets at grapheme boundaries. The block
// witness guards against edited or reordered source; it is not a crypto hash.
function folioSourceTextHash(text){
 let h=2166136261;for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619);
 return h>>>0;
}
function folioSourceWitnessLength(actual,expected,cap){return actual===expected||expected===cap&&actual===cap-1;}
function folioSourceWitnesses(text,at){
 let start=Math.max(0,at-20),end=Math.min(text.length,at+32);
 const high=i=>text.charCodeAt(i)>=0xd800&&text.charCodeAt(i)<=0xdbff;
 const low=i=>text.charCodeAt(i)>=0xdc00&&text.charCodeAt(i)<=0xdfff;
 if(start>0&&low(start)&&high(start-1))start++;
 if(end<text.length&&high(end-1)&&low(end))end--;
 return {q:text.slice(at,end),b:text.slice(start,at)};
}
function folioSourceLocationValue(value){
 if(!value||value.v!==3||!Number.isSafeInteger(value.block)||value.block<0||value.block>1000000||
    !Number.isSafeInteger(value.length)||value.length<1||value.length>8192||
    !Number.isSafeInteger(value.o)||value.o<0||value.o>=value.length||
    !Number.isSafeInteger(value.hash)||value.hash<0||value.hash>4294967295||
    typeof value.q!=='string'||!value.q.length||!folioSourceWitnessLength(value.q.length,Math.min(32,value.length-value.o),32)||
    typeof value.b!=='string'||!folioSourceWitnessLength(value.b.length,Math.min(20,value.o),20)||
    (value.tree!==undefined&&(!Number.isSafeInteger(value.tree)||value.tree<0||value.tree>4294967295)))return null;
 return {v:3,block:value.block,length:value.length,o:value.o,hash:value.hash,q:value.q,b:value.b,...(value.tree!==undefined?{tree:value.tree}:{})};
}
let folioSourceSegmenter=null;
function folioSourceGraphemes(text){
 if(typeof Intl.Segmenter!=='function')return null;
 return (folioSourceSegmenter??=new Intl.Segmenter(undefined,{granularity:'grapheme'})).segment(text);
}
// Retain only the most recent bounded source block's verification work.
// Compare the entire live string, never a hash or node identity alone:
// same-length edits must invalidate both the hash and grapheme view.
let folioLastSourceProof=null;
function folioSourceProof(text){
 if(text.length>8192)return {text,hash:null,graphemes:null};
 if(folioLastSourceProof?.text!==text)folioLastSourceProof={text,hash:null,graphemes:null};
 return folioLastSourceProof;
}
function folioSourceProofHash(proof){return proof.hash??=folioSourceTextHash(proof.text);}
function folioSourceProofGraphemes(proof){return proof.graphemes??=folioSourceGraphemes(proof.text);}
function folioSourceBlockLocation(block,text,offset){
 if(!Number.isSafeInteger(offset)||offset<0||offset>text.length||!text.length||text.length>8192)return null;
 const proof=folioSourceProof(text);
 const at=folioSourceProofGraphemes(proof)?.containing(Math.max(0,Math.min(text.length-1,offset)))?.index;
 if(!Number.isSafeInteger(at))return null;
 return folioSourceLocationValue({v:3,block,length:text.length,o:at,hash:folioSourceProofHash(proof),...folioSourceWitnesses(text,at)});
}
function folioSourceBlockMatches(location,text){
 // Reject changed source cheaply before computing the full block hash.
 // Keep both surrogate-safe and legacy witnesses, and still require the
 // original hash and grapheme-boundary proof for every accepted location.
 if(text.length!==location.length)return false;
 const safe=folioSourceWitnesses(text,location.o);
 if(!(safe.q===location.q||text.slice(location.o,location.o+32)===location.q)||
    !(safe.b===location.b||text.slice(Math.max(0,location.o-20),location.o)===location.b))return false;
 const proof=folioSourceProof(text);
 return folioSourceProofHash(proof)===location.hash&&
  folioSourceProofGraphemes(proof)?.containing(location.o)?.index===location.o;
}
function folioSerializeSourceLocation(anchor){
 let range=null;
 try{
 const doc=anchor?.doc,n=anchor?.node,info=folioSourceCoordinateInfo(doc);
 if(!info||!n?.isConnected||n.nodeType!==Node.TEXT_NODE)return null;
 let el=n.parentElement,block=-1,binding=null;
 if(info.coordinateShape){
  binding=folioCoordinateTreeBinding(doc,info);if(!binding)return null;
  while(el&&el!==binding.body){const ordinal=binding.ordinals.get(el);if(ordinal!==undefined){block=ordinal;break;}el=el.parentElement;}
 }else{
  const root=folioCoordinateRoot(doc,info);if(!root?.contains(n))return null;
  while(el&&el.parentElement!==root)el=el.parentElement;
  if(el)block=folioCoordinateOrdinal(root,el);
 }
 if(!el||!folioCoordinateBlockTag(el,info))return null;
 const text=el.textContent;
 if(block<0||block>=info.blocks||!text.length||text.length>8192||info.lengths&&info.lengths[block]!==text.length)return null;
  const requested=anchor.offset??0;
  if(!Number.isSafeInteger(requested)||requested<0||requested>n.length)return null;
  const offset=requested;
  // For a sole direct text node, the source prefix length is exactly its
  // UTF-16 offset. Complex inline markup retains the original Range path.
  let sourceOffset=offset;
  if(el.firstChild!==n||el.lastChild!==n){
   range=doc.createRange();range.selectNodeContents(el);range.setEnd(n,offset);
   sourceOffset=range.toString().length;
  }
  const loc=folioSourceBlockLocation(block,text,sourceOffset);
  if(loc&&info.hashes&&loc.hash!==(binding?.normalizedHashes.get(block)??info.hashes[block]))return null;
  return loc&&info.coordinateTree!==undefined?{...loc,tree:info.coordinateTree}:loc;
 }catch{return null}finally{try{range?.detach?.()}catch{}}
}
function folioResolveSourceLocation(doc,value){
 try{
 const loc=folioSourceLocationValue(value),info=folioSourceCoordinateInfo(doc);
 if(!loc||!info||(loc.tree!==undefined?loc.tree!==info.coordinateTree:info.coordinateTree!==undefined&&!info.containerPath)||loc.block>=info.blocks||info.lengths&&info.lengths[loc.block]!==loc.length )return null;
 const binding=info.coordinateShape?folioCoordinateTreeBinding(doc,info):null;
 if(info.hashes&&loc.hash!==(binding?.normalizedHashes.get(loc.block)??info.hashes[loc.block]))return null;
 const el=info.coordinateShape?binding?.nodes[loc.block]:folioCoordinateRoot(doc,info)?.children[loc.block];
 if(!el||!folioCoordinateBlockTag(el,info))return null;
 const first=el.firstChild;
 // A plain source block has a direct UTF-16 mapping. Keep exactly the
 // same source witness and grapheme proof, but avoid a TreeWalker and
 // textContent aggregation on the common prose restore path.
 if(first&&first===el.lastChild&&first.nodeType===Node.TEXT_NODE){
  if(!folioSourceBlockMatches(loc,first.nodeValue))return null;
  return {doc,node:first,offset:loc.o,kind:'text'};
 }
 if(!folioSourceBlockMatches(loc,el.textContent))return null;
 const walk=doc.createTreeWalker(el,NodeFilter.SHOW_TEXT);let offset=loc.o,n;
 while(n=walk.nextNode()){
  if(offset<n.length)return {doc,node:n,offset,kind:'text'};
  offset-=n.length;
 }
 return null;
 }catch{return null}
}
// Cache child-node (not element) ordinals for large sibling lists. A
// cached ordinal is only a hint: validate the live identity at that slot.
// This also catches same-count reorders and replacements synchronously.
// Weak keys cannot keep removed nodes or entire reading documents alive.
const folioPathOrdinals=new WeakMap();
const FOLIO_PATH_CACHE_MIN=512,FOLIO_PATH_CACHE_MAX=50000;
function folioPathOrdinal(parent,child){
 const nodes=parent.childNodes,count=nodes.length;
 if(count<FOLIO_PATH_CACHE_MIN||count>FOLIO_PATH_CACHE_MAX)return Array.prototype.indexOf.call(nodes,child);
 // The first few siblings are common during opening and do not merit a
 // full index build. Avoid it entirely for these early reading locations.
 let record=folioPathOrdinals.get(parent),index=record?.map.get(child);
 // An append/remove beyond the requested slot does not invalidate its
 // ordinal. Live identity also rejects insertions/reorders before it.
 if(index!==undefined&&nodes[index]===child)return index;
 let i=0;
 for(let n=parent.firstChild;n&&i<32;n=n.nextSibling,i++)if(n===child)return i;
 // Index a bounded newly exposed suffix on misses. Its slots are read
 // live; this does not assert that the older prefix stayed unchanged.
 // Any older hint still needs the identity check above.
 if(record&&count>record.count&&count-record.count<=1024){
  for(let j=record.count;j<count;j++){const node=nodes[j];if(node)record.map.set(node,j);}
  record.count=count;
  const added=record.map.get(child);
  if(added!==undefined&&nodes[added]===child)return added;
 }
 const map=new WeakMap();i=0;
 for(let n=parent.firstChild;n;n=n.nextSibling)map.set(n,i++);
 folioPathOrdinals.set(parent,{map,count:i});
 return map.get(child)??-1;
}
function folioSerializeReadingLocation(anchor){
 const n=anchor?.node,doc=anchor?.doc,root=doc?.body;
 if(!n?.isConnected||!root?.contains(n))return null;
 const path=[];let cur=n;
 while(cur&&cur!==root&&path.length<48){
  const parent=cur.parentNode;if(!parent)return null;
  const index=folioPathOrdinal(parent,cur);
  if(index<0||index>1000000)return null;
  path.push(index);cur=parent;
 }
 if(cur!==root)return null;
 const isText=n.nodeType===Node.TEXT_NODE;
 const requested=anchor.offset??0;
 if(isText&&(!n.length||!Number.isSafeInteger(requested)||requested<0||requested>n.length))return null;
 const source=isText?folioSerializeSourceLocation(anchor):null;
 const offset=isText?Math.min(n.length-1,requested):0;
 if(offset>1000000)return null;
 // v2 retains the original child-path fast path and adds small witnesses
 // so a position survives harmless publisher DOM changes between sessions.
 // Only in-book text is inspected; no EPUB content leaves the browser.
 return {v:2,p:path.reverse(),t:isText?'t':'e',o:offset,
  q:isText?n.nodeValue.slice(offset,offset+32):String(n.localName||'').toLowerCase(),
  ...(isText?{b:n.nodeValue.slice(Math.max(0,offset-20),offset)}:{}),...(source?{source}:{})};
}
// A saved child-index path may change when an EPUB's markup is normalized
// differently, even if the text is identical. Resolve by exact path first.
// For v2 bookmarks, make a bounded, exact-witness recovery rather than
// silently choosing a similar-looking but wrong paragraph. A repeated phrase
// is ambiguous: restore the stored chapter fraction instead.
function folioResolveReadingLocation(doc,location){
 try{
 if(location?.v===3)return folioResolveSourceLocation(doc,location);
 if(location?.v===2&&location.t==='t'&&location.source?.tree!==undefined)return folioResolveSourceLocation(doc,location.source);
 // Source coordinates survive generated span/text-node changes. If a valid
 // source witness no longer matches, retain the safe fraction fallback rather
 // than guessing a duplicate passage. Complex documents keep the v2 path.
 if(location?.v===2&&location.t==='t'&&folioSourceCoordinateInfo(doc)&&folioSourceLocationValue(location.source))return folioResolveSourceLocation(doc,location.source);
 if(!location||![1,2].includes(location.v)||!Array.isArray(location.p)||
    location.p.length>48||!location.p.length||
    !['t','e'].includes(location.t)||!Number.isSafeInteger(location.o)||location.o<0||location.o>1000000||
    !location.p.every(index=>Number.isSafeInteger(index)&&index>=0&&index<=1000000))return null;
 const root=doc?.body;if(!root)return null;
 const isText=location.t==='t';
 const witness=typeof location.q==='string'?location.q:'';
 if(isText&&(!witness||witness.length>32||
   (location.v===2&&(typeof location.b!=='string'||location.b.length>20))))return null;
 let node=root,pathValid=true;
 for(const index of location.p){
  if(!Number.isSafeInteger(index)||index<0||index>1000000||!node.childNodes?.[index]){
   pathValid=false;break;
  }
  node=node.childNodes[index];
 }
 if(pathValid){
  if(isText&&node.nodeType===Node.TEXT_NODE&&location.o<node.length){
   const offset=location.o;
   if(node.nodeValue.slice(offset,offset+witness.length)===witness&&
       (location.v===1||node.nodeValue.slice(Math.max(0,offset-location.b.length),offset)===location.b))
    return {doc,node,offset,kind:'text'};
  }
  if(location.t==='e'&&location.o===0&&node.nodeType===Node.ELEMENT_NODE&&
      String(node.localName).toLowerCase()===witness)return {doc,node,kind:'element'};
 }
 if(location.v!==2||!isText)return null;
 // Bounded text-only recovery is deliberately conservative: it avoids
 // rescanning huge chapters and never guesses among duplicate witnesses.
 let candidate=null,found=0,visited=0,chars=0;
 const walker=doc.createTreeWalker(root,NodeFilter.SHOW_TEXT);
 while(walker.nextNode()){
  const n=walker.currentNode;
  if(++visited>16000||(chars+=n.length)>800000)return null;
  if(!n.length||n.parentElement?.closest('script,style,noscript,[hidden],[aria-hidden="true"],[data-folio-popup-note="true"]'))continue;
  let at=-1;
  while((at=n.nodeValue.indexOf(witness,at+1))!==-1){
   if(n.nodeValue.slice(Math.max(0,at-location.b.length),at)!==location.b)continue;
   if(++found>1)return null;
   candidate={doc,node:n,offset:at,kind:'text'};
  }
 }
 return found===1?candidate:null;
 }catch{return null}
}
function folioRestoreSavedLocation(doc,location){
 if(doc!==$('readerFrame').contentDocument)return false;
 folioDrainIncrementalPageJob();
 if(!folioVerifiedPageRecord(doc))return false;
 const anchor=folioResolveReadingLocation(doc,location);
 if(!anchor||!state.paging.step)return false;
 const target=pageForReadingAnchor(anchor,doc,doc.body,state.paging.step,state.paging.pages);
 if(target===null)return false;
 anchor.folioPage=target;anchor.folioChapter=state.chapter;
 state.readingAnchor=anchor;
 goToPage(target,false,true);
 return true;
}
// An image-heavy EPUB (graphic novels, scanned books, scientific plates) can
// contain hundreds of illustrations in one XHTML spine item. The reading
// anchor is sampled after page turns, but a whole-chapter media walk on every
// image-only page would force hundreds of geometry reads per turn.
// Build the geometry index lazily, ONLY after the first page needs a media
// anchor; ordinary prose and chapters with fewer than 28 media nodes retain
// their original conservative scan without a second selector traversal. Coordinates are relative to the *untransformed*
// reading body, so a GPU page translation never makes the index stale.
function folioAnchorRectValid(rect,minSize=0){
 return !!rect&&Number.isFinite(rect.left)&&Number.isFinite(rect.right)&&
  Number.isFinite(rect.top)&&Number.isFinite(rect.bottom)&&Number.isFinite(rect.width)&&
  Number.isFinite(rect.height)&&rect.width>0&&rect.height>0&&rect.width>=minSize&&
  rect.height>=minSize&&rect.right>=rect.left&&rect.bottom>=rect.top;
}
function folioMediaForReadingPage(doc,body,colWidth,bodyRect=null,record=folioVerifiedPageRecord(doc)){
 if(folioProseSourceInfo.has(doc))return {smallNodes:[]};
 const p=state.paging,step=p.step;
 if(!Number.isFinite(step)||step<=0||!Number.isFinite(colWidth)||colWidth<=0)return null;
 if(record?.anchorGeometryUncertain||doc.fonts?.status==='loading')record=null;
 let index=record?.mediaIndex;
 if(index?.body===body&&index.step===step&&index.colWidth===colWidth)return index;
 const nodes=body.querySelectorAll('img,svg,video,canvas,table,pre,hr');
 // A provisional map cannot bound the media scan. Probe live geometry instead.
 if(!record||nodes.length<28)return {smallNodes:nodes};
 if(index?.body!==body||index.step!==step||index.colWidth!==colWidth){
  const byPage=new Map(),overflow=[];
  const origin=bodyRect?.left??body.getBoundingClientRect().left,view=doc.defaultView;
  const maxPage=(p.physicalPages?.at(-1)??Math.max(0,p.pages-1));
  if(!Number.isFinite(origin)||!Number.isSafeInteger(maxPage)||maxPage<0)return {smallNodes:nodes};
  let complete=true,order=0;
  for(const el of nodes){try{
   if(el.closest('[hidden],[aria-hidden="true"],[data-folio-popup-note="true"]'))continue;
   const visibility=view.getComputedStyle(el);
   if(visibility.visibility==='hidden'||visibility.display==='none')continue;
   for(const rect of el.getClientRects()){
    if(!folioAnchorRectValid(rect,1)){
     if(!Number.isFinite(rect.width)||!Number.isFinite(rect.height)||rect.width<0||rect.height<0||
       !Number.isFinite(rect.left)||!Number.isFinite(rect.right)||!Number.isFinite(rect.top)||!Number.isFinite(rect.bottom)||
       rect.right<rect.left||rect.bottom<rect.top)complete=false;
     continue;
    }
    const item={el,left:rect.left-origin,right:rect.right-origin,top:rect.top,bottom:rect.bottom,order:order++};
    if(!Number.isFinite(item.left)||!Number.isFinite(item.right)){complete=false;continue;}
    const first=Math.max(0,Math.floor((item.left-colWidth)/step));
    const last=Math.min(maxPage,Math.floor((item.right-.01)/step));
    if(last<first)continue;
    // Extremely wide publisher artwork is rare; keep it out of a massive
    // repeated per-page index while still checking it on every relevant page.
    if(last-first>24){overflow.push(item);continue;}
    for(let i=first;i<=last;i++){
     if(item.right<=i*step+1||item.left>=i*step+colWidth-1)continue;
     let group=byPage.get(i);
     if(!group){group=[];byPage.set(i,group)}
     group.push(item);
    }
   }
  }catch{complete=false;}}
  index={body,step,colWidth,byPage,overflow};
  if(complete)record.mediaIndex=index;
 }
 return index;
}
// Both lists are subsequences of the original DOM/fragment order. Merge
// lazily so an overflow rectangle cannot lose an equal-height tie merely
// because it was placed in a different storage bucket. No sort or copy.
function folioIndexedMediaAnchor(index,physical,origin,mask,right,top,bottom){
 if(!Number.isFinite(origin))return null;
 const candidates=index.byPage.get(physical)||[],overflow=index.overflow;
 let i=0,j=0,node=null,best=Infinity;
 while(i<candidates.length||j<overflow.length){
  const item=j>=overflow.length||(i<candidates.length&&candidates[i].order<overflow[j].order)?candidates[i++]:overflow[j++];
  try{
   // Overflow rectangles may belong to a distant page. Test numeric
   // bounds before walking DOM ancestors for candidates we cannot see.
   if(item.right+origin<=mask+1||item.left+origin>=right-1)continue;
   if(item.bottom<=top+1||item.top>=bottom-1)continue;
   if(!item.el.isConnected||item.el.closest('[hidden],[aria-hidden="true"],[data-folio-popup-note="true"]'))continue;
   const vertical=Math.max(top,item.top);
   if(vertical<best){node=item.el;best=vertical;if(best===top)break;}
  }catch{}
 }
 return node?{node,top:best}:null;
}
// A verified page count can briefly survive a font transition until the
// scheduled reflow. Its old anchor/occupancy geometry is not a certificate
// for the newly rendered glyphs. Do not revive it when fonts settle.
function folioMarkAnchorGeometryUncertain(record){
 if(!record||record.anchorGeometryUncertain)return;
 record.anchorGeometryUncertain=true;
 delete record.textAnchorCache;delete record.mediaIndex;
}
const FOLIO_ANCHOR_CACHE_LIMIT=64;
function folioCachedTextAnchor(record,page,mask){
 const cache=record?.textAnchorCache,item=cache?.get(page);
 if(!item)return null;
 const {node,offset,source}=item;
 if(item.mask!==mask||!node.isConnected||node.ownerDocument!==record.body.ownerDocument||
    !record.body.contains(node)||node.nodeValue!==source||offset>=node.length||
    node.parentElement?.closest('[hidden],[aria-hidden="true"],[data-folio-popup-note="true"],script,style')){
  cache.delete(page);return null;
 }
 cache.delete(page);cache.set(page,item);
 return {doc:node.ownerDocument,node,offset};
}
function folioRememberTextAnchor(record,page,mask,anchor){
 if(!record||!anchor?.node||anchor.node.nodeType!==Node.TEXT_NODE)return;
 const cache=record.textAnchorCache??(record.textAnchorCache=new Map());
 cache.delete(page);cache.set(page,{node:anchor.node,offset:anchor.offset,source:anchor.node.nodeValue,mask});
 while(cache.size>FOLIO_ANCHOR_CACHE_LIMIT)cache.delete(cache.keys().next().value);
}
function visibleReadingAnchor(){
 const frame=$('readerFrame'),doc=frame.contentDocument,body=doc?.body;
 if(!body||!state.book)return null;
 const mask=parseFloat($('folioLeftMask').style.width)||0;
 const pageRecord=folioVerifiedPageRecord(doc);
 // Never trust cached geometry while a font face can still alter line breaks.
 if(doc.fonts?.status==='loading')folioMarkAnchorGeometryUncertain(pageRecord);
 const cacheRecord=pageRecord?.anchorGeometryUncertain||folioIsFixedPage(doc)?null:pageRecord;
 const paging=state.paging,page=paging.page,cached=folioCachedTextAnchor(cacheRecord,page,mask);
 if(cached)return cached;
 let top,bottom,bodyRect,colWidth;
 try{
  top=parseFloat(doc.defaultView.getComputedStyle(body).top)||0;
  bottom=frame.clientHeight-18;
  bodyRect=paging.columns>0?body.getBoundingClientRect():null;
  // Use the calibrated column width rather than redistributing the native
  // multicol box's leftover layout units. Keep the live fallback until the
  // current page map has a valid geometry certificate.
  const pitch=cacheRecord?.paging===paging&&Number.isInteger(paging.columns)&&paging.columns>=1&&paging.columns<=3&&
   Number.isFinite(paging.gap)&&paging.gap>=0?paging.step/paging.columns:NaN;
  colWidth=Number.isFinite(pitch)&&pitch>paging.gap?pitch-paging.gap:
   bodyRect?(bodyRect.width-(paging.columns-1)*paging.gap)/paging.columns:frame.clientWidth;
 }catch{return null;}
 if(!Number.isFinite(top)||!Number.isFinite(bottom)||!Number.isFinite(mask)||
    !Number.isFinite(colWidth)||colWidth<=0||bottom<=top)return null;
 const sampleX=[mask+22,mask+48,mask+Math.min(110,colWidth*.28)];
 let textAnchor=null,textTop=Infinity,glyphRange=null;
 // Neighboring hit-test points can resolve to the same caret (e.g. blank
 // margins or a short line). Reuse only the immediately preceding glyph
 // geometry in this synchronous probe; the point-dependent checks still run.
 let lastGlyphNode=null,lastGlyphOffset=-1,lastGlyphRect=null;
 // Normalize either hit-test API into a plain node/offset pair. The
 // position API needs no temporary Range; the legacy caret Range is local.
 const caretAt=(x,y)=>{
  let caret=null;
  try{
   caret=doc.caretRangeFromPoint?.(x,y);
   if(caret)return {node:caret.startContainer,offset:caret.startOffset};
  }catch{}finally{try{caret?.detach?.()}catch{}}
  try{
   const p=doc.caretPositionFromPoint?.(x,y);
   return p?{node:p.offsetNode,offset:p.offset}:null;
  }catch{return null;}
 };
 // The complete page glyph scan says this spread contains no text.
 // Avoid dozens of caret hit tests when choosing an anchor for an
 // illustration-only page; retain probing for unscanned pages and prose.
 const textPages=cacheRecord?folioTextOccupancyByMap.get(cacheRecord.paging.physicalPages):null;
 try{
 if(!textPages||textPages===true||textPages.has(folioPhysicalPage(state.paging)))
 for(let y=top+15;y<Math.min(bottom,top+250)&&!textAnchor;y+=19){
  for(const x of sampleX){try{
   const caret=caretAt(x,y),node=caret?.node;
   if(!node||node.nodeType!==Node.TEXT_NODE||!node.isConnected||!node.length||
      node.ownerDocument!==doc||!body.contains(node)||!Number.isInteger(caret.offset)||caret.offset<0)continue;
   if(node.parentElement?.closest('[hidden],[aria-hidden="true"],[data-folio-popup-note="true"],script,style'))continue;
   const offset=Math.min(caret.offset,node.length-1);
   if(node!==lastGlyphNode||offset!==lastGlyphOffset){
    const range=glyphRange??(glyphRange=doc.createRange());
    range.setStart(node,offset);range.setEnd(node,offset+1);
    const rect=range.getBoundingClientRect();
    if(!folioAnchorRectValid(rect))continue;
    lastGlyphRect=rect;lastGlyphNode=node;lastGlyphOffset=offset;
   }
   const r=lastGlyphRect;
   if(r.top<top-4||r.top>bottom||Math.abs(r.top-y)>34||r.left<mask-6||r.left>mask+colWidth-4)continue;
   textAnchor={doc,node,offset};textTop=r.top;
   break;
  }catch{
   try{glyphRange?.detach?.()}catch{}glyphRange=null;
   lastGlyphNode=null;lastGlyphOffset=-1;lastGlyphRect=null;
  }}
 }
 }finally{try{glyphRange?.detach?.()}catch{}}
 // If the page begins with readable text, no media geometry reads are needed.
 if(textAnchor&&textTop<top+85){folioRememberTextAnchor(cacheRecord,page,mask,textAnchor);return textAnchor;}
 let mediaNode=null,mediaTop=Infinity;
 const right=mask+Math.max(0,colWidth);
 let mediaIndex;
 try{mediaIndex=folioMediaForReadingPage(doc,body,colWidth,bodyRect,cacheRecord);}catch{return textAnchor;}
 if(mediaIndex?.byPage){
  // The same synchronous probe already verified the page record and read
  // the body's geometry. Do not repeat the layout-key check for media.
  try{
   const origin=bodyRect?.left??body.getBoundingClientRect().left;
   const hit=folioIndexedMediaAnchor(mediaIndex,folioPhysicalPage(state.paging),origin,mask,right,top,bottom);
   if(hit){mediaNode=hit.node;mediaTop=hit.top;}
  }catch{return textAnchor;}
 }else{
  // Identical conservative behavior for ordinary chapters and short lists.
  mediaScan: for(const el of mediaIndex?.smallNodes||body.querySelectorAll('img,svg,video,canvas,table,pre,hr')){try{
   if(el.closest('[hidden],[aria-hidden="true"],[data-folio-popup-note="true"]'))continue;
   const visibility=doc.defaultView.getComputedStyle(el);
   if(visibility.visibility==='hidden'||visibility.display==='none')continue;
   for(const rect of el.getClientRects()){
    if(!folioAnchorRectValid(rect,1)||rect.right<=mask+1||rect.left>=right-1)continue;
    if(rect.bottom<=top+1||rect.top>=bottom-1)continue;
    const vertical=Math.max(top,rect.top);
    if(vertical<mediaTop){
     mediaTop=vertical;mediaNode=el;
     if(mediaTop===top)break mediaScan;
    }
   }
  }catch{}}
 }
 // Prefer the earliest visible content. Preserve text if a media element
 // appears later than the text, including illustrations at the page bottom.
 if(mediaNode&&(!textAnchor||mediaTop<textTop-8))return {doc,node:mediaNode,kind:'element'};
 return textAnchor;
}
// Reuse an unchanged column layout. Fonts, images, notes, and appearance edits
// explicitly invalidate it; a viewport/reading-width change alters the key.
// The WeakMap never retains documents from chapters that have been closed.
// One document-scoped owner for page-index lifecycle. A record certifies
// a specific paging object, body, geometry key and revision, never just a count.
// A completed occupancy scan certifies only the physical map it produced.
// Weak keys release the scan when the corresponding paging object is replaced.
// The contiguous prose certificate needs no duplicate per-page Set.
const folioTextOccupancyByMap=new WeakMap();
// Session-only numeric interning, never a cross-document layout proof.
// A fresh first/last glyph witness is mandatory before calling this helper.
// Identical contiguous maps are immutable geometry values, independent of
// source identity, typography or the process that established continuity.
const folioPageSourceByDoc=new WeakSet();
const folioReusableBoundaries=new Map(),folioBoundaryByMap=new WeakMap();
const folioBoundaryReuseStats={hits:0,misses:0,stores:0,evictions:0};
function folioBindPageSource(doc,prepared){
 if(!prepared?.plainProse||prepared.plainProse.hasAnchorIds||prepared.plainProse.boundedOnly||prepared.css.trim()||prepared.fixedViewport)return;
 folioPageSourceByDoc.add(doc);
}
function folioReuseContinuousBoundaries(rawPages,columns,step,gap){
 // The cache holds only bounded numeric values, including preview and KP
 // maps. A document still needs its own fresh page-index publication.
 const key=Number.isInteger(rawPages)&&rawPages>=2&&rawPages<=20000&&
  Number.isInteger(columns)&&columns>=1&&columns<=3&&Number.isFinite(step)&&step>0&&
  Number.isFinite(gap)&&gap>=0?JSON.stringify([rawPages,columns,step,gap]):null;
 if(key){
  const cached=folioReusableBoundaries.get(key);
  if(cached){
   folioReusableBoundaries.delete(key);folioReusableBoundaries.set(key,cached);
   folioBoundaryReuseStats.hits++;return cached.physicalPages;
  }
  folioBoundaryReuseStats.misses++;
 }
 const pages=Array.from({length:rawPages},(_,i)=>i);
 if(key){
  const boundaries=new FolioPageBoundaries(pages,columns,step,gap);
  folioBoundaryByMap.set(pages,boundaries);folioReusableBoundaries.set(key,boundaries);
  folioBoundaryReuseStats.stores++;
  while(folioReusableBoundaries.size>16){
   folioReusableBoundaries.delete(folioReusableBoundaries.keys().next().value);
   folioBoundaryReuseStats.evictions++;
  }
 }
 return pages;
}
// Geometry-only value object. This is not a certificate that another iframe
// has the same layout. Only a verified document record may publish it.
class FolioPageBoundaries {
 constructor(physicalPages,columns,step,gap){
  this.physicalPages=Object.freeze(physicalPages);
  this.pages=physicalPages.length;this.columns=columns;this.step=step;this.gap=gap;
  this.contiguous=physicalPages[0]===0&&physicalPages.at(-1)===this.pages-1;
  Object.freeze(this);
 }
 physical(index){return this.physicalPages[index]??index}
 logical(physical){
  if(this.contiguous)return clamp(Math.round(physical),0,this.pages-1);
  const spreads=this.physicalPages;let low=0,high=spreads.length-1;
  while(low<high){const mid=(low+high)>>1;if(spreads[mid]<physical)low=mid+1;else high=mid}
  if(low>0&&Math.abs(spreads[low-1]-physical)<Math.abs(spreads[low]-physical))return low-1;
  return low;
 }
 toJSON(){return {v:1,columns:this.columns,step:this.step,gap:this.gap,
  count:this.pages,...(this.contiguous?{}:{physicalPages:[...this.physicalPages]})}}
 // Deliberately not used for cross-document publication: these numbers need
 // a fresh layout certificate before they can become authoritative.
 static fromJSON(data){
  if(!data||data.v!==1||!Number.isInteger(data.columns)||data.columns<1||data.columns>3||
    !Number.isFinite(data.step)||data.step<0||!Number.isFinite(data.gap)||data.gap<0||
    !Number.isSafeInteger(data.count)||data.count<1||data.count>100000||
    (data.step===0&&(data.count!==1||data.columns!==1)))return null;
  let pages;
  if(data.physicalPages===undefined)pages=Array.from({length:data.count},(_,i)=>i);
  else{
   if(!Array.isArray(data.physicalPages)||data.physicalPages.length!==data.count)return null;
   pages=[];
   for(const page of data.physicalPages){
    if(!Number.isSafeInteger(page)||page<0||page>=100000||(pages.length&&page<=pages.at(-1)))return null;
    pages.push(page);
   }
  }
  if(data.step===0&&pages[0]!==0)return null;
  return new FolioPageBoundaries(pages,data.columns,data.step,data.gap);
 }
}
class FolioPageIndexStore {
 constructor(){this.records=new WeakMap()}
 get(doc){return doc?this.records.get(doc):undefined}
 revision(doc){return this.get(doc)?.revision||0}
 status(doc,key,paging){
  const r=this.get(doc);
  if(!r)return 'uninitialized';
  if((r.phase==='verified'||r.phase==='preview')&&(r.key!==key||r.body!==doc.body||r.paging!==paging))return 'stale';
  return r.phase;
 }
 pending(doc){if(doc)this.records.set(doc,{revision:this.revision(doc),phase:'pending'})}
 abandon(doc){if(doc)this.records.set(doc,{revision:this.revision(doc),phase:'uninitialized'})}
 invalidate(doc){
  if(!doc)return;
  const prior=this.get(doc);
  this.records.set(doc,{revision:(prior?.revision||0)+1,
   phase:prior&&prior.phase!=='uninitialized'?'stale':'uninitialized'});
 }
 publish(doc,key,body,paging,complete=true){
  const boundaries=complete&&paging.physicalPages?.length===paging.pages?
   (folioBoundaryByMap.get(paging.physicalPages)||new FolioPageBoundaries(paging.physicalPages,paging.columns,paging.step,paging.gap)):null;
  // Keep the view's mutable current page separate from the numeric map.
  if(boundaries)paging.boundaries=boundaries;
  this.records.set(doc,{revision:this.revision(doc),phase:complete?'verified':'preview',key,body,paging,boundaries});
 }
}
const folioPageIndex=new FolioPageIndexStore();
function folioLayoutVersion(doc){return folioPageIndex.revision(doc)}
function folioCurrentPageIndexStatus(doc=$('readerFrame').contentDocument){
 const frame=$('readerFrame');
 if(!doc||doc!==frame.contentDocument)return 'uninitialized';
 const r=folioPageIndex.get(doc);
 if(!r||(r.phase!=='verified'&&r.phase!=='preview'))return r?.phase||'uninitialized';
 return folioPageIndex.status(doc,folioPageLayoutKey(frame),state.paging);
}
function folioVerifiedPageRecord(doc){
 return folioCurrentPageIndexStatus(doc)==='verified'?folioPageIndex.get(doc):null;
}
function folioPageIndexPending(doc){
 const status=folioCurrentPageIndexStatus(doc);
 return status==='pending'||status==='stale'||status==='preview';
}
function folioReflectPageIndex(doc,pending){
 if(!doc||doc!==$('readerFrame').contentDocument)return;
 const indicator=$('pageIndicator');
 if(pending){if(indicator.getAttribute('aria-busy')!=='true'){indicator.setAttribute('aria-busy','true');indicator.setAttribute('aria-label','Verifying page numbers')}}
 else if(indicator.hasAttribute('aria-busy')){indicator.removeAttribute('aria-busy');indicator.setAttribute('aria-label','Jump to page')}
}
function folioSetPageIndexPending(doc,pending){
 if(pending)folioPageIndex.pending(doc);else folioPageIndex.abandon(doc);
 folioReflectPageIndex(doc,pending);
}
function folioPublishPageIndex(doc,key,body,paging){
 state.paging=paging;
 const complete=folioChapterMountJob?.doc!==doc;
 // Preview maps are also value snapshots. Freezing permits a reusable
 // numeric prefix certificate without trusting mutable arrays.
 if(!complete&&Array.isArray(paging.physicalPages))Object.freeze(paging.physicalPages);
 folioPageIndex.publish(doc,key,body,paging,complete);
 folioReflectPageIndex(doc,!complete);
}
function folioPageJobCurrent(job){
 return !!job&&!job.cancelled&&job.doc===$('readerFrame').contentDocument&&
  job.token===state.renderToken&&job.revision===folioLayoutVersion(job.doc)&&
  job.layoutKey===folioPageLayoutKey($('readerFrame'))&&job.body.isConnected;
}
// v95.43: bounded idle verification of EXACT occupied spreads. The preview
// shows only physical spread zero; total pages are never guessed. Input that
// needs a logical page map drains the same generator synchronously first.
let folioIncrementalPageJob=null;
const folioIncrementalPageStats={started:0,completed:0,cancelled:0,forced:0,iterations:0,environmentRestarts:0};
// A yielded occupancy walk holds visibility decisions and geometric witnesses.
// A DOM mutation or observable CSSOM/font change invalidates the WHOLE walk.
// Compare exact rule text/identities, not a hash. Unreadable/oversized CSS
// cannot certify an asynchronous scan; use the synchronous path instead.
const folioScanFaceFields=['family','style','weight','stretch','unicodeRange','variant','featureSettings','variationSettings','display','ascentOverride','descentOverride','lineGapOverride','sizeAdjust','status'];
function folioScanEnvironment(doc,expected=null){
 try{
  const records=expected?null:[],seen=new Set(),mediaSeen=new Set();let sheets=0,rules=0,chars=0,index=0;
  const put=expected?value=>{if(index>=expected.length||value!==expected[index++])throw Error('scan environment changed');}:value=>{
   if(typeof value==='string'&&(chars+=value.length)>1048576)throw Error('scan environment too large');records.push(value);
  };
  const view=doc.defaultView;
  if(!view||typeof view.matchMedia!=='function'||typeof doc.getAnimations!=='function')return null;
  // CSS text alone cannot detect a changing media-query result or animated geometry.
  // Reject active (including paused/fill) animations rather than mixing time samples.
  if(doc.getAnimations().length)return null;
  put(view.innerWidth);put(view.innerHeight);put(view.devicePixelRatio);put(view.scrollX);put(view.scrollY);
  const media=condition=>{
   if(!condition||mediaSeen.has(condition))return;
   if(mediaSeen.size>=128)throw Error('too many scan media queries');
   mediaSeen.add(condition);put(condition);put(view.matchMedia(condition).matches);
  };
  const nested=(rule,depth)=>{
   if(depth>16)throw Error('scan rule nesting too deep');
   if(rule.type===4)media(rule.conditionText);
   // Count nested rules too: their text is already captured by the outer rule.
   const children=rule.cssRules;
   if(children)for(const child of children){if(++rules>2048)throw Error('too many scan rules');nested(child,depth+1);}
  };
  const visit=(sheet,depth=0)=>{
   if(!sheet||depth>8||seen.has(sheet)||++sheets>64)throw Error('unknown scan stylesheet graph');
   seen.add(sheet);put(sheet);put(!!sheet.disabled);const condition=sheet.media?.mediaText||'';put(condition);media(condition);
   const list=sheet.cssRules;put(list.length);
   for(const rule of list){if(++rules>2048)throw Error('too many scan rules');put(rule.cssText);
    if(rule.type===3){media(rule.media?.mediaText||'');visit(rule.styleSheet,depth+1);}else nested(rule,0);
   }
   seen.delete(sheet);
  };
  put(doc.styleSheets.length);for(const sheet of doc.styleSheets)visit(sheet);
  const adopted=doc.adoptedStyleSheets;put(adopted?.length||0);if(adopted)for(const sheet of adopted)visit(sheet);
  const fonts=doc.fonts;put(fonts);put(fonts?.status||'');
  if(fonts){put(fonts.size);if(fonts.size>256)throw Error('too many scan faces');for(const face of fonts){put(face);for(const key of folioScanFaceFields)put(face[key]);}}
  return expected?index===expected.length:records;
 }catch{return null;}
}
function folioStartScanGuard(job,environment){
 const {doc}=job;job.environment=environment;job.scanDirty=false;
 job.scanObserver=new doc.defaultView.MutationObserver(records=>{if(records.length)job.scanDirty=true;});
 job.scanObserver.observe(doc,{subtree:true,childList:true,characterData:true,attributes:true});
 job.scanFonts=doc.fonts;job.scanFontChanged=()=>{job.scanDirty=true;};
 for(const name of ['loading','loadingdone','loadingerror'])job.scanFonts?.addEventListener(name,job.scanFontChanged);
}
function folioCloseScanGuard(job){
 job.scanObserver?.disconnect();job.scanObserver=null;
 if(job.scanFontChanged)for(const name of ['loading','loadingdone','loadingerror'])job.scanFonts?.removeEventListener(name,job.scanFontChanged);
 job.scanFonts=null;job.scanFontChanged=null;job.environment=null;
}
function folioScanStable(job){
 if(!job.scanObserver||job.scanDirty)return false;
 if(job.doc.body!==job.body||job.scanObserver.takeRecords().length||!folioScanEnvironment(job.doc,job.environment)){
  job.scanDirty=true;return false;
 }
 return true;
}
function folioRestartDirtyScan(job,exact=false){
 if(job!==folioIncrementalPageJob)return;
 folioIncrementalPageStats.environmentRestarts++;
 const {doc,token}=job;
 invalidateFolioPageLayout(doc);
 if(doc!==$('readerFrame').contentDocument||token!==state.renderToken)return;
 if(exact){folioCancelScheduledPagination();paginateChapter(pageFraction(),token,true);}
 else schedulePagination(pageFraction(),token,0);
}
function folioCancelIncrementalPageCallback(job){
 job.ticket=null;
 if(job.idleId!==null){
  if(job.usingIdle&&typeof cancelIdleCallback==='function')cancelIdleCallback(job.idleId);
  else clearTimeout(job.idleId);
  job.idleId=null;
 }
}
function folioCancelIncrementalPageJob(){
 const job=folioIncrementalPageJob;
 if(!job)return;
 folioIncrementalPageJob=null;
 job.cancelled=true;
 folioCancelIncrementalPageCallback(job);
 try{job.scan.return?.();}finally{folioCloseScanGuard(job);}
 // Keep the document pending until a fresh authoritative map is published.
 folioIncrementalPageStats.cancelled++;
}
function folioFinishIncrementalPageJob(job,physicalPages,exact=false){
 if(job!==folioIncrementalPageJob||job.cancelled)return;
 if(!folioPageJobCurrent(job)){folioCancelIncrementalPageJob();return}
 if(!folioScanStable(job)){folioRestartDirtyScan(job,exact);return;}
 folioCloseScanGuard(job);
 folioIncrementalPageJob=null;
 job.ticket=null;job.idleId=null;
 const {doc,body,token,layoutKey,columns,step,gap}=job;
 // The identical occupiedReaderSpreads walker produces the exact same
 // physical page map as v95.42, including publisher blank spreads.
 const at=state.paging.page;
 folioPublishPageIndex(doc,layoutKey,body,{page:0,pages:physicalPages.length,physicalPages,
  columns,step,gap,restore:0});
 goToPage(Math.min(at,state.paging.pages-1),false,true,true);
 folioIndexDeferredImages(doc);
 syncTocHighlight();
 folioScheduleProgressiveWrap(doc,token);
 folioIncrementalPageStats.completed++;
}
function folioDrainIncrementalPageJob(){
 if(folioChapterMountJob?.doc===$('readerFrame').contentDocument)folioCompleteChapterMount(true,true);
 const doc=$('readerFrame').contentDocument;
 let job=folioIncrementalPageJob;
 if(job&&!folioPageJobCurrent(job)){folioCancelIncrementalPageJob();job=null}
 if(job&&!folioScanStable(job)){folioRestartDirtyScan(job,true);return;}
 if(!job){
  // A resize/font/image event may have cancelled the only scan while leaving
  // its preview on screen. Never interpret that preview as a one-page book.
  if(state.book&&doc&&folioPageIndexPending(doc)){
   folioMarkPageIndexUncertain(doc);
   const frame=$('readerFrame');
   if(frame.clientWidth>0&&frame.clientHeight>0){
    folioCancelScheduledPagination();
    paginateChapter(pageFraction(),state.renderToken,true);
   }
  }
  return;
 }
 folioCancelIncrementalPageCallback(job);
 if(job.cancelled)return;
 folioIncrementalPageStats.forced++;
 let result;
 do{result=job.scan.next();folioIncrementalPageStats.iterations++}while(!result.done);
 folioFinishIncrementalPageJob(job,result.value,true);
}
// Before the preview can show physical column zero, prove that it contains
// actual visible text. Publisher break-before rules can deliberately create
// an empty first column: those chapters must use authoritative synchronous
// paging from the start, rather than momentarily displaying a blank screen.
// Eligibility only needs a threshold, not a complete static NodeList.
// Bound JS traversal; on unusual deeply nested markup let the native
// selector perform the exact remaining decision instead.
function folioHasEnoughPageBlocks(body,threshold=350){
 const selector='p,li,blockquote,div,section';
 let count=0,visited=0,node=body.firstElementChild;
 while(node){
  if(node.matches(selector)&&++count>=threshold)return true;
  if(++visited>=2048)return body.querySelectorAll(selector).length>=threshold;
  if(node.firstElementChild){node=node.firstElementChild;continue;}
  while(node!==body&&!node.nextElementSibling)node=node.parentElement;
  node=node===body?null:node.nextElementSibling;
 }
 return false;
}
function folioFirstSpreadHasInk(doc,body,step,origin){
 if(!Number.isFinite(step)||step<=0)return false;
 let range;
 try{
  const walker=doc.createTreeWalker(body,NodeFilter.SHOW_TEXT);
  range=doc.createRange();
  const view=doc.defaultView,left=origin??body.getBoundingClientRect().left;
  if(!Number.isFinite(left))return false;
  for(let i=0;i<48;i++){
   const node=walker.nextNode();if(!node)break;
   const value=node.nodeValue||'',start=value.search(/\S/u);
   if(start<0)continue;
   const parent=node.parentElement;
   if(!parent||parent.closest('script,style,noscript,[hidden],[aria-hidden="true"],[data-folio-popup-note="true"]')||
      ['hidden','collapse'].includes(view.getComputedStyle(parent).visibility))continue;
   const head=value.codePointAt(start)>0xFFFF?2:1;
   range.setStart(node,start);range.setEnd(node,start+head);
   const rect=range.getBoundingClientRect();
   if(!Number.isFinite(rect.left)||!Number.isFinite(rect.width)||!Number.isFinite(rect.height)||rect.width<=0||rect.height<=0)return false;
   return Math.floor((rect.left-left+1)/step)===0;
  }
  return false;
 }catch{return false;}finally{try{range?.detach?.();}catch{}}
}
function folioBeginIncrementalPageJob(doc,body,step,columns,gap,rawPages,token,layoutKey,environment,origin){
 folioCancelIncrementalPageJob();
 // A nonzero saved position requires the finished page index immediately.
 // Do not stage a speculative page for bookmarks, notes or chapter links.
 const job={doc,body,step,columns,gap,token,layoutKey,
  scan:folioOccupiedSpreadsWalk(doc,body,step,origin),revision:folioLayoutVersion(doc),cancelled:false,idleId:null,usingIdle:false,ticket:null,lastScanAt:performance.now()};
 folioIncrementalPageStats.started++;
 state.paging={page:0,pages:1,physicalPages:[0],columns,step,gap,restore:0};
 goToPage(0,false,false,true);
 folioStartScanGuard(job,environment);
 folioIncrementalPageJob=job;
 folioSetPageIndexPending(doc,true);
 updateProgressUI(0,overallProgress(state.chapter,0));
 const valid=()=>folioIncrementalPageJob===job&&folioPageJobCurrent(job);
 const tick=(deadline,ticket)=>{
  if(job.ticket!==ticket)return;
  job.ticket=null;job.idleId=null;
  if(!valid()){if(job===folioIncrementalPageJob){folioCancelIncrementalPageJob();if(doc===$('readerFrame').contentDocument&&token===state.renderToken)schedulePagination(pageFraction(),token,0)}return}
  if(document.visibilityState==='hidden'){job.paused=true;return}
  const begin=performance.now();
  const budget=deadline?.timeRemaining?.()??7;
  const overdue=!!deadline?.didTimeout||begin-job.lastScanAt>=1300;
  if(budget<1&&!overdue){schedule();return;}
  // The exact certificate belongs to the same budget as the scan, not an
  // unaccounted synchronous prelude. Keep one step for starvation protection.
  if(!folioScanStable(job)){folioRestartDirtyScan(job);return;}
  const limit=Math.min(7,overdue?Math.max(1,budget):budget);
  job.lastScanAt=begin;let iterations=0,result;
  do{
   result=job.scan.next();iterations++;folioIncrementalPageStats.iterations++;
   if(result.done){folioFinishIncrementalPageJob(job,result.value);return}
  }while(iterations<12&&performance.now()-begin<limit&&
   (!deadline?.timeRemaining||deadline.timeRemaining()>1));
  schedule();
 };
 const schedule=()=>{
  if(!valid()||job.idleId!==null)return;
  if(document.hidden){job.paused=true;return;}
  job.paused=false;
  const ticket=Symbol();job.ticket=ticket;
  job.usingIdle=typeof requestIdleCallback==='function';
  job.idleId=job.usingIdle?requestIdleCallback(d=>tick(d,ticket),{timeout:1300}):setTimeout(()=>tick(null,ticket),20);
 };
 job.resume=schedule;
 schedule();
}
// Exiting a preview needs only its existing reading anchor, not the complete
// chapter. Keep the source tail detached for non-navigation controls; adjacent
// turns may use the separately verified container-prefix path below.
function folioIsPreviewNonNavigationControl(target){
 // Opening or dismissing an overlay is not a reading-position change.
 // Actual appearance edits, search hits and navigation retain
 // their exact-index paths. Keep this allowlist intentionally narrow.
 return !!target?.closest?.('#folioVirtualDialog,#folioVirtualOptIn,#folioDiskIndexOptIn,#topHome,#homeBrand,#navLibrary,#topSettings,#navSettings,#closeSettings,#topToc,#navContents,#navBookmarks,#closeToc,#tabChapters,#tabBookmarks,#folioTocFilter,#topSearch,#navSearch,#closeSearch,#folioSearchInput,#folioSearchChapter,#pageIndicator,#pageJumpInput,#topBookmark,#progressText,#folioProgressNavigator,#scrim');
}
// Only adjacent turns on a fully measured, certified native container prefix
// may avoid the authoritative chapter drain. The last occupied spread stays
// reserved as a guard; it can change when the deferred source is appended.
// Cache only a numeric certificate for an immutable map, never a document
// or geometry proof. Mutable/unpublished maps are checked without caching.
const folioPreviewPrefixByMap=new WeakMap();
function folioHasContinuousPreviewPrefix(physical,through){
 if(!Array.isArray(physical)||!Number.isInteger(through)||through<0||through>=physical.length)return false;
 let certificate=folioPreviewPrefixByMap.get(physical);
 if(!certificate){
  if(!Object.isFrozen(physical)){for(let i=0;i<=through;i++)if(physical[i]!==i)return false;return true;}
  certificate={prefix:0,blocked:false};folioPreviewPrefixByMap.set(physical,certificate);
 }
 // Extend only as far as the requested guard spread. Subsequent turns
 // within this prefix need no indexed reads, and a known gap stays a gap.
 while(!certificate.blocked&&certificate.prefix<=through){
  const i=certificate.prefix;
  if(physical[i]!==i){certificate.blocked=true;break;}
  certificate.prefix++;
 }
 return through<certificate.prefix;
}
function folioCanTurnContainerPreview(step,allowGuard=false){
 const doc=$('readerFrame').contentDocument,j=folioChapterMountJob,p=state.paging;
 if(!doc||!j?.container||j.doc!==doc||j.token!==state.renderToken||!j.info?.nativePreviewCounts||
    Math.abs(step)!==1||folioVirtualTrial||state.noteReturn||state.tts.mode!=='stopped'||
    !$('ttsDock').hidden||folioReaderNavigationBlocked()||folioIncrementalPageJob||
    doc.fonts?.status!=='loaded'||doc.getElementById('folioRemoteFonts')?.dataset.folioReady==='loading'||
    folioCurrentPageIndexStatus(doc)!=='preview'||!(p.step>0)||
    (state.settings.qualityWrap&&(!j.atomicQuality||!$('folioVirtualOptIn').checked)))return false;
 const target=p.page+step,physical=p.physicalPages;
 return Number.isInteger(target)&&target>=0&&target<p.pages-(allowGuard?0:1)&&
  Array.isArray(physical)&&physical.length===p.pages&&
  folioHasContinuousPreviewPrefix(physical,Math.min(target+1,physical.length-1))&&!doc.getSelection()?.toString()?.trim();
}
// A live prefix is immutable between ordinary page translations. Keep its
// source certificate only until a relevant DOM mutation, and always drain
// queued records before use (including mutations in the same JS task).
function folioDropContainerPreviewBinding(job){
 const binding=job?.previewBinding;if(!binding)return;
 binding.observer.disconnect();job.previewBinding=null;
}
function folioContainerPreviewMutation(job,binding,records){
 if(job.previewBinding!==binding)return;
 // The old structural checker never examined body.style. Normal page
 // translation updates it on every turn; geometry and paging checks remain
 // independent. All descendant attributes and all text/tree changes count.
 if(records.some(r=>r.type!=='attributes'||r.target!==binding.body||r.attributeName!=='style'))
  folioDropContainerPreviewBinding(job);
}
const folioContainerBindingStats={walks:0,hits:0};
function folioContainerPreviewLeaves(job){
 const {doc,info}=job;
 // CSSOM changes need not enqueue DOM mutations. Keep this check live even
 // for a cached source certificate, exactly as for an uncached prefix.
 try{
  if(doc.adoptedStyleSheets?.length)return null;
  for(const sheet of doc.styleSheets){
   if(sheet.ownerNode?.id?.startsWith('folio'))continue;
   if(sheet.cssRules.length)return null;
  }
 }catch{return null;}
 let binding=job.previewBinding;
 if(binding){
  if(binding.body!==doc.body||binding.info!==info||binding.keep!==job.keep||binding.target!==job.target)
   folioDropContainerPreviewBinding(job);
  else folioContainerPreviewMutation(job,binding,binding.observer.takeRecords());
  if(job.previewBinding===binding){folioContainerBindingStats.hits++;return binding.nodes;}
 }
 folioContainerBindingStats.walks++;
 const live=folioWalkCoordinateTree(doc.body,true,false,true,{count:job.keep,lengths:info.lengths,hashes:info.hashes},true);
 if(!live)return null;
 const depth=info.previewInner?info.containerPath.length:0;
 if(!info.coordinateShape.startsWith(depth?live.shape.slice(0,-depth):live.shape))return null;
 // A failed observer installation must not change the previous fallback.
 try{
  binding={body:doc.body,info,keep:job.keep,target:job.target,nodes:live.nodes,observer:null};
  binding.observer=new MutationObserver(records=>folioContainerPreviewMutation(job,binding,records));
  binding.observer.observe(binding.body,{subtree:true,childList:true,characterData:true,attributes:true});
  job.previewBinding=binding;
 }catch{binding?.observer?.disconnect();}
 return live.nodes;
}
// Extend only a certified native prefix, retaining one full guard spread.
// This is an append-only, bounded-growth preview, NOT a virtual page index.
const folioContainerGrowStats={attempted:0,extended:0,blocks:0,rejected:0};
// A short, capped interaction grace period prevents a ready tail from
// immediately monopolising the main thread during consecutive page turns.
const FOLIO_CONTAINER_QUIET_MS=450,FOLIO_CONTAINER_MAX_GRACE_MS=2500;
const folioContainerIdleStats={prefetched:0,rejected:0,delayed:0};
function folioContainerCommitDelay(job,now=performance.now()){
 if(!job.container||!Number.isFinite(job.lastPreviewTurn)||document.hidden)return 0;
 if(!Number.isFinite(job.tailReadyAt))job.tailReadyAt=now;
 return Math.max(0,Math.min(job.lastPreviewTurn+FOLIO_CONTAINER_QUIET_MS-now,
  job.tailReadyAt+FOLIO_CONTAINER_MAX_GRACE_MS-now));
}
function folioCanGrowContainerPreview(step){
 const j=folioChapterMountJob,p=state.paging;
 return step===1&&p.page===p.pages-2&&folioCanTurnContainerPreview(step,true)&&
  !j.extending&&j.keep<FOLIO_CONTAINER_GROW_LIMIT&&j.keep<j.info.blocks-1&&
  !!(j.fragment?.firstElementChild||j.tailHTML);
}
function folioCanNavigateContainerPreview(step){
 return folioCanTurnContainerPreview(step)||folioCanGrowContainerPreview(step);
}
// Check the glyph/inline fragment rectangles of all previously safe spreads,
// relative to the body (so its normal horizontal page translation cancels).
// Never certify the former last spread: it may be completed by the append.
// Compare the second layout directly against the first witness. Include
// newly attached leaves too: any ink entering a previously safe spread
// must reject the append, even if all the old leaves are unchanged.
const folioContainerGeometryStats={captures:0,comparisons:0,rectangles:0,earlyRejects:0};
function folioContainerPrefixGeometry(doc,leaves,limit,expected=null){
 // This is an optional certificate, not a prerequisite for native reading.
 // A disappearing frame or unavailable range must reject the preview and
 // allow the caller to drain the authoritative chapter instead.
 let range=null;
 const out=expected?null:[];
 let at=0;
 if(expected)folioContainerGeometryStats.comparisons++;else folioContainerGeometryStats.captures++;
 try{
  const origin=doc.body.getBoundingClientRect();
  if(!Number.isFinite(origin.left)||!Number.isFinite(origin.top)||!Number.isFinite(limit)||limit<=0)return null;
  range=doc.createRange();
  for(const block of leaves){
   range.selectNodeContents(block);
   for(const r of range.getClientRects()){
    const x=r.left-origin.left;
    if(!Number.isFinite(x)||!Number.isFinite(r.width)||!Number.isFinite(r.height))return null;
    if(r.width<=0||r.height<=0||x>=limit-.01)continue;
    if(at>=96000)return null;
    const a=Math.round(x*64),b=Math.round((r.top-origin.top)*64),c=Math.round(r.width*64),d=Math.round(r.height*64);
    if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||!Number.isSafeInteger(c)||!Number.isSafeInteger(d))return null;
    folioContainerGeometryStats.rectangles++;
    if(expected){
     if(at+4>expected.length||expected[at]!==a||expected[at+1]!==b||expected[at+2]!==c||expected[at+3]!==d){folioContainerGeometryStats.earlyRejects++;return null;}
    }else out.push(a,b,c,d);
    at+=4;
   }
  }
  return expected?(at===expected.length&&at>0?expected:null):(at?out:null);
 }catch{return null;}
 finally{try{range?.detach?.();}catch{/* Optional cleanup must not prevent the fallback. */}}
}
// Inspect only detached, complete units. This must not touch the live
// layout or consume any nodes: a rejected plan still belongs to the drain.
function folioContainerPreviewGrowthPlan(job){
 const source=job.fragment;
 if(!source?.firstElementChild)return null;
 const budget=Math.min(FOLIO_CONTAINER_GROW_BATCH,FOLIO_CONTAINER_GROW_LIMIT-job.keep);
 let count=0,last=null;
 for(const unit of source.children){
  const n=unit.matches('p,h1,h2,h3,h4,h5,h6')?1:unit.querySelectorAll('p,h1,h2,h3,h4,h5,h6').length;
  if(!n||count+n>budget||job.keep+count+n>=job.info.blocks)break;
  count+=n;last=unit;
 }
 return last?{source,count,last}:null;
}
function folioGrowContainerPreview(){
 if(!folioCanGrowContainerPreview(1))return false;
 const job=folioChapterMountJob,doc=job.doc,p=state.paging,leaves=folioContainerPreviewLeaves(job);
 folioContainerGrowStats.attempted++;
 if(!leaves||job.target!==folioContainerPreviewRoot(doc.body,job.info.previewInner?job.info.containerPath:null)){
  folioContainerGrowStats.rejected++;return false;
 }
 // If the detached tail is ready, reject ineligible units before reading
 // any live glyph geometry. Parsing a new chunk may prepare font styles,
 // so keep the original before-parse geometry witness on that path.
 const ready=!!job.fragment?.firstElementChild;
 let plan=ready?folioContainerPreviewGrowthPlan(job):null;
 if(ready&&!plan){folioContainerGrowStats.rejected++;return false;}
 const limit=(p.pages-1)*p.step,geometry=folioContainerPrefixGeometry(doc,leaves,limit);
 if(!geometry){folioContainerGrowStats.rejected++;return false;}
 if(!ready){
  if(job.tailHTML)folioParseTailChunk(job);
  plan=folioContainerPreviewGrowthPlan(job);
 }
 if(!plan){folioContainerGrowStats.rejected++;return false;}
 const {source,count,last}=plan;
 folioCapturePaginationAnchor(doc);
 const anchor=state.readingAnchor,oldPage=p.page,oldKeep=job.keep;
 const extra=doc.createDocumentFragment();
 // Move complete siblings, including the intervening original whitespace.
 // Do not move trailing separators past the cut, which belong to the tail.
 while(source.firstChild){const node=source.firstChild;extra.appendChild(node);if(node===last)break;}
 if(!folioTailFontsCurrent(job))applyScriptFonts(doc,extra);
 job.target.appendChild(extra);job.keep+=count;job.extending=true;
 try{
  invalidateFolioPageLayout(doc);
  paginateChapter(0,job.token,true);
 }finally{job.extending=false;}
 const next=state.paging;
 const compatible=folioChapterMountJob===job&&next.page===oldPage&&next.columns===p.columns&&next.step===p.step&&
  next.pages>p.pages&&folioCurrentPageIndexStatus(doc)==='preview';
 const currentLeaves=compatible?folioContainerPreviewLeaves(job):null;
 const same=!!currentLeaves&&folioContainerPrefixGeometry(doc,currentLeaves,limit,geometry)===geometry;
 if(!same){
  // Preserve the original live anchor for the normal authoritative drain.
  if(anchor?.node?.isConnected)state.readingAnchor={...anchor,folioPage:next.page,folioChapter:state.chapter};
  folioContainerGrowStats.rejected++;return false;
 }
 job.extensions++;folioContainerGrowStats.extended++;folioContainerGrowStats.blocks+=job.keep-oldKeep;
 return true;
}
// A sole direct text node already has the source block's UTF-16 offset.
// Preserve the full source proof for both this path and inline markup.
function folioContainerPreviewAnchorLocation(anchor,doc,leaves,info){
 let range=null;
 try{
  const node=anchor?.node,offset=anchor?.offset??0;
  if(node?.nodeType!==Node.TEXT_NODE||!node.isConnected||node.ownerDocument!==doc||
     !Number.isSafeInteger(offset)||offset<0||offset>node.length)return null;
  const block=node.parentElement?.closest('p,h1,h2,h3,h4,h5,h6'),index=leaves.indexOf(block);
  if(index<0)return null;
  const text=block.textContent;
  if(!text.length||text.length>8192||text.length!==info.lengths[index])return null;
  let sourceOffset=offset;
  if(block.firstChild!==node||block.lastChild!==node){
   range=doc.createRange();range.selectNodeContents(block);range.setEnd(node,offset);
   sourceOffset=range.toString().length;
  }
  const loc=folioSourceBlockLocation(index,text,sourceOffset);
  return loc&&loc.length===info.lengths[index]&&loc.hash===info.hashes[index]?{...loc,tree:info.coordinateTree}:null;
 }catch{return null;}
 finally{try{range?.detach?.();}catch{}}
}
function folioTurnContainerPreview(step){
 if(!folioCanTurnContainerPreview(step)&&(!folioCanGrowContainerPreview(step)||!folioGrowContainerPreview()||!folioCanTurnContainerPreview(step)))return false;
 const job=folioChapterMountJob,doc=job.doc,p=state.paging,target=p.page+step;
 const leaves=folioContainerPreviewLeaves(job);if(!leaves)return false;
 // A tentative translation must not survive a failed hit-test or source
 // proof, including exceptions before the anchor has been constructed.
 const oldPage=p.page;
 let restoreTransform=null,anchor=null,location=null;
 try{
  restoreTransform=FolioCheckpointResearch.saveInlineTransform(doc.body);
  p.page=target;folioSetPageTranslation(doc.body,-folioPhysicalPage(p)*p.step);
  anchor=visibleReadingAnchor();
  if(anchor?.node?.nodeType===Node.TEXT_NODE&&pageForReadingAnchor(anchor,doc,doc.body,p.step,p.pages)===target)
   location=folioContainerPreviewAnchorLocation(anchor,doc,leaves,job.info);
 }catch{/* The authoritative chapter drain remains available. */}
 finally{
  if(!location){p.page=oldPage;try{restoreTransform?.();}catch{/* The drain recomputes layout. */}}
 }
 if(!location)return false;
 cancelFolioAnchorJob();folioSuspendNarrationFollow();folioNavigationRevision++;
 state.readingAnchor={...anchor,folioPage:target,folioChapter:state.chapter};
 folioPreviewReadingPositions.set(doc,{token:state.renderToken,chapter:state.chapter,page:target,location});
 job.lastPreviewTurn=performance.now();
 saveProgress();syncTocHighlight();
 return true;
}
document.addEventListener('pointerdown',event=>{
 if(folioIsPreviewNonNavigationControl(event.target))return;
 const pageButton=event.target?.closest?.('#prevPage,#edgePrev,#nextPage,#edgeNext');
 if(pageButton&&folioCanNavigateContainerPreview(['prevPage','edgePrev'].includes(pageButton.id)?-1:1))return;
 if(folioChapterMountJob?.doc===$('readerFrame').contentDocument)
  folioCompleteChapterMount(true);
},true);
document.addEventListener('keydown',event=>{
 if(folioFilterComposing(event)||event.target?.closest?.('#libraryFilter,#folioBookmarkFilter'))return;
 if(folioVirtualTrial&&event.target?.closest?.('#folioVirtualDialog'))return;
 // Tab changes focus, not the page. Enter/Space on a return control
 // invokes toLibrary(), which captures the anchor before discarding the job.
 if(event.key==='Tab'||(event.key==='Escape'&&(state.drawer||!$('folioProgressNavigator').hidden))||event.target?.closest?.('#folioTocFilter,#folioSearchInput,#folioSearchChapter,#pageJumpInput,#folioProgressRange')||(['Enter',' '].includes(event.key)&&folioIsPreviewNonNavigationControl(event.target)))return;
 const previewStep=['ArrowRight','PageDown'].includes(event.key)?1:['ArrowLeft','PageUp'].includes(event.key)?-1:event.key===' '?(event.shiftKey?-1:1):0;
 if(previewStep&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&folioCanNavigateContainerPreview(previewStep))return;
 if(event.key==='Escape'||event.key.startsWith('Arrow')||
    ['Home','End','PageUp','PageDown',' ','Enter'].includes(event.key)){
  if(folioChapterMountJob?.doc===$('readerFrame').contentDocument)
   folioCompleteChapterMount(true);
 }
},true);
document.addEventListener('visibilitychange',()=>{
 const job=folioIncrementalPageJob;
 if(!job)return;
 if(document.hidden){
  // Retire the queued callback immediately, retaining the scan generator
  // and its environment guard. A callback already queued cannot advance it.
  folioCancelIncrementalPageCallback(job);job.paused=true;
 }else if(job.paused&&job.idleId===null){
  if(folioPageJobCurrent(job))job.resume?.();
  else{folioCancelIncrementalPageJob();schedulePagination(pageFraction(),state.renderToken,0)}
 }
});
function folioMarkPageIndexUncertain(doc){
 if(!doc||doc!==$('readerFrame').contentDocument)return;
 folioReflectPageIndex(doc,true);
 const indicator=$('pageIndicator'),label=`${state.paging.page+1} / …`;
 if(indicator.textContent!==label)indicator.textContent=label;
 if(state.book){
  const next=$('nextPage'),edge=$('edgeNext');
  if(next.disabled)next.disabled=false;
  if(edge.disabled)edge.disabled=false;
 }
}
function invalidateFolioPageLayout(doc=$('readerFrame').contentDocument){
 if(!doc)return;
 folioPageIndex.invalidate(doc);
 // Do not leave a previously verified count exposed after a known mutation.
 if(doc===$('readerFrame').contentDocument&&folioPageIndexPending(doc))folioMarkPageIndexUncertain(doc);
 if(folioIncrementalPageJob?.doc===doc)folioCancelIncrementalPageJob();
 if(folioProgressiveWrapJob?.doc===doc)folioCancelProgressiveWrap();
 folioScrollGeometryEpoch++;
 if(folioCodeFocusJob?.doc===doc)folioCancelCodeFocusJob();
 if(folioTocTarget?.doc===doc)folioTocTarget=null;
}
function folioPageLayoutKey(frame){
 const s=state.settings;
 return [frame.clientWidth,frame.clientHeight,s.fontSize,s.lineHeight,
   s.paragraphSpace,s.pageWidth,s.enFont,s.zhFont,+!!s.forceBookFonts,+!!s.qualityWrap,
   frame.contentWindow?.devicePixelRatio||window.devicePixelRatio||1,folioEffectiveTheme()].join('|');
}
// A chapter's scrollWidth includes publisher min-heights, padding, and empty
// boxes; CSS columns can therefore continue after the last readable element.
// Separate a spread's physical column position from its visible page number.
function folioPhysicalPage(p,index=p.page){return p.boundaries?.physical(index)??p.physicalPages?.[index]??index}
// CSSOM may round the serialization of a large translate3d even when the
// specified CSS numeric value is more precise. Compare that exact value via
// Typed OM where available, without reading computed style or layout.
function folioSetPageTranslation(body,offset){
 const style=body.style,transform=`translate3d(${offset}px, 0px, 0px)`,current=style.transform;
 if(offset===0&&current===transform)return false;
 let exact=null;
 // A different translation on an ordinary page turn needs no Typed OM
 // allocation. Only near-equal serialized values could conceal rounding.
 const match=/^translate3d\(([-+0-9.eE]+)px,\s*0px,\s*0px\)$/.exec(current);
 if(match&&Math.abs(Number(match[1])-offset)<=Math.max(1e-6,Math.abs(offset)*1e-5))try{
  const t=body.attributeStyleMap?.get('transform'),q=t?.[0];
  if(t?.length===1&&q?.x?.unit==='px'&&Number.isFinite(q.x.value)&&
     q.y?.unit==='px'&&q.z?.unit==='px'&&q.y.value===0&&q.z.value===0)exact=q.x.value;
 }catch{/* CSSOM fallback for unsupported Typed OM. */}
 if(exact!==null?exact===offset:current===transform)return false;
 style.transform=transform;return true;
}
function folioLogicalPage(p,physical){
 if(p.boundaries)return p.boundaries.logical(physical);
 const spreads=p.physicalPages;
 if(!spreads?.length)return clamp(physical,0,p.pages-1);
 // Find the first occupied spread at/after the physical position. This also
 // allows links into intentionally empty publisher break areas to be navigated.
 let low=0,high=spreads.length-1;
 while(low<high){const mid=(low+high)>>1;if(spreads[mid]<physical)low=mid+1;else high=mid}
 if(low>0&&Math.abs(spreads[low-1]-physical)<Math.abs(spreads[low]-physical))return low-1;
 return low;
}
function folioPageFromRect(rect,p,left,offset=folioPhysicalPage(p)*p.step){
 return folioPageForPaintedRect(rect,p,left-offset);
}
// Record occupied spreads from rendered glyphs and media rather than box edges.
// getClientRects() of a paragraph/container also includes its blank padding,
// so we deliberately measure *text ranges* and media boxes instead.
// Stylesheet rules can be inserted without replacing the original source or
// changing its block count. Adopted stylesheets are not in document.styleSheets.
function folioOnlyReaderStyleRules(doc){
 try{
  if(doc.adoptedStyleSheets?.length)return false;
  for(const sheet of doc.styleSheets){
   if(sheet.ownerNode?.id?.startsWith('folio'))continue;
   if(sheet.cssRules?.length)return false;
  }
  return true;
 }catch{return false;}
}
// Source eligibility is not a permanent guarantee about the live DOM. A
// same-count replacement or inline block/line style can create empty spreads
// without changing either endpoint. Check structure without measuring boxes.
function folioContinuousLiveBlocks(body){
 if(body.matches('[hidden],[aria-hidden="true"],[data-folio-popup-note="true"],[dir]'))return false;
 for(let node=body.firstChild;node;node=node.nextSibling){
  if(node.nodeType!==Node.ELEMENT_NODE){
   if(node.nodeType!==Node.TEXT_NODE||/[^\t\n\r ]/u.test(node.nodeValue||''))return false;
   continue;
  }
  if(!/^(p|h[1-6])$/.test(node.localName)||node.hasAttribute('hidden')||
     node.getAttribute('aria-hidden')==='true'||node.hasAttribute('dir')||
     node.getAttribute('data-folio-popup-note')==='true'||!node.style||node.style.length)return false;
  if(node.hasAttribute('data-folio-kp')){
   if(!node.childElementCount)return false;
   for(const line of node.children){
    if(!line.style||!line.classList.contains('folio-kp-line')||line.hasAttribute('hidden')||
       line.getAttribute('aria-hidden')==='true'||line.hasAttribute('dir')||
       line.getAttribute('data-folio-popup-note')==='true')return false;
    for(const name of line.style)if(name!=='padding-inline-start'&&name!=='letter-spacing'&&name!=='word-spacing')return false;
   }
  }else{
   const text=node.textContent;
   if(!text.trim()||/[\u2028\u2029]/u.test(text))return false;
   // Native plain prose may only acquire Folio's language spans.
   for(const span of node.children)if(span.localName!=='span'||span.className!=='folio-latin'||span.childElementCount||
     !span.style||span.style.length||span.hasAttribute('hidden')||span.hasAttribute('dir')||span.getAttribute('aria-hidden')==='true'||
     span.getAttribute('data-folio-popup-note')==='true')return false;
  }
 }
 return true;
}
// Reverse document order, bounded to this paragraph. No temporary array
// or full forward text walk when the final inline run is already nonblank.
function folioLastNonblankText(root){
 let node=root.lastChild;
 while(node){
  while(node.lastChild)node=node.lastChild;
  if(node.nodeType===Node.TEXT_NODE&&node.nodeValue?.trim())return node;
  while(node!==root&&!node.previousSibling)node=node.parentNode;
  node=node===root?null:node.previousSibling;
 }
 return null;
}
function folioContinuousTextPages(doc,body,step,rawPages,columns,gap,layoutKey,origin){
 const eligible=folioContiguousProseChapters.get(doc);
 if(!eligible||!Number.isFinite(step)||step<=0||!Number.isInteger(rawPages)||rawPages<2||rawPages>20000||!folioOnlyReaderStyleRules(doc))return null;
 const mount=folioChapterMountJob;
 // The same source certificate covers both native and KP-composed prefixes.
 // KP lines are contiguous block lines, not authored column/page breaks.
 const provenPrefix=mount?.doc===doc&&(!state.settings.qualityWrap||folioProseSourceInfo.get(doc)===mount.info)&&
  mount.info.blocks===eligible.blocks&&body.childElementCount===mount.keep;
 if(body.childElementCount!==eligible.blocks&&!provenPrefix)return null;
 const last=body.lastElementChild,first=body.firstElementChild;
 if(last?.localName!=='p'||!first)return null;
 // A CSS/DOM change after staging must not silently enable this fast path.
 // The source eligibility was verified before script fonts/line wrappers;
 // only Folio-generated inline language spans and KP lines may exist now.
 try{
  const left=origin??body.getBoundingClientRect().left;
  const firstBox=first.getBoundingClientRect();
  if(!Number.isFinite(left)||!Number.isFinite(firstBox.left)||!Number.isFinite(firstBox.width)||!Number.isFinite(firstBox.height)||
     firstBox.width<=0||firstBox.height<=0||Math.floor((firstBox.left-left+1)/step)!==0)return null;
  let rect;
  if(last.hasAttribute('data-folio-kp')){
   const line=last.lastElementChild;
   if(!line?.classList.contains('folio-kp-line'))return null;
   rect=line.getBoundingClientRect();
  }else{
   // Read only the *last visible character*, never all text line fragments.
   const textNode=folioLastNonblankText(last);
   if(!textNode)return null;
   const n=textNode.nodeValue,trimmed=n.trimEnd();
   const range=doc.createRange();
   // Do not split a supplementary Unicode character at the last glyph.
   const low=trimmed.charCodeAt(trimmed.length-1),high=trimmed.charCodeAt(trimmed.length-2);
   const tail=low>=0xDC00&&low<=0xDFFF&&high>=0xD800&&high<=0xDBFF?2:1;
   try{
    range.setStart(textNode,Math.max(0,trimmed.length-tail));
    range.setEnd(textNode,trimmed.length);
    rect=range.getBoundingClientRect();
   }finally{range.detach?.();}
  }
  if(!rect||!Number.isFinite(rect.left)||!Number.isFinite(rect.width)||!Number.isFinite(rect.height)||rect.width<=0||rect.height<=0)return null;
  const lastPhysical=Math.floor((rect.left-left+1)/step);
  // Disagreeing glyph and scrollWidth geometry means an overflow, an unusual
  // column break, or a late style change; fall back to the exact old scan.
  if(lastPhysical!==rawPages-1)return null;
  // Only walk the whole live tree after the cheap geometry certificate has
  // passed. A scroll-width mismatch already requires the exact fallback.
  // Both checks remain synchronous and mandatory before publishing a map.
  if(!folioContinuousLiveBlocks(body))return null;
  // Only after the existing fresh first/last glyph continuity certificate.
  const pages=folioReuseContinuousBoundaries(rawPages,columns,step,gap);
  folioTextOccupancyByMap.set(pages,true);
  return pages;
 }catch{return null}
}
function* folioOccupiedSpreadsWalk(doc,body,step,origin){
 const filled=new Set(),textFilled=new Set(),view=doc.defaultView;
 // Project glyphs from the actual body rectangle, just as reading anchors
 // and TOC targets do. CSS left is not necessarily the used screen position.
 // Pagination supplies its already measured untransformed origin; direct
 // callers without that witness take one fresh rectangle measurement.
 const left=origin??body.getBoundingClientRect().left;
 // Consecutive glyph fragments in a column commonly share the same x.
 // Reuse only the numeric projection of that exact coordinate, after
 // validating each rectangle's own dimensions. Never cache DOM geometry.
 let projectedLeft=NaN,projectedPage=-1;
 const pageOf=rect=>{
  if(!Number.isFinite(rect.width)||!Number.isFinite(rect.height)||rect.width<=.05||rect.height<=.05)return -1;
  const x=rect.left;
  if(!Number.isFinite(x))return -1;
  if(x===projectedLeft)return projectedPage;
  const physical=Math.floor((x-left+1)/step);
  projectedLeft=x;projectedPage=physical>=0&&physical<100000?physical:-1;
  return projectedPage;
 };
 // Rectangles arrive in visual runs. Once a spread has been marked, repeated
 // fragments on that spread cannot add information. Separate the text and
 // media witnesses so a media mark never suppresses a text mark.
 let lastTextPage=-1,lastMediaPage=-1;
 const mark=(rect,isText=false)=>{
  const physical=pageOf(rect);
  if(physical<0)return;
  if(isText){
   if(physical===lastTextPage)return;
   lastTextPage=physical;filled.add(physical);textFilled.add(physical);
  }else{
   if(physical===lastMediaPage)return;
   lastMediaPage=physical;filled.add(physical);
  }
 };
 // Certified intervals already have valid physical indices. Keep the
 // ordinary rectangle hot path unchanged and share its last-page witness.
 const markTextPage=physical=>{
  if(physical===lastTextPage)return;
  lastTextPage=physical;filled.add(physical);textFilled.add(physical);
 };
 // A single chapter-layout walk sees static computed visibility. Inline
 // mixed-script runs often share a parent element; caching only visibility
 // (never glyph geometry) avoids repeated CSSOM reads, and is discarded
 // immediately after this occupancy scan.
 // Author styles can insert page/column breaks inside even ordinary text;
 // never infer physical continuity when those rules may be present.
 const kpNativeOnly=folioOnlyReaderStyleRules(doc);
 const excludedSelector='script,style,noscript,[hidden],[aria-hidden="true"],[data-folio-popup-note="true"]';
 // The explicit DFS never visits descendants of an excluded element.
 // Check root/ancestors once; independent witness/media walks still
 // use their own ancestor tests. The async guard rejects mutations.
 const rootExcluded=!!body.closest(excludedSelector);
 if(rootExcluded&&body.closest('[hidden],[aria-hidden="true"],[data-folio-popup-note="true"]')){
  const pages=[0];folioTextOccupancyByMap.set(pages,textFilled);return pages;
 }
 const visibilityByElement=new WeakMap();
 const visible=(element,style)=>{
  let ok=visibilityByElement.get(element);
  if(ok===undefined){const v=(style||view.getComputedStyle(element)).visibility;ok=v!=='hidden'&&v!=='collapse';visibilityByElement.set(element,ok)}
  return ok;
 };
 const range=doc.createRange();
 let checkpointUnits=0;
 try{
 // For modest paragraphs use the exact fragment scan rather than two
 // endpoint probes; reserve the continuity shortcut for longer text.
 // For uninterrupted native plain text, two actual end-glyph geometries
 // prove the occupied physical column interval without materializing all
 // line fragment rectangles. Rich markup and publisher CSS keep the exact
 // glyph-by-glyph scan. If either endpoint is ambiguous, refuse the shortcut.
 let endpointFirst=0,endpointLast=0;
 const nativeEndpointRange=paragraph=>{
  if(!kpNativeOnly||paragraph.localName!=='p'||
      paragraph.hasAttribute('style')||paragraph.hasAttribute('hidden')||
      paragraph.hasAttribute('dir')||
      rootExcluded)return false;
  const text=paragraph.firstChild;
  if(!text||text.nodeType!==Node.TEXT_NODE||text!==paragraph.lastChild||text.length<512)return false;
  const content=text.nodeValue||'',start=content.search(/\S/u),end=content.trimEnd().length;
  if(start<0||end<=start)return false;
  // Inherited whitespace rules can leave whole columns without glyphs,
  // and nowrap can overflow across columns in a single glyph rectangle.
  // Only ordinary collapsing, wrapping text may certify continuity.
  const style=view.getComputedStyle(paragraph);
  if(!visible(paragraph,style))return false;
  if(style.whiteSpaceCollapse?style.whiteSpaceCollapse!=='collapse'||style.textWrapMode==='nowrap':style.whiteSpace!=='normal')return false;
  // Inline ancestor layout can displace/fragment the first and last glyphs
  // differently from the full Range (e.g. nested columns or transforms).
  // Whitespace-only declarations are already covered by the computed check.
  for(let parent=paragraph.parentElement;parent&&parent!==body;parent=parent.parentElement){
   if(parent.hasAttribute('dir'))return false;
   if(parent.hasAttribute('style'))for(const name of parent.style){
    if(name!=='white-space'&&name!=='white-space-collapse'&&name!=='text-wrap-mode')return false;
   }
  }
  // Body-level inherited typography can also make an endpoint overflow its
  // line box. Keep the certificate restricted to ordinary horizontal text.
  if(style.direction!=='ltr'||style.writingMode!=='horizontal-tb'||
     (parseFloat(style.textIndent)||0)!==0||(parseFloat(style.letterSpacing)||0)!==0||
     (parseFloat(style.wordSpacing)||0)!==0||!(parseFloat(style.fontSize)<=step/4))return false;
  // Unicode line/paragraph separators can break even ordinary wrapping text.
  if(/[\u2028\u2029]/u.test(content))return false;
  const head=content.codePointAt(start)>0xFFFF?2:1;
  range.setStart(text,start);range.setEnd(text,start+head);
  const first=range.getBoundingClientRect();
  const low=content.charCodeAt(end-1),high=content.charCodeAt(end-2);
  const tail=low>=0xDC00&&low<=0xDFFF&&high>=0xD800&&high<=0xDBFF?2:1;
  range.setStart(text,end-tail);range.setEnd(text,end);
  const last=range.getBoundingClientRect();
  const a=Math.floor((first.left-left+1)/step),b=Math.floor((last.left-left+1)/step);
  if(!Number.isFinite(first.width)||!Number.isFinite(last.width)||!Number.isFinite(first.height)||!Number.isFinite(last.height)||
     first.width<=.05||last.width<=.05||first.height<=.05||last.height<=.05||
     !Number.isFinite(a)||!Number.isFinite(b)||a<0||b<a||b-a>2000||b>=100000)return false;
  endpointFirst=a;endpointLast=b;
  return true;
 };
 // A fully selected block Range contains every fully selected descendant
 // text rectangle (CSSOM View), but may also contain hidden text and element
 // boxes. Treat it ONLY as an upper bound on possible text pages. Pages already
 // occupied by verified text need no further evidence. Require an exact
 // visible text-node witness for EVERY new page (at most four). Otherwise
 // retain the original text walk, reusing only exact text measurements from
 // this scan. Never infer continuity or mark an element rectangle.
 const richMeasuredText=new WeakSet();
 function* certifiedRichRange(element){
  if(element.querySelector('p,li,dd,blockquote,figcaption,ol,ul,dl,pre,table,math,svg,img,video,canvas,iframe,ruby,br,script,style,noscript,.folio-kp-line,[data-folio-kp],[hidden],[aria-hidden="true"],[data-folio-popup-note="true"],[style]')||
     element.textContent.length>4096)return false;
  range.selectNodeContents(element);
  const rects=range.getClientRects();
  if(!rects.length||rects.length>96)return false;
  // Most short rich blocks lie entirely on pages witnessed earlier.
  // Allocate missing-page storage only when an actual new page appears.
  // Repeated consecutive projections cannot change either set in this loop.
  let missing=null,lastPage=-1;
  for(const rect of rects){
   if(++checkpointUnits%96===0)yield checkpointUnits;
   const page=pageOf(rect);if(page<0||page===lastPage)continue;
   lastPage=page;
   if(textFilled.has(page))continue;
   (missing??=new Set()).add(page);if(missing.size>4)return false;
  }
  if(lastPage<0)return false;
  if(!missing)return true;
  const walker=doc.createTreeWalker(element,NodeFilter.SHOW_TEXT);
  // Bounded witness lookup. Failure is not a negative visibility decision.
  const limit=missing.size===1?8:16;
  const measured=[];let units=0;
  for(let i=0;i<limit;i++){
   const text=walker.nextNode();if(!text)break;
   if(++checkpointUnits%96===0)yield checkpointUnits;
   const parent=text.parentElement;
   if(!text.nodeValue?.trim()||!parent||parent.closest(excludedSelector)||!visible(parent))continue;
   range.selectNodeContents(text);
   const witnessRects=range.getClientRects();
   // Bound synchronous processing; a large native query still cannot yield.
   units+=witnessRects.length;if(units>96)break;
   let outside=false,lastWitnessPage=-1;
   for(const rect of witnessRects){
    if(++checkpointUnits%96===0)yield checkpointUnits;
    const page=pageOf(rect);if(page<0||page===lastWitnessPage)continue;
    lastWitnessPage=page;
    if(!textFilled.has(page)){
     if(!missing.has(page))outside=true;
     filled.add(page);textFilled.add(page);
    }
    missing.delete(page);
   }
   measured.push(text);
   if(outside)break;
   if(!missing.size)return true;
  }
  // These are the exact same visible text ranges the fallback would mark.
  // Keep the marks and skip only those fully measured nodes in this scan.
  for(const text of measured)richMeasuredText.add(text);
  return false;
 }
 // Keep the cursor outside TreeWalker.acceptNode: a filter callback which
 // marks an entire paragraph cannot yield, so scanning 10,000 eligible <p>
 // nodes would still block the UI in a single nextNode() call. The explicit
 // depth-first cursor can pause after every 96 visited nodes, even when a
 // paragraph was handled as one certified glyph range.
 let node=body.firstChild;
 while(node){
  const current=node;
  let skipChildren=false;
  if(current.nodeType===Node.ELEMENT_NODE){
   const element=current;
   // Attribute-based exclusions apply to the entire subtree. CSS visibility
   // is different: descendants may explicitly restore visibility.
   if(element.matches(excludedSelector)||element.classList?.contains('folio-kp-line'))skipChildren=true;
   else if(/^(P|LI|DD|BLOCKQUOTE|FIGCAPTION)$/u.test(element.tagName)){
    const childCount=element.childElementCount;
    if(childCount===0&&element.tagName==='P'&&nativeEndpointRange(element)){
     for(let page=endpointFirst;page<=endpointLast;page++){
      markTextPage(page);if(++checkpointUnits%96===0)yield checkpointUnits;
     }
     skipChildren=true;
    }else if(childCount<=65&&!element.hasAttribute('data-folio-kp')&&!rootExcluded){
     // Group only native rich text whose descendants cannot hide/displace
     // content. Publisher rich text requires an exact witness instead.
     if((childCount===0||(kpNativeOnly&&!element.querySelector('p,li,dd,blockquote,figcaption,ol,ul,dl,pre,table,math,svg,img,video,canvas,iframe,ruby,br,script,style,noscript,[data-folio-kp],[hidden],[aria-hidden="true"],[data-folio-popup-note="true"],[style]')))&&visible(element)){
      range.selectNodeContents(element);
      for(const rect of range.getClientRects()){
       mark(rect,true);if(++checkpointUnits%96===0)yield checkpointUnits;
      }
      skipChildren=true;
     }else if(!kpNativeOnly&&childCount>0&&(yield* certifiedRichRange(element)))skipChildren=true;
    }
   }
  }else if(current.nodeType===Node.TEXT_NODE && !richMeasuredText.has(current) && current.nodeValue.trim()){
   const parent=current.parentElement;
   if(parent&&!rootExcluded&&visible(parent)){
    range.selectNodeContents(current);
    for(const rect of range.getClientRects()){
     mark(rect,true);if(++checkpointUnits%96===0)yield checkpointUnits;
    }
   }
  }
  if(++checkpointUnits%96===0)yield checkpointUnits;
  if(!skipChildren&&current.firstChild){node=current.firstChild;continue}
  let cursor=current;
  while(cursor&&cursor!==body&&!cursor.nextSibling)cursor=cursor.parentNode;
  node=cursor&&cursor!==body?cursor.nextSibling:null;
 }
 // Knuth–Plass produces a sequence of nonfragmenting block lines. When the
 // chapter has no publisher stylesheet, those generated lines cannot contain
 // author-inserted column/page breaks; the pages between the first and last
 // line of ONE paragraph are therefore occupied. A parent-based pass reduces
 // layout geometry reads from one per line to two per eligible paragraph.
 // The original exact per-line path remains for publisher CSS or ambiguous
 // line structures. Never infer continuity *between* separate paragraphs.
 const kpParagraphs=body.querySelectorAll('[data-folio-kp]');
 const kpUnsafeSubtrees=new WeakSet();
 // A native chapter without composed paragraphs needs no KP descendant scan.
 if(kpNativeOnly&&kpParagraphs.length)for(const el of body.querySelectorAll('[data-folio-kp] [hidden],[data-folio-kp] [aria-hidden="true"]:not(.folio-kp-ideograph-glue):not(.folio-kp-punct-kern),[data-folio-kp] [style*="break-before"],[data-folio-kp] [style*="break-after"],[data-folio-kp] [style*="page-break"],[data-folio-kp] [style*="column-break"],[data-folio-kp] [style*="visibility" i],[data-folio-kp] [data-folio-popup-note="true"]')){
  // The selector excludes aria-hidden shims generated by the composer.
  const parent=el.closest('[data-folio-kp]');if(parent)kpUnsafeSubtrees.add(parent);
  if(++checkpointUnits%96===0)yield checkpointUnits;
 }
 // Composer-owned line styles adjust inline spacing only. An authored or
 // mutated line with positional/box styles can jump beyond either endpoint
 // or leave empty columns between them; retain the per-line fallback.
 if(kpNativeOnly&&kpParagraphs.length)for(const line of body.querySelectorAll('[data-folio-kp] > .folio-kp-line[style]')){
  for(const name of line.style){
   if(name!=='padding-inline-start'&&name!=='letter-spacing'&&name!=='word-spacing'){
    kpUnsafeSubtrees.add(line.parentElement);break;
   }
  }
  if(++checkpointUnits%96===0)yield checkpointUnits;
 }
 for(const paragraph of kpParagraphs){
  if(++checkpointUnits%96===0)yield checkpointUnits;
  if(paragraph.closest(excludedSelector))continue;
  const lines=paragraph.children;
  let grouped=false;
  if(kpNativeOnly&&lines.length>=3&&
     !paragraph.hasAttribute('hidden')&&!paragraph.hasAttribute('style')&&visible(paragraph)&&
     !paragraph.closest('[style*="column-count"],[style*="column-width"],[style*="column-span"],[style*="break-before"],[style*="break-after"],[style*="page-break"],[style*="writing-mode"]')&&
     !kpUnsafeSubtrees.has(paragraph)&&
     !paragraph.querySelector(':scope > :not(.folio-kp-line)')&&
     lines[0]?.classList.contains('folio-kp-line')&&
     lines[lines.length-1]?.classList.contains('folio-kp-line')){
   const first=lines[0].getBoundingClientRect();
   const last=lines[lines.length-1].getBoundingClientRect();
   const a=Math.floor((first.left-left+1)/step),b=Math.floor((last.left-left+1)/step);
   // An unusually styled, reversed or displaced line cannot certify all
   // intermediate physical pages. Fall back to the exact per-line walk.
   if(Number.isFinite(first.width)&&Number.isFinite(last.width)&&Number.isFinite(first.height)&&Number.isFinite(last.height)&&
      first.width>.05&&last.width>.05&&first.height>.05&&last.height>.05&&
      a>=0&&b>=a&&b-a<=2000&&b<100000){
    for(let page=a;page<=b;page++){
     markTextPage(page);if(++checkpointUnits%96===0)yield checkpointUnits;
    }
    grouped=true;
   }
  }
  if(!grouped)for(const line of lines){
   if(++checkpointUnits%96===0)yield checkpointUnits;
   if(!line.classList.contains('folio-kp-line')||
       line.matches(excludedSelector))continue;
   if(visible(line))mark(line.getBoundingClientRect(),true);
   else{
    // A hidden KP line may contain an explicitly visible child. Count only
    // its actual visible glyphs, not the invisible line's layout box.
    const walker=doc.createTreeWalker(line,NodeFilter.SHOW_TEXT);let text;
    while((text=walker.nextNode())){
     if(++checkpointUnits%96===0)yield checkpointUnits;
     if(!text.nodeValue?.trim()||!text.parentElement||text.parentElement.closest(excludedSelector)||!visible(text.parentElement))continue;
     range.selectNodeContents(text);
     for(const rect of range.getClientRects()){mark(rect,true);if(++checkpointUnits%96===0)yield checkpointUnits;}
    }
   }
  }
 }
 // Illustrated/diagram-only EPUB chapters may have no normal text nodes.
 for(const el of body.querySelectorAll('img,svg,video,canvas,hr')){
  if(++checkpointUnits%96===0)yield checkpointUnits;
  if(el.closest('[hidden],[aria-hidden="true"],[data-folio-popup-note="true"]'))continue;
  if(!visible(el))continue;
  for(const rect of el.getClientRects()){
   mark(rect);if(++checkpointUnits%96===0)yield checkpointUnits;
  }
 }
 // The glyph occupancy pass is already necessary for blank-spread detection.
 // Preserve its text-only subset to skip unnecessary caret hit tests.
 const pages=filled.size?[...filled].sort((a,b)=>a-b):[0];
 folioTextOccupancyByMap.set(pages,textFilled);
 return pages;
 }finally{range.detach?.();}
}
// The same authoritative occupancy algorithm can run synchronously or in
// bounded idle slices; no approximate page bounds enter the finished index.
function occupiedReaderSpreads(doc,body,step,origin){
 const scan=folioOccupiedSpreadsWalk(doc,body,step,origin);
 let result;
 do{result=scan.next()}while(!result.done);
 return result.value;
}
function pageForReadingAnchor(anchor,doc,body,step,pages){
 if(!anchor||anchor.doc!==doc||!anchor.node?.isConnected||!Number.isFinite(step)||step<=0)return null;
 let range=null;
 try{
  const n=anchor.node,p=state.paging;
  if(n.ownerDocument!==doc||!body.contains(n))return null;
  // Body and glyph share the same page translation. The shared converter
  // yields a stable logical page independent of the current GPU transform.
  const origin=body.getBoundingClientRect().left;
  if(!Number.isFinite(origin))return null;
  if(anchor.kind==='element'&&n.nodeType===Node.ELEMENT_NODE){
   // A fragmented table or image can have several boxes. Ignore invalid
   // fragments and use the first reliably painted box in reading order.
   for(const r of n.getClientRects()){
    const page=folioPageForPaintedRect(r,p,origin);
    if(page!==null)return page;
   }
  }else if(n.nodeType===Node.TEXT_NODE&&n.length){
   const offset=anchor.offset??0;
   if(!Number.isFinite(offset))return null;
   range=doc.createRange();const o=Math.min(Math.max(0,Math.trunc(offset)),n.length-1);
   range.setStart(n,o);range.setEnd(n,o+1);
   return folioPageForPaintedRect(range.getBoundingClientRect(),p,origin);
  }
  return null;
 }catch{return null}finally{try{range?.detach?.()}catch{}}
}
// Position probing uses DOM hit-testing. It is needed for exact reflow anchors
// but should not block the frame in which a page-turn transform is painted.
// Coalesce consecutive turns; sample after one paint. A genuine reflow forces
// the latest pending anchor to be captured BEFORE the old layout is changed.
let folioAnchorJob=null;
function cancelFolioAnchorJob(){
 const job=folioAnchorJob;folioAnchorJob=null;
 if(job){if(job.first)cancelAnimationFrame(job.first);if(job.second)cancelAnimationFrame(job.second)}
}
function flushFolioAnchor(allowWindow=true){
 if(folioVirtualTrial&&!folioVirtualTrial.restoring){cancelFolioAnchorJob();return;}
 const job=folioAnchorJob;
 if(!job)return;
 cancelFolioAnchorJob();
 if(job.doc!==$('readerFrame').contentDocument||job.token!==state.renderToken||job.page!==state.paging.page)return;
 state.readingAnchor=visibleReadingAnchor();
 if(state.readingAnchor){
  state.readingAnchor.folioPage=job.page;state.readingAnchor.folioChapter=state.chapter;
  const record=state.progress[state.book?.id];
  if(!folioVirtualTrial&&!state.noteReturn&&record?.chapter===state.chapter&&Math.abs((record.fraction??-1)-pageFraction())<1e-7){
   const location=folioSerializeReadingLocation(state.readingAnchor);
   if(location){record.location=location;deferFolioProgress()}
  }
 }
 syncTocHighlight();
 if(allowWindow&&job.allowWindow&&state.readingAnchor){
  window.FolioKnuthPlass?.prioritizeRefinement?.(job.doc,state.readingAnchor);
  folioMaybeStartReadingWindow(job.doc,job.token);
 }
 return state.readingAnchor;
}
// Independent certificate for fully mounted, unstyled flat prose.
// IDs on blocks retain navigation targets; bounded passive typography in P and H1–H6 elements
// uses the existing rich-text solver. Never grants prefix/append/continuity
// shortcuts, nor accepts publisher CSS or arbitrary inline attributes.
const folioSectionWindowSource=new WeakSet();
function folioWindowSourceBlockAttrs(el){
 for(const a of el.attributes){
  if(a.name==='xmlns'||a.name.startsWith('xmlns:'))continue;
  if(a.name!=='id'||!a.value||a.value.length>256||/\s/u.test(a.value))return false;
 }
 return true;
}
function folioWindowSourceText(el,allowEmphasis){
 // Bound the walk, including empty nodes and deeply nested markup. No inline
 // IDs, links, images, line breaks, attributes or foreign namespaces.
 // Only passive text formatting; exclude q (generated quotes), atomic code and ruby.
 let seen=0,length=0;
 function visit(parent,depth){
  for(let n=parent.firstChild;n;n=n.nextSibling){
   if(++seen>128)return false;
   if(n.nodeType===3){length+=(n.nodeValue||'').length;if(length>2200)return false;continue;}
   if(!allowEmphasis||depth>=4||n.nodeType!==1||n.namespaceURI!=='http://www.w3.org/1999/xhtml'||
      !/^(?:em|strong|b|i|span|u|s|small|cite|dfn|var|mark)$/.test(n.localName)||!folioTrialPlainAttrs(n))return false;
   if(!visit(n,depth+1))return false;
  }
  return true;
 }
 if(!visit(el,0))return null;
 const text=el.textContent||'';
 return text.trim()&&!/[\u0590-\u08ff\u2028-\u202e\u2066-\u2069]/u.test(text)?text:null;
}
function folioInspectSectionWindowSource(doc){
 const body=doc?.body;
 if(!body||body.childElementCount<=800||!folioTrialPlainAttrs(body)||doc.documentElement.hasAttribute('style')||doc.documentElement.hasAttribute('dir')||!folioOnlyReaderStyleRules(doc))return false;
 let paragraphs=0;
 for(let el=body.firstChild;el;el=el.nextSibling){
  if(el.nodeType!==1){if(el.nodeType!==3||/[^\t\n\r ]/u.test(el.nodeValue||''))return false;continue;}
  if(el.namespaceURI!=='http://www.w3.org/1999/xhtml'||!folioWindowSourceBlockAttrs(el))return false;
  const paragraph=el.localName==='p';
  if(!paragraph&&!/^h[1-6]$/.test(el.localName))return false;
  const text=folioWindowSourceText(el,true);
  if(text===null)return false;
  if(paragraph){if(text.length<45)return false;paragraphs++;}
 }
 return paragraphs>800;
}
function folioMaybeStartReadingWindow(doc,token){
 const info=folioProseSourceInfo.get(doc),witness=folioQualityCommitWitness.get(doc),kp=window.FolioKnuthPlass;
 const sectionCandidate=folioSectionWindowSource.has(doc);
 const plainEligible=!!(info&&!info.boundedOnly&&witness&&witness.revision===folioLayoutVersion(doc));
 if(folioVirtualTrial||state.noteReturn||!state.settings.qualityWrap||(!sectionCandidate&&!plainEligible)||
    folioChapterMountJob||folioProgressiveWrapJob||
    folioCurrentPageIndexStatus(doc)!=='verified'||document.visibilityState==='hidden'||folioBackgroundLayoutBusy(doc)||
    doc!==$('readerFrame').contentDocument||token!==state.renderToken)return;
 // A section certificate is independent of the plain-prose certificate.
 // Ask the engine to check local demand first, then authorize actual work
 // against live CSSOM. Do not cache the authorization across page turns.
 // Preserve the plain fallback if both certificates happen to be present.
 const sectioned=sectionCandidate&&(!plainEligible||folioOnlyReaderStyleRules(doc));
 const authorize=sectioned&&!plainEligible?()=>folioOnlyReaderStyleRules(doc):undefined;
 if(kp?.beginReadingWindow?.(doc,state.readingAnchor,{sectionHeadings:sectioned,authorize}))folioScheduleProgressiveWrap(doc,token);
}
function queueFolioAnchor(doc,allowWindow=false){
 cancelFolioAnchorJob();
 const job={doc,page:state.paging.page,token:state.renderToken,first:0,second:0,allowWindow};
 folioAnchorJob=job;
 job.first=requestAnimationFrame(()=>{
  job.first=0;
  if(folioAnchorJob!==job)return;
  job.second=requestAnimationFrame(()=>{job.second=0;if(folioAnchorJob===job)flushFolioAnchor()});
 });
}
// The active page must never be crowded out by speculative image work.
// Page turns still require no DOM geometry reads: the logical spread index is
// updated only by a full (re)pagination, not by each wheel/key event.
const FOLIO_DEFERRED_MAX_ACTIVE=3,FOLIO_DEFERRED_MAX_SPECULATIVE=2;
// Extracting a Blob URL is not the same as decoding a bitmap for display.
// Warm only the current spread and one likely next spread. This work runs
// after the page turn; no frame transform waits on a decode promise.
const FOLIO_DECODE_MAX_PARALLEL=2,FOLIO_DECODE_MAX_PIXELS=4_000_000;
const FOLIO_DECODE_MAX_BYTES=7_000_000;
const folioDeferredImageTrackers=new WeakMap();
// A single budget for intentional bitmap warming across staged and visible
// documents. Count real outstanding decode promises, not display deadlines.
// This limits extra warming, not the browser's own required display decoding.
let folioWarmDecodeCount=0,folioWarmDecodePixels=0;
// One intentional detached-image warmup per Blob URL. Its lease lasts
// until the real decode settles, not merely until the display deadline.
const FOLIO_WARM_DECODE_CANCEL_MS=5000;
const folioDeferredWarmURLs=new Map();
function folioCancelObsoleteWarmDecodes(doc,token,zip){
 // The global map is bounded by the real outstanding decode budget.
 // Ask stale detached images to stop, but never release their leases until
 // decode() settles: cancellation is a browser request, not a proof.
 for(const entry of folioDeferredWarmURLs.values())
  if(entry.doc!==doc||entry.token!==token||entry.zip!==zip)entry.cancel();
}
function folioAcquireWarmDecode(pixels){
 const countLimit=FOLIO_LOW_MEMORY?1:FOLIO_DECODE_MAX_PARALLEL;
 const pixelLimit=FOLIO_LOW_MEMORY?2_000_000:6_000_000;
 if(document.visibilityState==='hidden'||!Number.isFinite(pixels)||pixels<=0||
    pixels>FOLIO_DECODE_MAX_PIXELS||folioWarmDecodeCount>=countLimit||folioWarmDecodePixels+pixels>pixelLimit)return null;
 folioWarmDecodeCount++;folioWarmDecodePixels+=pixels;
 let released=false;
 return ()=>{if(released)return;released=true;folioWarmDecodeCount--;folioWarmDecodePixels-=pixels;};
}
function folioDeferredImageCost(img,path,zip){
 const width=Number(img.getAttribute('width')),height=Number(img.getAttribute('height'));
 const pixels=width>0&&height>0?width*height:0;
 const bytes=zipFile(zip,path)?._data?.uncompressedSize||0;
 return {pixels,bytes};
}
function folioCanSpeculateImage(img,path,zip){
 const {pixels,bytes}=folioDeferredImageCost(img,path,zip);
 return pixels>0&&pixels<=(FOLIO_LOW_MEMORY?1_000_000:FOLIO_DECODE_MAX_PIXELS)&&
   bytes>0&&bytes<=(FOLIO_LOW_MEMORY?1_000_000:FOLIO_DECODE_MAX_BYTES)&&!/\.gif$/i.test(path);
}
function folioDeferredImageWanted(tracker,img,fallbackPage,path,zip){
 // The reservation may have changed while ZIP extraction or decode yielded.
 // Recheck the live page AND its admission policy at every commit path.
 if(!path||img.getAttribute('data-folio-deferred-image')!==path)return false;
 const target=tracker.pages?.get(img)??fallbackPage,current=state.paging.page;
 return target===current||Math.abs(target-current)===1&&folioCanSpeculateImage(img,path,zip);
}
// A completed SVG reservation is not the final raster load. Give the swap
// its own listeners, including cached blobs and errors. Only omit reflow
// when intrinsic dimensions AND observed layout agree with the reservation.
function folioDeferredImageGeometry(doc,img){
 if(!doc.body||!img.isConnected||!img.complete||!img.naturalWidth||!img.naturalHeight)return null;
 try{
  const body=doc.body,b=body.getBoundingClientRect(),r=img.getBoundingClientRect();
  // Hidden or unlaid-out elements cannot certify an unchanged layout.
  if(!(r.width>0)||!(r.height>0)||!(img.naturalWidth>0)||!(img.naturalHeight>0))return null;
  const parent=img.parentElement?.getBoundingClientRect();
  if(!parent||parent.width<0||parent.height<0||body.scrollWidth<0||body.scrollHeight<0)return null;
  const geometry=[img.naturalWidth,img.naturalHeight,r.left-b.left,r.top-b.top,r.width,r.height,
   parent.left-b.left,parent.top-b.top,parent.width,parent.height,body.scrollWidth,body.scrollHeight];
  return geometry.every(Number.isFinite)?geometry:null;
 }catch{return null;}
}
function folioSwapDeferredImage(doc,img,url,token,zip){
 const valid=()=>token===state.renderToken&&zip===state.zip&&img.isConnected&&doc===$('readerFrame').contentDocument;
 if(!valid()||!img.hasAttribute('data-folio-deferred-image'))return;
 // If an earlier media event has already invalidated the same unpublished
 // layout, the queued pagination will measure this image too. Do not force
 // an otherwise redundant synchronous layout before changing its source.
 const before=folioMediaReflowCovered(doc,token)?null:folioDeferredImageGeometry(doc,img);
 const settle=event=>{
  if(!valid()||img.getAttribute('src')!==url){cleanup();return;}
  // An old reservation event can already be queued when the Blob is set.
  // Wait for the requested image's terminal event, not that earlier event.
  if(!img.complete||(event.type==='load'&&img.currentSrc!==url))return;
  cleanup();
  // Recheck at completion: a user turn or an intervening pagination may
  // have published a new layout since the source was changed.
  const covered=folioMediaReflowCovered(doc,token);
  const after=!covered&&before&&event.type==='load'?folioDeferredImageGeometry(doc,img):null;
  if(covered||!before||!after||before.some((value,i)=>value!==after[i]))
   folioMediaReflowScheduler(doc,token)();
 };
 const cleanup=()=>{img.removeEventListener('load',settle);img.removeEventListener('error',settle);};
 img.addEventListener('load',settle);img.addEventListener('error',settle);
 img.decoding='async';img.src=url;
 img.removeAttribute('data-folio-deferred-image');
}
async function folioRevealDeferredImage(doc,img,url,path,tracker,targetPage,token,zip){
 const valid=()=>token===state.renderToken&&zip===state.zip&&img.isConnected&&
   doc===$('readerFrame').contentDocument;
 if(!valid()||document.visibilityState==='hidden')return;
 if(!folioDeferredImageWanted(tracker,img,targetPage,path,zip))return;
 folioCancelObsoleteWarmDecodes(doc,token,zip);
 const current=state.paging.page;
 targetPage=tracker.pages?.get(img)??targetPage;
 const visible=targetPage===current;
 const ahead=targetPage===current+(tracker.direction<0?-1:1);
 const {pixels,bytes}=folioDeferredImageCost(img,path,zip);
 const smallEnough=pixels>0&&pixels<=FOLIO_DECODE_MAX_PIXELS&&
   bytes>0&&bytes<=FOLIO_DECODE_MAX_BYTES;
 const compatible=/\.(?:png|jpe?g|webp|avif)$/i.test(path);
 const canWarm=(visible||ahead&&tracker.decodingAhead<1)&&smallEnough&&compatible&&
   tracker.decoding<FOLIO_DECODE_MAX_PARALLEL&&!folioDeferredWarmURLs.has(url)&&typeof doc.defaultView?.Image==='function';
 const releaseBudget=canWarm?folioAcquireWarmDecode(pixels):null;
 if(releaseBudget){
  tracker.decoding++;
  if(!visible)tracker.decodingAhead++;
  let timeout=0,cancelTimer=0,released=false,cancelRequested=false,releasePin=null,preview=null;
  const cancel=()=>{
   if(released||cancelRequested)return;
   cancelRequested=true;clearTimeout(cancelTimer);cancelTimer=0;
   // Removing the source asks the browser to abort the detached image's
   // decode without requesting another URL or changing the visible image.
   try{preview?.removeAttribute('src');}catch{}
  };
  folioDeferredWarmURLs.set(url,{doc,token,zip,cancel});
  const release=()=>{
   if(released)return;
   released=true;clearTimeout(cancelTimer);cancelTimer=0;preview=null;
   folioDeferredWarmURLs.delete(url);releaseBudget();
   tracker.decoding=Math.max(0,tracker.decoding-1);
   if(!visible)tracker.decodingAhead=Math.max(0,tracker.decodingAhead-1);
   releasePin?.();
  };
  try{
   preview=new doc.defaultView.Image();
   if(typeof preview.decode==='function'){
    // The caller's display pin ends when the reveal returns. A detached
    // bitmap decode can outlive that deadline (or even a page turn), so
    // keep its own pin until the actual promise settles.
    releasePin=folioPinAsset(url);
    preview.decoding='async';
    preview.src=url;
    // The display deadline is short, but Chromium may keep decoding after it.
    // Count the *real* in-flight operation until it settles, to avoid a burst
    // of unbounded decoding during sustained rapid page turns.
    const work=Promise.resolve(preview.decode()).catch(()=>{});
    void work.then(release);
    await Promise.race([
     work,
     new Promise(resolve=>{timeout=setTimeout(()=>{
      resolve();
      if(released||cancelRequested)return;
      if(!valid()||document.visibilityState==='hidden')cancel();
      else cancelTimer=setTimeout(cancel,FOLIO_WARM_DECODE_CANCEL_MS);
     },visible?110:170)})
    ]);
   }else release();
  }catch{release()}finally{clearTimeout(timeout)}
 }
 if(!valid()||document.visibilityState==='hidden'||!folioDeferredImageWanted(tracker,img,targetPage,path,zip))return;
 folioSwapDeferredImage(doc,img,url,token,zip);
}

function folioIndexDeferredImages(doc){
 if(folioProseSourceInfo.has(doc)){folioDeferredImageTrackers.delete(doc);return;}
 const nodes=doc.querySelectorAll('img[data-folio-deferred-image]');
 if(!nodes.length){folioDeferredImageTrackers.delete(doc);return}
 let tracker=folioDeferredImageTrackers.get(doc);
 if(!tracker){tracker={items:[],active:0,speculative:0,decoding:0,decodingAhead:0,token:state.renderToken,zip:state.zip,lastPage:null,direction:0};folioDeferredImageTrackers.set(doc,tracker)}
 const p=state.paging;
 let bodyLeft=null;
 if(p.pages!==1)try{bodyLeft=doc.body.getBoundingClientRect().left;}catch{}
 // If a reflowable chapter occupies a single spread, every image is on
 // reading page zero. Avoid N separate forced-geometry reads and sorting.
 // Fixed-layout chapters already have the same one-page property.
 if(p.pages===1||folioIsFixedPage(doc))tracker.items=Array.from(nodes,node=>({node,page:0}));
 else tracker.items=Array.from(nodes,node=>{
  // Unknown geometry must not poison the sorted page index or prevent
  // other images from loading. Use the existing bounded foreground queue
  // as a conservative fallback; the next pagination measures again.
  let page=null;
  try{page=folioPageForPaintedRect(node.getBoundingClientRect(),p,bodyLeft);}catch{}
  return {node,page:page??p.page};
 }).sort((a,b)=>a.page-b.page);
 tracker.pages=new WeakMap();
 for(const item of tracker.items)tracker.pages.set(item.node,item.page);
 // A new geometry index invalidates every cached page cursor.
 tracker.cursors=new Map();
 tracker.retiredRuns=new Map();
 // A layout-only page renumbering is not a reversal of reading direction.
 // Preserve direction for this document/generation, but reset on recovery
 // or a new book. The next actual navigation can update it normally.
 const sameGeneration=tracker.token===state.renderToken&&tracker.zip===state.zip;
 tracker.token=state.renderToken;tracker.zip=state.zip;
 if(!sameGeneration)tracker.direction=0;
 tracker.lastPage=p.page;
 folioHydrateNearbyImages(doc,p.page);
}
function folioDeferredPageOrder(page,direction){
 return direction>0?[page,page+1,page+2,page-1]:
  direction<0?[page,page-1,page-2,page+1]:[page,page+1,page-1];
}
function folioHydrateNearbyImages(doc,page){
 if(document.visibilityState==='hidden')return;
 const tracker=folioDeferredImageTrackers.get(doc);
 if(!tracker||tracker.token!==state.renderToken||tracker.zip!==state.zip||doc!==$('readerFrame').contentDocument)return;
 if(tracker.lastPage!==null&&page!==tracker.lastPage)tracker.direction=Math.sign(page-tracker.lastPage);
 tracker.lastPage=page;
 const list=tracker.items,zip=tracker.zip,token=tracker.token;
 for(const targetPage of folioDeferredPageOrder(page,tracker.direction)){
  // Only the current and adjacent spreads can start work or promote a ZIP task.
  if(targetPage<0||targetPage>=state.paging.pages||Math.abs(targetPage-page)>1)continue;
  const cursors=tracker.cursors??(tracker.cursors=new Map());
  let low=cursors.get(targetPage);
  if(low===undefined){
   low=0;let high=list.length;
   while(low<high){const mid=(low+high)>>1;if(list[mid].page<targetPage)low=mid+1;else high=mid}
   if(low>=list.length||list[low].page!==targetPage)continue;
   cursors.set(targetPage,low);
  }
  // Cache contiguous terminal runs behind live gaps too. A single slow
  // decode must not force repeated DOM reads for thousands of finished
  // neighbors. Runs are page-local, merged on discovery and absorbed by
  // the existing prefix cursor as soon as the preceding gap settles.
  const retired=tracker.retiredRuns??(tracker.retiredRuns=new Map());
  let runStart=-1,i=low;
  for(;i<list.length&&list[i].page===targetPage;i++){
   const end=retired.get(i);
   if(end!==undefined){
    if(i===low){retired.delete(i);low=end;cursors.set(targetPage,low);}
    else if(runStart<0)runStart=i;
    else retired.delete(i);
    i=end-1;
    continue;
   }
   const img=list[i].node;
   // Only irreversible terminal entries may be skipped. In-flight,
   // disconnected, and speculation-ineligible images must stay revisitable.
   if(img.dataset.folioImageFailed||!img.hasAttribute('data-folio-deferred-image')){
    if(i===low){low++;cursors.set(targetPage,low);}
    else if(runStart<0)runStart=i;
    continue;
   }
   if(runStart>=0){retired.set(runStart,i);runStart=-1;}
   if(!img.isConnected||img.dataset.folioImageDecodePending)continue;
   const path=img.getAttribute('data-folio-deferred-image');
   if(!path)continue;
   if(img.dataset.folioImagePending){
    // An illustration prefetched for another page may now be visible.
    // Promote just its queued ZIP task, never all unrelated prefetch jobs.
    if(targetPage===page&&!img.dataset.folioImagePromoted){
     img.dataset.folioImagePromoted='true';
     void assetURL(path,zip,'foreground').catch(()=>{});
    }
    continue;
   }
   const speculative=targetPage!==page;
   // Do not decompress large/animated assets until they are actually visible.
   // Only the adjacent spread may receive speculative bitmap work.
   if(speculative&&(Math.abs(targetPage-page)!==1||!folioCanSpeculateImage(img,path,zip)))continue;
   if(tracker.active>=(FOLIO_LOW_MEMORY?2:FOLIO_DEFERRED_MAX_ACTIVE)||
      (speculative&&tracker.speculative>=(FOLIO_LOW_MEMORY?1:FOLIO_DEFERRED_MAX_SPECULATIVE)))continue;
   img.dataset.folioImagePending='true';tracker.active++;
   if(speculative)tracker.speculative++;
   void assetURL(path,zip,speculative?'background':'foreground').then(url=>{
    if(token!==state.renderToken||zip!==state.zip||!img.isConnected||doc!==$('readerFrame').contentDocument||
       img.getAttribute('data-folio-deferred-image')!==path)return;
    if(url){
     // Release the decompression slot independently of bitmap decoding.
     // The marker prevents another request while decode-ahead is in flight.
     img.dataset.folioImageDecodePending='true';
     const releaseAsset=folioPinAsset(url);
     void folioRevealDeferredImage(doc,img,url,path,tracker,targetPage,token,zip)
      .catch(()=>{
       if(token!==state.renderToken||zip!==state.zip||!img.isConnected||doc!==$('readerFrame').contentDocument)return;
       if(document.visibilityState!=='hidden'&&folioDeferredImageWanted(tracker,img,targetPage,path,zip))folioSwapDeferredImage(doc,img,url,token,zip);
      })
      .finally(()=>{
       releaseAsset();
       delete img.dataset.folioImageDecodePending;
       if(zip===state.zip&&doc===$('readerFrame').contentDocument)
        folioHydrateNearbyImages(doc,state.paging.page);
      });
    }else img.dataset.folioImageFailed='true';
   }).catch(e=>{
    if(token===state.renderToken&&zip===state.zip&&img.isConnected&&doc===$('readerFrame').contentDocument&&
       img.getAttribute('data-folio-deferred-image')===path)img.dataset.folioImageFailed='true';
    console.debug('Deferred illustration skipped:',e);
   }).finally(()=>{
    delete img.dataset.folioImagePending;
    delete img.dataset.folioImagePromoted;
    tracker.active=Math.max(0,tracker.active-1);
    if(speculative)tracker.speculative=Math.max(0,tracker.speculative-1);
    if(zip===state.zip&&doc===$('readerFrame').contentDocument)
     folioHydrateNearbyImages(doc,state.paging.page);
   });
  }
  if(runStart>=0)retired.set(runStart,i);
 }
}
// Hydration is deliberately restarted only for the currently committed
// chapter; old completions keep their own finally-based cleanup path.
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState!=='hidden'&&state.book&&!$('readerView').hidden&&!folioChapterRequestPending())
  folioHydrateNearbyImages($('readerFrame').contentDocument,state.paging.page);
});
// Delayed location requests may not override a newer navigation, including
// same-spread bookmark restoration and certified preview turns. Reflow-only
// transforms deliberately do not advance the navigation revision.
let folioNavigationRevision=0;
// Distinguish a real page turn from a reflow-only transform. Consecutive
// button/touch turns do not necessarily leave a held-navigation flag set.
const FOLIO_PAGE_TURN_QUIET_MS=120;
const folioLastPageTurns=new WeakMap();
function folioPageTurnQuietDelay(doc,now=performance.now()){
 const at=folioLastPageTurns.get(doc);
 return at===undefined?0:Math.max(0,Math.min(FOLIO_PAGE_TURN_QUIET_MS,at+FOLIO_PAGE_TURN_QUIET_MS-now));
}
function folioNavigationWitness(doc,token){
 return {doc,token,book:state.book,revision:folioNavigationRevision};
}
function folioNavigationWitnessCurrent(witness){
 return !!witness.book&&witness.book===state.book&&witness.token===state.renderToken&&
  witness.doc===$('readerFrame').contentDocument&&witness.revision===folioNavigationRevision&&
  !$('readerView').hidden;
}
function goToPage(target,save=true,preserveAnchor=false,layoutOnly=false){
 if(target>0&&folioChapterMountJob?.doc===$('readerFrame').contentDocument&&!(folioChapterMountJob.extending&&!save))
  folioCompleteChapterMount(true,true);
 if(folioIncrementalPageJob||(save&&folioPageIndexPending($('readerFrame').contentDocument)))folioDrainIncrementalPageJob();
 if(save&&folioPageIndexPending($('readerFrame').contentDocument))return;
 if(!layoutOnly)hideNotePopup();
 if(!layoutOnly&&!$('folioWordCard').hidden)hideWordCard();
 const p=state.paging,doc=$('readerFrame').contentDocument;
 if(!doc?.body)return;
 const nextPage=clamp(Math.round(target),0,p.pages-1);
 if(!layoutOnly){
  folioNavigationRevision++;
  if(nextPage!==p.page)folioLastPageTurns.set(doc,performance.now());
 }
 if(!layoutOnly&&nextPage!==p.page&&window.FolioKnuthPlass?.stats?.(doc)?.readingWindowPending){
  folioCancelProgressiveWrap();window.FolioKnuthPlass.cancelReadingWindow(doc);
 }
 p.page=nextPage;
 if(folioIsFixedPage(doc))folioFitFixedPage(doc);
 else folioSetPageTranslation(doc.body,-folioPhysicalPage(p)*p.step);
 if(preserveAnchor&&state.readingAnchor?.doc===doc&&state.readingAnchor.node?.isConnected){
  cancelFolioAnchorJob();
  if(state.drawer==='toc'&&state.tocTab==='toc')syncTocHighlight();
 }else{
  state.readingAnchor=null;
  queueFolioAnchor(doc,save&&!layoutOnly);
 }
 if(layoutOnly){folioReconcileNotePreview(doc);if(!$('folioWordCard').hidden)folioClampWordCard();}
 folioHydrateNearbyImages(doc,p.page);
 if(save)saveProgress();else updateProgressUI(pageFraction(),overallProgress(state.chapter,pageFraction()));
}
// Manual page intent must supersede a staged chapter request, while layout,
// narration and anchor restoration retain their direct goToPage path.
function folioNavigateVisiblePage(target){
 const pending=folioChapterRequestPending();
 goToPage(target);
 if(!pending)return;
 const here=folioCaptureHistoryPosition();
 void renderChapter(state.chapter,pageFraction(),{location:here?.location});
}
// The page number doubles as a compact jump control, without another toolbar.
// It uses logical visible pages, so hidden/empty physical spreads stay skipped.
function folioJumpToChapterEdge(last=false){
 if(!state.book||folioReaderNavigationBlocked()||state.noteReturn)return;
 folioDrainIncrementalPageJob();
 if(folioPageIndexPending($('readerFrame').contentDocument))return;
 const target=last?state.paging.pages-1:0;
 if(target===state.paging.page&&!folioChapterRequestPending())return;
 // This is an explicit non-linear jump, unlike ordinary page turning.
 // Preserve Back history and keep narration from snapping the view back.
 folioRecordReadingJump(state.chapter,target/Math.max(1,state.paging.pages-1));
 folioSuspendNarrationFollow();
 folioNavigateVisiblePage(target);
}
function openPageJump(){
 if(!state.book||!state.paging.pages)return;
 folioStopPointerNavigation(true);stopFolioHeldNavigation();cancelFolioWheelQueue();
 const doc=$('readerFrame').contentDocument;
 const pending=folioPageIndexPending(doc)||folioChapterMountJob?.doc===doc;
 const input=$('pageJumpInput');
 input.value=String(state.paging.page+1);
 input.maxLength=pending?String(Number.MAX_SAFE_INTEGER).length:String(state.paging.pages).length;
 $('pageIndicator').hidden=true;input.hidden=false;
 input.focus({preventScroll:true});input.select();
}
function closePageJump(commit=false){
 const input=$('pageJumpInput');
 if(input.hidden)return;
 const value=input.value.trim(),target=/^[0-9]+$/.test(value)?Number(value):NaN;
 input.hidden=true;$('pageIndicator').hidden=false;
 // Wake the parked job; its next idle/frame slice rechecks every guard.
 // A subsequent explicit jump can still cancel it before it commits.
 folioProgressiveWrapJob?.pageJumpWake?.();
 if(!commit||!state.book)return;
 if(!Number.isSafeInteger(target)||target<1){notify('Enter a positive whole page number.');return}
 if(target===state.paging.page+1&&!folioChapterRequestPending())return;
 folioDrainIncrementalPageJob();
 if(folioPageIndexPending($('readerFrame').contentDocument)){notify('Page count is not ready. Try again when layout is available.');return}
 if(target>state.paging.pages){notify('Enter a page from 1 to '+state.paging.pages);return}
 if(target-1!==state.paging.page)folioRecordReadingJump(state.chapter,(target-1)/Math.max(1,state.paging.pages-1));
 folioSuspendNarrationFollow();folioNavigateVisiblePage(target-1);
}
// Per-table originals are weakly held; old chapters release their styles on navigation.
const folioTableOriginalWidth=new WeakMap();
// Figures need different rules for a one-line caption and a full paragraph.
// Measure only figure elements (never every image/text node) on real repagination.
// The available height is the actual iframe column height rather than 100vh
// or a hard-coded number of ems. No publisher markup is rewritten.
// The preview decision only needs to know whether any of the first 12
// rows has at least three effective columns. Do not copy a live collection
// of potentially thousands of rows or enumerate cells past that threshold.
function folioTableHasThreeColumns(table){
 const rows=table.rows,limit=Math.min(12,rows.length);
 for(let i=0;i<limit;i++){
  const cells=rows[i].cells;let count=0;
  for(let j=0;j<cells.length;j++){
   count+=Math.min(30,Math.max(1,cells[j].colSpan||1));
   if(count>=3)return true;
  }
 }
 return false;
}
function fitReaderFigures(doc,body){
 const figures=Array.from(doc.body.querySelectorAll('figure')).filter(f=>f.querySelector('img,svg'));
 if(!figures.length)return;
 const win=doc.defaultView;
 const height=Math.max(1,body.clientHeight);
 const px=value=>Math.max(0,parseFloat(value)||0);
 // Batch all writes before measuring: alternating figure writes and caption
 // reads would otherwise force a fresh multicol layout per illustration.
 for(const figure of figures){
  figure.removeAttribute('data-folio-flow-figure');
  figure.style.removeProperty('--folio-figure-image-limit');
 }
 const fontSize=parseFloat(win.getComputedStyle(body).fontSize)||18;
 const buffer=Math.max(14,fontSize*.8);
 const measures=figures.map(figure=>{
  const mediaCount=figure.querySelectorAll('img,svg').length;
  // Multiple media already require flow layout, regardless of caption or
  // box measurements. No synchronous geometry reads are needed for them.
  if(mediaCount>1)return {figure,caption:null,flow:true,available:0};
  const caption=figure.querySelector('figcaption');
  const fs=win.getComputedStyle(figure);
  const overhead=px(fs.paddingTop)+px(fs.paddingBottom)+px(fs.borderTopWidth)+px(fs.borderBottomWidth);
  const captionStyle=caption?win.getComputedStyle(caption):null;
  const captionHeight=caption?Math.max(caption.scrollHeight,caption.offsetHeight)+px(captionStyle.marginTop)+px(captionStyle.marginBottom):0;
  const available=height-overhead-captionHeight-buffer;
  const flow=(caption && (captionHeight>height*.44||available<Math.max(90,height*.20))) ||(!caption&&figure.scrollHeight>height-buffer);
  return {figure,caption,flow,available};
 });
 for(const {figure,caption,flow,available} of measures){
  if(flow)figure.setAttribute('data-folio-flow-figure','');
  else if(caption)figure.style.setProperty('--folio-figure-image-limit',Math.max(80,Math.floor(available))+'px');
 }
}

function folioIsFixedPage(doc){return doc?.documentElement?.dataset?.folioFixedLayout==='true'}
function folioFitFixedPage(doc){
 const root=doc.documentElement,body=doc.body,frame=$('readerFrame');
 const width=Number(root.dataset.folioFixedWidth),height=Number(root.dataset.folioFixedHeight);
 if(!body||!frame.clientWidth||!frame.clientHeight||!(width>0&&height>0))return false;
 // Never upscale beyond native pixels: this keeps covers and diagrams sharp.
 const gutter=Math.min(42,Math.max(12,frame.clientWidth*.045));
 const vGutter=Math.min(28,Math.max(8,frame.clientHeight*.035));
 const scale=Math.min(1,Math.max(.03,Math.min((frame.clientWidth-2*gutter)/width,(frame.clientHeight-2*vGutter)/height)));
 const left=(frame.clientWidth-width*scale)/2,top=(frame.clientHeight-height*scale)/2;
 body.style.transform=`translate3d(${left}px,${top}px,0) scale(${scale})`;
 return {scale,left,top};
}
// Knuth–Plass progressive idle refinement: first paginate with a bounded
// initial budget, then prepare remaining paragraphs in interruption-friendly
// Canvas batches. No page geometry or active text nodes change between slices.
// Commit just once (never while TTS is reading), then repaginate with the
// previous visible reading anchor. Old work is cancelled on every chapter,
// width, typography, or font change via the document/layout generation.
let folioProgressiveWrapJob=null;
function folioCancelProgressiveWrapCallback(job){
 job.ticket=null;
 job.speechWake=null;
 job.pageJumpWake=null;
 if(job.focusWake){
  job.doc.removeEventListener('focusout',job.focusWake);
  job.focusWake=null;
 }
 if(job.selectionWake){
  job.doc.removeEventListener('selectionchange',job.selectionWake);
  job.selectionWake=null;
 }
 if(job.idleId!==null){
  if(job.usesFrame)cancelAnimationFrame(job.idleId);
  else if(job.usesIdle&&typeof cancelIdleCallback==='function')cancelIdleCallback(job.idleId);
  else clearTimeout(job.idleId);
  job.idleId=null;
 }
}
// A single parked-job lifecycle for long-lived interaction guards. Keep
// document-local listeners and the speech stop hook independently removable.
// A captured event must not inspect or resume a superseded document/job.
function folioParkProgressiveWrap(job,next,reason){
 const ticket=Symbol();job.ticket=ticket;
 job.usesFrame=false;job.usesIdle=false;
 const wake=()=>{
  if(job.ticket!==ticket)return;
  folioCancelProgressiveWrapCallback(job);next();
 };
 if(reason==='speech')job.speechWake=wake;
 else if(reason==='pageJump')job.pageJumpWake=wake;
 else if(reason==='focus'){
  job.focusWake=wake;
  job.doc.addEventListener('focusout',wake);
 }else if(reason==='selection'){
  job.selectionWake=()=>{
   if(job.ticket===ticket&&!folioHasTextSelection(job.doc))wake();
  };
  job.doc.addEventListener('selectionchange',job.selectionWake);
 }
 // Some browsers omit events when a selected/focused node is removed.
 job.idleId=setTimeout(wake,1000);
}
// Stop speech wakes only a job parked on the speech guard; the scheduler
// still revalidates the chapter, layout, visibility and all other guards.
function folioWakeProgressiveWrapAfterSpeech(){
 if(state.tts.mode==='stopped')folioProgressiveWrapJob?.speechWake?.();
}
function folioPauseProgressiveWrap(job){
 folioCancelProgressiveWrapCallback(job);
 job.paused=true;
 const flight=job.workerWait;job.workerWait=null;
 // The engine retains the original main-thread frontier on abort. Detach
 // first so the old promise cannot resume the job after visibility changes.
 flight?.controller.abort();
}
function folioCancelProgressiveWrap(){
 const job=folioProgressiveWrapJob;
 if(!job)return;
 job.cancelled=true;
 folioCancelProgressiveWrapCallback(job);
 const worker=job.workerWait;job.workerWait=null;
 worker?.controller.abort();
 window.FolioKnuthPlass?.cancelReadingWindow?.(job.doc);
 folioProgressiveWrapJob=null;
}
function folioRecoverAtomicSourceChange(doc,token){
 // The prepared lines were never attached. Rebuild the native page index
 // from the actual current DOM, without relying on the old source mapping.
 if(doc!==$('readerFrame').contentDocument||token!==state.renderToken||!state.book)return;
 const fraction=pageFraction();
 folioAtomicContainerQuality.delete(doc);folioExtendedSourceInfo.delete(doc);folioSectionWindowSource.delete(doc);
 folioCancelProgressiveWrap();invalidateFolioPageLayout(doc);folioCancelScheduledPagination();
 paginateChapter(fraction,token,false,true);
}
// Only use a larger slice when Chromium actually reports ample idle time.
// Keep the short/timeout budget and the cooperative engine's shared deadline.
// A pending input is advisory; the overdue path must still make progress.
function folioRefineIdleBudget(deadline,elapsed,inputPending=false){
 const idle=deadline?.timeRemaining?.()??12;
 const remaining=Number.isFinite(idle)?Math.max(0,idle):0;
 const overdue=!!deadline?.didTimeout||elapsed>=1200;
 if(inputPending)return overdue?3:0;
 if(remaining<1&&!overdue)return 0;
 if(!deadline||overdue)return Math.max(1,Math.min(12,overdue?Math.max(3,remaining):remaining));
 // Reserve two milliseconds for the callback's validation and bookkeeping
 // when there is room. Small genuine idle windows retain the old behavior.
 return Math.max(1,Math.min(24,remaining>=16?remaining-2:Math.min(12,remaining)));
}
// A background layout commit must not replace text/anchor nodes during an
// active reader interaction. Explicit navigation can still force completion.
function folioHasTextSelection(doc){
 const selection=doc.getSelection?.();
 return !!(selection&&!selection.isCollapsed&&selection.toString().trim());
}
function folioHasProtectedFocus(doc){
 const focused=doc.activeElement;
 return !!(focused&&focused!==doc.body&&focused!==doc.documentElement);
}
function folioBackgroundLayoutBusy(doc,protectSelection=true){
 if(state.tts.mode!=='stopped'||folioReaderNavigationBlocked()||!$('pageJumpInput').hidden||notePreview.pending||
    folioHeldNav.key||folioPointerNav.button||readerWheel.pending||readerWheel.timer)return true;
 if(folioHasProtectedFocus(doc))return true;
 return protectSelection&&folioHasTextSelection(doc);
}
// Yield a ready visual transaction to queued input, but do not starve it
// indefinitely on browsers that continually report pending input. The hard
// navigation, selection, visibility and speech guards remain authoritative.
function folioCommitInputDelay(readyAt,now,inputPending){
 return inputPending&&now-readyAt<350?24:0;
}
