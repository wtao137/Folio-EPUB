'use strict';
// v10: Inflection-aware word lookup, while keeping the original clicked word.
const wordLookup={id:0,word:'',surface:'',data:null,vocab:null,audio:null,cache:new Map(),request:null,candidates:[]};
// Keep successful definitions in a small, session-only LRU. A failed lookup
// must not remain cached after the reader reconnects; the cache should also
// not grow indefinitely during a long reading session.
const FOLIO_WORD_CACHE_LIMIT=128,FOLIO_WORD_CACHE_TTL=30*60*1000;
function folioGetCachedWord(key,now=Date.now()){
 const item=wordLookup.cache.get(key);
 if(!item)return null;
 if(!Number.isFinite(item.expiresAt)||item.expiresAt<=now){wordLookup.cache.delete(key);return null}
 wordLookup.cache.delete(key);wordLookup.cache.set(key,item);
 return item;
}
function folioCacheWord(key,word,data,now=Date.now()){
 if(!((data?.en||[]).length||(data?.zh||[]).length))return false;
 wordLookup.cache.delete(key);
 wordLookup.cache.set(key,{word,data,expiresAt:now+FOLIO_WORD_CACHE_TTL});
 while(wordLookup.cache.size>FOLIO_WORD_CACHE_LIMIT)
  wordLookup.cache.delete(wordLookup.cache.keys().next().value);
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
 wordLookup.request?.abort?.();wordLookup.request=null;
 stopDictionaryAudio();folioSetEnhancedSettings(false);
 const bookNote=$('wordBookNoteSection');if(bookNote){bookNote.hidden=true;bookNote.replaceChildren();}
 if($('wordReadHere'))$('wordReadHere').hidden=true;
 if($('wordBookNoteJump'))$('wordBookNoteJump').hidden=true;
 const card=$('folioWordCard');card.hidden=true;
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
// UAPI requires a personal API key for cross-origin browser requests.
const UAPI_SESSION_NAME='folio_uapi_personal_key_v12';
let volatileUapiKey='';
function uapiKey(){try{return sessionStorage.getItem(UAPI_SESSION_NAME)||volatileUapiKey}catch{return volatileUapiKey}}
function normalizeUapi(json){
 const e=json?.entry||json?.data?.entry||json?.data||{};
 if(json?.found===false||!e||typeof e!=='object')return {en:[],zh:[]};
 const strings=a=>Array.isArray(a)?a.filter(x=>typeof x==='string'&&x.trim()).slice(0,2):[];
 const en=Array.isArray(e.english_definitions)?e.english_definitions.slice(0,7).map(x=>({pos:String(x.part_of_speech||x.pos||''),text:String(x.definition||x.meaning||'').trim(),examples:strings(x.examples)})).filter(x=>x.text):[];
 const zh=Array.isArray(e.definitions)?e.definitions.slice(0,6).map(x=>({pos:String(x.part_of_speech||x.pos||''),text:String(x.meaning||x.definition||'')})).filter(x=>/[\u3400-\u9fff]/.test(x.text)):[];
 const phon=e.phonetics||{};const us=phon.us||{},uk=phon.uk||{};
 const safeAudio=value=>{if(typeof value!=='string'||!value)return '';try{const u=new URL(value,'https://uapis.cn');return u.protocol==='https:'&&(u.hostname==='uapis.cn'||u.hostname.endsWith('.uapis.cn'))?u.href:''}catch{return ''}};
 return {en,zh,usIPA:String(us.text||''),ukIPA:String(uk.text||''),usAudio:safeAudio(us.audio),ukAudio:safeAudio(uk.audio),enSource:'UAPI',zhSource:'UAPI'};
}
async function fetchJSON(url,signal,extras={}){
 // A separate timeout signal prevents third-party services from blocking word lookup.
 const timeout=AbortSignal.timeout?.(5500);
 const combined=signal&&timeout&&AbortSignal.any?AbortSignal.any([signal,timeout]):signal||timeout;
 const res=await fetch(url,{method:'GET',headers:{Accept:'application/json',...extras},signal:combined,credentials:'omit'});
 if(!res.ok)throw Error('HTTP '+res.status);
 return res.json();
}
// No same-origin server helper: dictionary requests go directly to HTTPS
// endpoints and fail gracefully if an endpoint does not allow browser CORS.
async function folioChineseDictionaryJSON(word,signal){
 return fetchJSON('https://3325.cn/api/word/'+encodeURIComponent(word),signal);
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
 $('wordLemma').hidden=(!candidate||candidate===wordLookup.surface);
 $('wordLemma').textContent=candidate&&candidate!==wordLookup.surface?'Dictionary form: '+candidate:'';
 $('wordVocabLink').href='https://www.vocabulary.com/dictionary/'+encodeURIComponent(candidate);
 $('wordICibaLink').href='https://3325.cn/dict/'+encodeURIComponent(candidate);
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
 else en.push('<p class="word-unavailable">English explanation unavailable from online sources. Vocabulary.com can still be opened below.</p>');
 const zh=[];
 if(chinese.length){
  zh.push('<div class="word-separator"></div><div class="word-zh-block"><h4>中文释义</h4>');
  for(const x of chinese.slice(0,4))zh.push(line(x,false));
  zh.push('<div class="word-source">'+escapeHTML(entry.zhSource||'3325 英语词典')+'</div></div>');
 }else if(wordLookup.loading)zh.push('<div class="word-zh-block"><h4>中文释义</h4><p class="word-loading">Checking Chinese meanings…</p></div>');
 const detail=$('wordDetail'),englishSection=$('wordEnglishSection'),chineseSection=$('wordChineseSection');
 // When a user has scrolled into Chinese, keep it under the same viewport
 // point even if a late English response increases the content above it.
 const visibleTop=detail.getBoundingClientRect().top;
 const oldZhTop=chineseSection.getBoundingClientRect().top;
 const preserveChinese=chineseSection.getBoundingClientRect().bottom>visibleTop+2&&oldZhTop<=visibleTop+12&&detail.scrollTop>4;
 const enHTML=en.join(''),zhHTML=zh.join('');
 if(englishSection.innerHTML!==enHTML)englishSection.innerHTML=enHTML;
 if(chineseSection.innerHTML!==zhHTML)chineseSection.innerHTML=zhHTML;
 if(preserveChinese)detail.scrollTop+=chineseSection.getBoundingClientRect().top-oldZhTop;
 $('wordChineseJump').hidden=!chinese.length;
 if(chinese.length)syncLookupFonts();
 $('wordUSIPA').textContent=entry.usIPA?`/${entry.usIPA}/`:'';
 $('wordUKIPA').textContent=entry.ukIPA?`/${entry.ukIPA}/`:'';
 $('wordUS').title=entry.usAudio?'Recorded US pronunciation · '+(entry.audioSource||entry.enSource||'dictionary'):'US pronunciation using your browser voice';
 $('wordUK').title=entry.ukAudio?'Recorded UK pronunciation · '+(entry.audioSource||entry.enSource||'dictionary'):'UK pronunciation using your browser voice';
}
function hasWordResult(){const d=wordLookup.data||{};return !!((d.en||[]).length||(d.zh||[]).length)}
function showWordLookup(word,rect,sourceFrame=$('readerFrame'),opts={}){
 if(typeof folioHideSelectionBar==='function')folioHideSelectionBar();
 const clean=word.toLowerCase(),candidates=wordCandidates(clean);wordLookup.id++;const id=wordLookup.id;
 wordLookup.request?.abort?.();wordLookup.request=new AbortController();
 wordLookup.surface=clean;wordLookup.word=clean;wordLookup.data={en:[],zh:[]};wordLookup.candidates=candidates;wordLookup.loading=true;
 wordLookup.source=opts?.sourceEl?{el:opts.sourceEl,node:opts.sourceNode||null,offset:opts.sourceOffset||0}:null;
 wordLookup.bookNoteAnchor=opts?.bookNoteAnchor||null;
 stopDictionaryAudio();
 folioSetEnhancedSettings(false);$('wordChineseJump').hidden=true;
 const readBtn=$('wordReadHere');if(readBtn)readBtn.hidden=!(wordLookup.source?.el&&!folioVirtualTrial);
 const jumpBtn=$('wordBookNoteJump');if(jumpBtn)jumpBtn.hidden=!wordLookup.bookNoteAnchor;
 const bookNote=$('wordBookNoteSection');if(bookNote){bookNote.hidden=true;bookNote.replaceChildren();}
 $('wordTitle').textContent=word;$('wordUSIPA').textContent='';$('wordUKIPA').textContent='';$('wordAudioInfo').textContent='';
 $('wordEnglishSection').innerHTML='';$('wordChineseSection').innerHTML='';$('wordDetail').scrollTop=0;
 if(opts?.bookNoteAnchor&&typeof folioResolveWordLinkNote==='function'){
  void folioResolveWordLinkNote(opts.bookNoteAnchor).then(resolved=>{
   if(!resolved||id!==wordLookup.id||$('folioWordCard').hidden||!bookNote)return;
   const h=document.createElement('h4');h.textContent='In this book';
   bookNote.replaceChildren(h,...resolved.content.childNodes);
   bookNote.hidden=false;
  }).catch(()=>{});
 }
 const key=uapiKey(),cacheName=clean+'|'+(key?'enhanced':'basic'),cached=folioGetCachedWord(cacheName);
 if(cached)Object.assign(wordLookup,{word:cached.word,data:cached.data,loading:false});
 const card=$('folioWordCard');card.style.visibility='hidden';card.hidden=false;card.scrollTop=0;
 renderWordLookup();
 const frame=sourceFrame.getBoundingClientRect();positionWordCard(frame,rect);card.style.visibility='';
 if(cached)return;
 const signal=wordLookup.request.signal;
 const render=()=>{if(id===wordLookup.id&&!signal.aborted)renderWordLookup()};
 const tryCandidate=async index=>{
  if(signal.aborted||id!==wordLookup.id)return;
  const candidate=candidates[index];wordLookup.word=candidate;wordLookup.data={zh:[],en:[]};wordLookup.loading=true;
  render();
  const apply=(res,type)=>{
   if(id!==wordLookup.id||signal.aborted)return;
   const prev=wordLookup.data||{};
   if(type==='zh')wordLookup.data={...prev,zh:res.zh?.length?res.zh:prev.zh,zhSource:res.zh?.length?res.zhSource:prev.zhSource,usIPA:prev.usIPA||res.usIPA,ukIPA:prev.ukIPA||res.ukIPA};
   if(type==='en')wordLookup.data={...prev,en:prev.enPriority==='uapi'?prev.en:(res.en?.length?res.en:prev.en),enSource:prev.enPriority==='uapi'?prev.enSource:(res.en?.length?res.enSource:prev.enSource),usIPA:prev.usIPA||res.usIPA,ukIPA:prev.ukIPA||res.ukIPA,usAudio:prev.usAudio||res.usAudio,ukAudio:prev.ukAudio||res.ukAudio};
   if(type==='datamuse'&&!prev.en?.length)wordLookup.data={...prev,en:res.en||[],enSource:res.enSource,usIPA:prev.usIPA||res.usIPA};
   if(type==='uapi')wordLookup.data={...prev,en:res.en?.length?res.en:prev.en,enSource:res.en?.length?'UAPI':prev.enSource,enPriority:res.en?.length?'uapi':prev.enPriority,zh:prev.zh?.length?prev.zh:res.zh,zhSource:prev.zh?.length?prev.zhSource:res.zhSource,usIPA:res.usIPA||prev.usIPA,ukIPA:res.ukIPA||prev.ukIPA,usAudio:res.usAudio||prev.usAudio,ukAudio:prev.ukAudio||res.ukAudio,audioSource:res.usAudio||res.ukAudio?'UAPI':prev.audioSource};
   render();
  };
  const zh=folioChineseDictionaryJSON(candidate,signal).then(r=>apply(normalize3325(r),'zh')).catch(()=>{});
  const en=fetchJSON('https://api.dictionaryapi.dev/api/v2/entries/en/'+encodeURIComponent(candidate),signal).then(r=>apply(normalizeEnglishDictionary(r),'en')).catch(()=>{});
  const enhanced=key?fetchJSON('https://uapis.cn/api/v1/dictionary/lookup?word='+encodeURIComponent(candidate),signal,{Authorization:'Bearer '+key}).then(r=>{if(signal.aborted||id!==wordLookup.id)return;const result=normalizeUapi(r);apply(result,'uapi');$('wordUapiStatus').textContent=result.en?.length?'Enhanced definitions active':'UAPI returned no English meanings for this word.'}).catch(e=>{if(!signal.aborted&&id===wordLookup.id)$('wordUapiStatus').textContent='UAPI unavailable: '+(e.message||'request failed')+'. Showing public dictionary definitions.'}):Promise.resolve();
  await Promise.allSettled([zh,en,enhanced]);
  if(signal.aborted||id!==wordLookup.id)return;
  if(!(wordLookup.data?.en||[]).length){
   // Datamuse remains a fallback, not a replacement for an English dictionary.
   try{const dm=await fetchJSON('https://api.datamuse.com/words?sp='+encodeURIComponent(candidate)+'&md=dr&ipa=1&max=3',signal);apply(normalizeDatamuse(dm,candidate),'datamuse')}catch{}
  }
  if(signal.aborted||id!==wordLookup.id)return;
  if(!hasWordResult()&&index+1<candidates.length)return tryCandidate(index+1);
  wordLookup.loading=false;
  folioCacheWord(cacheName,wordLookup.word,wordLookup.data);render();
 };
 void tryCandidate(0);
}
function folioSetEnhancedSettings(open){const panel=$('wordEnhancedPanel');panel.hidden=!open;$('wordEnhancedToggle').setAttribute('aria-expanded',String(open));if(open){$('wordUapiKey').value=uapiKey();$('wordUapiStatus').textContent=uapiKey()?'Personal key configured for this tab.':'Optional: basic dictionary lookup works without a key.'}else{$('wordUapiKey').value='';panel.scrollTop=0;}}
function showEnhancedSettings(){folioSetEnhancedSettings($('wordEnhancedPanel').hidden)}
function folioJumpToChineseDefinition(){
 const card=$('folioWordCard'),section=$('wordChineseSection');if(!section.textContent.trim())return;
 const scroller=card.dataset.compact==='true'?card:$('wordDetail');
 scroller.scrollTop+=section.getBoundingClientRect().top-scroller.getBoundingClientRect().top-scroller.clientTop;
 section.focus({preventScroll:true});
}
$('wordChineseJump').addEventListener('click',folioJumpToChineseDefinition);
$('wordEnhancedToggle').addEventListener('click',showEnhancedSettings);
$('wordUapiSave').addEventListener('click',()=>{
 const key=$('wordUapiKey').value.trim();if(!key){$('wordUapiStatus').textContent='Enter your own key, or use the public dictionaries without one.';return}
 volatileUapiKey=key;try{sessionStorage.setItem(UAPI_SESSION_NAME,key)}catch{}
 wordLookup.cache.clear();$('wordUapiStatus').textContent='Key activated for this tab. Click another word to use enhanced lookup.';
});
$('wordUapiClear').addEventListener('click',()=>{volatileUapiKey='';try{sessionStorage.removeItem(UAPI_SESSION_NAME)}catch{}$('wordUapiKey').value='';wordLookup.cache.clear();$('wordUapiStatus').textContent='Key cleared. Public dictionary lookup remains enabled.'});
function speakDictionaryFallback(word,accent){
 const synth=window.speechSynthesis;if(!synth){$('wordAudioInfo').textContent='Pronunciation not available';return}
 const voices=synth.getVoices(),loc=accent==='uk'?'en-GB':'en-US';
 const voice=voices.find(v=>v.lang?.toLowerCase()===loc.toLowerCase())||voices.find(v=>v.lang?.toLowerCase().startsWith('en'));
 const u=new SpeechSynthesisUtterance(word);u.lang=loc;u.rate=.88;if(voice)u.voice=voice;
 if(folioVirtualTrial?.speechActive)stopSpeech();synth.cancel();synth.speak(u);$('wordAudioInfo').textContent=(accent==='uk'?'UK':'US')+' · browser speech (not recorded audio)';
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
 const options=accent==='us'?[{src:d.usAudio,source:d.audioSource||d.enSource||'Online dictionary'}]:[{src:d.ukAudio,source:d.audioSource||d.enSource||'Online dictionary'}];
 stopDictionaryAudio();const token=wordLookup.audioToken;
 const next=async n=>{
  if(token!==wordLookup.audioToken)return;
  if(n>=options.length){speakDictionaryFallback(word,accent);return}
  const url=options[n]?.src;
  if(!url||!/^https:\/\/(uapis\.cn|[\w.-]+\.uapis\.cn|api\.dictionaryapi\.dev|ssl\.gstatic\.com|[\w.-]*\.wikimedia\.org)\//.test(url)){next(n+1);return}
  let playbackURL=url,objectURL='';
  try{
   // UAPI's browser CORS policy requires Authorization even for recorded MP3s.
   // An <audio src> element cannot send custom headers, so fetch a blob first.
   if(new URL(url).hostname==='uapis.cn'||new URL(url).hostname.endsWith('.uapis.cn')){
    const key=uapiKey();if(!key)throw Error('No API key');
    const timeout=AbortSignal.timeout?.(7500);
    const r=await fetch(url,{headers:{Authorization:'Bearer '+key},credentials:'omit',signal:timeout});
    if(!r.ok)throw Error('Audio HTTP '+r.status);
    const blob=await r.blob();if(!blob.size||blob.type&&!(blob.type.startsWith('audio/')||blob.type==='application/octet-stream'))throw Error('Not audio');
    objectURL=URL.createObjectURL(blob);playbackURL=objectURL;
   }
   if(token!==wordLookup.audioToken){if(objectURL)URL.revokeObjectURL(objectURL);return}
   const a=new Audio(playbackURL);wordLookup.audio=a;wordLookup.audioBlobUrl=objectURL;
   a.onended=()=>{if(wordLookup.audio===a&&wordLookup.audioBlobUrl){URL.revokeObjectURL(wordLookup.audioBlobUrl);wordLookup.audioBlobUrl=''}};
   a.onerror=()=>{if(wordLookup.audio===a){if(wordLookup.audioBlobUrl){URL.revokeObjectURL(wordLookup.audioBlobUrl);wordLookup.audioBlobUrl=''};next(n+1)}};
   $('wordAudioInfo').textContent=(accent==='uk'?'UK':'US')+' · '+options[n].source;
   await a.play();
  }catch{
   if(objectURL&&objectURL!==wordLookup.audioBlobUrl)URL.revokeObjectURL(objectURL);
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


