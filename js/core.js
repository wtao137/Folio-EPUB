'use strict';
// JSZip is needed for EPUB import, backup and recovery, not to paint the
// library's initial screen. Keep the bundled source in a non-executing data
// script until an archive operation starts. The same text also initializes
// the EPUB search worker; no network fetch, CDN, or unsafe EPUB-supplied code.
let folioZipSourcePromise=null,folioZipSourceText='',folioZipLibraryPromise=null;
function folioEnsureZipSource(){
 if(folioZipSourceText)return Promise.resolve(folioZipSourceText);
 if(folioZipSourcePromise)return folioZipSourcePromise;
 folioZipSourcePromise=fetch('./assets/jszip.min.js').then(r=>{
  if(!r.ok)throw new Error('Could not load archive engine');
  return r.text();
 }).then(text=>{folioZipSourceText=text;return text}).catch(err=>{folioZipSourcePromise=null;throw err});
 return folioZipSourcePromise;
}
function folioEnsureZipLibrary(){
 if(window.JSZip)return Promise.resolve(window.JSZip);
 if(folioZipLibraryPromise)return folioZipLibraryPromise;
 folioZipLibraryPromise=folioEnsureZipSource().then(source=>{
  const script=document.createElement('script');
  script.textContent=source;
  document.head.appendChild(script);
  script.remove();
  if(!window.JSZip)throw new Error('Could not initialize the archive engine');
  return window.JSZip;
 }).catch(error=>{folioZipLibraryPromise=null;throw error});
 return folioZipLibraryPromise;
}
let folioTypesetterPromise=null;
function folioLoadScript(src){
 return new Promise((resolve,reject)=>{
  const s=document.createElement('script');
  s.src=src;s.async=false;
  s.onload=()=>resolve();
  s.onerror=()=>reject(new Error('Failed to load '+src));
  document.head.appendChild(s);
 });
}
function folioEnsureTypesetter(){
 if(window.FolioKnuthPlass)return Promise.resolve(window.FolioKnuthPlass);
 if(folioTypesetterPromise)return folioTypesetterPromise;
 folioTypesetterPromise=(async()=>{
  await folioLoadScript('./engine/folio-hyphenation.js');
  await folioLoadScript('./engine/folio-math-spacing.js');
  await folioLoadScript('./engine/folio-knuth-plass.js');
  return window.FolioKnuthPlass;
 })().catch(err=>{folioTypesetterPromise=null;console.warn('Typesetter load warning:',err);return null});
 return folioTypesetterPromise;
}
const $=id=>document.getElementById(id);
const ICON=(name,cls='')=>`<svg class="icon ${cls}"><use href="#i-${name}"/></svg>`;
const STORAGE={settings:'folio.settings.v1',progress:'folio.progress.v1',bookmarks:'folio.bookmarks.v1'};
const DEFAULTS={theme:'light',enFont:'Georgia',zhFont:'Noto Serif SC',forceBookFonts:false,qualityWrap:true,fontSize:20,lineHeight:1.8,paragraphSpace:1.0,pageWidth:1280,rate:1,zhVoice:'',enVoice:'',quickVoice:'auto',librarySort:'recent',libraryStatus:'all',libraryView:'grid',libraryFavorites:[],libraryCollections:[],lastVoiceByLang:{},autoAdvance:true,autoScroll:true,dictBrowserAudio:true,speechFocus:'word-line'};
const PALETTE=['#3f5d52','#7d5c48','#4a5f73','#666b52','#84524c','#5c556e','#365952','#7b6347'];
const MIME={svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',avif:'image/avif',bmp:'image/bmp',css:'text/css',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',otf:'font/otf',mp3:'audio/mpeg',mp4:'video/mp4',m4a:'audio/mp4',ogg:'audio/ogg'};
const state={db:null,library:[],temporary:new Map(),book:null,zip:null,meta:null,manifest:new Map(),svgResourcePaths:new Set(),spine:[],toc:[],chapter:-1,urls:new Map(),chapterCache:new Map(),preparePromises:new Map(),styleCache:new Map(),noteDocCache:new Map(),noteReturn:null,coverUrls:new Map(),loadToken:0,renderToken:0,settings:{...DEFAULTS},progress:{},bookmarks:{},railOpen:false,drawer:null,tocTab:'toc',voices:[],synth:window.speechSynthesis||null,tts:{mode:'stopped',token:0,segments:[],index:0,activeEl:null,selectedEl:null,utterance:null,focusRange:null,focusLine:null,boundarySeen:false},paging:{page:0,pages:1,columns:2,step:0,gap:0,restore:0},resizeTimer:0,toastTimer:0,readingAnchor:null};
const safeParse=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}};
const safeSave=(key,v)=>{try{localStorage.setItem(key,JSON.stringify(v));return true}catch(e){console.warn('Storage error',e);return false}};
const escapeHTML=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function notify(message){const n=$('toast');n.textContent=message;n.classList.add('show');clearTimeout(state.toastTimer);state.toastTimer=setTimeout(()=>n.classList.remove('show'),3200)}
let folioLoadingTimer=0;
function loading(show,message='Opening your book…'){
 clearTimeout(folioLoadingTimer);folioLoadingTimer=0;
 $('loadingText').textContent=message;
 if(!show){$('loading').hidden=true;return;}
 if(!$('loading').hidden)return;
 folioLoadingTimer=setTimeout(()=>{folioLoadingTimer=0;$('loading').hidden=false},140);
}
// Read navigation state before mutating the chrome. Repeated refreshes of the
// same page must not replace text nodes or toggle a disabled boundary twice.
function folioSetDisabled(id,value){const el=$(id);if(el.disabled!==value)el.disabled=value;}
function folioSetText(id,value){const el=$(id);if(el.textContent!==value)el.textContent=value;}
function folioSetAttr(id,name,value){const el=$(id);if(el.getAttribute(name)!==value)el.setAttribute(name,value);}
function setButtonState(indexPending){
 const reading=!!state.book,doc=$('readerFrame').contentDocument;
 const prevDisabled=!reading||(state.chapter===0&&state.paging.page===0);
 const nextDisabled=!reading||(state.chapter===state.spine.length-1&&state.paging.page===state.paging.pages-1&&
  !(indexPending??folioPageIndexPending(doc))&&folioChapterMountJob?.doc!==doc);
 const marked=reading&&hasNearbyBookmark();
 for(const id of ['topToc','topSearch','topBookmark','topTTS','navContents','navSearch','navBookmarks'])folioSetDisabled(id,!reading);
 for(const id of ['prevPage','edgePrev'])folioSetDisabled(id,prevDisabled);
 for(const id of ['nextPage','edgeNext'])folioSetDisabled(id,nextDisabled);
 const remove=$('removeBook');if(remove.hidden!==!reading)remove.hidden=!reading;
 $('topBookmark').classList.toggle('on',marked);
 folioSetAttr('topBookmark','aria-pressed',String(Boolean(marked)));
 folioSetAttr('topBookmark','title',marked?'Remove bookmark':'Bookmark page');
 folioSetAttr('bookmarkUse','href',marked?'#i-bookmark-fill':'#i-bookmark');
 folioRefreshReadingHistory();
}
function shortDate(ts){return ts?new Date(ts).toLocaleDateString(undefined,{month:'short',day:'numeric'}):''}
function colorFor(s){let a=0;for(const c of String(s||''))a=(a*33+c.codePointAt(0))>>>0;return PALETTE[a%PALETTE.length]}
function bookPct(id){const p=state.progress[id];return p?`${Math.round(p.percent||0)}% read`:'Not started'}
function openDB(){return new Promise((resolve,reject)=>{if(!window.indexedDB)return reject(new Error('IndexedDB unavailable'));const req=indexedDB.open('folio.library',1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('books'))req.result.createObjectStore('books',{keyPath:'id'})};req.onerror=()=>reject(req.error);req.onsuccess=()=>resolve(req.result)})}
// A successful IDB request is not a committed transaction: quota, aborts and
// later requests can still roll it back. Never announce a durable write early.
function database(mode,fn){return new Promise((resolve,reject)=>{
 if(!state.db)return reject(new Error('Book storage not available'));
 const tx=state.db.transaction('books',mode);
 let result,request;
 tx.oncomplete=()=>resolve(result);
 tx.onabort=()=>reject(tx.error||new Error('Book storage transaction aborted'));
 tx.onerror=()=>reject(tx.error||request?.error||new Error('Book storage transaction failed'));
 try{
  request=fn(tx.objectStore('books'));
  if(request){request.onsuccess=()=>{result=request.result};request.onerror=()=>reject(request.error||new Error('Book storage request failed'))}
 }catch(error){try{tx.abort()}catch{}reject(error)}
})}
async function refreshLibrary(){if(state.db){try{state.library=await database('readonly',s=>s.getAll())}catch(e){console.warn('Could not read books',e)}}else state.library=[...state.temporary.values()];state.library.sort((a,b)=>(b.lastOpened||0)-(a.lastOpened||0));renderLibrary();updateStorageStats()}
function getBookRecord(id){return state.library.find(b=>b.id===id)||state.temporary.get(id)}
function getCoverURL(rec){if(!rec.cover)return null;if(!state.coverUrls.has(rec.id))state.coverUrls.set(rec.id,URL.createObjectURL(rec.cover));return state.coverUrls.get(rec.id)}
function coverHTML(rec,mini=false){
 const color=colorFor(rec.id),url=getCoverURL(rec);
 if(mini)return `<span class="shelf-thumb" style="background:${color}">${url?`<img alt="" loading="lazy" decoding="async" src="${url}">`:escapeHTML((rec.title||'B').charAt(0))}</span>`;
 const percent=clamp(Number(state.progress[rec.id]?.percent)||0,0,100);
 const progress=percent>0?`<span class="book-cover-progress" aria-hidden="true"><span style="width:${percent}%"></span></span>`:'';
 return `<div class="book-cover" style="background:${color}">${url?`<img src="${url}" loading="lazy" decoding="async" alt="Cover of ${escapeHTML(rec.title)}">`:`<span class="cover-title">${escapeHTML(rec.title)}</span>`}${progress}</div>`;
}
const FOLIO_SORT_CHOICES=['recent','added','title','author','progress'];
const FOLIO_STATUS_CHOICES=['all','unread','reading','finished','favorites'];
function folioFavoriteIds(raw=state.settings.libraryFavorites){return Array.isArray(raw)?[...new Set(raw.filter(id=>typeof id==='string'&&id.length>0&&id.length<=128&&id!=='__proto__'&&id!=='constructor'))].slice(0,20000):[]}
function folioIsFavorite(id){return folioFavoriteIds().includes(id)}
function folioToggleFavorite(id){if(!getBookRecord(id))return;const favorites=new Set(folioFavoriteIds());if(favorites.has(id))favorites.delete(id);else favorites.add(id);state.settings.libraryFavorites=[...favorites];safeSave(STORAGE.settings,state.settings);renderLibrary()}

// A shelf is metadata in localStorage, not an EPUB modification. Keep IDs
// stable, reject invalid backup records and cap sizes to bound untrusted JSON.
function folioCleanCollections(raw){
 if(!Array.isArray(raw))return [];
 const usedIds=new Set(),usedNames=new Set(),out=[];
 for(const value of raw.slice(0,150)){
  if(!folioObject(value)||typeof value.id!=='string'||!/^shelf_[a-zA-Z0-9_-]{4,80}$/.test(value.id)||
     typeof value.name!=='string')continue;
  const name=value.name.trim().replace(/\s+/g,' ').slice(0,40);
  if(!name||usedIds.has(value.id)||usedNames.has(name.toLocaleLowerCase())||out.length>=40)continue;
  const books=Array.isArray(value.books)?[...new Set(value.books.filter(id=>typeof id==='string'&&id.length<=128&&id.length>0&&id!=='__proto__'&&id!=='constructor'))].slice(0,20000):[];
  out.push({id:value.id,name,books});usedIds.add(value.id);usedNames.add(name.toLocaleLowerCase());
 }
 return out;
}
function folioCollections(){return folioCleanCollections(state.settings.libraryCollections)}
function folioSaveCollections(collections){
 const cleaned=folioCleanCollections(collections);
 state.settings.libraryCollections=cleaned;
 if(!safeSave(STORAGE.settings,state.settings))notify('Could not save shelves; check your browser storage');
 renderLibrary();
 if($('folioCollectionDialog').open)folioRenderCollectionDialog();
}
function folioShelfNames(id){return folioCollections().filter(c=>c.books.includes(id)).map(c=>c.name)}
let folioCollectionBook=null,folioCollectionReturnFocus=null,folioCollectionFocusSnapshot=null;
function folioOpenCollectionDialog(bookId=null){
 if(bookId!==null&&!getBookRecord(bookId))return;
 const dialog=$('folioCollectionDialog');
 if(dialog.open)return;
 folioCollectionBook=bookId;
 folioCollectionReturnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
 folioCollectionFocusSnapshot=folioLibraryFocusSnapshot(folioCollectionReturnFocus);
 folioRenderCollectionDialog();dialog.showModal();$('folioCollectionClose').focus({preventScroll:true});
}
function folioCloseCollectionDialog(){
 const d=$('folioCollectionDialog');if(d.open)d.close();
}
function folioRenderCollectionDialog(){
 const book=folioCollectionBook&&getBookRecord(folioCollectionBook);
 $('folioCollectionTitle').textContent=book?'Organize book':'Your shelves';
 $('folioCollectionDescription').textContent=book?`Add “${book.title}” to one or more shelves.`:'';
 const rows=$('folioCollectionRows'),collections=folioCollections();
 rows.replaceChildren();
 if(!collections.length){const msg=document.createElement('p');msg.className='folio-shelf-empty';msg.textContent='No shelves yet.';rows.append(msg)}
 for(const shelf of collections){
  const row=document.createElement('div');row.className='folio-shelf-dialog-row';
  const label=document.createElement('label');
  if(book){
   const check=document.createElement('input');check.type='checkbox';check.dataset.shelfId=shelf.id;check.checked=shelf.books.includes(book.id);check.setAttribute('aria-label',`Include in ${shelf.name}`);
   check.addEventListener('change',()=>{
    const list=folioCollections(),entry=list.find(c=>c.id===shelf.id);if(!entry)return;
    entry.books=check.checked?[...new Set([...entry.books,book.id])]:entry.books.filter(id=>id!==book.id);
    folioSaveCollections(list);
    $('folioCollectionRows').querySelectorAll('input[type=checkbox]')
      .forEach(input=>{if(input.dataset.shelfId===shelf.id)input.focus({preventScroll:true})});
   });label.append(check);
  }
  const name=document.createElement('span');name.textContent=shelf.name;label.append(name);row.append(label);
  const count=document.createElement('span');count.className='folio-shelf-count';count.textContent=`${shelf.books.filter(id=>!!getBookRecord(id)).length} books`;row.append(count);
  if(!book){
   const rename=document.createElement('button');rename.type='button';rename.className='ibtn';rename.title=`Rename ${shelf.name}`;rename.setAttribute('aria-label',rename.title);rename.innerHTML=ICON('settings');
   rename.addEventListener('click',()=>folioRenameCollection(shelf.id,row));row.append(rename);
   const del=document.createElement('button');del.type='button';del.className='ibtn';del.title=`Remove shelf ${shelf.name}`;del.setAttribute('aria-label',del.title);del.innerHTML=ICON('x');
   del.addEventListener('click',()=>folioDeleteCollection(shelf.id));row.append(del);
  }
  rows.append(row);
 }
}
function folioNewCollection(name,bookId=null){
 name=String(name||'').trim().replace(/\s+/g,' ');
 const current=folioCollections();
 if(!name||name.length>40){notify('Shelf names must be 1–40 characters');return false}
 if(current.length>=40){notify('Maximum of 40 shelves reached');return false}
 if(current.some(c=>c.name.toLocaleLowerCase()===name.toLocaleLowerCase())){notify('A shelf with that name already exists');return false}
 const uuid=crypto?.randomUUID?.().replaceAll('-','')||Math.random().toString(36).slice(2).padEnd(6,'0');
 current.push({id:'shelf_'+uuid,name,books:bookId?[bookId]:[]});
 folioSaveCollections(current);return true;
}
function folioRenameCollection(id,row){
 const collection=folioCollections().find(c=>c.id===id);if(!collection||!row)return;
 const label=row.querySelector('label'),oldName=label?.querySelector('span');if(!oldName)return;
 const input=document.createElement('input');input.type='text';input.maxLength=40;input.value=collection.name;
 input.className='folio-shelf-rename';input.setAttribute('aria-label',`Rename ${collection.name}`);
 label.replaceChild(input,oldName);input.focus({preventScroll:true});input.select();
 const finish=(save)=>{
  if(!row.isConnected)return;
  if(!save){folioRenderCollectionDialog();return}
  const name=input.value.trim().replace(/\s+/g,' '),current=folioCollections();
  if(!name||name.length>40||current.some(c=>c.id!==id&&c.name.toLocaleLowerCase()===name.toLocaleLowerCase())){
   notify('Enter a unique shelf name (1–40 characters)');input.focus();return;
  }
  current.find(c=>c.id===id).name=name;folioSaveCollections(current);
 };
 input.addEventListener('keydown',event=>{
  if(event.key==='Enter'){event.preventDefault();finish(true)}
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finish(false)}
 });
}

function folioDeleteCollection(id){
 const current=folioCollections(),entry=current.find(c=>c.id===id);if(!entry)return;
 if(!confirm(`Remove shelf “${entry.name}”?\n\nThe ${entry.books.length} books remain in your library.`))return;
 folioSaveCollections(current.filter(c=>c.id!==id));
}
function folioProgressValue(id){return clamp(Number(state.progress[id]?.percent)||0,0,100)}
function folioReadingStatus(id){const p=folioProgressValue(id);return p>=99.5?'finished':p>0?'reading':'unread'}
const folioLibraryCollator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
// Cache only the current sort order, never a second full book collection per
// sort mode. Validate records and mutable keys (open time and progress) on
// each request; progress and shelf/favorite filters remain live below.
let folioLibrarySortCache=null;
function folioLibrarySortKey(record,sort){
 return sort==='progress'?folioProgressValue(record.id):0;
}
function folioSortedLibrary(){
 const collate=folioLibraryCollator;
 const sort=FOLIO_SORT_CHOICES.includes(state.settings.librarySort)?state.settings.librarySort:'recent';
 const source=state.library,cached=folioLibrarySortCache;
 if(cached&&cached.source===source&&cached.sort===sort&&cached.keys.length===source.length&&source.every((r,i)=>{
  const k=cached.keys[i];return k.record===r&&k.id===r.id&&k.title===r.title&&k.author===r.author&&k.createdAt===r.createdAt&&k.lastOpened===r.lastOpened&&k.progress===folioLibrarySortKey(r,sort);
 }))return cached.records;
 const keys=source.map(r=>({record:r,id:r.id,title:r.title,author:r.author,createdAt:r.createdAt,lastOpened:r.lastOpened,progress:folioLibrarySortKey(r,sort)}));
 const arr=source.slice();
 arr.sort((a,b)=>{
  if(sort==='title')return collate.compare(a.title||'',b.title||'')||collate.compare(a.id,b.id);
  if(sort==='author')return collate.compare(a.author||'',b.author||'')||collate.compare(a.title||'',b.title||'');
  if(sort==='progress')return folioProgressValue(b.id)-folioProgressValue(a.id)||Number(b.lastOpened||0)-Number(a.lastOpened||0);
  const key=sort==='added'?'createdAt':'lastOpened';
  return Number(b[key]||0)-Number(a[key]||0)||collate.compare(a.title||'',b.title||'');
 });
 folioLibrarySortCache={source,sort,keys,records:arr,query:'',matches:null,folded:new WeakMap(),foldedChars:0};
 return arr;
}
function folioLibraryText(record){return (record.title+' '+(record.author||'')).normalize('NFKC').toLocaleLowerCase()}
function folioLibraryQueryRecords(records,query){
 const cache=folioLibrarySortCache;
 if(!query){if(cache?.records===records){cache.query='';cache.matches=null;}return records;}
 if(cache?.records!==records)return records.filter(r=>folioLibraryText(r).includes(query));
 if(cache.matches&&cache.query===query)return cache.matches;
 const candidates=cache.matches&&query.startsWith(cache.query)?cache.matches:records;
 const result=candidates.filter(r=>{
  let folded=cache.folded.get(r);
  if(folded===undefined){folded=folioLibraryText(r);
   // Bound additional text memory; oversized metadata is still searched fully.
   if(records.length<=20000&&cache.foldedChars+folded.length<=1000000){cache.folded.set(r,folded);cache.foldedChars+=folded.length;}
  }
  return folded.includes(query);
 });
 cache.query=query;cache.matches=result;return result;
}
let folioLibraryPage=0;
const FOLIO_LIBRARY_PAGE_SIZE=36;
function folioSyncCollectionFilter(){
 const selected=$('libraryCollection').value||'all';
 const selector=$('libraryCollection'),desired=[['Every shelf','all'],...folioCollections().map(c=>[c.name,c.id])];
 if(selector.options.length!==desired.length||desired.some(([name,id],i)=>selector.options[i].value!==id||selector.options[i].textContent!==name)){
  selector.replaceChildren(...desired.map(([name,id])=>new Option(name,id)));
 }
 selector.value=[...selector.options].some(o=>o.value===selected)?selected:'all';folioSyncLibraryPicker('libraryCollection');
}
// Only retain nodes for the current page and recent rail. Unchanged rows and
// actions keep their DOM identity, decoded images, focus and accessibility state.
const folioLibraryRowParts=new WeakMap();
function folioLibraryElement(markup){const t=document.createElement('template');t.innerHTML=markup;return t.content.firstElementChild;}
// These small, fixed templates contain no user-authored HTML. Patch matching
// nodes by position so even a changed progress bar retains its cover image.
function folioPatchLibraryNode(old,fresh){
 if(old.nodeType!==fresh.nodeType||old.nodeName!==fresh.nodeName||old.namespaceURI!==fresh.namespaceURI){old.replaceWith(fresh);return;}
 if(old.nodeType===Node.TEXT_NODE){if(old.data!==fresh.data)old.data=fresh.data;return;}
 if(old.nodeType!==Node.ELEMENT_NODE)return;
 for(const a of [...old.attributes])if(!fresh.hasAttributeNS(a.namespaceURI,a.localName))old.removeAttributeNS(a.namespaceURI,a.localName);
 for(const a of fresh.attributes)if(old.getAttributeNS(a.namespaceURI,a.localName)!==a.value)old.setAttributeNS(a.namespaceURI,a.name,a.value);
 const previous=[...old.childNodes],next=[...fresh.childNodes];
 for(let i=0;i<next.length;i++){if(previous[i])folioPatchLibraryNode(previous[i],next[i]);else old.append(next[i]);}
 for(let i=next.length;i<previous.length;i++)previous[i].remove();
}
function folioReconcileLibraryRows(host,rows,emptyMarkup=''){
 const wanted=new Set(rows.map(r=>r.id)),existing=new Map();
 for(const el of [...host.children]){
  const id=el.dataset.folioRowKey;
  if(id===undefined||!wanted.has(id)||existing.has(id)){
   if(!rows.length&&el.dataset.folioEmpty==='true'&&emptyMarkup&&host.children.length===1)return;
   el.remove();
  }else existing.set(id,el);
 }
 let cursor=host.firstElementChild;
 for(const r of rows){
  let el=existing.get(r.id);
  if(!el){el=folioLibraryElement(r.shell);el.dataset.folioRowKey=r.id;}
  const prev=folioLibraryRowParts.get(el)||[];
  for(let i=0;i<r.parts.length;i++)if(prev[i]!==r.parts[i]){
   const fresh=folioLibraryElement(r.parts[i]),old=el.children[i];
   if(old)folioPatchLibraryNode(old,fresh);else el.append(fresh);
  }
  folioLibraryRowParts.set(el,r.parts);
  if(r.active!==undefined)el.classList.toggle('active',r.active);
  if(el!==cursor)host.insertBefore(el,cursor);
  cursor=el.nextElementSibling;
 }
 if(!rows.length&&emptyMarkup){const el=folioLibraryElement(emptyMarkup);el.dataset.folioEmpty='true';host.append(el);}
}
function renderLibrary(deferHiddenCards=false){
 const records=folioSortedLibrary(),favorites=new Set(folioFavoriteIds());
 $('libraryView').value=state.settings.libraryView==='list'?'list':'grid';
 $('librarySort').value=FOLIO_SORT_CHOICES.includes(state.settings.librarySort)?state.settings.librarySort:'recent';
 $('libraryStatus').value=FOLIO_STATUS_CHOICES.includes(state.settings.libraryStatus)?state.settings.libraryStatus:'all';
 $('railCount').textContent=records.length;
 const shelf=$('shelfList');
 // The rail is for recent shortcuts, not a duplicate 2,000-row library.
 const railFocus=shelf.contains(document.activeElement)?document.activeElement:null;
 folioReconcileLibraryRows(shelf,records.slice(0,14).map(r=>({id:r.id,active:state.book?.id===r.id,shell:`<button type="button" class="shelf-item" data-open="${escapeHTML(r.id)}"></button>`,parts:[coverHTML(r,true),`<span class="shelf-copy"><strong>${favorites.has(r.id)?'★ ':''}${escapeHTML(r.title)}</strong><small>${bookPct(r.id)}</small></span>`]})),'<div class="empty-shelf" style="padding:12px">Your shelf is empty.</div>');
 if(railFocus?.isConnected&&document.activeElement!==railFocus&&folioCanRestoreFocus(railFocus))railFocus.focus({preventScroll:true});
 $('recentTitle').textContent=records.length?'Your library':'On your shelf';
 const countBadge=$('libraryCountBadge');
 if(countBadge){countBadge.textContent=records.length===1?'1 book':`${records.length} books`;countBadge.hidden=!records.length}
 const isList=state.settings.libraryView==='list';
 $('libraryViewGrid')?.setAttribute('aria-pressed',String(!isList));
 $('libraryViewList')?.setAttribute('aria-pressed',String(isList));
 const contCard=$('folioContinueCard');
 if(contCard){
  const recentBook=records.find(r=>(state.progress[r.id]?.updatedAt||0)>0)||records[0];
  if(recentBook&&records.length>0){
   const pct=Math.max(0,Math.min(100,Math.round(Number(state.progress[recentBook.id]?.percent||0))));
   const cov=$('folioContinueCover');
   const cUrl=getCoverURL(recentBook);
   cov.style.background=colorFor(recentBook.id);
   cov.innerHTML=cUrl?`<img src="${cUrl}" alt="">`:`<span class="folio-continue-cover-title">${escapeHTML(recentBook.title)}</span>`;
   $('folioContinueTitle').textContent=recentBook.title;
   $('folioContinueAuthor').textContent=recentBook.author||'Local EPUB';
   $('folioContinueFill').style.width=pct+'%';
   $('folioContinuePct').textContent=pct>0?`${pct}% read`:'Ready to read';
   $('folioContinueBtn').dataset.openId=recentBook.id;
   contCard.hidden=false;
  }else contCard.hidden=true;
 }
 $('emptyView').querySelector('.welcome').toggleAttribute('data-folio-populated',records.length>0);
 $('libraryFilterWrap').hidden=!records.length;
 folioSyncCollectionFilter();
 // The reader hides the grid. Avoid destroying and recreating 36 cards and
 // restarting their lazy cover images on every chapter/book open. The rail
 // remains live; returning to the library reconciles the visible grid.
 if(!deferHiddenCards)folioRenderLibraryPage(records);
 folioSyncLibraryPickers();
}
const FOLIO_LIBRARY_ACTIONS=['data-open','data-book-favorite','data-book-export','data-book-remove','data-book-shelves'];
function folioLibraryFocusSnapshot(el=document.activeElement){
 const cards=$('bookCards');if(!el||!cards.contains(el))return null;
 const attr=FOLIO_LIBRARY_ACTIONS.find(name=>el.hasAttribute(name));if(!attr)return null;
 const card=el.closest('.book-card');return {attr,id:el.getAttribute(attr),index:[...cards.children].indexOf(card)};
}
function folioRestoreLibraryFocus(snapshot){
 if(!snapshot||$('emptyView').hidden||state.drawer||document.querySelector('dialog[open]'))return;
 const cards=$('bookCards');const same=[...cards.querySelectorAll(`[${snapshot.attr}]`)].find(el=>el.getAttribute(snapshot.attr)===snapshot.id);
 const neighbor=cards.children[clamp(snapshot.index,0,Math.max(0,cards.children.length-1))];
 const target=same||neighbor?.querySelector(`[${snapshot.attr}]`)||neighbor?.querySelector('[data-open]')||$('libraryFilter');
 if(document.activeElement!==target&&folioCanRestoreFocus(target))target.focus({preventScroll:true});
}
function folioRenderLibraryPage(records=folioSortedLibrary()){
 const focus=folioLibraryFocusSnapshot();
 folioSyncLibraryPickers();
 const query=($('libraryFilter').value||'').trim().normalize('NFKC').toLocaleLowerCase();
 const status=$('libraryStatus').value;const shelfId=$('libraryCollection').value;
 const collections=folioCollections();
 const collection=shelfId==='all'?null:collections.find(s=>s.id===shelfId);
 const shelfBooks=collection?new Set(collection.books):null;
 // Materialize a favorite set once for filtering a large library. Rebuilding
 // a deduplicated array for every book was quadratic in the favorite count.
 const favorites=new Set(folioFavoriteIds());
 $('bookCards').classList.toggle('folio-library-list',state.settings.libraryView==='list');
 const filtered=folioLibraryQueryRecords(records,query).filter(r=>{
  if(status==='favorites'&&!favorites.has(r.id))return false;
  if(status!=='all'&&status!=='favorites'&&folioReadingStatus(r.id)!==status)return false;
  return !shelfBooks||shelfBooks.has(r.id);
 });
 const pageCount=Math.max(1,Math.ceil(filtered.length/FOLIO_LIBRARY_PAGE_SIZE));
 folioLibraryPage=clamp(folioLibraryPage,0,pageCount-1);
 const start=folioLibraryPage*FOLIO_LIBRARY_PAGE_SIZE,page=filtered.slice(start,start+FOLIO_LIBRARY_PAGE_SIZE);
 // A few visible cards should not independently re-sanitize every shelf and
 // scan the entire collection membership list. Build one page-local index.
 const pageShelves=new Map(page.map(r=>[r.id,[]]));
 if(collections.length)for(const item of collections)for(const id of item.books){
  const names=pageShelves.get(id);if(names)names.push(item.name);
 }
 folioReconcileLibraryRows($('bookCards'),page.map(r=>{
  const shelves=pageShelves.get(r.id)||[],summary=shelves.length?shelves.slice(0,2).join(' · ')+(shelves.length>2?` · +${shelves.length-2}`:''):'Add to shelf';
  return {id:r.id,shell:`<div class="book-card" data-book-id="${escapeHTML(r.id)}"></div>`,parts:[`<button type="button" class="book-card-open" data-open="${escapeHTML(r.id)}" aria-label="Open ${escapeHTML(r.title)}">${coverHTML(r)}<strong>${escapeHTML(r.title)}</strong><small>${escapeHTML(r.author||bookPct(r.id))}</small>${r.author&&Number(state.progress[r.id]?.percent)>0?`<span class="book-card-reading">${bookPct(r.id)}</span>`:''}</button>`, `<button type="button" class="book-remove book-favorite ${favorites.has(r.id)?'is-favorite':''}" data-book-favorite="${escapeHTML(r.id)}" aria-pressed="${favorites.has(r.id)}" title="${favorites.has(r.id)?'Remove from favorites':'Add to favorites'}" aria-label="${favorites.has(r.id)?'Remove favorite':'Favorite'}: ${escapeHTML(r.title)}">${ICON('star')}</button>`, `<button type="button" class="book-remove book-export" data-book-export="${escapeHTML(r.id)}" title="Download original EPUB" aria-label="Download original EPUB: ${escapeHTML(r.title)}">${ICON('download')}</button>`, `<button type="button" class="book-remove" data-book-remove="${escapeHTML(r.id)}" title="Remove book and saved data" aria-label="Remove ${escapeHTML(r.title)} and its saved data">${ICON('trash')}</button>`, `<button type="button" class="folio-book-shelves" data-book-shelves="${escapeHTML(r.id)}" title="Manage custom shelves for ${escapeHTML(r.title)}">${ICON('list')} <span>${escapeHTML(summary)}</span></button>`]};
 }),!records.length?'<div class="empty-shelf">No books yet. Add an EPUB or explore the sample.</div>':'');
 $('libraryFilterEmpty').hidden=!records.length||filtered.length>0;
 const activeFilter=!!query||status!=='all'||shelfId!=='all';
 $('libraryFilterCount').textContent=activeFilter?`${filtered.length} of ${records.length}`:'';
 $('libraryClearActive').hidden=!activeFilter;
 $('folioLibraryPager').hidden=pageCount<=1;
 $('folioLibraryPageLabel').textContent=`Page ${folioLibraryPage+1} of ${pageCount} · ${filtered.length} books`;
 $('folioLibraryPrev').disabled=folioLibraryPage===0;$('folioLibraryNext').disabled=folioLibraryPage>=pageCount-1;
 // Covers are short-lived object URLs; only keep the current shelf page and
 // recent sidebar shortcuts alive, not every cover ever visited this session.
 const visibleCoverIds=new Set([...records.slice(0,14),...page].map(r=>r.id));
 if(state.book)visibleCoverIds.add(state.book.id);
 for(const [id,url] of state.coverUrls)if(!visibleCoverIds.has(id)){
  URL.revokeObjectURL(url);state.coverUrls.delete(id);
 }
 folioRestoreLibraryFocus(focus);
}
// Chinese/Japanese/Korean IMEs can emit many interim input events. Keep the
// result list stable until a composition is committed, and ignore the duplicate
// final input event some engines deliver after compositionend.
const folioComposingFilters=new WeakSet();
function folioFilterComposing(event){return !!(event.isComposing||event.keyCode===229||folioComposingFilters.has(event.target));}
function folioBindCommittedFilter(input,apply){
 let committed=null;
 input.addEventListener('compositionstart',()=>{committed=null;folioComposingFilters.add(input)});
 input.addEventListener('compositionend',()=>{
  const wasComposing=folioComposingFilters.delete(input);
  if(wasComposing||committed!==input.value){committed=input.value;apply()}
 });
 input.addEventListener('input',event=>{
  if(folioFilterComposing(event))return;
  const duplicate=committed!==null&&committed===input.value;committed=null;
  if(!duplicate)apply();
 });
 input.addEventListener('blur',()=>{if(folioComposingFilters.delete(input)){committed=input.value;apply()}else committed=null;});
}
function filterLibraryBooks(){folioLibraryPage=0;folioRenderLibraryPage()}
function setRail(show){state.railOpen=show;$('app').classList.toggle('rail-hidden',!show);$('rail').inert=!show||!!state.drawer}
let folioDrawerReturnFocus=null,folioDrawerEpoch=0;
function folioCanRestoreFocus(el){
 try{return el instanceof HTMLElement&&el.isConnected&&!el.closest('[hidden],[inert]')&&!el.matches(':disabled')&&el.getClientRects().length>0&&!['hidden','collapse'].includes(getComputedStyle(el).visibility)}catch{return false}
}
// EPUB controls belong to the iframe's realm, not the application realm.
function folioCanRestorePreviewFocus(el){
 try{
  if(!el)return false;
  if(el.ownerDocument===document)return folioCanRestoreFocus(el);
  const frame=$('readerFrame'),doc=frame.contentDocument,view=doc?.defaultView;
  return !!(doc&&el.ownerDocument===doc&&view?.HTMLElement&&el instanceof view.HTMLElement&&
   folioCanRestoreFocus(frame)&&el.isConnected&&!el.closest('[hidden],[inert]')&&!el.matches(':disabled')&&
   el.getClientRects().length>0&&!['hidden','collapse'].includes(view.getComputedStyle(el).visibility));
 }catch{return false}
}
function folioRestorePreviewFocus(target,fallback=null,isCurrent=null){
 for(const el of [target,fallback]){
  if(isCurrent&&!isCurrent())return false;
  if(!folioCanRestorePreviewFocus(el))continue;
  try{el.focus({preventScroll:true});return true}catch{}
 }
 return false;
}
function folioDrawerFocusItems(drawer){
 return [...drawer.querySelectorAll('button,input,select,textarea,a[href],summary,[tabindex]')]
  .filter(el=>el.tabIndex>=0&&folioCanRestoreFocus(el));
}
function folioDrawerInitialFocus(drawer,which,initialFocus){
 if(drawer.contains(initialFocus)&&folioCanRestoreFocus(initialFocus))return initialFocus;
 const search=which==='search'?$('folioSearchInput'):null;
 if(search&&drawer.contains(search)&&folioCanRestoreFocus(search))return search;
 return folioDrawerFocusItems(drawer)[0]||null;
}
function folioFocusDrawerItem(target){
 if(!folioCanRestoreFocus(target))return false;
 return folioFocusScrollItem(target.closest('.drawer-body'),target);
}
function folioSetDrawerBackground(open){
 for(const el of [document.querySelector('.topbar'),$('emptyView'),$('readerView')])el.inert=open;
 $('rail').inert=open||!state.railOpen;
}
const folioDrawerIds={toc:'tocDrawer',settings:'settingsDrawer',search:'searchDrawer'};
function closeDrawer(restoreFocus=true){
 const epoch=++folioDrawerEpoch;
 const previous=state.drawer,wasOpen=!!previous,wasSearch=previous==='search',target=folioDrawerReturnFocus;
 // A focus event can synchronously reopen a drawer. Release the old record first.
 state.drawer=null;folioDrawerReturnFocus=null;
 folioSetDrawerBackground(false);
 $('scrim').classList.remove('visible');
 for(const id of Object.values(folioDrawerIds)){$(id).classList.remove('visible');$(id).removeAttribute('aria-modal');$(id).inert=true}
 for(const id of ['topToc','topSearch','topSettings'])$(id).setAttribute('aria-expanded','false');
 if(wasSearch&&typeof folioSearch!=='undefined')pauseFolioSearch();
 if(wasOpen&&restoreFocus)folioRestorePreviewFocus(target,$({toc:'topToc',search:'topSearch',settings:'topSettings'}[previous]||'topSettings'),()=>epoch===folioDrawerEpoch&&!state.drawer);
}
function showDrawer(which,returnFocus=null,initialFocus=null){
 folioCloseLibraryPicker();
 if(!$('folioWordCard').hidden)hideWordCard();
 hideNotePopup();
 folioCloseProgressNavigator();
 folioStopPointerNavigation(true);
 if(state.drawer===which){closeDrawer();return}
 const trigger=returnFocus||(state.drawer?folioDrawerReturnFocus:document.activeElement);
 closeDrawer(false);
 state.drawer=which;folioDrawerReturnFocus=trigger instanceof HTMLElement?trigger:null;
 folioSetDrawerBackground(true);
 const epoch=++folioDrawerEpoch;
 $('scrim').classList.add('visible');
 const drawer=$(folioDrawerIds[which]);drawer.inert=false;drawer.classList.add('visible');drawer.setAttribute('aria-modal','true');
 const triggerId={toc:'topToc',search:'topSearch',settings:'topSettings'}[which];$(triggerId).setAttribute('aria-expanded','true');
 if(which==='toc')renderTOC(true);if(which==='settings'){updateStorageStats();folioUpdateAppStatus().catch(()=>{});folioUpdateChineseFontStatus()}if(which==='search')onOpenFolioSearch();
 if(window.innerWidth<=680)setRail(false);
 requestAnimationFrame(()=>{
  if(state.drawer!==which||epoch!==folioDrawerEpoch)return;
  if(drawer.contains(document.activeElement)&&folioCanRestoreFocus(document.activeElement))return;
  // Long tables of contents should open near the current section, not at the
  // beginning of a hundred-entry list. Do not animate the scroll.
  if(which==='toc'&&state.tocTab==='toc'){
   folioRevealScrollItem(drawer.querySelector('.drawer-body'),drawer.querySelector('.toc-item.active'));
  }
  folioFocusDrawerItem(folioDrawerInitialFocus(drawer,which,initialFocus));
 });
}
function folioTrapDrawerFocus(event){
 if(event.key!=='Tab'||!state.drawer)return;
 const drawer=$(folioDrawerIds[state.drawer]);
 const items=folioDrawerFocusItems(drawer);
 if(!items.length)return;
 const first=items[0],last=items.at(-1);
 const active=document.activeElement,outside=!drawer.contains(active)||!folioCanRestoreFocus(active);
 if(event.shiftKey&&(active===first||outside)){event.preventDefault();folioFocusDrawerItem(last)}
 else if(!event.shiftKey&&(active===last||outside)){event.preventDefault();folioFocusDrawerItem(first)}
}
let folioShortcutsReturnFocus=null,folioShortcutsReturnDrawer=null,folioShortcutsDrawerTrigger=null,folioShortcutsBackground=[],folioShortcutsRestoreContext=null;
function showFolioShortcuts(){
 if(!$('folioShortcuts').hidden)return;
 folioShortcutsReturnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
 folioShortcutsReturnDrawer=state.drawer;folioShortcutsDrawerTrigger=folioDrawerReturnFocus;
 if(state.drawer)closeDrawer(false);
 folioCloseLibraryPicker();hideWordCard();hideNotePopup();folioCloseProgressNavigator();
 stopFolioHeldNavigation();cancelFolioWheelQueue();
 folioShortcutsBackground=[...$('app').children].filter(el=>el!==$('folioShortcuts')).map(el=>[el,el.inert]);
 for(const [el] of folioShortcutsBackground)el.inert=true;
 folioShortcutsRestoreContext={book:state.book,loadToken:state.loadToken,epoch:folioDrawerEpoch};
 $('folioShortcuts').hidden=false;
 folioRestorePreviewFocus($('folioShortcutsClose'));
}
function hideFolioShortcuts(){
 if($('folioShortcuts').hidden)return;
 $('folioShortcuts').hidden=true;
 for(const [el,inert] of folioShortcutsBackground)el.inert=inert;folioShortcutsBackground=[];
 const drawer=folioShortcutsReturnDrawer,trigger=folioShortcutsDrawerTrigger,target=folioShortcutsReturnFocus,context=folioShortcutsRestoreContext;
 folioShortcutsReturnFocus=folioShortcutsReturnDrawer=folioShortcutsDrawerTrigger=folioShortcutsRestoreContext=null;
 // Do not reopen an obsolete drawer after navigation or a book replacement.
 if(!context||context.book!==state.book||context.loadToken!==state.loadToken||context.epoch!==folioDrawerEpoch||state.drawer)return;
 if(drawer)showDrawer(drawer,trigger,target);
 else folioRestorePreviewFocus(target);
}
function folioGlobalShortcuts(event){
 // The modal trial owns its own navigation and search. The document-level
 // capture handler must not open the hidden native drawer first.
 if(folioVirtualTrial){if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='f'){event.preventDefault();event.stopImmediatePropagation();folioTrialOpenSearch();}return;}
 if(!$('folioShortcuts').hidden){
  if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();hideFolioShortcuts()}
  else if(event.key==='Tab'){event.preventDefault();folioRestorePreviewFocus($('folioShortcutsClose'))}
  return;
 }
 const target=event.target;
 if(target?.closest?.('input,select,textarea,[contenteditable="true"],[role="dialog"]'))return;
 const modifier=(event.ctrlKey||event.metaKey)&&!event.altKey;
 if(modifier&&event.key.toLowerCase()==='f'){
  if(!state.book&&!state.library.length)return;
  event.preventDefault();event.stopImmediatePropagation();
  if(state.book){switchTocTab('toc');showDrawer('search')}
  else{$('libraryFilter').focus({preventScroll:true});$('libraryFilter').select()}
  return;
 }
 if(state.book&&state.tts.followSuspended&&!state.drawer&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&event.key.toLowerCase()==='r'){
  event.preventDefault();event.stopImmediatePropagation();folioResumeNarrationFollow();return;
 }
 if(!event.ctrlKey&&!event.altKey&&!event.metaKey&&(event.key==='?'||(event.shiftKey&&event.key==='/'))&&!state.drawer){
  event.preventDefault();event.stopImmediatePropagation();showFolioShortcuts();
 }
}
