'use strict';
function toggleBookmark(){
 if(!state.book)return;
 const doc=$('readerFrame').contentDocument;
 const preview=folioChapterMountJob?.doc===doc&&state.paging.page===0&&folioCurrentPageIndexStatus()==='preview';
 if(!preview)folioDrainIncrementalPageJob();
 // A temporary non-linear EPUB section has no stable reading-spine index.
 // Saving its temporary index would later point to the wrong chapter.
 if(state.spine[state.chapter]?.folioDetached){notify('Return to the main text before saving a bookmark');return}
 const source=state.bookmarks[state.book.id]||FOLIO_EMPTY_BOOKMARKS,fraction=getPageFraction();
 const context=folioBookmarkPageContext(),index=folioFindChapterBookmark(source,state.chapter,x=>folioBookmarkOnCurrentPage(x,context));
 const items=source.slice();
 if(index>=0){items.splice(index,1);notify('Bookmark removed')}
 else{
  // Exact scanning is done only when the user saves a bookmark, not while turning pages.
  flushFolioAnchor();
  const anchor=visibleReadingAnchor()||state.readingAnchor;
  const location=folioSerializeReadingLocation(anchor);
  const excerpt=folioBookmarkExcerpt(anchor);
  items.push({id:'m-'+Date.now()+'-'+Math.random().toString(36).slice(2,6),chapter:state.chapter,
   fraction,label:chapterTitle(state.chapter),date:Date.now(),...(location?{location}:{}),
   ...(excerpt?{excerpt}:{})});notify('Bookmark saved');
 }
 state.bookmarks[state.book.id]=items;safeSave(STORAGE.bookmarks,state.bookmarks);
 renderBookmarks();setButtonState();
}
// An EPUB can have thousands of TOC anchors pointing into one spine item.
// Build a per-book index only once: page turns and chapter labels must not
// linearly scan every TOC entry. A new parsed TOC array resets the index.
let folioTocIndexedSource=null;
let folioTocIndicesByPath=new Map();
function folioTocIndicesForPath(path){
 if(folioTocIndexedSource!==state.toc){
  folioTocIndexedSource=state.toc;
  folioTocIndicesByPath=new Map();
  for(let i=0;i<state.toc.length;i++){
   const key=state.toc[i].path;
   let ids=folioTocIndicesByPath.get(key);
   if(!ids){ids=[];folioTocIndicesByPath.set(key,ids)}
   ids.push(i);
  }
 }
 return folioTocIndicesByPath.get(path)||[];
}
function chapterTitle(i){
 const s=state.spine[i];if(!s)return '';
 const first=folioTocIndicesForPath(s.path)[0];
 return (first===undefined?null:state.toc[first])?.label||s.label||`Chapter ${i+1}`;
}
// TOC section positions depend on CSS column geometry. Index them once per
// document, sorted by logical page, so an EPUB with hundreds of headings in
// the same XHTML chapter does not linearly scan every heading on page turns.
// The WeakMap owns no live chapter beyond the iframe's lifetime.
// A direct TOC jump should select the requested heading even if the same
// spread begins with text belonging to the previous section.
let folioTocTarget=null;
// Select exactly one entry, based on the chapter and the anchor at the visible page.
// Several TOC subsections commonly link to different #ids in the same XHTML file.
function folioIndexedTocPositions(doc,path,indices){
 const record=folioVerifiedPageRecord(doc);
 if(!record)return [];
 const cache=record.tocIndex;
 if(cache?.toc===state.toc&&cache.path===path&&(!cache.retryAt||performance.now()<cache.retryAt))return cache.groups;
 const byPage=new Map(),byId=new Map();
 let origin;
 try{origin=doc.body.getBoundingClientRect().left}catch{return []}
 if(!Number.isFinite(origin))return [];
 let incomplete=false;
 for(const i of indices){
  const hash=state.toc[i].hash;
  if(!hash)continue;
  let id=hash;
  try{id=decodeURIComponent(hash)}catch{}
  let targetPage=byId.get(id);
  if(targetPage===undefined){
   const target=doc.getElementById(id)||doc.getElementsByName(id)[0]||null;
   const probe={failed:false};
   const page=target?folioElementPageCandidate(target,record.paging,origin,null,probe):null;
   // Empty geometry (e.g. display:none) is not an exception. Only failed
   // probes get a bounded retry, without repeatedly walking a large TOC.
   if(page===null&&probe.failed)incomplete=true;
   targetPage=page===null?null:{target,page};
   byId.set(id,targetPage);
  }
  if(!targetPage)continue;
  let items=byPage.get(targetPage.page);
  if(!items){items=[];byPage.set(targetPage.page,items)}
  // The indices arrive in original navigation order, so each page group
  // is already sorted without an extra full-array sort.
  items.push({index:i,target:targetPage.target});
 }
 // Only distinct page numbers require ordering, normally far fewer than
 // the hundreds of headings in a technical-book chapter.
 const groups=[...byPage].sort((a,b)=>a[0]-b[0]).map(([page,items])=>({page,items}));
 record.tocIndex={toc:state.toc,path,groups,retryAt:incomplete?performance.now()+500:0};
 return groups;
}
function activeTocIndex(){
 const path=state.spine[state.chapter]?.path;
 if(!path||!state.toc.length)return -1;
 const indices=folioTocIndicesForPath(path);
 if(!indices.length)return -1;
 if(indices.length===1)return indices[0];
 const doc=$('readerFrame').contentDocument;
 if(!doc?.body)return indices[0];
 const current=state.paging.page;
 if(folioTocTarget){
  const pin=folioTocTarget;
  if(pin.doc===doc&&pin.chapter===state.chapter&&pin.page===current)return pin.index;
  folioTocTarget=null;
 }
 const groups=folioIndexedTocPositions(doc,path,indices);
 // Upper bound: the last heading group starting on/before this spread.
 let lo=0,hi=groups.length;
 while(lo<hi){const mid=(lo+hi)>>1;if(groups[mid].page<=current)lo=mid+1;else hi=mid}
 const readingNode=state.readingAnchor?.doc===doc&&state.readingAnchor.node?.isConnected
   ?state.readingAnchor.node:null;
 for(let g=lo-1;g>=0;g--){
  const group=groups[g];
  // Only headings starting on the current page require DOM-order testing.
  // For earlier pages, the highest original TOC index always wins a tie.
  if(group.page<current)return group.items[group.items.length-1].index;
  for(let j=group.items.length-1;j>=0;j--){
   const item=group.items[j];
   if(readingNode){
    const relation=item.target.compareDocumentPosition(readingNode);
    if(item.target!==readingNode&&!(relation&Node.DOCUMENT_POSITION_FOLLOWING))continue;
   }
   return item.index;
  }
 }
 return indices[0];
}
// Updating 220 TOC buttons on every page turn creates style invalidations
// even while the drawer is closed. Only the previous and current item can
// change state. The cached element may be disconnected when filtering or
// opening another book, so always locate the current item in the live list.
let folioTocHighlightedElement=null;
function syncTocHighlight(){
 const selected=activeTocIndex();
 if(state.book&&!state.noteReturn){
  const title=state.toc[selected]?.label||chapterTitle(state.chapter);
  const info=$('chapterInfo');
  if(info.textContent!==title)info.textContent=title;
  if(info.title!==title)info.title=title;
  const aria='Current section: '+title;
  if(info.getAttribute('aria-label')!==aria)info.setAttribute('aria-label',aria);
 }
 const list=$('tocList');
 const current=selected<0?null:list.querySelector(`[data-toc="${selected}"]`);
 if(folioTocHighlightedElement&&folioTocHighlightedElement!==current){
  folioTocHighlightedElement.classList.remove('active');
  folioTocHighlightedElement.removeAttribute('aria-current');
 }
 if(current){
  if(!current.classList.contains('active'))current.classList.add('active');
  if(current.getAttribute('aria-current')!=='location')current.setAttribute('aria-current','location');
 }
 folioTocHighlightedElement=current;
}
function folioTocMatchText(text,needle){return String(text||'').normalize('NFKC').toLocaleLowerCase().includes(needle)}
let folioRenderedTocSource=null,folioRenderedTocQuery=null,folioRenderedTocPage=-1,folioTocPage=0;
const FOLIO_TOC_PAGE_SIZE=220;
// One normalized title index and one filtered result per immutable parsed TOC.
// A plain, unfiltered page needs neither an index nor an array of all ordinals.
const FOLIO_TOC_FOLD_MAX_ENTRIES=50000,FOLIO_TOC_FOLD_MAX_UNITS=2*1024*1024;
let folioTocFilterCache=null;
function folioTocFilteredIndices(source,query){
 if(!query)return null;
 let cache=folioTocFilterCache;
 if(!cache||cache.source!==source||cache.length!==source.length){
  cache={source,length:source.length,folded:null,query:null,indices:null};
  folioTocFilterCache=cache;
  if(source.length<=FOLIO_TOC_FOLD_MAX_ENTRIES){
   const folded=[];let units=0;
   for(const entry of source){
    const title=String(entry.label||'').normalize('NFKC').toLocaleLowerCase();
    units+=title.length;
    if(units>FOLIO_TOC_FOLD_MAX_UNITS)break;
    folded.push(title);
   }
   if(folded.length===source.length)cache.folded=folded;
  }
 }
 if(cache.query===query&&cache.indices)return cache.indices;
 const matched=[];
 // A longer normalized query containing the previous query can only narrow
 // the result set. Broadening or replacing it still scans the complete TOC.
 const candidates=cache.query&&cache.indices&&query.includes(cache.query)?cache.indices:null;
 for(let n=0;n<(candidates?candidates.length:source.length);n++){
  const i=candidates?candidates[n]:n;
  if(cache.folded?cache.folded[i].includes(query):folioTocMatchText(source[i].label,query))matched.push(i);
 }
 cache.query=query;cache.indices=matched;return matched;
}
function folioReleaseToc(){
 folioTocFilterCache=null;
 folioTocTarget=null;folioTocIndexedSource=null;folioTocIndicesByPath.clear();
 folioRenderedTocSource=null;folioRenderedTocQuery=null;folioRenderedTocPage=-1;folioTocPage=0;
 folioTocHighlightedElement=null;$('tocList').replaceChildren();
 $('folioTocFilter').value='';$('folioTocClear').hidden=true;$('folioTocPager').hidden=true;
 $('folioTocFilterCount').textContent='';
}
// Keep only the rendered page, reusing unchanged elements across filters and
// edits. The markup snapshot is independent of transient active/focus state.
const folioDrawerRowMarkup=new WeakMap();
function folioReconcileDrawerRows(host,rows){
 const wanted=new Set(rows.map(row=>row.key)),existing=new Map();
 for(const el of [...host.children]){
  const key=el.dataset.folioDrawerKey;
  if(!wanted.has(key)||existing.has(key))el.remove();else existing.set(key,el);
 }
 let cursor=host.firstElementChild;
 for(const row of rows){
  let el=existing.get(row.key);
  if(!el||folioDrawerRowMarkup.get(el)!==row.markup){
   const fresh=folioLibraryElement(row.markup);
   fresh.dataset.folioDrawerKey=row.key;folioDrawerRowMarkup.set(fresh,row.markup);
   if(el){if(cursor===el)cursor=fresh;el.replaceWith(fresh);}
   el=fresh;
  }
  if(el!==cursor)host.insertBefore(el,cursor);
  cursor=el.nextElementSibling;
 }
}
function renderTOC(focusCurrent=false){
 const list=$('tocList'),query=($('folioTocFilter').value||'').trim().normalize('NFKC').toLocaleLowerCase();
 // Hidden TOCs can be thousands of entries. First-page text and the topbar
 // current-section label need only the indexed TOC metadata, not 220 offscreen
 // buttons. Defer their DOM creation until the chapter drawer is opened.
 if(state.drawer!=='toc'){
  if(folioRenderedTocSource!==state.toc){
   list.replaceChildren();folioRenderedTocSource=null;
   folioRenderedTocQuery=null;folioRenderedTocPage=-1;folioTocPage=0;folioTocHighlightedElement=null;
  }
  syncTocHighlight();return;
 }
 if(state.tocTab==='bookmarks'){syncTocHighlight();renderBookmarks();return;}
 // Switching chapters or reopening an unchanged drawer must not destroy
 // hundreds of TOC buttons and their focus/scroll position. Book replacement
 // changes the parsed TOC array; filtering changes the normalized query.
 $('folioTocClear').hidden=!$('folioTocFilter').value;
 if(folioRenderedTocSource!==state.toc||folioRenderedTocQuery!==query)folioTocPage=0;
 if(focusCurrent===true&&!query){const current=activeTocIndex();if(current>=0)folioTocPage=Math.floor(current/FOLIO_TOC_PAGE_SIZE);}
 if(folioRenderedTocSource===state.toc&&folioRenderedTocQuery===query&&folioRenderedTocPage===folioTocPage&&list.childNodes.length){
  syncTocHighlight();renderBookmarks();return;
 }
 const matched=folioTocFilteredIndices(state.toc,query);
 const total=matched?matched.length:state.toc.length,limit=FOLIO_TOC_PAGE_SIZE;
 folioTocPage=clamp(folioTocPage,0,Math.max(0,Math.ceil(total/limit)-1));
 const start=folioTocPage*limit,end=Math.min(total,start+limit);
 const matches=[];
 for(let n=start;n<end;n++){const i=matched?matched[n]:n;matches.push({t:state.toc[i],i});}
 $('folioTocPager').hidden=total<=limit;
 $('folioTocPrevious').disabled=start===0;
 $('folioTocNext').disabled=end>=total;
 $('folioTocFilterCount').textContent=total>limit?`${start+1}–${end} of ${total}${query?' matches':' entries'}`:query?`${total} match${total===1?'':'es'}`:`${total} ${total===1?'entry':'entries'}`;
 if(folioRenderedTocSource!==state.toc){list.replaceChildren();folioTocHighlightedElement=null;}
 const rows=matches.map(({t,i})=>({key:`toc:${i}`,markup:
  t.heading?`<div class="toc-heading" role="heading" aria-level="${Math.min(6,(t.depth||0)+2)}" style="padding-left:${12+Math.min(t.depth||0,5)*16}px">${escapeHTML(t.label)}</div>`:
  `<button class="toc-item" data-toc="${i}" style="padding-left:${12+Math.min(t.depth||0,5)*16}px">${escapeHTML(t.label)}</button>`}));
 if(!rows.length)rows.push({key:'empty',markup:`<p class="drawer-empty">${query?'No matching chapter titles.':'This book has no table of contents.'}</p>`});
 else if(total>limit&&start===0)rows.push({key:'hint',markup:'<p class="drawer-empty">Showing the first 220 entries. Use the arrows above to browse more.</p>'});
 folioReconcileDrawerRows(list,rows);
 list.closest('.drawer-body').scrollTop=0;
 folioRenderedTocPage=folioTocPage;
 folioRenderedTocSource=state.toc;
 folioRenderedTocQuery=query;
 syncTocHighlight();renderBookmarks();
}
// One delegated listener survives TOC filters and different books. A long
// table of contents no longer allocates one closure per visible entry.
$('tocList').addEventListener('click',event=>{
 const button=event.target?.closest?.('[data-toc]');
 if(!button||!$('tocList').contains(button))return;
 const item=state.toc[Number(button.dataset.toc)];
 if(!item)return;
 // Notes already keep their own temporary return point; don't double-record.
 const index=state.spine.findIndex(x=>x.path===item.path);
 if(index>=0&&!state.noteReturn)folioRecordReadingJump();
 navigateToPath(item.path,item.hash);closeDrawer();
});
const FOLIO_BOOKMARK_BATCH=120;
let folioRenderedBookmarkKey=null,folioRenderedBookmarkViewport=null,folioBookmarkViewBook=null,folioBookmarkPage=0;
// Bookmark writers replace their arrays; cache one sorted view and one query.
// Very large imports retain the original one-shot behaviour.
const FOLIO_EMPTY_BOOKMARKS=Object.freeze([]),FOLIO_BOOKMARK_CACHE_LIMIT=50000;
let folioBookmarkIndexCache=null;
function folioBookmarkItems(source,query){
 const order=(a,b)=>a.chapter-b.chapter||a.fraction-b.fraction;
 const match=x=>folioTocMatchText(x.label,query)||folioTocMatchText(x.excerpt,query);
 if(source.length>FOLIO_BOOKMARK_CACHE_LIMIT){folioBookmarkIndexCache=null;return source.filter(x=>!query||match(x)).sort(order);}
 let c=folioBookmarkIndexCache;
 if(!c||c.source!==source){c={source,sorted:source.slice().sort(order),query:null,filtered:null};folioBookmarkIndexCache=c;}
 if(!query)return c.sorted;
 if(c.query!==query){const candidates=c.query&&c.filtered&&query.includes(c.query)?c.filtered:c.sorted;c.filtered=candidates.filter(match);c.query=query;}
 return c.filtered;
}
function folioBookmarkAccessibleName(item){
 const position=item.estimatedFraction?'Saved character':Math.round(item.fraction*100)+'% of chapter';
 return [item.label,position,item.excerpt].filter(Boolean).join(' · ');
}
function renderBookmarks(){
 const list=$('bookmarkList'),bookId=state.book?.id||'',input=$('folioBookmarkFilter');
 if(folioBookmarkViewBook!==bookId){
  folioBookmarkViewBook=bookId;folioBookmarkPage=0;input.value='';
  list.replaceChildren();folioRenderedBookmarkKey=null;folioRenderedBookmarkViewport=null;folioBookmarkIndexCache=null;folioBookmarkChapterIndex=null;
 }
 if(state.drawer!=='toc'||state.tocTab!=='bookmarks')return;
 const original=state.bookmarks[bookId]||FOLIO_EMPTY_BOOKMARKS,query=input.value.trim().normalize('NFKC').toLocaleLowerCase();
 const items=folioBookmarkItems(original,query);
 const total=items.length;
 folioBookmarkPage=clamp(folioBookmarkPage,0,Math.max(0,Math.ceil(total/FOLIO_BOOKMARK_BATCH)-1));
 const start=folioBookmarkPage*FOLIO_BOOKMARK_BATCH,end=Math.min(total,start+FOLIO_BOOKMARK_BATCH),visible=items.slice(start,end);
 $('folioBookmarkClear').hidden=!input.value;
 $('folioBookmarkPager').hidden=total<=FOLIO_BOOKMARK_BATCH;
 $('folioBookmarkPrevious').disabled=start===0;$('folioBookmarkNext').disabled=end>=total;
 $('folioBookmarkCount').textContent=total>FOLIO_BOOKMARK_BATCH?`${start+1}–${end} of ${total}${query?' matches':' bookmarks'}`:`${total} ${query?(total===1?'match':'matches'):(total===1?'bookmark':'bookmarks')}`;
 const key=JSON.stringify([bookId,query,folioBookmarkPage,visible.map(x=>[x.id,x.label,x.excerpt,x.chapter,x.fraction,x.date,x.estimatedFraction])]);
 if(key===folioRenderedBookmarkKey&&list.childNodes.length)return;
 const viewport=JSON.stringify([bookId,query,folioBookmarkPage]),occurrences=new Map();
 const rows=visible.map(item=>{
  const occurrence=occurrences.get(item.id)||0;occurrences.set(item.id,occurrence+1);
  return {key:JSON.stringify([item.id,occurrence]),markup:`<div class="bookmark-item"><button type="button" class="bookmark-main" data-mark="${escapeHTML(item.id)}" aria-label="Go to bookmark: ${escapeHTML(folioBookmarkAccessibleName(item))}"><strong>${escapeHTML(item.label)}</strong><small>${item.estimatedFraction?'Saved character':Math.round(item.fraction*100)+'% of chapter'} · ${shortDate(item.date)}</small>${item.excerpt?`<span class="bookmark-excerpt">${escapeHTML(item.excerpt)}</span>`:''}</button><button type="button" class="ibtn remove-mark" title="Remove bookmark" aria-label="Remove bookmark: ${escapeHTML(folioBookmarkAccessibleName(item))}" data-delmark="${escapeHTML(item.id)}">${ICON('x','sm')}</button></div>`};
 });
 if(!rows.length)rows.push({key:'empty',markup:`<p class="drawer-empty">${query?'No matching bookmarks.':'Nothing bookmarked yet. Use the bookmark icon while reading to save your place.'}</p>`});
 folioReconcileDrawerRows(list,rows);
 if(viewport!==folioRenderedBookmarkViewport)list.closest('.drawer-body').scrollTop=0;
 folioRenderedBookmarkViewport=viewport;folioRenderedBookmarkKey=key;
}
$('bookmarkList').addEventListener('click',event=>{
 const button=event.target?.closest?.('[data-mark],[data-delmark]');
 if(!state.book||!button||!$('bookmarkList').contains(button))return;
 const items=state.bookmarks[state.book.id]||[],id=button.dataset.mark??button.dataset.delmark;
 const item=items.find(x=>x.id===id);if(!item)return;
 if(button.hasAttribute('data-delmark')){
  const row=button.closest('.bookmark-item'),neighbor=row.nextElementSibling||row.previousElementSibling;
  const nextId=neighbor?.querySelector('[data-delmark]')?.dataset.delmark;
  state.bookmarks[state.book.id]=items.filter(x=>x.id!==id);
  safeSave(STORAGE.bookmarks,state.bookmarks);renderBookmarks();setButtonState();notify('Bookmark removed');
  const next=[...$('bookmarkList').querySelectorAll('[data-delmark]')].find(el=>el.dataset.delmark===nextId);
  (next||$('bookmarkList').querySelector('[data-delmark]')||$('folioBookmarkFilter')).focus({preventScroll:true});
  return;
 }
 folioRecordReadingJump(item.chapter,item.fraction,item.location);stopSpeech();closeDrawer();
 if(item.chapter===state.chapter&&!state.noteReturn&&!folioChapterRequestPending()){
  folioDrainIncrementalPageJob();const doc=$('readerFrame').contentDocument;
  const restored=item.location&&folioRestoreSavedLocation(doc,item.location);
  if(!restored)goToPage(Math.round(item.fraction*Math.max(0,state.paging.pages-1)));
  saveProgress();
 }else void renderChapter(item.chapter,item.fraction,{location:item.location});
});
folioBindCommittedFilter($('folioBookmarkFilter'),()=>{folioBookmarkPage=0;renderBookmarks()});
$('folioBookmarkClear').addEventListener('click',()=>{$('folioBookmarkFilter').value='';folioBookmarkPage=0;renderBookmarks();$('folioBookmarkFilter').focus({preventScroll:true})});
for(const [id,delta] of [['folioBookmarkPrevious',-1],['folioBookmarkNext',1]])$(id).addEventListener('click',()=>{
 folioBookmarkPage+=delta;renderBookmarks();if($(id).disabled)$(delta<0?'folioBookmarkNext':'folioBookmarkPrevious').focus({preventScroll:true});
});
$('bookmarkList').addEventListener('keydown',event=>{
 if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
 const attr=event.target?.hasAttribute('data-delmark')?'data-delmark':'data-mark';
 const items=[...$('bookmarkList').querySelectorAll(`[${attr}]`)];const index=items.indexOf(event.target);if(index<0)return;
 event.preventDefault();event.stopPropagation();
 if(event.key==='ArrowUp'&&index===0){$('folioBookmarkFilter').focus({preventScroll:true});return}
 const next=event.key==='Home'?0:event.key==='End'?items.length-1:clamp(index+(event.key==='ArrowDown'?1:-1),0,items.length-1);
 folioFocusScrollItem($('bookmarkList').closest('.drawer-body'),items[next]);
});
$('folioBookmarkFilter').addEventListener('keydown',event=>{
 if(folioFilterComposing(event))return;
 if(event.key==='Escape'&&event.target.value){event.preventDefault();event.stopPropagation();event.target.value='';folioBookmarkPage=0;renderBookmarks()}
 else if(event.key==='ArrowDown'){const first=$('bookmarkList').querySelector('[data-mark]');if(first){event.preventDefault();folioFocusScrollItem(first.closest('.drawer-body'),first)}}
});
function folioTocKeyboard(event){
 if(!event.target?.matches?.('.toc-item'))return;
 const keys=['ArrowDown','ArrowUp','Home','End'];
 if(!keys.includes(event.key))return;
 const items=[...$('tocList').querySelectorAll('.toc-item:not([disabled])')];
 if(!items.length)return;
 const current=items.indexOf(event.target);
 if(current<0)return;
 event.preventDefault();event.stopPropagation();
 if(event.key==='ArrowUp'&&current===0){$('folioTocFilter').focus({preventScroll:true});return}
 const next=event.key==='Home'?0:event.key==='End'?items.length-1:
  clamp(current+(event.key==='ArrowDown'?1:-1),0,items.length-1);
 folioFocusScrollItem($('tocList').closest('.drawer-body'),items[next]);
}
$('tocList').addEventListener('keydown',folioTocKeyboard);
function switchTocTab(tab){state.tocTab=tab;$('tabChapters').classList.toggle('active',tab==='toc');$('tabBookmarks').classList.toggle('active',tab==='bookmarks');$('tocList').hidden=tab!=='toc';$('bookmarkList').hidden=tab!=='bookmarks';$('folioTocFindWrap').hidden=tab!=='toc';$('folioTocSummary').hidden=tab!=='toc';$('folioBookmarkFindWrap').hidden=tab!=='bookmarks';$('folioBookmarkSummary').hidden=tab!=='bookmarks';$('tabChapters').setAttribute('aria-pressed',String(tab==='toc'));$('tabBookmarks').setAttribute('aria-pressed',String(tab==='bookmarks'));renderTOC()}
function mime(path){return MIME[path.split('.').pop().toLowerCase()]||'application/octet-stream'}
function normalize(path){const out=[];for(const p of path.replace(/\\/g,'/').split('/')){if(!p||p==='.')continue;if(p==='..'){out.pop();continue}out.push(p)}return out.join('/')}
function splitRef(base,href){let value=(href||'').trim();if(/^(?:[a-z][\w+.-]*:|\/\/)/i.test(value))return {external:true,href:value};const [withoutHash,...frag]=value.split('#');let name=withoutHash.split('?')[0];try{name=decodeURIComponent(name)}catch{}const path=name?normalize((base.includes('/')?base.slice(0,base.lastIndexOf('/')+1):'')+name):base;let hash=frag.join('#');try{hash=decodeURIComponent(hash)}catch{}return {path,hash,external:false}}
// ZIP paths are sometimes case-inconsistent. Index once per archive rather
// than scanning every entry for each image, stylesheet and note reference.
const folioArchivePaths=new WeakMap();
function zipFile(zip,path){
 if(!zip)return null;
 const p=normalize(path),exact=zip.file(p)||zip.file(path);
 if(exact)return exact;
 let index=folioArchivePaths.get(zip);
 if(!index){index=new Map();for(const name of Object.keys(zip.files))index.set(name.toLowerCase(),name);folioArchivePaths.set(zip,index)}
 const actual=index.get(p.toLowerCase());return actual?zip.file(actual):null;
}
// EPUB semantics are namespaced; publishers may legally use a prefix other
// than 'epub'. Retain attribute-name fallback for HTML-parsed older books.
function folioEpubType(el){
 if(!el?.getAttribute)return '';
 const direct=el.getAttributeNS?.('http://www.idpf.org/2007/ops','type')||el.getAttribute('epub:type');
 if(direct)return direct;
 // XML serialisation can retain a custom prefix (ops:type) in the HTML
 // iframe while HTML parsing loses its namespaceURI. Validate the prefix
 // against a namespace declaration before accepting its semantic meaning.
 for(const attr of el.attributes){
  const match=/^([A-Za-z_][\w.-]*):type$/.exec(attr.name);
  if(!match)continue;
  const declaration='xmlns:'+match[1];
  for(let parent=el;parent;parent=parent.parentElement)
   if(parent.getAttribute(declaration)==='http://www.idpf.org/2007/ops')return attr.value;
 }
 return '';
}
function getElements(root,local){return Array.from(root.getElementsByTagName('*')).filter(el=>el.localName?.toLowerCase()===local.toLowerCase())}
function firstLocal(root,name){
 // Preserve case-insensitive local-name matching across namespaces and order.
 // Stop at the first match instead of allocating an array of every element.
 const target=name.toLowerCase();
 const walker=(root.ownerDocument||root).createTreeWalker(root,NodeFilter.SHOW_ELEMENT);
 for(let el;el=walker.nextNode();)if(el.localName?.toLowerCase()===target)return el;
 return null;
}
