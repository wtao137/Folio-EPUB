'use strict';
// v10: Inflection-aware word lookup, while keeping the original clicked word.
const wordLookup={id:0,word:'',surface:'',data:null,vocab:null,audio:null,cache:new Map(),request:null,candidates:[]};
// Persistent + in-memory LRU dictionary cache so looked-up words open in 0 ms
// across reloads, while failed lookups are never cached.
const FOLIO_WORD_CACHE_KEY='folio_word_cache_v1';
const FOLIO_WORD_CACHE_LIMIT=256,FOLIO_WORD_CACHE_TTL=7*24*60*60*1000;
let folioWordCacheLoaded=false,folioWordCacheSaveTimer=0;
function folioLoadWordCache(){
 if(folioWordCacheLoaded)return;
 folioWordCacheLoaded=true;
 try{
  const raw=localStorage.getItem(FOLIO_WORD_CACHE_KEY);
  if(!raw)return;
  const arr=JSON.parse(raw);
  if(!Array.isArray(arr))return;
  const now=Date.now();
  for(const item of arr){
   if(!item||typeof item.k!=='string'||typeof item.w!=='string'||!item.d||!Number.isFinite(item.t)||item.t<=now)continue;
   if(!((item.d.en||[]).length||(item.d.zh||[]).length))continue;
   wordLookup.cache.set(item.k,{word:item.w,data:item.d,expiresAt:item.t});
  }
  while(wordLookup.cache.size>FOLIO_WORD_CACHE_LIMIT)wordLookup.cache.delete(wordLookup.cache.keys().next().value);
 }catch{}
}
function folioScheduleWordCacheSave(){
 if(folioWordCacheSaveTimer)return;
 folioWordCacheSaveTimer=setTimeout(()=>{
  folioWordCacheSaveTimer=0;
  try{
   const compact=[];
   for(const [k,v] of wordLookup.cache){
    const d=v.data||{};
    compact.push({k,w:v.word,t:v.expiresAt,d:{
     en:(d.en||[]).slice(0,12),zh:(d.zh||[]).slice(0,4),
     usIPA:d.usIPA||'',ukIPA:d.ukIPA||'',usAudio:d.usAudio||'',ukAudio:d.ukAudio||'',
     enSource:d.enSource||'',zhSource:d.zhSource||''
    }});
   }
   let json=JSON.stringify(compact);
   while(json.length>180000&&compact.length>16){compact.shift();json=JSON.stringify(compact);}
   localStorage.setItem(FOLIO_WORD_CACHE_KEY,json);
  }catch{}
 },400);
}
function folioGetCachedWord(key,now=Date.now()){
 folioLoadWordCache();
 const item=wordLookup.cache.get(key);
 if(!item)return null;
 if(!Number.isFinite(item.expiresAt)||item.expiresAt<=now){wordLookup.cache.delete(key);return null}
 wordLookup.cache.delete(key);wordLookup.cache.set(key,item);
 return item;
}
function folioCacheWord(key,word,data,now=Date.now()){
 folioLoadWordCache();
 if(!((data?.en||[]).length||(data?.zh||[]).length))return false;
 wordLookup.cache.delete(key);
 wordLookup.cache.set(key,{word,data,expiresAt:now+FOLIO_WORD_CACHE_TTL});
 while(wordLookup.cache.size>FOLIO_WORD_CACHE_LIMIT)
  wordLookup.cache.delete(wordLookup.cache.keys().next().value);
 folioScheduleWordCacheSave();
 return true;
}
const irregularForms={
  children:'child',mice:'mouse',geese:'goose',teeth:'tooth',feet:'foot',men:'man',women:'woman',people:'person',
  went:'go',gone:'go',did:'do',done:'do',does:'do',was:'be',were:'be',been:'be',being:'be',is:'be',are:'be',am:'be',
  has:'have',had:'have',saw:'see',seen:'see',ran:'run',ate:'eat',eaten:'eat',bought:'buy',brought:'bring',
  thought:'think',taught:'teach',wrote:'write',written:'write',spoke:'speak',spoken:'speak',took:'take',taken:'take',
  gave:'give',given:'give',made:'make',knew:'know',known:'know',found:'find',felt:'feel',kept:'keep',left:'leave',
  slept:'sleep',caught:'catch',chose:'choose',chosen:'choose',got:'get',gotten:'get',built:'build',better:'good',best:'good',
  worse:'bad',worst:'bad',farther:'far',farthest:'far',further:'far',furthest:'far',
  lives:'life',wives:'wife',knives:'knife',wolves:'wolf',leaves:'leaf',loaves:'loaf',indices:'index',analyses:'analysis',
  crises:'crisis',criteria:'criterion',phenomena:'phenomenon',data:'datum'
};
const wordRx=/[A-Za-z]+(?:[\u2019'\-][A-Za-z]+)*/g;
function wordCandidates(raw){
 const w=String(raw||'').toLowerCase().replace(/\u2019/g,"'");
 const primary=[],secondary=[];const add=(v,list=primary)=>{if(/^[a-z][a-z'-]{1,63}$/.test(v)&&!primary.includes(v)&&!secondary.includes(v)&&v!==w)list.push(v)};
 if(irregularForms[w])add(irregularForms[w]);
 if(w.endsWith("'s")&&w.length>4)add(w.slice(0,-2));
 if(w.length>=5&&w.endsWith('ies'))add(w.slice(0,-3)+'y');
 if(w.length>=5&&w.endsWith('ied'))add(w.slice(0,-3)+'y');
 if(w.length>=5&&w.endsWith('ves')){add(w.slice(0,-3)+'f');add(w.slice(0,-3)+'fe')}
 if(w.length>=6&&/(sses|shes|ches|xes|zes|oes)$/.test(w))add(w.slice(0,-2));
 if(w.length>=5&&w.endsWith('s')&&!/(ss|us|is)$/.test(w)&&!['news','series','species'].includes(w))add(w.slice(0,-1));
 if(w.length>=6&&w.endsWith('ing')){
  let r=w.slice(0,-3);
  if(/(lying|dying|tying)$/.test(w))add(w.slice(0,-4)+'ie');
  if(/([^aeiou])\1$/.test(r))add(r.slice(0,-1));
  if(/(ak|ik|iv|ov|at|it|iz|ag|ur|av|os)$/.test(r))add(r+'e');
  add(r);add(r+'e',secondary);
 }
 if(w.length>=5&&w.endsWith('ed')){
  let r=w.slice(0,-2);
  if(/([^aeiou])\1$/.test(r))add(r.slice(0,-1));
  if(r.endsWith('i'))add(r.slice(0,-1)+'y');
  if(r.endsWith('v')||r.endsWith('at')||r.endsWith('iz')||r.endsWith('ov')||r.endsWith('ak'))add(r+'e');
  add(r);add(w.slice(0,-1),secondary);
 }
 if(w.length>=6&&w.endsWith('iest'))add(w.slice(0,-4)+'y');
 if(w.length>=5&&w.endsWith('ier'))add(w.slice(0,-3)+'y');
 if(w.length>=6&&/(est|er)$/.test(w)){
  let r=w.replace(/(est|er)$/,'');
  if(/([^aeiou])\1$/.test(r))add(r.slice(0,-1));add(r);
 }
 if(w.length>=6&&w.endsWith('ily'))add(w.slice(0,-3)+'y');
 if(w.length>=6&&w.endsWith('ly'))add(w.slice(0,-2),secondary);
 if(w.length>=7&&w.endsWith('ness'))add(w.slice(0,-4),secondary);
 if(w.length>=7&&w.endsWith('ment'))add(w.slice(0,-4),secondary);
 // Prefix stripping changes meaning, so never prefer it over a real complete word.
 if(w.length>=7){for(const p of ['un','re','dis','mis','pre','non'])if(w.startsWith(p))add(w.slice(p.length),secondary)}
 // Always try the actual clicked word before speculative morphological variants.
 // For instance, goods (merchandise) must not silently become good (adjective),
 // and saw may refer to a tool rather than the past tense of see.
 return [w,...primary,...secondary].filter((x,i,a)=>x&&a.indexOf(x)===i).slice(0,8);
}
function folioWordClickAllowed(event,doc){
 return !!doc&&!doc.getSelection()?.toString().trim()&&!event.defaultPrevented&&event.button===0&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey&&
  !event.target?.closest?.('a,button,input,textarea,select,option,code,pre,svg,math,[contenteditable]');
}
function folioWordRangeHit(text,offset,makeRange,x,y){
 for(const match of text.matchAll(wordRx)){
  const start=match.index,end=start+match[0].length;
  if(offset<start||offset>end)continue;
  const word=match[0].replace(/\u2019/g,"'");if(!/^[A-Za-z][A-Za-z'-]{0,63}$/.test(word))continue;
  const range=makeRange(start,end);if(!range)continue;
  const rect=[...range.getClientRects()].find(r=>r.width>0&&r.height>0&&x>=r.left-1&&x<=r.right+1&&y>=r.top-2&&y<=r.bottom+2);
  if(rect)return {word,rect};
 }
 return null;
}
function findClickedWord(event){
 const doc=$('readerFrame').contentDocument;
 if(!folioWordClickAllowed(event,doc))return null;
 // Bare <ruby> (without a link): map click on <ruby>/<rb>/<rt> to its English base word.
 const ruby=event.target?.closest?.('ruby');
 if(ruby&&!ruby.closest('a,code,pre,script,style,[hidden]')){
  const rb=ruby.querySelector('rb')||ruby;
  const base=(typeof folioLinkBaseText==='function'?folioLinkBaseText(ruby):rb.textContent.trim()).replace(/\u2019/g,"'");
  if(/^[A-Za-z][A-Za-z'-]{0,63}$/.test(base)){
   const rect=rb.getBoundingClientRect();
   const firstText=typeof docFirstBaseTextNode==='function'?docFirstBaseTextNode(rb):null;
   if(rect&&rect.width>0&&rect.height>0)return {word:base,rect,sourceEl:typeof clickedSpeechBlock==='function'?clickedSpeechBlock(ruby):null,sourceNode:firstText,sourceOffset:0};
  }
 }
 const point=doc.caretPositionFromPoint?.(event.clientX,event.clientY)||doc.caretRangeFromPoint?.(event.clientX,event.clientY);
 if(!point)return null;
 const node=point.offsetNode||point.startContainer,offset=point.offset??point.startOffset;
 if(!node||node.nodeType!==3||!node.parentElement?.closest('body')||node.parentElement.closest('a,code,pre,rt,rp,script,style,[hidden]'))return null;
 const speechEl=typeof clickedSpeechBlock==='function'?clickedSpeechBlock(node.parentElement):null;
 // Generated quality lines can split a word between text nodes. Reconstruct
 // its range across the composed paragraph, but never join across links,
 // ruby, code, or other interactive/semantic elements.
 const block=node.parentElement.closest('[data-folio-kp]');
 if(block&&!block.querySelector('a,code,pre,ruby,rt,rp,script,style,[hidden],math,svg,[contenteditable]')){
  const prefix=doc.createRange();prefix.selectNodeContents(block);prefix.setEnd(node,offset);
  const point=at=>{const walker=doc.createTreeWalker(block,4);let n,last=null;while(n=walker.nextNode()){if(!n.length)continue;last=n;if(at<n.length)return [n,at];at-=n.length;}return last&&at===0?[last,last.length]:null;};
  const hit=folioWordRangeHit(block.textContent,prefix.toString().length,(start,end)=>{const x=point(start),y=point(end);if(!x||!y)return null;const r=doc.createRange();r.setStart(...x);r.setEnd(...y);return r;},event.clientX,event.clientY);
  return hit?{...hit,sourceEl:speechEl,sourceNode:node,sourceOffset:offset}:null;
 }
 const hit=folioWordRangeHit(node.nodeValue||'',offset,(start,end)=>{const r=doc.createRange();r.setStart(node,start);r.setEnd(node,end);return r;},event.clientX,event.clientY);
 return hit?{...hit,sourceEl:speechEl,sourceNode:node,sourceOffset:offset}:null;
}
// Fixed-position popups use layout-viewport coordinates, while the mobile
// on-screen keyboard and pinch zoom shrink/offset the *visual* viewport.
// Keep dictionary content within that visible rectangle without moving it
// when a late definition arrives or changing its above/below placement.
function folioWordViewport(){
 const vv=window.visualViewport;
 return vv?{left:vv.offsetLeft,top:vv.offsetTop,right:vv.offsetLeft+vv.width,bottom:vv.offsetTop+vv.height,width:vv.width,height:vv.height}:
  {left:0,top:0,right:innerWidth,bottom:innerHeight,width:innerWidth,height:innerHeight};
}
function positionWordCard(frameRect,wordRect){
 const card=$('folioWordCard'),view=folioWordViewport(),edge=10,gap=12;
 card.dataset.compact=String(view.height<=500);
 card.style.maxHeight=Math.max(1,view.height-2*edge)+'px';
 card.style.maxWidth=Math.max(1,view.width-2*edge)+'px';
 card.style.left='0px';card.style.top='0px';
 const box=card.getBoundingClientRect(),w=box.width,h=box.height;
 const left=frameRect.left+wordRect.left,right=frameRect.left+wordRect.right;
 const top=frameRect.top+wordRect.top,bottom=frameRect.top+wordRect.bottom;
 const below=bottom+gap,above=top-gap-h;
 const fitsBelow=below+h<=view.bottom-edge,fitsAbove=above>=view.top+edge;
 let x=Math.max(view.left+edge,Math.min(view.right-w-edge,left-25));
 let y,placement;
 if(fitsBelow){y=below;placement='below'}
 else if(fitsAbove){y=above;placement='above'}
 else {
  const canRight=view.right-right>=w+gap+edge,canLeft=left-view.left>=w+gap+edge;
  if(view.width>=760&&(canRight||canLeft)){
   const useRight=canRight&&(!canLeft||view.right-right>=left-view.left);
   x=useRight?right+gap:left-gap-w;
   y=(top+bottom)/2-Math.min(118,h*.3);
   placement=useRight?'right':'left';
  }else{
   const spaceBelow=view.bottom-bottom,spaceAbove=top-view.top;
   y=spaceBelow>=spaceAbove?below:above;
   placement=spaceBelow>=spaceAbove?'below':'above';
  }
 }
 card.style.left=clamp(x,view.left+edge,Math.max(view.left+edge,view.right-w-edge))+'px';
 card.style.top=clamp(y,view.top+edge,Math.max(view.top+edge,view.bottom-h-edge))+'px';
 card.dataset.placement=placement;
}
function folioClampWordCard(){
 const card=$('folioWordCard');if(card.hidden)return;
 const view=folioWordViewport(),edge=8;
 card.dataset.compact=String(view.height<=500);
 card.style.maxHeight=Math.max(1,view.height-2*edge)+'px';
 card.style.maxWidth=Math.max(1,view.width-2*edge)+'px';
 const width=card.offsetWidth,height=card.offsetHeight;
 const x=Number.parseFloat(card.style.left),y=Number.parseFloat(card.style.top);
 card.style.left=clamp(Number.isFinite(x)?x:view.left+edge,view.left+edge,Math.max(view.left+edge,view.right-width-edge))+'px';
 card.style.top=clamp(Number.isFinite(y)?y:view.top+edge,view.top+edge,Math.max(view.top+edge,view.bottom-height-edge))+'px';
}
window.addEventListener('resize',folioClampWordCard,{passive:true});
window.visualViewport?.addEventListener('resize',folioClampWordCard,{passive:true});
window.visualViewport?.addEventListener('scroll',folioClampWordCard,{passive:true});
function hideWordCard(){
 wordLookup.trialOwner=null;wordLookup.source=null;wordLookup.bookNoteAnchor=null;wordLookup.id++;wordLookup.word='';wordLookup.surface='';wordLookup.loading=false;
 wordLookup.detachJob?.();wordLookup.detachJob=null;
 wordLookup.request?.abort?.();wordLookup.request=null;
 stopDictionaryAudio();
 const bookNote=$('wordBookNoteSection');if(bookNote){bookNote.hidden=true;bookNote.replaceChildren();}
 if($('wordReadHere'))$('wordReadHere').hidden=true;
 if($('wordBookNoteJump'))$('wordBookNoteJump').hidden=true;
 const card=$('folioWordCard');card.classList.remove('is-open');card.hidden=true;
 card.style.removeProperty('visibility');card.style.removeProperty('left');card.style.removeProperty('top');card.style.removeProperty('max-height');card.style.removeProperty('max-width');delete card.dataset.compact;
}
function handleWordClick(event){
 if(folioVirtualTrial)return;
 const hit=findClickedWord(event);
 if(!hit){if(!$('folioWordCard').hidden)hideWordCard();return}
 if(!hit.word||!state.book)return;
 // Do not start speech, select text, or change the page.
 showWordLookup(hit.word,hit.rect,$('readerFrame'),{sourceEl:hit.sourceEl,sourceNode:hit.sourceNode,sourceOffset:hit.sourceOffset});
}
// Folio uses direct HTTPS dictionary APIs from the browser only.
// Third-party sources require network access and may enforce CORS policies;
// no local server, proxy, or book upload is needed to read EPUBs offline.
async function fetchJSON(url,signal,extras={},timeoutMs=3000){
 // A short bounded timeout prevents unresponsive third-party services from stalling word lookup.
 const timeout=AbortSignal.timeout?.(timeoutMs);
 const combined=signal&&timeout&&AbortSignal.any?AbortSignal.any([signal,timeout]):signal||timeout;
 const res=await fetch(url,{method:'GET',headers:{Accept:'application/json',...extras},signal:combined,credentials:'omit'});
 if(!res.ok)throw Error('HTTP '+res.status);
 return res.json();
}
// No same-origin server helper: dictionary requests go directly to HTTPS
// endpoints and fail gracefully if an endpoint does not allow browser CORS.
async function folioChineseDictionaryJSON(word,signal){
 return fetchJSON('https://3325.cn/api/word/'+encodeURIComponent(word),signal,{},2600);
}
function normalize3325(json){
 const entry=json?.data||{};
 if(json?.code!==200||!entry?.word)return {zh:[],en:[]};
 const raw=String(entry.jbjs||'').trim();
 const meanings=raw.split(/\s*[;；]\s*/).filter(Boolean).slice(0,5).map(x=>{const m=x.match(/^(n\.|v\.|adj\.|adv\.|prep\.|pron\.|int\.|vt\.|vi\.|aux\.)\s*/i);return {pos:m?m[1]:'',text:m?x.slice(m[0].length):x}}).filter(x=>/[\u3400-\u9fff]/.test(x.text));
 return {zh:meanings,en:[],usIPA:String(entry.american||'').replace(/^\/+|\/+$/g,''),ukIPA:String(entry.british||'').replace(/^\/+|\/+$/g,''),zhSource:'3325 英语词典'};
}
function normalizeEnglishDictionary(json){
 const entries=Array.isArray(json)?json:[];
 const en=[],seen=new Set();
 // Do not truncate to the first three senses of the first grammatical group.
 // Common meanings can appear in subsequent meanings, entries or POS groups.
 outer: for(const entry of entries.slice(0,12))for(const meaning of (entry.meanings||[]).slice(0,24))for(const d of (meaning.definitions||[]).slice(0,16)){
  const text=String(d.definition||'').trim(),pos=String(meaning.partOfSpeech||'').trim();
  if(!text||text.length>700)continue;
  const key=pos.toLowerCase()+'|'+text.toLowerCase().replace(/\s+/g,' ');
  if(seen.has(key))continue;
  seen.add(key);en.push({pos,text,examples:d.example?[String(d.example)]:[]});
  if(en.length>=64)break outer;
 }
 const first=entries[0]||{};const phon=Array.isArray(first.phonetics)?first.phonetics:[];
 const get=region=>phon.find(p=>new RegExp('(?:^|[-_.])'+region+'(?=[-_.]|$)','i').test(p.audio||''))||{};
 const us=get('us'),uk=get('uk');
 const audio=v=>{if(typeof v!=='string')return '';try{const u=new URL(v);return u.protocol==='https:'&&(['api.dictionaryapi.dev','ssl.gstatic.com','commons.wikimedia.org'].includes(u.hostname)||u.hostname.endsWith('.wikimedia.org'))?u.href:''}catch{return ''}};
 return {en,zh:[],usIPA:String(us.text||first.phonetic||'').replace(/^\/+|\/+$/g,''),ukIPA:String(uk.text||'').replace(/^\/+|\/+$/g,''),usAudio:audio(us.audio),ukAudio:audio(uk.audio),enSource:'Open English dictionary'};
}

function normalizeDatamuse(json,word){
 if(!Array.isArray(json))return {en:[],usIPA:'',headword:''};
 const e=json.find(x=>x.word?.toLowerCase()===word.toLowerCase());if(!e)return {en:[],usIPA:'',headword:''};
 const en=(e.defs||[]).slice(0,6).map(x=>{const m=String(x).match(/^([nvadj ]+)\t(.*)$/);return {pos:m?.[1]||'',text:(m?.[2]||x).trim(),examples:[]}}).filter(x=>x.text);
 const pron=Array.isArray(e.tags)?e.tags.find(x=>typeof x==='string'&&x.startsWith('pron:')):'';
 return {en,usIPA:pron?pron.slice(5):'',headword:e.defHeadword||'',enSource:'Datamuse / WordNet'};
}
// The public dictionary is useful for detail, but its raw first sense is NOT
// a frequency ranking. These brief, authored summaries are intentionally
// marked as common uses, not a claim about the precise sentence meaning.
// Keep this list small and conservative; do not pretend to auto-disambiguate
// polysemous words when there is insufficient context.
const FOLIO_COMMON_USES=Object.freeze({
 make:[['verb','Create, produce, or build something.'],['verb','Cause something to happen or someone to do something.']],
 good:[['adjective','Of high quality, or suitable for a purpose.'],['adjective','Pleasant, useful, or beneficial.']],
 get:[['verb','Receive, obtain, or acquire something.'],['verb','Become or reach a particular state.']],
 take:[['verb','Pick up, carry, or bring something with you.'],['verb','Use, accept, or require something.']],
 set:[['verb','Put something in a particular place or state.'],['noun','A group or collection of things.']],
 run:[['verb','Move quickly on foot.'],['verb','Operate, manage, or function.']],
 go:[['verb','Move or travel from one place to another.'],['verb','Proceed, develop, or function.']],
 do:[['verb','Perform an action or complete a task.'],['verb','Act or behave in a particular way.']],
 have:[['verb','Own, possess, or hold something.'],['verb','Experience or take part in something.']],
 give:[['verb','Hand or provide something to someone.'],['verb','Cause or allow someone to have something.']],
 put:[['verb','Place something somewhere.'],['verb','Express something in words.']],
 work:[['verb','Do a job, task, or activity.'],['verb','Function or produce the desired result.']],
 mean:[['verb','Signify or express something.'],['verb','Intend something to happen.']],
 right:[['adjective','Correct or appropriate.'],['noun','A legal or moral entitlement.']],
 well:[['adverb','In a good or satisfactory way.'],['adjective','In good health.']],
 like:[['verb','Enjoy or be fond of something.'],['preposition','Similar to, or in the same way as.']],
 just:[['adverb','Only, exactly, or very recently.'],['adjective','Fair and morally right.']],
 still:[['adverb','Continuing up to this time.'],['adjective','Not moving or making a sound.']],
 even:[['adverb','Used to emphasize something surprising.'],['adjective','Level, equal, or uniform.']],
 light:[['noun','Brightness that makes things visible.'],['adjective','Not heavy or strong.']],
 sound:[['noun','Something that can be heard.'],['verb','Seem or appear in a particular way.']],
 hard:[['adjective','Firm and difficult to bend or break.'],['adjective','Difficult or requiring effort.']],
 fast:[['adjective','Moving or happening quickly.'],['adverb','At a high speed.']],
 kind:[['noun','A type or category.'],['adjective','Caring and considerate of others.']],
 case:[['noun','A situation or example.'],['noun','A container or protective covering.']],
 matter:[['noun','A subject or situation.'],['verb','Be important or significant.']],
 point:[['noun','An idea or argument being made.'],['noun','A particular place, position, or moment.']],
 course:[['noun','A series of lessons or a field of study.'],['noun','The direction or progression of something.']],
 form:[['noun','The shape, structure, or type of something.'],['verb','Create, develop, or take shape.']],
 order:[['noun','An arrangement or sequence.'],['verb','Request or instruct something.']],
 interest:[['noun','Curiosity or attention toward something.'],['noun','Money paid for borrowing or deposited funds.']],
 change:[['verb','Become different, or make something different.'],['noun','A difference or alteration.']],
 fine:[['adjective','Acceptable or satisfactory.'],['adjective','Very thin, small, or delicate.']],
 free:[['adjective','Not under control or restriction.'],['adjective','Without a monetary cost.']],
 charge:[['verb','Ask someone to pay a price.'],['noun','A payment, responsibility, or amount of electrical charge.']],
 book:[['noun','A written work, usually with pages.'],['verb','Reserve a place, ticket, or service.']],
 play:[['verb','Take part in a game or activity for enjoyment.'],['verb','Perform music or act in a drama.']],
 call:[['verb','Contact someone, especially by telephone.'],['verb','Give something a name or description.']],
 turn:[['verb','Rotate or change direction.'],['noun','An occasion when it is someone’s time to act.']],
 hold:[['verb','Carry, keep, or support something.'],['verb','Contain or accommodate something.']],
 keep:[['verb','Retain or continue to possess something.'],['verb','Continue doing something.']],
 leave:[['verb','Go away from a place.'],['verb','Allow something to remain in a state or place.']],
 find:[['verb','Discover or locate something.'],['verb','Realize or experience something.']],
 look:[['verb','Direct your eyes toward something.'],['verb','Appear or seem to be.']],
 see:[['verb','Perceive with your eyes.'],['verb','Understand, recognize, or meet someone.']],
 may:[['modal verb','Express that something is possible or permitted.']],
 can:[['modal verb','Express ability or possibility.'],['noun','A metal container for food or drink.']],
 will:[['modal verb','Express a future event or intention.'],['noun','Determination or a legal statement of wishes.']],
 would:[['modal verb','Express a conditional action or a polite request.']],
 should:[['modal verb','Express advice, expectation, or obligation.']],
 might:[['modal verb','Express a possibility.'],['noun','Physical or political strength.']],
 must:[['modal verb','Express necessity or strong obligation.']]
});
function folioQuickWordSenses(word){
 const data=Object.hasOwn(FOLIO_COMMON_USES,String(word||'').toLowerCase())?FOLIO_COMMON_USES[word.toLowerCase()]:null;
 return data?data.map(([pos,text])=>({pos,text,examples:[]})):[];
}
// Discourage archaic, specialist or usage-label-only glosses from leading
// an uncurated entry. Avoid fabricating frequency/confidence percentages.
function folioSenseScore(sense,index){
 const gloss=String(sense.text||'').trim();
 let score=12-Math.min(index,50)*0.18;
 if(!gloss||gloss.length>360)score-=7;
 if(gloss.length>=24&&gloss.length<=180)score+=1;
 if(sense.examples?.[0])score+=0.25;
 if(/^(?:\((?:archaic|obsolete|dated|historical|slang|rare|dialectal|regional|vulgar|colloquial)[^)]*\)|(?:archaic|obsolete|dated|historical|slang|rare|dialectal|regional|vulgar)\b)/i.test(gloss))score-=24;
 if(/^(?:alternative|obsolete|archaic)\s+(?:form|spelling)\s+of\b/i.test(gloss))score-=20;
 if(/^(?:in\s+(?:botany|zoology|chemistry|physics|law|medicine|music|heraldry)|(?:computing|mathematics|linguistics|anatomy|taxonomy)\s*:)\b/i.test(gloss))score-=5;
 return score;
}
function folioRankDictionarySenses(senses){
 const unique=[],seen=new Set();
 for(const s of Array.isArray(senses)?senses:[]){
  const text=String(s?.text||'').trim(),pos=String(s?.pos||'').trim();
  if(!text)continue;
  const key=pos.toLowerCase()+'|'+text.toLowerCase().replace(/\s+/g,' ');
  if(seen.has(key))continue;
  seen.add(key);unique.push({pos,text,examples:Array.isArray(s.examples)?s.examples:[]});
 }
 return unique.map((s,i)=>({...s,_rank:folioSenseScore(s,i),_index:i}))
  .sort((a,b)=>b._rank-a._rank||a._index-b._index);
}
function folioSelectGlance(word,english){
 const local=folioQuickWordSenses(word);
 if(local.length){
  const ranked=folioRankDictionarySenses(english);
  // A learner seeing the quick verb/adjective meaning should see matching
  // dictionary entries first, not an unrelated nominal or technical homonym.
  const expected=new Set(local.map(x=>x.pos.toLowerCase()));
  ranked.sort((a,b)=>{
   const relevance=s=>(expected.has(s.pos.toLowerCase())?5:0)+s._rank;
   return relevance(b)-relevance(a)||a._index-b._index;
  });
  return {glance:local,remaining:ranked.slice(0,7),curated:true};
 }
 const ranked=folioRankDictionarySenses(english);
 if(!ranked.length)return {glance:[],remaining:[],curated:false};
 const glance=[ranked[0]];
 // Show a second grammatical role when available instead of suggesting
 // that one rare POS fully captures a multi-purpose headword.
 const firstPos=String(ranked[0].pos||'').toLowerCase();
 const other=ranked.find(s=>s!==ranked[0]&&s.pos&&s.pos.toLowerCase()!==firstPos&&s._rank>=ranked[0]._rank-3)
  ||ranked.find(s=>s!==ranked[0]&&s._rank>=ranked[0]._rank-2&&s.text.toLowerCase()!==ranked[0].text.toLowerCase());
 if(other)glance.push(other);
 return {glance,remaining:ranked.filter(s=>!glance.includes(s)).slice(0,7),curated:false};
}
// v52: Keep English and Chinese sections mounted independently. A late
// dictionary response no longer destroys the user's selection or scroll
// position in the other section, and unavailable messages are deferred until
// all candidate lookups have actually finished.
function renderWordLookup(){
 const entry=wordLookup.data||{},english=entry.en||[],chinese=entry.zh||[];
 const candidate=wordLookup.word||wordLookup.surface;
 const hasBookNote=!$('wordBookNoteSection')?.hidden;
 $('wordLemma').hidden=(!candidate||candidate===wordLookup.surface);
 $('wordLemma').textContent=candidate&&candidate!==wordLookup.surface?'Dictionary form: '+candidate:'';
 const line=(x,example=true)=>`<p class="word-definition">${x.pos?`<span class="word-pos">${escapeHTML(x.pos)}</span>`:''}${escapeHTML(x.text)}</p>${example&&x.examples?.[0]?`<p class="word-example">${escapeHTML(x.examples[0])}</p>`:''}`;
 const en=[],selected=folioSelectGlance(candidate,english);
 if(selected.glance.length){
  en.push('<h4>'+(selected.curated?'Common uses':'Dictionary meanings')+'</h4>');
  for(const x of selected.glance){
   en.push('<p class="word-glance">'+(x.pos?'<span class="word-pos">'+escapeHTML(x.pos)+'</span>':'')+escapeHTML(x.text)+'</p>');
   if(!selected.curated&&x.examples?.[0])en.push('<p class="word-example">'+escapeHTML(x.examples[0])+'</p>');
  }
  if(selected.curated)en.push('<div class="word-source">General senses · context may differ</div>');
  if(english.length){
   en.push('<div class="word-separator"></div><h4>'+(selected.curated?'Dictionary definitions':'Other meanings')+'</h4>');
   for(const x of selected.remaining.slice(0,5))en.push(line(x));
   en.push('<div class="word-source">'+escapeHTML(entry.enSource||'English dictionary')+'</div>');
  }else if(wordLookup.loading){
   en.push('<p class="word-loading" role="status">Checking dictionary definitions…</p>');
  }
 }else if(wordLookup.loading)en.push('<p class="word-loading" role="status">Looking up English meanings…</p>');
 else if(!hasBookNote)en.push('<p class="word-unavailable">No online English definition found.</p>');
 const zh=[];
 if(chinese.length){
  zh.push('<div class="word-separator"></div><div class="word-zh-block"><h4>中文释义</h4>');
  for(const x of chinese.slice(0,4))zh.push(line(x,false));
  zh.push('<div class="word-source">'+escapeHTML(entry.zhSource||'3325 英语词典')+'</div></div>');
 }else if(wordLookup.loading&&!hasBookNote)zh.push('<div class="word-zh-block"><h4>中文释义</h4><p class="word-loading">Checking Chinese meanings…</p></div>');
 const detail=$('wordDetail'),englishSection=$('wordEnglishSection'),chineseSection=$('wordChineseSection');
 // Only measure viewport position when the user has scrolled into the Chinese section;
 // skipping getBoundingClientRect() on initial open avoids 3 forced reflows.
 let preserveChinese=false,oldZhTop=0;
 if(detail.scrollTop>4){
  const visibleTop=detail.getBoundingClientRect().top;
  const zhRect=chineseSection.getBoundingClientRect();
  oldZhTop=zhRect.top;
  preserveChinese=zhRect.bottom>visibleTop+2&&oldZhTop<=visibleTop+12;
 }
 const enHTML=en.join(''),zhHTML=zh.join('');
 if(englishSection.innerHTML!==enHTML)englishSection.innerHTML=enHTML;
 if(chineseSection.innerHTML!==zhHTML)chineseSection.innerHTML=zhHTML;
 if(preserveChinese)detail.scrollTop+=chineseSection.getBoundingClientRect().top-oldZhTop;
 $('wordChineseJump').hidden=!chinese.length;
 if(chinese.length)syncLookupFonts();
 $('wordUSIPA').textContent=entry.usIPA?`/${entry.usIPA}/`:'';
 $('wordUKIPA').textContent=entry.ukIPA?`/${entry.ukIPA}/`:'';
 const preferBrowser=state.settings?.dictBrowserAudio!==false;
 $('wordUS').title=!preferBrowser&&entry.usAudio?'Recorded US pronunciation · '+(entry.enSource||'dictionary'):'US pronunciation using your English reading voice';
 $('wordUK').title=!preferBrowser&&entry.ukAudio?'Recorded UK pronunciation · '+(entry.enSource||'dictionary'):'UK pronunciation using your browser voice';
}
function hasWordResult(){const d=wordLookup.data||{};return !!((d.en||[]).length||(d.zh||[]).length)}
// Parallel speculative lookup pipeline shared between pointerdown prefetch and
// showWordLookup(). Races primary dictionaryapi.dev + fast Datamuse + top lemma
// concurrently so inflected words never pay a serial 2x-3x round-trip waterfall,
// while preserving strict exact-word precedence (e.g. "goods" stays "goods").
const folioWordInFlight=new Map();
function folioStartWordPipeline(clean){
 const existing=folioWordInFlight.get(clean);
 if(existing)return existing;
 const candidates=wordCandidates(clean);
 const controller=new AbortController(),signal=controller.signal;
 const job={
  clean,word:clean,data:{en:[],zh:[]},enQuality:0,done:false,
  controller,listeners:new Set(),
  notify(){for(const fn of this.listeners){try{fn(this)}catch{}}}
 };
 folioWordInFlight.set(clean,job);
 while(folioWordInFlight.size>4){
  const oldestKey=folioWordInFlight.keys().next().value;
  if(oldestKey===clean)break;
  const old=folioWordInFlight.get(oldestKey);
  if(old&&!old.listeners.size){old.controller.abort();folioWordInFlight.delete(oldestKey);}
  else break;
 }
 const merge=(res,type,matchedWord,quality=0)=>{
  if(!res||signal.aborted)return false;
  const prev=job.data;
  if(type==='zh'){
   if(!(res.zh?.length||res.usIPA||res.ukIPA))return false;
   job.data={...prev,zh:res.zh?.length?res.zh:prev.zh,zhSource:res.zh?.length?res.zhSource:prev.zhSource,usIPA:prev.usIPA||res.usIPA,ukIPA:prev.ukIPA||res.ukIPA};
   job.notify();return true;
  }
  const hasEn=!!res.en?.length;
  const hasMeta=!!(res.usIPA||res.ukIPA||res.usAudio||res.ukAudio);
  if(!hasEn&&!hasMeta)return false;
  const upgradeEn=hasEn&&quality>job.enQuality;
  if(upgradeEn){job.enQuality=quality;if(matchedWord)job.word=matchedWord;}
  job.data={
   ...prev,
   en:upgradeEn?res.en:prev.en,
   enSource:upgradeEn?res.enSource:prev.enSource,
   usIPA:upgradeEn?(res.usIPA||prev.usIPA):(prev.usIPA||res.usIPA),
   ukIPA:upgradeEn?(res.ukIPA||prev.ukIPA):(prev.ukIPA||res.ukIPA),
   usAudio:upgradeEn?(res.usAudio||prev.usAudio):(prev.usAudio||res.usAudio),
   ukAudio:upgradeEn?(res.ukAudio||prev.ukAudio):(prev.ukAudio||res.ukAudio)
  };
  job.notify();return upgradeEn;
 };
 const fetchDict=cand=>fetchJSON('https://api.dictionaryapi.dev/api/v2/entries/en/'+encodeURIComponent(cand),signal,{},2600)
  .then(r=>normalizeEnglishDictionary(r)).catch(()=>null);
 const fetchDm=cand=>fetchJSON('https://api.datamuse.com/words?sp='+encodeURIComponent(cand)+'&md=dr&ipa=1&max=3',signal,{},2000)
  .then(r=>normalizeDatamuse(r,cand)).catch(()=>null);
 const fetchEnglish=async()=>{
  const c0=candidates[0],c1=candidates[1];
  // Launch exact-word rich dictionary + fast Datamuse + speculative top lemma in parallel.
  const p0Dict=fetchDict(c0).then(res=>{if(res)merge(res,'en',c0,3);return res;});
  const p0Dm=fetchDm(c0).then(res=>{if(res&&job.enQuality<3)merge(res,'en',c0,1);return res;});
  // Buffer candidate[1] (e.g. "holler" for "hollers") until candidate[0] finishes
  // so exact words like "goods" never get overwritten by "good".
  const p1Dict=c1?fetchDict(c1):Promise.resolve(null);
  const p1Dm=c1?fetchDm(c1):Promise.resolve(null);
  await Promise.allSettled([p0Dict,p0Dm]);
  if(signal.aborted||job.enQuality>=1)return;
  // Exact word returned nothing -> promote already-in-flight top lemma with zero extra RTT!
  if(c1){
   const r1Dict=await p1Dict;
   if(!signal.aborted&&r1Dict?.en?.length){merge(r1Dict,'en',c1,2);return;}
   const r1Dm=await p1Dm;
   if(!signal.aborted&&r1Dm?.en?.length){merge(r1Dm,'en',c1,1);return;}
  }
  for(let i=2;i<Math.min(candidates.length,5);i++){
   if(signal.aborted||job.enQuality>=1)return;
   const cand=candidates[i];
   const [rd,rm]=await Promise.all([fetchDict(cand),fetchDm(cand)]);
   if(signal.aborted)return;
   if(rd?.en?.length){merge(rd,'en',cand,2);return;}
   if(rm?.en?.length){merge(rm,'en',cand,1);return;}
  }
 };
 const fetchChinese=async()=>{
  for(let i=0;i<Math.min(candidates.length,2);i++){
   if(signal.aborted)return;
   const cand=candidates[i];
   try{
    const r=await folioChineseDictionaryJSON(cand,signal);
    const norm=normalize3325(r);
    if(norm.zh.length){merge(norm,'zh',cand);return;}
   }catch{return;}
  }
 };
 void Promise.allSettled([fetchEnglish(),fetchChinese()]).then(()=>{
  job.done=true;
  if(folioWordInFlight.get(clean)===job)folioWordInFlight.delete(clean);
  if(!signal.aborted)folioCacheWord(clean,job.word,job.data);
  job.notify();
 });
 return job;
}
function folioPrefetchWord(rawWord){
 if(!rawWord||!state.book)return;
 const clean=String(rawWord).toLowerCase().replace(/\u2019/g,"'");
 if(!/^[a-z][a-z'-]{1,63}$/.test(clean))return;
 if(folioGetCachedWord(clean)||folioWordInFlight.has(clean))return;
 folioStartWordPipeline(clean);
}
// Give online dictionary lookups a free ~80-150ms head start between pointerdown
// and click without opening the card until click actually commits.
function folioPrefetchWordFromPointerDown(event){
 if(folioVirtualTrial||!state.book||event.button!==0||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
 const wordLink=event.target?.closest?.('a[data-folio-word-ref]');
 if(wordLink){
  const base=typeof folioLinkBaseText==='function'?folioLinkBaseText(wordLink):'';
  if(base)folioPrefetchWord(base);
  return;
 }
 const ruby=event.target?.closest?.('ruby');
 if(ruby&&!ruby.closest('a,code,pre,script,style,[hidden]')){
  const base=typeof folioLinkBaseText==='function'?folioLinkBaseText(ruby):'';
  if(base)folioPrefetchWord(base);
  return;
 }
 if(event.target?.closest?.('a,button,input,textarea,select,option,code,pre,svg,math,[contenteditable]'))return;
 const doc=$('readerFrame').contentDocument;if(!doc)return;
 const pt=doc.caretPositionFromPoint?.(event.clientX,event.clientY)||doc.caretRangeFromPoint?.(event.clientX,event.clientY);
 const node=pt?.offsetNode||pt?.startContainer,offset=pt?.offset??pt?.startOffset;
 if(!node||node.nodeType!==3||node.parentElement?.closest('a,code,pre,rt,rp,script,style,[hidden]'))return;
 const text=node.nodeValue||'';
 for(const match of text.matchAll(wordRx)){
  if(offset>=match.index&&offset<=match.index+match[0].length){
   folioPrefetchWord(match[0]);
   return;
  }
 }
}
function showWordLookup(word,rect,sourceFrame=$('readerFrame'),opts={}){
 if(typeof folioHideSelectionBar==='function')folioHideSelectionBar();
 const clean=word.toLowerCase(),candidates=wordCandidates(clean);wordLookup.id++;const id=wordLookup.id;
 wordLookup.detachJob?.();wordLookup.detachJob=null;
 wordLookup.surface=clean;wordLookup.word=clean;wordLookup.data={en:[],zh:[]};wordLookup.candidates=candidates;wordLookup.loading=true;
 wordLookup.source=opts?.sourceEl?{el:opts.sourceEl,node:opts.sourceNode||null,offset:opts.sourceOffset||0}:null;
 wordLookup.bookNoteAnchor=opts?.bookNoteAnchor||null;
 stopDictionaryAudio();
 $('wordChineseJump').hidden=true;
 const readBtn=$('wordReadHere');if(readBtn)readBtn.hidden=!(wordLookup.source?.el&&!folioVirtualTrial);
 const jumpBtn=$('wordBookNoteJump');if(jumpBtn)jumpBtn.hidden=!wordLookup.bookNoteAnchor;
 const bookNote=$('wordBookNoteSection');if(bookNote){bookNote.hidden=true;bookNote.replaceChildren();}
 $('wordTitle').textContent=word;$('wordUSIPA').textContent='';$('wordUKIPA').textContent='';$('wordAudioInfo').textContent='';
 $('wordEnglishSection').innerHTML='';$('wordChineseSection').innerHTML='';$('wordDetail').scrollTop=0;
 // Populate the book's own glossary note synchronously when cached so the card
 // opens immediately with zero height jump or async delay.
 if(opts?.bookNoteAnchor&&bookNote){
  const instant=typeof folioResolveWordLinkNoteSync==='function'?folioResolveWordLinkNoteSync(opts.bookNoteAnchor):null;
  if(instant){
   const h=document.createElement('h4');h.textContent='In this book';
   bookNote.replaceChildren(h,...instant.content.childNodes);
   bookNote.hidden=false;
  }else if(typeof folioResolveWordLinkNote==='function'){
   void folioResolveWordLinkNote(opts.bookNoteAnchor).then(resolved=>{
    if(!resolved||id!==wordLookup.id||$('folioWordCard').hidden||!bookNote)return;
    const h=document.createElement('h4');h.textContent='In this book';
    bookNote.replaceChildren(h,...resolved.content.childNodes);
    bookNote.hidden=false;
    renderWordLookup();
   }).catch(()=>{});
  }
 }
 const cached=folioGetCachedWord(clean);
 const existingJob=!cached?folioWordInFlight.get(clean):null;
 if(cached){
  Object.assign(wordLookup,{word:cached.word,data:cached.data,loading:false});
 }else if(existingJob){
  Object.assign(wordLookup,{word:existingJob.word,data:existingJob.data,loading:!existingJob.done});
 }
 const card=$('folioWordCard'),wasHidden=card.hidden;
 if(wasHidden){card.classList.remove('is-open');card.style.visibility='hidden';card.hidden=false;}
 card.scrollTop=0;
 renderWordLookup();
 const frame=sourceFrame.getBoundingClientRect();positionWordCard(frame,rect);
 if(wasHidden){card.style.visibility='';card.classList.add('is-open');}
 if(cached)return;
 const job=existingJob||folioStartWordPipeline(clean);
 const onUpdate=j=>{
  if(id!==wordLookup.id||$('folioWordCard').hidden)return;
  wordLookup.word=j.word;
  wordLookup.data=j.data;
  wordLookup.loading=!j.done;
  renderWordLookup();
 };
 job.listeners.add(onUpdate);
 wordLookup.detachJob=()=>job.listeners.delete(onUpdate);
 if(job.done)onUpdate(job);
}
function folioJumpToChineseDefinition(){
 const card=$('folioWordCard'),section=$('wordChineseSection');if(!section.textContent.trim())return;
 const scroller=card.dataset.compact==='true'?card:$('wordDetail');
 scroller.scrollTop+=section.getBoundingClientRect().top-scroller.getBoundingClientRect().top-scroller.clientTop;
 section.focus({preventScroll:true});
}
$('wordChineseJump').addEventListener('click',folioJumpToChineseDefinition);
function folioCleanVoiceName(voice){
 if(!voice?.name)return 'Browser voice';
 return String(voice.name).replace(/^Microsoft\s+/i,'').replace(/\s+Online\s*\(Natural\)/i,' · Natural').replace(/\s*-\s*English.*$/i,'').trim()||'Browser voice';
}
function folioPickDictionaryVoice(accent){
 const synth=window.speechSynthesis;
 const voices=state.voices?.length?state.voices:(synth?.getVoices?.()||[]);
 const primaryEn=typeof chooseVoice==='function'?chooseVoice('en'):null;
 const rankVoice=v=>(/natural|online/i.test(v.name)?0:/Microsoft/i.test(v.name)?1:v.default?2:3);
 if(accent==='uk'){
  if(primaryEn&&/^en-GB\b/i.test(primaryEn.lang||''))return primaryEn;
  const gb=voices.filter(v=>/^en-GB\b/i.test(v.lang||'')).sort((a,b)=>rankVoice(a)-rankVoice(b))[0];
  return gb||primaryEn||voices.find(v=>/^en\b/i.test(v.lang||''))||null;
 }
 if(primaryEn)return primaryEn;
 const us=voices.filter(v=>/^en-US\b/i.test(v.lang||'')).sort((a,b)=>rankVoice(a)-rankVoice(b))[0];
 return us||voices.find(v=>/^en\b/i.test(v.lang||''))||null;
}
function speakDictionaryFallback(word,accent){
 const synth=window.speechSynthesis;if(!synth){$('wordAudioInfo').textContent='Pronunciation not available';return}
 const voice=folioPickDictionaryVoice(accent);
 const loc=voice?.lang||(accent==='uk'?'en-GB':'en-US');
 const u=new SpeechSynthesisUtterance(word);u.lang=loc;u.rate=.92;if(voice)u.voice=voice;
 if(folioVirtualTrial?.speechActive)stopSpeech();synth.cancel();synth.speak(u);
 $('wordAudioInfo').textContent=(accent==='uk'?'UK':'US')+' · '+folioCleanVoiceName(voice);
}
function stopDictionaryAudio(){
 wordLookup.audioToken=(wordLookup.audioToken||0)+1;
 try{wordLookup.audio?.pause()}catch{}
 wordLookup.audio=null;
 if(wordLookup.audioBlobUrl){URL.revokeObjectURL(wordLookup.audioBlobUrl);wordLookup.audioBlobUrl=''}
}
function playDictionaryAudio(accent){
 if(!wordLookup.word)return;
 const d=wordLookup.data||{},word=wordLookup.word;
 stopDictionaryAudio();
 if(state.settings?.dictBrowserAudio!==false){
  speakDictionaryFallback(word,accent);
  return;
 }
 const options=accent==='us'?[{src:d.usAudio,source:d.enSource||'Online dictionary'}]:[{src:d.ukAudio,source:d.enSource||'Online dictionary'}];
 const token=wordLookup.audioToken;
 const next=async n=>{
  if(token!==wordLookup.audioToken)return;
  if(n>=options.length){speakDictionaryFallback(word,accent);return}
  const url=options[n]?.src;
  if(!url||!/^https:\/\/(api\.dictionaryapi\.dev|ssl\.gstatic\.com|[\w.-]*\.wikimedia\.org)\//.test(url)){next(n+1);return}
  try{
   if(token!==wordLookup.audioToken)return;
   const a=new Audio(url);wordLookup.audio=a;
   a.onerror=()=>{if(wordLookup.audio===a)next(n+1)};
   $('wordAudioInfo').textContent=(accent==='uk'?'UK':'US')+' · '+options[n].source;
   await a.play();
  }catch{
   if(token===wordLookup.audioToken)next(n+1);
  }
 };
 void next(0);
}
$('wordClose').addEventListener('click',hideWordCard);
$('wordUS').addEventListener('click',()=>playDictionaryAudio('us'));
$('wordUK').addEventListener('click',()=>playDictionaryAudio('uk'));
$('wordReadHere')?.addEventListener('click',()=>{
 const src=wordLookup.source;if(!src?.el)return;
 hideWordCard();
 startSpeech(src.el,src.node?{node:src.node,offset:src.offset}:null);
});
$('wordBookNoteJump')?.addEventListener('click',()=>{
 const a=wordLookup.bookNoteAnchor;if(!a?.isConnected)return;
 const path=state.spine[state.chapter]?.path;
 const ref=splitRef(path,a.getAttribute('data-book-href'));
 hideWordCard();
 if(!ref.external&&ref.hash)navigateToNoteLocation(ref.path,ref.hash,a);
});
document.addEventListener('pointerdown',event=>{if(!$('folioWordCard').hidden&&!$('folioWordCard').contains(event.target)&&!$('readerFrame').contains(event.target))hideWordCard()});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!$('folioWordCard').hidden){event.stopPropagation();hideWordCard()}});


