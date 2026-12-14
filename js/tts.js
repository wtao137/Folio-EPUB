'use strict';
function voicesAvailable(){if(!state.synth)return;let voices=state.synth.getVoices()||[];const key=v=>`${v.voiceURI}|${v.lang}`;const unique=new Map();for(const v of voices)unique.set(key(v),v);state.voices=[...unique.values()].sort((a,b)=>{const priority=v=>(/natural|online/i.test(v.name)?-2:0)+(/Microsoft/i.test(v.name)?-1:0);return priority(a)-priority(b)||a.lang.localeCompare(b.lang)||a.name.localeCompare(b.name)});
 const formatVoiceLabel=v=>{
  let name=String(v.name||'Voice').replace(/^Microsoft\s+/i,'').replace(/\s+Online\s*\(Natural\)/i,' · Natural').replace(/\s*-\s*(English|Chinese).*$/i,'').trim();
  return `${name} (${v.lang})`;
 };
 function populate(id,language,placeholder){const el=$(id),prev=state.settings[id]||'';el.innerHTML='';el.add(new Option(placeholder,''));for(const v of state.voices){const isMatch=language==='zh'?/^(zh|cmn|yue)/i.test(v.lang):/^en/i.test(v.lang);if(!isMatch)continue;el.add(new Option(formatVoiceLabel(v),key(v)))}el.value=prev;if(el.value!==prev&&prev){el.add(new Option('Saved voice (not currently available)',prev));el.value=prev}}
 populate('zhVoice','zh','Automatic · Chinese');populate('enVoice','en','Automatic · English');const quick=$('quickVoice'),q=state.settings.quickVoice;quick.options.length=0; // Preserve selectedcontent; replacing it can leave the closed picker blank in Chromium.
 if(CSS.supports('appearance','base-select')&&!quick.querySelector('selectedcontent')){const b=document.createElement('button');b.append(document.createElement('selectedcontent'));quick.prepend(b);}quick.add(new Option('Auto voices','auto'));for(const v of state.voices.filter(x=>/^(zh|en|cmn|yue)/i.test(x.lang))){quick.add(new Option(formatVoiceLabel(v),key(v)))}quick.value=q;if(quick.value!==q){quick.add(new Option('Saved voice (not currently available)',q));quick.value=q}quick.title=quick.selectedOptions[0]?.textContent||'Reading voice'}
function chooseVoice(lang){
 // The old stable locale sort followed by four find() passes is equivalent
 // to selecting the lowest (category, locale preference, original order).
 const configured=state.settings.quickVoice!=='auto'?state.settings.quickVoice:(lang==='zh'?state.settings.zhVoice:state.settings.enVoice);
 const last=state.settings.lastVoiceByLang?.[lang];
 let remembered=null,best=null,bestRank=Infinity;
 const chinese=lang==='zh',matching=chinese?/^(zh|cmn|yue)/i:/^en/i,preferredLocale=chinese?/zh-CN/i:/en-US/i;
 for(const voice of state.voices){
  const key=`${voice.voiceURI}|${voice.lang}`;
  if(key===configured)return voice;
  if(!matching.test(voice.lang))continue;
  if(remembered===null&&key===last)remembered=voice;
  const category=/natural|online/i.test(voice.name)?0:/Microsoft/i.test(voice.name)?1:voice.default?2:3;
  const rank=category*2+(preferredLocale.test(voice.lang)?0:1);
  if(rank<bestRank){best=voice;bestRank=rank;}
 }
 return remembered||best;
}
function folioSpeechScriptCounts(text){
 let han=0,latin=0;
 // Unicode scripts include supplementary Han and accented Latin letters.
 // ASCII fast path avoids a property test for the common English case.
 for(const ch of text){
  const c=ch.codePointAt(0);
  if((c>=65&&c<=90)||(c>=97&&c<=122))latin++;
  else if(c>=0x3400&&c<=0x9fff)han++;
  else if(c>127){
   if(/\p{Script=Han}/u.test(ch))han++;
   else if(/\p{Script=Latin}/u.test(ch)&&/\p{L}/u.test(ch))latin++;
  }
 }
 return {han,latin};
}
// UTF-16 offsets are used by both speech synthesis and the DOM text map.
// A soft split must not separate an ordinary Latin word or a Chinese word.
const FOLIO_CJK_SPEECH_CHAR=/[\p{Script=Han}\u3000-\u303f\uff01-\uff60\u3040-\u30ff\uac00-\ud7af，。、；：！？“”‘’（）《》【】「」『』—…·]/u;
let folioSpeechZhWordSegmenter=null;
function folioSpeechSafeCut(text,start,end){
 if(end>=text.length||end<=start)return end;
 const word=/[\p{Script=Latin}\p{Nd}\p{M}'’ʼ-]/u;
 const left=text.slice(start,end),right=text.slice(end,end+2);
 const tail=left.match(/[\p{Script=Latin}\p{Nd}\p{M}'’ʼ-]+$/u);
 if(tail&&word.test(String.fromCodePoint(right.codePointAt(0)))){
  const candidate=end-tail[0].length;
  // Long unbroken strings still need to make progress; never emit an empty chunk.
  if(candidate>start&&candidate-start>=Math.min(32,Math.floor((end-start)/2)))end=candidate;
 }else if(/\p{Script=Han}/u.test(text[end-1]||'')&&/\p{Script=Han}/u.test(text[end]||'')&&typeof Intl?.Segmenter==='function'){
  // Avoid splitting a multi-character Chinese word (e.g. 影响, 疏远, 伤害) at a soft chunk limit.
  try{
   folioSpeechZhWordSegmenter??=new Intl.Segmenter('zh',{granularity:'word'});
   const winStart=Math.max(start,end-24),winEnd=Math.min(text.length,end+12);
   const seg=folioSpeechZhWordSegmenter.segment(text.slice(winStart,winEnd)).containing(end-winStart);
   if(seg&&seg.index<end-winStart){
    const candidate=winStart+seg.index;
    if(candidate>start&&candidate-start>=Math.min(24,Math.floor((end-start)/2)))end=candidate;
   }
  }catch{}
 }
 // Extend rather than split a surrogate pair or a combining sequence.
 if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1])&&/[\uDC00-\uDFFF]/.test(text[end]))end++;
 while(end<text.length){
  const ch=String.fromCodePoint(text.codePointAt(end));
  if(!/\p{M}/u.test(ch))break;
  end+=ch.length;
 }
 return end;
}
function languageFor(text){const {han,latin}=folioSpeechScriptCounts(text);return han>=2&&han*1.6>latin*.65?'zh':'en'}
// Each utterance uses the exact DOM text map used for highlighting. Respect
// authored language changes when they form a meaningful phrase, rather than
// asking a Chinese voice to read an entire English quotation (or vice versa).
// Offsets are UTF-16 code units, as required by SpeechSynthesisEvent.charIndex.
function folioSpeechChunks(text,limit=230,languageRuns=[]){
 const chunks=[];
 // A hard language boundary is still only a preference: a spoken glyph
 // must not be split even when authored inline lang changes inside it.
 // Use a lazy segmentation view, not an array of all grapheme offsets.
 let glyphs=null;
 if(/[^\x20-\x7e\u3400-\u9fff]/u.test(text)&&typeof Intl.Segmenter==='function'){
  try{glyphs=new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(text)}catch{}
 }
 // Only cut at genuine language transitions (never between adjacent text nodes
 // of the same language created by Knuth-Plass lines or inline formatting).
 let cuts=null;
 if(text.length>30&&languageRuns.length>1){
  const merged=[];
  for(const r of languageRuns){
   const prev=merged[merged.length-1];
   if(prev&&prev.lang===r.lang&&r.start-prev.end<=2)prev.end=Math.max(prev.end,r.end);
   else merged.push({start:r.start,end:r.end,lang:r.lang});
  }
  if(merged.length>1){
   for(const r of merged){
    if(r.end-r.start<12)continue;
    if(r.start>=18&&r.start<text.length-12)(cuts??=new Set()).add(r.start);
    if(r.end>=18&&r.end<text.length-12)(cuts??=new Set()).add(r.end);
   }
  }
 }
 const boundaries=cuts?[...cuts].sort((a,b)=>a-b):[];
 let start=0,boundaryIndex=0;
 while(start<text.length){
  while(start<text.length&&/\s/u.test(text[start])){
   if(!glyphs){start++;continue;}
   const g=glyphs.containing(start);
   if(!g||!/^\s+$/u.test(g.segment))break;
   start=g.index+g.segment.length;
  }
  if(start>=text.length)break;
  let end=Math.min(text.length,start+limit);
  // Preserve hard language changes; chunks still stay under the normal limit.
  while(boundaryIndex<boundaries.length&&boundaries[boundaryIndex]<=start+12)boundaryIndex++;
  const boundary=boundaries[boundaryIndex]<=end?boundaries[boundaryIndex]:undefined;
  if(boundary)end=boundary;
  else if(end<text.length){
   let punctuation=0,blank=0;
   for(let i=start+55;i<end;i++){
    if(/[!?。！？；;]/u.test(text[i])||(text[i]==='.'&&!(/[\p{L}\p{N}]/u.test(text[i-1]||'')&&/[\p{L}\p{N}]/u.test(text[i+1]||''))))punctuation=i+1;
    if(/[\s，,、:：]/u.test(text[i]))blank=i+1;
   }
   if(punctuation>start+55)end=punctuation;
   else if(blank>start+85)end=blank;
  }
  // Explicit authored language changes retain priority over word boundaries.
  if(!boundary)end=folioSpeechSafeCut(text,start,end);
  else if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1])&&/[\uDC00-\uDFFF]/.test(text[end]))end++;
  if(glyphs&&end<text.length){
   const g=glyphs.containing(end);
   if(g&&g.index<end)end=g.index+g.segment.length;
  }
  // Trim only wholly blank glyphs. A space plus a combining mark is not
  // disposable whitespace, and CRLF must be removed as one cluster.
  while(end>start&&/\s/u.test(text[end-1])){
   if(!glyphs){end--;continue;}
   const g=glyphs.containing(end-1);
   if(!g||g.index<start||!/^\s+$/u.test(g.segment))break;
   end=g.index;
  }
  if(end>start){chunks.push({text:text.slice(start,end),start,end});start=end;}
  else if(glyphs){const g=glyphs.containing(start);start=g?g.index+g.segment.length:start+1;}
  else start++;
 }
 return chunks;
}
function folioSpeechChunkLanguage(map,chunk){
 let zh=0,en=0;
 // speechTextMap emits ordered, disjoint runs. Skip earlier runs by
 // binary search; only examine the ones intersecting this utterance.
 const runs=map.languageRuns;
 let lo=0,hi=runs.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(runs[mid].end<=chunk.start)lo=mid+1;else hi=mid;}
 for(let i=lo;i<runs.length&&runs[i].start<chunk.end;i++){
  const r=runs[i],overlap=Math.max(0,Math.min(chunk.end,r.end)-Math.max(chunk.start,r.start));
  if(r.lang==='zh')zh+=overlap;else if(r.lang==='en')en+=overlap;
 }
 const explicit=Math.max(zh,en);
 // XHTML usually has a book-wide xml:lang, but a fully English paragraph in
 // a Chinese book must still use an English voice. Strong script evidence
 // outranks that inherited default; explicit inline language wins otherwise.
 const {han,latin}=folioSpeechScriptCounts(chunk.text);
 const inferred=han>=2&&han*1.6>latin*.65?'zh':'en';
 if(latin>=18&&latin>han*4)return 'en';
 if(han>=8&&han>latin*.7)return 'zh';
 return explicit>=12&&explicit>=chunk.text.length*.55?(zh>=en?'zh':'en'):inferred;
}
function getSpeechBlocks(){const doc=$('readerFrame').contentDocument;if(!doc?.body)return [];const selectors='h1,h2,h3,h4,h5,h6,p,li,blockquote,dt,dd,figcaption,td,th';let els=[...doc.body.querySelectorAll(selectors)].filter(el=>(!el.firstElementChild||!el.querySelector(selectors))&&!el.closest('[hidden],[aria-hidden="true"],[data-folio-popup-note]'));if(!els.length)els=[...doc.body.querySelectorAll('div,section')].filter(el=>(!el.firstElementChild||!el.querySelector('div,section,p,li,h1,h2,h3'))&&el.textContent.trim().length>3);if(!els.length)els=[doc.body];// Cheap prefilter: the authoritative DOM text map below excludes hidden, ruby
 // pronunciation and non-spoken content, without cloning every EPUB block.
 return els.filter(el=>el.textContent.trim().length>=2)}
// Build speech text without rewriting an EPUB's DOM. <br> is a genuine
// reading boundary (not a zero-width join), while publisher-hidden fragments,
// ruby pronunciation and MathML annotations must never be read twice.
// Keep a one-to-one UTF-16 offset map for browser SpeechSynthesis boundaries.
// Run-length source mapping: consecutive UTF-16 units in the same Text
// node are represented by one record. Whitespace normalization creates a
// new run only where the original offsets are discontinuous.
function folioSpeechPositionBuilder(){
 const runs=[];let length=0;
 return {append(node,offset,count=1){
  if(count<=0)return;
  const last=runs.at(-1);
  if(last&&last.node===node&&last.offset+last.end-last.start===offset)last.end+=count;
  else runs.push({node,offset,start:length,end:length+count});
  length+=count;
 },pop(){if(!length)return;length--;const last=runs.at(-1);if(--last.end===last.start)runs.pop();},finish(){return {runs,length};}};
}
function folioSpeechPositionAt(map,index){
 if(!Number.isInteger(index)||index<0||index>=map.length)return null;
 let lo=0,hi=map.runs.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(map.runs[mid].end<=index)lo=mid+1;else hi=mid;}
 const r=map.runs[lo];return r?{node:r.node,offset:r.offset+index-r.start}:null;
}
// Shared only during a synchronous segment build; authored language changes
// are reflected on the next build. Unknown explicit languages still stop inheritance.
function folioSpeechInheritedLanguage(el,cache){
 if(!el)return '';
 if(cache.has(el))return cache.get(el);
 const pending=[];let raw='';
 for(let ancestor=el;ancestor;ancestor=ancestor.parentElement){
  if(cache.has(ancestor)){raw=cache.get(ancestor);break;}
  pending.push(ancestor);
  raw=ancestor.getAttribute('lang')||ancestor.getAttributeNS('http://www.w3.org/XML/1998/namespace','lang')||'';
  if(raw)break;
 }
 for(const node of pending)cache.set(node,raw);
 return raw;
}
function speechTextMap(el,languageCache=new WeakMap()){
 const doc=el.ownerDocument,win=doc.defaultView,positions=folioSpeechPositionBuilder(),languageRuns=[];
 const reject='script,style,noscript,rt,rp,annotation,annotation-xml,[hidden],[aria-hidden="true"],[data-folio-popup-note]';
 const walker=doc.createTreeWalker(el,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT,{
  acceptNode(node){
   if(node.nodeType===Node.ELEMENT_NODE){
    if(node!==el&&(node.matches(reject)||node.getAttribute('aria-hidden')==='true'))return NodeFilter.FILTER_REJECT;
    if(node!==el){const st=win.getComputedStyle(node);
     if(st.display==='none'||st.visibility==='hidden'||st.contentVisibility==='hidden')return NodeFilter.FILTER_REJECT;
    }
    return NodeFilter.FILTER_ACCEPT;
   }
   return NodeFilter.FILTER_ACCEPT;
  }
 });
 let normalized='',pendingSpace=null,lastReal=null;
 const queueSpace=(node,offset,forced=false)=>{
  if(!normalized)return;
  if(!pendingSpace)pendingSpace={node:node||lastReal?.node,offset:offset??lastReal?.offset??0,forced};
  else if(forced)pendingSpace.forced=true;
 };
 const flushSpace=nextChar=>{
  if(!pendingSpace)return;
  const p=pendingSpace;pendingSpace=null;
  const prevChar=normalized?normalized[normalized.length-1]:'';
  // Collapse source line wraps and stray spaces between adjacent CJK characters
  // so Chinese TTS never inserts artificial pauses (e.g. 疏远和\n伤害 -> 疏远和伤害).
  if(!p.forced&&FOLIO_CJK_SPEECH_CHAR.test(prevChar)&&FOLIO_CJK_SPEECH_CHAR.test(nextChar||''))return;
  normalized+=' ';positions.append(p.node,p.offset);
 };
 for(let node;node=walker.nextNode();){
  if(node.nodeType===Node.ELEMENT_NODE){
   if(node.localName?.toLowerCase()==='br')queueSpace(null,null,true);
   continue;
  }
  const text=node.nodeValue||'';
  const rawLang=folioSpeechInheritedLanguage(node.parentElement,languageCache);
  const lang=/^(?:zh|cmn|yue)(?:-|$)/i.test(rawLang)?'zh':/^en(?:-|$)/i.test(rawLang)?'en':'';
  const begin=normalized.length;
  const append=(from,to)=>{
   if(to<=from)return;
   flushSpace(text[from]);
   normalized+=text.slice(from,to);positions.append(node,from,to-from);
   lastReal={node,offset:to-1};
  };
  // Fast path only when no boundary/non-ASCII/repeated whitespace and no CJK-space-CJK pair.
  if(!/(?:^\s|\s$|[^\S ]| {2,})/u.test(text)&&!(text.includes(' ')&&FOLIO_CJK_SPEECH_CHAR.test(text))){
   append(0,text.length);
  }else{
   let cursor=0;
   for(const match of text.matchAll(/\s+/gu)){
    const at=match.index,end=at+match[0].length;
    if(match[0]===' '&&at>cursor&&end<text.length&&!(FOLIO_CJK_SPEECH_CHAR.test(text[at-1])&&FOLIO_CJK_SPEECH_CHAR.test(text[end])))continue;
    append(cursor,at);queueSpace(node,at,false);cursor=end;
   }
   append(cursor,text.length);
  }
  if(lang&&normalized.length>begin){
   const prevRun=languageRuns[languageRuns.length-1];
   if(prevRun&&prevRun.lang===lang&&begin-prevRun.end<=2)prevRun.end=normalized.length;
   else languageRuns.push({start:begin,end:normalized.length,lang});
  }
 }
 return {normalized,...positions.finish(),languageRuns};
}
function chunkStartRange(doc,map,start,end,scratch=null){
 if(!map.length)return null;
 let begin=Math.min(start,map.length-1),lastIndex=Math.max(start,Math.min(end-1,map.length-1));
 if(!Number.isInteger(begin)||!Number.isInteger(lastIndex)||begin<0||lastIndex>=map.length)return null;
 const segments=folioSpeechGraphemeSegments(map);
 if(segments){
  const a=segments.containing(begin),b=segments.containing(lastIndex);
  if(a&&b){begin=a.index;lastIndex=b.index+b.segment.length-1;}
 }
 const first=folioSpeechPositionAt(map,begin),last=folioSpeechPositionAt(map,lastIndex);
 if(!first||!last)return null;
 let range=scratch;
 try{range??=doc.createRange();range.setStart(first.node,first.offset);range.setEnd(last.node,last.offset+1);return range}
 catch{if(!scratch)try{range?.detach?.()}catch{}return null}
}
// Cache the segmentation view, not a per-character array or live DOM Ranges.
// A normalized speech map is an immutable text snapshot. Ordinary ASCII and
// BMP Han prose needs no grapheme segmentation; other scripts may combine.
const folioSpeechGraphemeCache=new WeakMap();
let folioSpeechGraphemeSegmenter=null;
function folioSpeechGraphemeSegments(map){
 if(folioSpeechGraphemeCache.has(map))return folioSpeechGraphemeCache.get(map);
 const text=map.normalized;let segments=null;
 if(typeof text==='string'&&text.length===map.length&&/[^\x20-\x7e\u3400-\u9fff]/u.test(text)&&typeof Intl.Segmenter==='function'){
  try{segments=(folioSpeechGraphemeSegmenter??=new Intl.Segmenter(undefined,{granularity:'grapheme'})).segment(text)}catch{}
 }
 folioSpeechGraphemeCache.set(map,segments);return segments;
}
// Keep a parsed chapter's narration text map until the underlying text changes.
// All character ranges are still tied to this iframe document. The WeakMap
// releases them on chapter navigation; no EPUB content enters persistent storage.
// Store only source coordinates in the standard queue. DOM Ranges are live
// browser objects; allocate them when geometry or highlighting needs them,
// not for every future utterance. Language is likewise derived on demand.
class FolioSpeechSegment{
 constructor(el,map,chunk){this.el=el;this.map=map;this.text=chunk.text;this.start=chunk.start;this.end=chunk.end;}
 get lang(){return this.cachedLang??(this.cachedLang=folioSpeechChunkLanguage(this.map,this));}
 get range(){return chunkStartRange(this.el.ownerDocument,this.map,this.start,this.end);}
}
const folioSpeechSegmentCache=new WeakMap();
const FOLIO_SPEECH_CACHE_MAX_CHARS=350000;
const FOLIO_SPEECH_CACHE_MAX_RUNS=60000;
const FOLIO_SPEECH_CACHE_MAX_SEGMENTS=16000;
function folioReleaseSpeechSegments(doc,entry=folioSpeechSegmentCache.get(doc)){
 if(!entry)return;
 entry.observer.disconnect();
 if(folioSpeechSegmentCache.get(doc)===entry)folioSpeechSegmentCache.delete(doc);
}
function folioSpeechMapChanged(doc,records){
 return records.some(m=>!(m.type==='attributes'&&m.target===doc.body&&m.attributeName==='style'));
}
function currentSpeechSegments(){
 // Standard narration must never build its text map from a temporary prefix.
 // Virtual narration has its own source-block pipeline and does not call this.
 if(!folioVirtualTrial&&folioChapterMountJob?.doc===$('readerFrame').contentDocument)folioDrainIncrementalPageJob();
 const doc=$('readerFrame').contentDocument;
 if(!doc?.body)return [];
 const prior=folioSpeechSegmentCache.get(doc);
 // MutationObserver callbacks are asynchronous. A caller in the same task
 // as a DOM rewrite must not reuse ranges into the now detached old nodes.
 if(prior&&folioSpeechMapChanged(doc,prior.observer.takeRecords()))prior.dirty=true;
 if(prior&&!prior.dirty&&prior.body===doc.body)return prior.segments;
 if(prior)folioReleaseSpeechSegments(doc,prior);
 const blocks=getSpeechBlocks(),segments=[],languageCache=new WeakMap();
 let chars=0,runs=0;
 for(const el of blocks){
  const map=speechTextMap(el,languageCache);
  if(!map.normalized.trim())continue;
  // Spoken text and highlighted DOM positions are now derived from one source.
  // Per-utterance detection also handles Chinese/English mixed-language books.
  const chunks=folioSpeechChunks(map.normalized,230,map.languageRuns);
  if(chunks.length)runs+=map.runs.length+map.languageRuns.length;
  for(const chunk of chunks){
   segments.push(new FolioSpeechSegment(el,map,chunk));chars+=chunk.text.length;
  }
 }
 // Cache only moderately sized chapters to avoid retaining hundreds of
 // thousands of DOM offset records after playback stops. Text/visibility
 // changes invalidate the cache; font or viewport reflows do not, since
 // all ranges still point into the same unchanged document.
 if(chars<=FOLIO_SPEECH_CACHE_MAX_CHARS&&runs<=FOLIO_SPEECH_CACHE_MAX_RUNS&&segments.length<=FOLIO_SPEECH_CACHE_MAX_SEGMENTS){
  const entry={body:doc.body,segments,dirty:false,observer:new MutationObserver(records=>{
   // GPU page turns change body.style.transform. That affects geometry but
   // not the speech text map; don't rebuild it on every page advance.
   if(folioSpeechMapChanged(doc,records)){entry.dirty=true;folioReleaseSpeechSegments(doc,entry);}
  })};
  // Root lang/class and stylesheet mutations can change narration too.
  entry.observer.observe(doc.documentElement,{subtree:true,childList:true,characterData:true,
   attributes:true,attributeFilter:['hidden','aria-hidden','style','class','lang','xml:lang','data-folio-popup-note']});
  folioSpeechSegmentCache.set(doc,entry);
 }else folioSpeechSegmentCache.delete(doc);
 return segments;
}
// A spoken character must have a finite painted box. Ignore broken or
// empty fragments rather than treating an unknown position as page zero.
function folioSpeechPaintedRect(rect){
 return !!rect&&Number.isFinite(rect.left)&&Number.isFinite(rect.top)&&
  Number.isFinite(rect.width)&&Number.isFinite(rect.height)&&rect.width>0&&rect.height>0;
}
function folioSpeechStartRect(item,doc,scratch=null){
 if(!item?.el?.isConnected||item.el.ownerDocument!==doc)return null;
 let point=null;
 try{
  if(item instanceof FolioSpeechSegment){
   const rect=folioCharRect(doc,item.map,item.start,scratch);
   if(rect)return rect;
  }else{
   const source=item.range;
   if(source){point=source.cloneRange();point.setEnd(point.startContainer,Math.min(point.startContainer.length||0,point.startOffset+1));
    for(const rect of point.getClientRects())if(folioSpeechPaintedRect(rect))return rect;
   }
  }
 }catch{}finally{try{point?.detach?.()}catch{}}
 try{for(const rect of item.el.getClientRects())if(folioSpeechPaintedRect(rect))return rect}catch{}
 return null;
}
function speechSegmentPage(item,geometry=null){
 const doc=geometry?.doc||$('readerFrame').contentDocument,body=doc?.body,p=geometry?.paging||state.paging;
 if(!body||doc!==$('readerFrame').contentDocument)return null;
 try{
  const origin=geometry?.origin??body.getBoundingClientRect().left;
  if(!Number.isFinite(origin))return null;
  const rect=folioSpeechStartRect(item,doc,geometry?.scratch);
  return folioPageFromRect(rect,p,origin,0);
 }catch{return null}
}
// Resolve against the committed pagination geometry, never a provisional map.
function folioSpeechFollowReady(doc){
 if(!doc||doc!==$('readerFrame').contentDocument)return false;
 if(folioPageIndexPending(doc))folioDrainIncrementalPageJob();
 return doc===$('readerFrame').contentDocument&&!folioPageIndexPending(doc)&&!!doc.body;
}
function folioSpeechFollowRect(doc,rect){
 const p=state.paging;
 if(!rect||doc!==$('readerFrame').contentDocument||folioPageIndexPending(doc)||!(p.step>0)||p.pages<=1)return;
 let target;
 try{target=folioPageFromRect(rect,p,doc.body.getBoundingClientRect().left,0)}catch{return}
 if(Number.isFinite(target)&&target!==p.page)goToPage(target,true);
}
function goToSpeechSegment(item,offset=0){
 if(item?.trial){folioTrialSpeechPaint(item,offset,false,0);return;}
 const doc=item?.el?.ownerDocument;
 if(!item||!folioSpeechFollowReady(doc)||!item.el.isConnected)return;
 const p=state.paging;if(!(p.step>0)||p.pages<=1)return;
 const at=Math.max(0,Math.min(item.text.length-1,Math.trunc(Number(offset)||0)));
 if(at>0){
  // An interrupted utterance resumes inside a chunk, possibly on a later spread.
  const rect=folioCharRect(doc,item.map,item.start+at);
  if(rect)folioSpeechFollowRect(doc,rect);
  return;
 }
 const target=speechSegmentPage(item);
 if(Number.isFinite(target)&&target!==p.page)goToPage(target,true);
}
// A reader may turn pages to inspect a footnote, diagram or previous paragraph
// without the next speech-boundary event dragging them back to the narration.
// Following resumes only by clicking Follow (or by beginning a new narration).
function folioSuspendNarrationFollow(){
 if(state.tts.mode==='stopped'||!state.settings.autoScroll||state.tts.followSuspended)return;
 state.tts.followSuspended=true;
 updateTTSUI();
}
function folioResumeNarrationFollow(){
 if(state.tts.mode==='stopped')return;
 state.tts.followSuspended=false;
 const item=state.tts.segments[state.tts.index];
 if(item?.trial){const pos=state.tts.lastSpeechPosition;folioTrialSpeechPaint(item,pos?.item===item?pos.index-item.start:0,false,0);updateTTSUI();return;}
 if(state.settings.autoScroll&&item){
  const position=state.tts.lastSpeechPosition;
  goToSpeechSegment(item,position?.item===item?position.index-item.start:state.tts.resumeOffset||0);
 }
 updateTTSUI();
}

// Search a long chapter by rendered spread before measuring text positions.
// The old linear approach performed a DOM geometry read for every spoken
// passage; a novel-length chapter could stall when Play was pressed. Probe a
// handful of positions and fall back to linear scanning if the publisher has
// deliberately reordered its content (floats, positioned blocks, etc.).
// Read the pitch from the same verified geometry that drives page turns.
// A rounded clientWidth can put a glyph at the start of column two into
// column one. Do not borrow the native page map for a virtual frame, a
// provisional layout, or a font transition that retired its anchor geometry.
function folioSpeechColumnPitch(doc,p){
 if(!doc||!Number.isInteger(p?.columns)||p.columns<1||p.columns>3||
    !Number.isFinite(p.step)||!Number.isFinite(p.gap)||p.gap<0||
    doc.fonts?.status==='loading'||folioIsFixedPage(doc))return null;
 const record=folioVerifiedPageRecord(doc);
 if(!record||record.paging!==p||record.anchorGeometryUncertain)return null;
 const pitch=p.step/p.columns;
 return Number.isFinite(pitch)&&pitch>p.gap?pitch:null;
}
function chooseVisibleSpeechIndex(segments){
 const p=state.paging,doc=$('readerFrame').contentDocument,body=doc?.body;
 if(!body||!segments.length)return 0;
 let left,top,origin,scratch=null;
 try{const cs=doc.defaultView.getComputedStyle(body);left=parseFloat(cs.left)||0;top=parseFloat(cs.top)||0;origin=body.getBoundingClientRect().left}catch{return 0}
 if(!Number.isFinite(origin))return 0;
 const verifiedPitch=folioSpeechColumnPitch(doc,p);
 // Preserve the live-width fallback for fixed or unverified documents.
 const pitch=verifiedPitch??(body.clientWidth+p.gap)/p.columns;
 // The measured body is translated by its physical spread, not its logical
 // page number (empty spreads may have been removed). Recover the visible
 // first-column origin from that same rectangle used for page mapping.
 if(verifiedPitch!==null){
  const physical=folioPhysicalPage(p),visibleOrigin=origin+physical*p.step;
  if(Number.isSafeInteger(physical)&&physical>=0&&Number.isFinite(visibleOrigin))left=visibleOrigin;
 }
 // Reuse a single scratch Range during synchronous selection. No geometry
 // from a previous page or layout revision survives this call.
 try{scratch=doc.createRange()}catch{}
 const geometry={doc,paging:p,origin,scratch};
 try{
 // Sampling, binary search and the final scan may visit the same index.
 // Geometry is immutable during this synchronous selection; keep this memo
 // local to the call so repagination can never reuse stale coordinates.
 const pages=segments.length>120?new Map():null;
 const pageAt=i=>{
  if(!pages)return speechSegmentPage(segments[i],geometry);
  if(pages.has(i))return pages.get(i);
  const page=speechSegmentPage(segments[i],geometry);pages.set(i,page);return page;
 };
 const scoreAt=i=>{
  const item=segments[i];
  const r=folioSpeechStartRect(item,doc,scratch);
  if(!r||!Number.isFinite(pitch)||pitch<=0)return Infinity;
  const column=Math.max(0,Math.min(p.columns-1,Math.floor((r.left-left)/pitch)));
  return column*100000+Math.max(0,r.top-top);
 };
 let start=0,end=segments.length,firstFuture=-1;
 const complex=folioIsFixedPage(doc)||!!body.querySelector('table,figure,svg,math,[style*="position"],[style*="float"],[style*="direction"]');
 if(segments.length>120&&!complex){
  const sampleCount=16;
  let ordered=true,last=-1;
  for(let j=0;j<=sampleCount;j++){
   const pos=Math.min(segments.length-1,Math.floor(j*(segments.length-1)/sampleCount));
   const page=pageAt(pos);
   if(page===null||page<last){ordered=false;break}
   last=page;
  }
  if(ordered){
   let lo=0,hi=segments.length;
   while(lo<hi){const mid=(lo+hi)>>>1,page=pageAt(mid);if(page===null){ordered=false;break}if(page<p.page)lo=mid+1;else hi=mid}
   if(ordered){
    start=Math.max(0,lo-2);
    // A spread normally has far fewer than 100 spoken passages; scan more
    // only if necessary and retain the full-scan fallback below.
    end=Math.min(segments.length,Math.max(start+96,lo+96));
   }
  }
 }
 let best=-1,bestScore=Infinity,lastKnown=-1;
 for(let i=start;i<end;i++){
  const page=pageAt(i);
  if(page===null)continue;
  lastKnown=i;
  if(page>p.page){if(firstFuture<0)firstFuture=i;if(start>0&&i>start+4)break;continue}
  if(page!==p.page)continue;
  const score=scoreAt(i);
  if(score<bestScore){best=i;bestScore=score}
 }
 if(best>=0)return best;
 // Search beyond a bounded window when a spread contains unusually many
 // tiny notes/paragraphs, or if no speech block exists in this spread.
 if(start>0||end<segments.length){
  for(let i=0;i<segments.length;i++){
   const page=pageAt(i);
   if(page===null)continue;
   lastKnown=i;
   if(page>p.page&&firstFuture<0)firstFuture=i;
   if(page!==p.page)continue;
   const score=scoreAt(i);
   if(score<bestScore){best=i;bestScore=score}
  }
 }
 return best>=0?best:firstFuture>=0?firstFuture:lastKnown>=0?lastKnown:0;
 }finally{try{scratch?.detach?.()}catch{}}
}
function selectSpeechOrigin(el){
 if(state.tts.selectedEl)state.tts.selectedEl.classList.remove('folio-speech-origin');
 state.tts.selectedEl=null;
}
// Each spoken line stays geometrically unchanged until a real repagination.
// Cache the current line's DOM Range so per-word boundary events don't repeat
// dozens of expensive getClientRects calls for the same line.
const folioSpeechLineMemo=new WeakMap();
let folioSpeechLayoutEpoch=0;
// Read-aloud focus uses DOM Ranges and the CSS Custom Highlight API. It never
// wraps book text or changes pagination. Text boundaries are authoritative only
// when supplied by the browser's SpeechSynthesisUtterance boundary events.
const folioSpeechSegmenters=new Map();
function folioSpeechWords(item){
 if(item.words)return item.words;
 let words=[];
 if(typeof Intl.Segmenter==='function'){
  const locale=item.lang==='zh'?'zh':'en';
  let seg=folioSpeechSegmenters.get(locale);
  if(!seg){seg=new Intl.Segmenter(locale,{granularity:'word'});folioSpeechSegmenters.set(locale,seg)}
  for(const x of seg.segment(item.text))if(x.isWordLike)words.push({start:x.index,end:x.index+x.segment.length});
 }
 if(!words.length){const re=item.lang==='zh'?/[\p{Script=Han}]|[A-Za-z]+(?:['’][A-Za-z]+)?|\d+/gu:/[A-Za-z]+(?:['’][A-Za-z]+)?|\d+|[\p{Script=Han}]/gu;for(const m of item.text.matchAll(re))words.push({start:m.index,end:m.index+m[0].length})}
 item.words=words;return words;
}
function folioWordAt(item,offset){
 const words=folioSpeechWords(item);if(!words.length)return null;
 const at=Math.max(0,Math.min(item.text.length-1,Number(offset)||0));
 // The offsets are sorted. A logarithmic lookup avoids rescanning a long
 // passage for every speech boundary, especially with Chinese word focus.
 let lo=0,hi=words.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(words[mid].end<=at)lo=mid+1;else hi=mid}
 return words[lo]||words.at(-1);
}
function folioClearSpeechPaint(){
 const doc=$('readerFrame').contentDocument;
 if(folioVirtualTrial)folioTrialClearSpeechPaint(folioVirtualTrial);
 try{
  doc?.defaultView?.CSS?.highlights?.delete('folio-spoken-line');
  doc?.defaultView?.CSS?.highlights?.delete('folio-spoken-word');
 }catch{}
 state.tts.focusRange=null;
 state.tts.focusLine=null;
}
function folioCharRect(doc,map,index,scratch=null){
 let range=scratch;
 try{
  if(!folioSpeechPositionAt(map,index))return null;
  range??=doc.createRange();if(!chunkStartRange(doc,map,index,index+1,range))return null;
  for(const rect of range.getClientRects())if(folioSpeechPaintedRect(rect)&&rect.width>=0.1)return rect;
  return null;
 }catch{return null}finally{if(!scratch)try{range?.detach?.()}catch{}}
}
// Find a spoken line without checking every character. Plain paragraphs with
// one text node dominate ordinary prose; for those, the vertical coordinates
// of consecutive characters are ordered, so exponential probes followed by
// binary refinement find each boundary in O(log line length) layout reads.
// Retain the old sequential walk for inline markup, ruby, bidi and nonhorizontal
// writing where position ordering is not guaranteed by the EPUB.
function folioSpeechLineBounds(item,absoluteIndex,anchor){
 let scratch=null;
 try{
 const map=item.map,doc=item.el.ownerDocument,n=map.length;
 if(!Number.isInteger(absoluteIndex)||absoluteIndex<0||absoluteIndex>=n||!anchor||
    ![anchor.top,anchor.left,anchor.height].every(Number.isFinite)||anchor.height<=0)return null;
 const p=state.paging,gap=p.gap||0,verifiedPitch=folioSpeechColumnPitch(doc,p);
 // Keep line highlighting on the same column geometry as start selection.
 // Only the fallback needs a body geometry read (including virtual frames).
 const columnWidth=verifiedPitch!==null?verifiedPitch-gap:
  p.columns>0?((doc.body?.getBoundingClientRect().width||0)-(p.columns-1)*gap)/p.columns:innerWidth;
 if(!Number.isFinite(columnWidth)||columnWidth<=2)return null;
 const sameLine=r=>r&&Math.abs(r.top-anchor.top)<Math.max(3,anchor.height*.40)&&Math.abs(r.left-anchor.left)<columnWidth-2;
 // All probes are synchronous and only their rect snapshots escape. Never
 // reuse a Range stored in a Highlight or in the line memo.
 const isSame=i=>sameLine(folioCharRect(doc,map,i,scratch??=doc.createRange()));
 let begin=absoluteIndex,end=Math.min(n,absoluteIndex+1);
 const textNode=folioSpeechPositionAt(map,absoluteIndex)?.node;
 const direct=item.el.childNodes.length===1&&item.el.firstChild===textNode;
 // Folio may wrap a Latin paragraph in one typography span when that chapter
 // also contains Chinese text. The span does not change reading order.
 const latinSpan=textNode?.parentElement?.classList?.contains('folio-latin')&&
  textNode.parentElement.parentElement===item.el?textNode.parentElement:null;
 const wrapped=!!latinSpan&&Array.from(item.el.childNodes).every(node=>
  node===latinSpan||(node.nodeType===Node.TEXT_NODE&&!node.nodeValue.trim()));
 const plain=(direct||wrapped)&&textNode?.nodeType===Node.TEXT_NODE&&
  folioSpeechPositionAt(map,0)?.node===textNode&&folioSpeechPositionAt(map,n-1)?.node===textNode;
 const css=plain?doc.defaultView.getComputedStyle(item.el):null;
 // Complex markup, CJK, RTL and vertical text use the conservative walker.
 const fast=plain&&n>48&&css.direction==='ltr'&&css.writingMode==='horizontal-tb'&&
  !/[\u3400-\u9fff]/.test(textNode.nodeValue.slice(0,160));
 if(fast){
  // On each side, 'good' is on the current line. Probe outward until the
  // first position on a different line, then bisect that bracket.
  let good=absoluteIndex,step=1,bad=-1;
  while(good-step>=0){
   const trial=good-step;
   if(!isSame(trial)){bad=trial;break}
   good=trial;step=Math.min(n,step*2);
  }
  while(good-bad>1){const mid=(good+bad)>>>1;if(isSame(mid))good=mid;else bad=mid}
  begin=good;
  good=absoluteIndex;step=1;bad=n;
  while(good+step<n){
   const trial=good+step;
   if(!isSame(trial)){bad=trial;break}
   good=trial;step=Math.min(n,step*2);
  }
  while(bad-good>1){const mid=(good+bad)>>>1;if(isSame(mid))good=mid;else bad=mid}
  end=bad;
  // Zero-width line-end spaces and some ligatures can violate the ordering
  // assumption. If a sampled boundary is inconsistent, recover via the
  // conservative character-by-character walk instead of losing text.
  if((begin>0&&isSame(begin-1))||(end<n&&isSame(end))||
     (begin<absoluteIndex&&!isSame(begin))||(end>absoluteIndex+1&&!isSame(end-1))){
   begin=absoluteIndex;end=Math.min(n,absoluteIndex+1);
   for(let i=absoluteIndex-1;i>=0;i--){if(!isSame(i))break;begin=i}
   for(let i=end;i<n;i++){if(!isSame(i))break;end=i+1}
  }
 }else{
  for(let i=absoluteIndex-1;i>=0;i--){if(!isSame(i))break;begin=i}
  for(let i=end;i<n;i++){if(!isSame(i))break;end=i+1}
 }
 return {begin,end};
 }catch{return null}finally{try{scratch?.detach?.()}catch{}}
}
function folioMemoizedSpeechLine(item,absoluteIndex){
 const previous=folioSpeechLineMemo.get(item);
 if(previous?.epoch===folioSpeechLayoutEpoch&&previous.revision===folioLayoutVersion(item.el.ownerDocument)&&
    previous.paging===state.paging&&absoluteIndex>=previous.begin&&absoluteIndex<previous.end&&
    previous.range?.startContainer?.isConnected&&previous.range?.endContainer?.isConnected)
  return previous.range;
 return null;
}
function folioLineRange(item,absoluteIndex,anchor){
 const previous=folioMemoizedSpeechLine(item,absoluteIndex);
 if(previous)return previous;
 if(!anchor)return null;
 const bounds=folioSpeechLineBounds(item,absoluteIndex,anchor);
 if(!bounds)return null;
 const {begin,end}=bounds;
 const range=chunkStartRange(item.el.ownerDocument,item.map,begin,end);
 if(range)folioSpeechLineMemo.set(item,{epoch:folioSpeechLayoutEpoch,revision:folioLayoutVersion(item.el.ownerDocument),paging:state.paging,begin,end,range});
 return range;
}
function folioSpeechPaint(item,offset=0,wordBoundary=false,boundaryLength=0){
 if(item?.trial){folioTrialSpeechPaint(item,offset,wordBoundary,boundaryLength);return;}
 const setting=state.settings.speechFocus;
 const doc=item?.el?.ownerDocument,win=doc?.defaultView;
 if(!item?.map?.length||doc!==$('readerFrame').contentDocument||!item.el.isConnected){folioClearSpeechPaint();return;}
 const wantsFollow=state.settings.autoScroll&&!state.tts.followSuspended;
 // Draining can change pagination and replace text nodes. Resolve geometry
 // and validate the source only after the drain, not before it.
 const followReady=wantsFollow&&folioSpeechFollowReady(doc);
 if(doc!==$('readerFrame').contentDocument||!item.el.isConnected){folioClearSpeechPaint();return;}
 // Validate source endpoints without materializing a full utterance Range.
 const first=folioSpeechPositionAt(item.map,item.start),last=folioSpeechPositionAt(item.map,item.end-1);
 if(!first?.node?.isConnected||!last?.node?.isConnected||first.offset>=first.node.length||last.offset>=last.node.length){folioClearSpeechPaint();return;}
 const safeOffset=Math.max(0,Math.min(item.text.length-1,Math.trunc(Number(offset)||0)));
 const canPaint=setting!=='off'&&!!win?.CSS?.highlights&&!!win?.Highlight;
 const actualBoundary=wordBoundary&&Number.isFinite(boundaryLength)&&boundaryLength>0&&
  boundaryLength<=item.text.length-safeOffset;
 // With visual focus disabled, SpeechSynthesisEvent already gives us the
 // UTF-16 offset; don't segment words needlessly on every boundary callback.
 // Line-only focus needs the spoken character, not a word-token scan.
 const needsWord=canPaint&&(setting==='word'||setting==='word-line')&&!actualBoundary;
 const word=needsWord?folioWordAt(item,safeOffset):null;
 const absIndex=item.start+(actualBoundary?safeOffset:(word?.start??safeOffset));
 const absEnd=Math.min(item.map.length,item.start+
  (actualBoundary?safeOffset+boundaryLength:(word?.end??safeOffset+1)));
 state.tts.lastSpeechPosition={item,index:item.start+safeOffset};
 // When both visual highlighting and following are disabled, no character
 // geometry read is required for this speech boundary.
 if(!canPaint&&!followReady){folioClearSpeechPaint();return;}
 const wantsLine=canPaint&&(setting==='line'||setting==='word-line');
 const wantsWord=canPaint&&wordBoundary&&(setting==='word'||setting==='word-line');
 const canTurn=followReady&&state.paging.step>0&&state.paging.pages>1;
 // A CSS word Highlight is defined by a DOM Range, not a measured rectangle.
 // Line focus needs geometry only when the spoken line is not already known.
 // Following, independently, needs the actual spoken character (not its word).
 const memoLine=wantsLine?folioMemoizedSpeechLine(item,absIndex):null;
 const followIndex=item.start+safeOffset;
 const needsLineRect=wantsLine&&!memoLine;
 const anchor=needsLineRect||(canTurn&&absIndex===followIndex)?folioCharRect(doc,item.map,absIndex):null;
 if(canPaint){
  const highlights=win.CSS.highlights;
  const lineRange=wantsLine?(memoLine||folioLineRange(item,absIndex,anchor)):null;
  if(lineRange){
   // A memoized line does not change between words. Do not remove and
   // recreate its Highlight, unless another operation cleared/replaced it.
   const existing=highlights.get('folio-spoken-line');
   if(state.tts.focusLine!==lineRange||existing?.size!==1||!existing.has(lineRange))
    highlights.set('folio-spoken-line',new win.Highlight(lineRange));
   state.tts.focusLine=lineRange;
  }else{highlights.delete('folio-spoken-line');state.tts.focusLine=null;}
  const wordRange=wantsWord?chunkStartRange(doc,item.map,absIndex,absEnd):null;
  if(wordRange){highlights.set('folio-spoken-word',new win.Highlight(wordRange));state.tts.focusRange=wordRange;}
  else{highlights.delete('folio-spoken-word');state.tts.focusRange=null;}
 }else folioClearSpeechPaint();
 if(canTurn&&state.settings.autoScroll&&!state.tts.followSuspended){
  // Follow the actual speech boundary rather than a word-highlight range,
  // which may start on a different spread (e.g. at a hyphenated word).
  const followAnchor=absIndex===followIndex?anchor:folioCharRect(doc,item.map,followIndex);
  folioSpeechFollowRect(doc,followAnchor);
 }
}
function setReadMode(enabled){
 const doc=$('readerFrame').contentDocument;
 doc?.documentElement?.classList.toggle('folio-read-mode',!!enabled);
}

function clickedSpeechBlock(target){
 if(!target?.closest||target.closest('a:not([data-folio-word-ref]),button,input,textarea,select,label,code,pre,svg,math'))return null;
 const el=target.closest('p,h1,h2,h3,h4,h5,h6,li,blockquote,dt,dd,figcaption');
 if(!el||!el.closest('body')||el.closest('[hidden],[aria-hidden="true"]'))return null;
 // A visible, eligible leaf is guaranteed to be in getSpeechBlocks().
 // The fallback preserves unusual documents with only container narration.
 const selectors='h1,h2,h3,h4,h5,h6,p,li,blockquote,dt,dd,figcaption,td,th';
 if((!el.firstElementChild||!el.querySelector(selectors))&&!el.closest('[data-folio-popup-note]')&&el.textContent.trim().length>=2)return el;
 const blocks=getSpeechBlocks();
 return blocks.find(block=>block===el||block.contains(el))||null;
}
function updateTTSUI(subtext){
 const mode=state.tts.mode,playing=mode==='playing';
 const button=$('ttsPlay'),label=playing?'Pause narration':mode==='paused'?'Resume narration':'Play narration';
 button.setAttribute('aria-label',label);button.setAttribute('title',label);
 button.setAttribute('aria-pressed',String(playing));
 button.disabled=!!(folioVirtualTrial?.boundary&&mode==='stopped');
 $('ttsStop').disabled=mode==='stopped';
 const canSkip=mode!=='stopped'&&!state.tts.chapterTransitioning;
 $('ttsPrev').disabled=!canSkip||state.tts.index<=0;
 $('ttsNext').disabled=!canSkip||state.tts.index>=state.tts.segments.length-1&&!folioVirtualTrial?.speechNextBlockAvailable;
 if(folioVirtualTrial){$('ttsPrev').disabled=!canSkip||state.tts.index<=0&&!folioVirtualTrial.speechPrevBlockAvailable;$('folioVirtualSpeech').classList.toggle('on',mode!=='stopped');}
 $('ttsPlayIcon').setAttribute('href',playing?'#i-pause':'#i-play');
 $('ttsStatus').textContent=mode==='paused'?'Paused':playing?(state.tts.chapterTransitioning?'Preparing narration…':'Reading aloud'):'Read aloud';
 $('ttsSubstatus').textContent=state.tts.followSuspended?(mode==='paused'?'Browsing · paused':'Browse freely'):(subtext||(state.tts.chapterTransitioning&&mode!=='stopped'?'Preparing chapter text':playing?'Speaking':mode==='paused'?'Paused':'Current page'));
 $('ttsFollow').hidden=mode==='stopped'||!state.tts.followSuspended||!state.settings.autoScroll;
 $('topTTS').classList.toggle('on',!$('ttsDock').hidden);$('ttsDock').classList.toggle('is-speaking',playing);
}
function clearHighlight(){folioClearSpeechPaint();if(state.tts.selectedEl)selectSpeechOrigin(null);if(state.tts.activeEl){state.tts.activeEl.classList.remove('folio-speaking');state.tts.activeEl=null}}
// Browsers can occasionally cancel an utterance without Folio having asked
// them to. Recover only once per segment; stale callbacks cannot restart speech
// or advance a different utterance. This is separate from normal stop/cancel.
let folioSpeechRecoveryTimer=null;
// A missing onend/onerror can leave the dock playing indefinitely. Only
// explicit, sustained engine-idle reports are evidence of a lost utterance.
// Never infer a stall from absent word-boundary events or a long sentence.
let folioSpeechWatchdog=null;
function folioClearSpeechWatchdog(){
 const watch=folioSpeechWatchdog;
 if(!watch)return;
 folioSpeechWatchdog=null;clearInterval(watch.timer);
}
function folioSpeechWatchdogActivity(utterance){
 if(folioSpeechWatchdog?.utterance===utterance)folioSpeechWatchdog.idle=0;
}
function folioArmSpeechWatchdog(token,utterance){
 if(token!==state.tts.token||state.tts.mode!=='playing'||state.tts.utterance!==utterance)return;
 folioClearSpeechWatchdog();
 const watch={utterance,idle:0,last:performance.now(),timer:null};
 folioSpeechWatchdog=watch;
 watch.timer=setInterval(()=>{
  if(folioSpeechWatchdog!==watch)return;
  if(token!==state.tts.token||state.tts.mode!=='playing'||state.tts.utterance!==utterance||state.tts.chapterTransitioning){folioClearSpeechWatchdog();return;}
  const now=performance.now(),gap=now-watch.last;watch.last=now;
  // Suspended/backgrounded tabs may run callbacks late or in bursts.
  // Require a new sequence of foreground observations after such a gap.
  if(document.visibilityState!=='visible'||gap<1500||gap>4500){watch.idle=0;return;}
  const synth=state.synth;
  if(!synth||synth.speaking!==false||synth.pending!==false||synth.paused!==false){watch.idle=0;return;}
  if(++watch.idle<3)return;
  folioClearSpeechWatchdog();
  utterance.onerror?.({error:'silent-idle'});
 },2000);
}
function folioClearSpeechRecovery(){
 if(folioSpeechRecoveryTimer!==null){clearTimeout(folioSpeechRecoveryTimer);folioSpeechRecoveryTimer=null}
}
function stopSpeech(){
 if(folioVirtualTrial)folioTrialSpeechReset(folioVirtualTrial);
 folioClearSpeechRecovery();folioClearSpeechWatchdog();selectSpeechOrigin(null);
 state.tts.token++;state.tts.mode='stopped';state.tts.utterance=null;
 state.tts.segments=[];state.tts.index=0;state.tts.needsRestart=false;
 state.tts.recoveryIndex=-1;state.tts.recoveryCount=0;state.tts.resumeOffset=0;
 state.tts.chapterTransitioning=false;state.tts.followSuspended=false;state.tts.lastSpeechPosition=null;
 clearHighlight();if(state.synth){try{state.synth.cancel()}catch{}}
 updateTTSUI();
 folioWakeProgressiveWrapAfterSpeech();
}
function folioRestartSpeechUtterance(token,utterance){
 if(token!==state.tts.token||state.tts.utterance!==utterance||state.tts.mode==='stopped')return;
 // A late onend/onerror from the canceled utterance must not advance or
 // clear the replacement. Clear identity before calling the browser.
 folioClearSpeechWatchdog();state.tts.utterance=null;state.tts.needsRestart=state.tts.mode==='paused';
 try{state.synth?.cancel()}catch{}
 if(state.tts.mode==='playing')speakNext(token);
}
function pauseSpeech(){
 if(state.tts.mode!=='playing')return;
 state.tts.needsRestart=!!state.tts.needsRestart||folioSpeechRecoveryTimer!==null;
 folioClearSpeechRecovery();folioClearSpeechWatchdog();state.tts.mode='paused';
 try{if(state.tts.utterance||!folioVirtualTrial?.speechActive)state.synth?.pause()}catch{if(state.tts.utterance)folioRestartSpeechUtterance(state.tts.token,state.tts.utterance)}
 updateTTSUI();
}
function resumeSpeech(){
 if(state.tts.mode!=='paused')return;
 state.tts.mode='playing';updateTTSUI();
 if(state.tts.chapterTransitioning)return;
 if(state.tts.needsRestart||!state.tts.utterance){
  state.tts.needsRestart=false;folioClearSpeechRecovery();
  try{if(state.synth?.paused)state.synth.resume()}catch{}
  speakNext(state.tts.token);return;
 }
 try{state.synth?.resume()}catch{if(state.tts.utterance)folioRestartSpeechUtterance(state.tts.token,state.tts.utterance);return}
 // A few engines report neither speaking nor pending for an utterance that
 // finished while paused. Defer this check one frame to avoid double-speaking.
 const token=state.tts.token,utterance=state.tts.utterance;
 folioArmSpeechWatchdog(token,utterance);
 requestAnimationFrame(()=>{
  if(token!==state.tts.token||state.tts.mode!=='playing'||state.tts.utterance!==utterance)return;
  if(!state.synth?.speaking&&!state.synth?.pending)folioRestartSpeechUtterance(token,utterance);
 });
}
// SpeechSynthesis exposes a network error but does not reconnect on behalf of
// the reader. A short bounded retry is safe for the same passage; permanent
// failures (voice unavailable, denied, unsupported language) need user action.
function folioSpeechRetryDelay(error){
 if(error==='network')return 900;
 if(error==='interrupted'||error==='canceled'||error==='silent-idle')return 120;
 return 0;
}
// Speech boundary events retain their original UTF-16 position for ordering
// and length attribution. Only a new utterance must start on a whole glyph.
function folioSpeechRestartOffset(text,requested){
 let offset=Math.max(0,Math.min(text.length-1,Number.isFinite(requested)?Math.trunc(requested):0));
 if(!offset)return 0;
 if(/[^\x20-\x7e\u3400-\u9fff]/u.test(text)&&typeof Intl.Segmenter==='function'){
  try{const glyph=new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(text).containing(offset);
   if(glyph)return glyph.index;
  }catch{}
 }
 // Even without a segmenter, never restart inside a surrogate pair.
 if(/[\uDC00-\uDFFF]/.test(text[offset])&&/[\uD800-\uDBFF]/.test(text[offset-1]))offset--;
 return offset;
}
function speakNext(token){
 if(token!==state.tts.token||state.tts.mode!=='playing'||state.tts.chapterTransitioning)return;
 folioClearSpeechRecovery();folioClearSpeechWatchdog();
 clearHighlight();
 const trial=folioVirtualTrial;
 if(trial?.speechActive){trial.speechTarget=null;folioTrialSpeechFill(trial);folioTrialSpeechPrune(trial);}
 if(state.tts.recoveryIndex!==state.tts.index){state.tts.recoveryIndex=state.tts.index;state.tts.recoveryCount=0}
 const item=state.tts.segments[state.tts.index];
 if(!item){
  if(trial?.speechActive){
   if(state.settings.autoAdvance&&state.book&&state.chapter<state.spine.length-1){void folioTrialBoundary(trial,1,true);return;}
   stopSpeech();updateTTSUI('Finished reading this chapter');return;
  }
  if(state.settings.autoAdvance&&state.book&&state.chapter<state.spine.length-1){
   state.tts.chapterTransitioning=true;
   updateTTSUI('Preparing next chapter…');
   const next=state.chapter+1;
   (async()=>{
    try{
     await renderChapter(next,0,{keepSpeech:true,narrationToken:token});
     if(token!==state.tts.token||state.tts.mode==='stopped')return;
     if(state.chapter!==next){stopSpeech();notify('Could not continue narration into the next chapter');return}
     state.tts.segments=currentSpeechSegments();state.tts.index=0;
     state.tts.resumeOffset=0;state.tts.chapterTransitioning=false;
     if(state.tts.mode==='playing')speakNext(token);
     else{state.tts.needsRestart=true;updateTTSUI()}
    }catch(e){
     if(token===state.tts.token){console.error(e);stopSpeech();notify('Could not continue into the next chapter')}
    }
   })();
   return;
  }
  stopSpeech();notify('Finished reading this section');return;
 }
 if(!state.synth){stopSpeech();notify('Text-to-speech is not available in this browser');return}
 const lang=item.lang,voice=chooseVoice(lang);
 const offset=folioSpeechRestartOffset(item.text,state.tts.resumeOffset);
 if(item.trial&&!folioTrialSpeechGate(item,offset,token))return;
 // A restart creates a new event coordinate system. Do not retain an
 // interior offset from the old utterance if the new one fails immediately.
 state.tts.resumeOffset=offset;
 let lastBoundary=offset;
 const utterance=new SpeechSynthesisUtterance(item.text.slice(offset));if(voice){state.settings.lastVoiceByLang??={};const voiceKey=voice.voiceURI+'|'+voice.lang;if((lang==='zh'?/^(zh|cmn|yue)/i:/^en/i).test(voice.lang)&&state.settings.lastVoiceByLang[lang]!==voiceKey){state.settings.lastVoiceByLang[lang]=voiceKey;safeSave(STORAGE.settings,state.settings)}}utterance.rate=state.settings.rate;utterance.lang=voice?.lang||(lang==='zh'?'zh-CN':'en-US');if(voice)utterance.voice=voice;
 state.tts.utterance=utterance;state.tts.activeEl=item.el;state.tts.boundarySeen=false;
 if(!item.trial&&state.settings.autoScroll&&!state.tts.followSuspended)goToSpeechSegment(item,offset);
 utterance.onstart=()=>{if(token===state.tts.token&&state.tts.mode==='playing'&&state.tts.utterance===utterance){folioSpeechWatchdogActivity(utterance);if(!state.tts.boundarySeen)folioSpeechPaint(item,offset,false)}};
 utterance.onboundary=event=>{
  if(token!==state.tts.token||state.tts.mode!=='playing'||state.tts.utterance!==utterance)return;
  if(event.name&&event.name!=='word'&&event.name!=='sentence')return;
  folioSpeechWatchdogActivity(utterance);state.tts.boundarySeen=true;
  const relativeIndex=Number.isFinite(event.charIndex)?Math.trunc(event.charIndex):null;
  let absoluteOffset=relativeIndex===null?lastBoundary:Math.max(offset,Math.min(item.text.length-1,offset+relativeIndex));
  // Avoid resuming halfway through a supplementary Unicode character.
  if(absoluteOffset>offset&&/[\uDC00-\uDFFF]/.test(item.text[absoluteOffset])&&/[\uD800-\uDBFF]/.test(item.text[absoluteOffset-1]))absoluteOffset--;
  // Stale events carry a length for the old location; clamping their
  // offset forward would attach that length to an unrelated word.
  if(absoluteOffset<lastBoundary)return;
  // Some engines report sentence boundaries only, or omit the boundary name.
  // Retain a monotonic restart offset, independently of highlight settings.
  if(relativeIndex!==null){
   lastBoundary=Math.max(lastBoundary,absoluteOffset);state.tts.resumeOffset=lastBoundary;
  }
  folioSpeechPaint(item,absoluteOffset,event.name!=='sentence',event.charLength??0);
 };
 updateTTSUI((voice?.name||utterance.lang)+(item.trial?' · Text block '+(item.block+1)+' / '+item.trial.blocks.length:' · '+(state.tts.index+1)+' / '+state.tts.segments.length));
 utterance.onend=()=>{
  if(token!==state.tts.token||state.tts.utterance!==utterance||state.tts.mode==='stopped')return;
  folioClearSpeechWatchdog();state.tts.utterance=null;state.tts.index++;state.tts.resumeOffset=0;
  // A voice finishing just as Pause is pressed must not start another chunk.
  if(state.tts.mode==='playing')speakNext(token);
 };
 utterance.onerror=e=>{
  if(token!==state.tts.token||state.tts.utterance!==utterance||state.tts.mode==='stopped')return;
  folioClearSpeechWatchdog();state.tts.utterance=null;const error=e.error||'unknown';
  // The next utterance speaks the remainder. Highlights still refer to
  // absolute offsets in the original DOM-backed text map.
  state.tts.resumeOffset=Math.max(state.tts.resumeOffset||0,lastBoundary);
  const retryDelay=folioSpeechRetryDelay(error);
  if(state.tts.mode==='paused'&&retryDelay){
   // Resume is an explicit user action; never start audio while paused.
   state.tts.needsRestart=true;return;
  }
  if(retryDelay&&state.tts.recoveryCount<1){
   state.tts.recoveryCount++;
   const index=state.tts.index;
   folioClearSpeechRecovery();
   updateTTSUI(error==='network'?'Voice connection interrupted · retrying…':'Restoring narration…');
   const timer=setTimeout(()=>{
    // Even a callback already queued before clearTimeout must not clear a
    // newer recovery or restart a different narration task.
    if(folioSpeechRecoveryTimer!==timer)return;
    folioSpeechRecoveryTimer=null;
    if(token===state.tts.token&&state.tts.mode==='playing'&&!state.tts.chapterTransitioning&&
       state.tts.index===index&&state.tts.segments[index]===item&&state.tts.utterance===null)
     speakNext(token);
   },retryDelay);
   folioSpeechRecoveryTimer=timer;
   return;
  }
  console.warn('Speech error:',error);stopSpeech();
  notify(error==='silent-idle'?'The voice stopped responding. Press Play to try again.':`Narration stopped (${error}). Press Play to try again.`);
 };
 try{if(state.synth.paused)state.synth.resume();state.synth.speak(utterance);folioArmSpeechWatchdog(token,utterance)}catch(e){console.error(e);stopSpeech();notify('Unable to start the selected voice')}
}
// Skip narration without rebuilding the chapter, text maps or pagination.
// Cancel callbacks from the previous utterance before touching the index;
// otherwise an asynchronous onend can advance two passages at once.
function folioSkipSpeechPassage(direction){
 if(state.tts.mode==='stopped'||state.tts.chapterTransitioning||!state.tts.segments.length)return;
 if(folioVirtualTrial?.speechActive)folioTrialSpeechExtend(folioVirtualTrial,direction);
 const at=clamp(state.tts.index+Math.sign(direction),0,state.tts.segments.length-1);
 if(at===state.tts.index)return;
 const playing=state.tts.mode==='playing';
 state.tts.token++;state.tts.utterance=null;state.tts.index=at;
 state.tts.resumeOffset=0;state.tts.needsRestart=!playing;
 state.tts.recoveryIndex=-1;state.tts.recoveryCount=0;
 if(folioVirtualTrial?.speechActive){folioTrialSpeechCancelPending(folioVirtualTrial);folioTrialSpeechPrune(folioVirtualTrial);}
 folioClearSpeechRecovery();folioClearSpeechWatchdog();clearHighlight();
 try{state.synth?.cancel()}catch{}
 // Explicitly skipping to another spoken passage is a request to follow it.
 state.tts.followSuspended=false;
 if(state.settings.autoScroll)goToSpeechSegment(state.tts.segments[state.tts.index]);
 if(playing)speakNext(state.tts.token);
 else updateTTSUI(folioVirtualTrial?.speechActive?`Text block ${state.tts.segments[state.tts.index].block+1} / ${folioVirtualTrial.blocks.length} · paused`:`Passage ${state.tts.index+1} / ${state.tts.segments.length} · paused`);
}
function folioSpeechPointFromSelection(doc){
 const sel=doc?.getSelection?.();
 if(!sel||sel.isCollapsed||!sel.rangeCount||!sel.toString().trim())return null;
 const range=sel.getRangeAt(0),container=range.startContainer;
 const el=clickedSpeechBlock(container.nodeType===3?container.parentElement:container);
 if(!el)return null;
 return {el,node:container.nodeType===3?container:null,offset:container.nodeType===3?range.startOffset:0};
}
function folioSpeechSegmentIndexForPoint(segments,origin,point){
 if(!origin)return -1;
 const firstIdx=segments.findIndex(item=>item.el===origin);
 if(firstIdx<0||!point?.node)return firstIdx;
 const map=segments[firstIdx].map;
 let charPos=-1;
 for(const r of map.runs||[]){
  if(r.node===point.node){
   const len=r.end-r.start;
   if(point.offset>=r.offset&&point.offset<=r.offset+len){charPos=r.start+(point.offset-r.offset);break;}
   if(charPos<0)charPos=r.start;
  }
 }
 if(charPos<0)return firstIdx;
 for(let i=firstIdx;i<segments.length&&segments[i].el===origin;i++){
  if(charPos>=segments[i].start&&charPos<=segments[i].end)return i;
 }
 return firstIdx;
}
function startSpeech(origin=null,point=null){
 if(folioChapterRequestPending()){notify('Wait for the current chapter to finish loading');return;}
 if(folioVirtualTrial){folioTrialStartSpeech(folioVirtualTrial);return;}
 if(!state.book){notify('Open a book first');return}
 if(!state.synth){notify('Your browser does not expose text-to-speech');return}
 const doc=$('readerFrame').contentDocument;
 if(!origin){
  const selPoint=folioSpeechPointFromSelection(doc);
  if(selPoint){origin=selPoint.el;point=selPoint;}
 }
 if(typeof folioHideSelectionBar==='function')folioHideSelectionBar();
 try{doc?.getSelection?.()?.removeAllRanges?.();}catch{}
 stopSpeech();
 const wasHidden=$('ttsDock').hidden,chapterToken=state.renderToken,token=state.tts.token;
 const fraction=pageFraction();
 const prevHeight=$('readingShell')?.clientHeight||0;
 state.tts.mode='playing';state.tts.chapterTransitioning=true;
 showDock(true);updateTTSUI('Preparing narration…');
 const heightChanged=($('readingShell')?.clientHeight||0)!==prevHeight;
 // Only re-paginate if showing the bar actually changed the reading viewport height.
 // Guard both identities; Stop, a second Play, or navigation may intervene.
 const prepare=()=>{
  if(token!==state.tts.token)return;
  if(chapterToken!==state.renderToken||doc!==$('readerFrame').contentDocument){stopSpeech();return;}
  try{
   if(heightChanged)paginateChapter(fraction,chapterToken);
   folioDrainIncrementalPageJob();
   state.tts.segments=currentSpeechSegments();
   if(!state.tts.segments.length){
    stopSpeech();if(wasHidden){folioSetTTSPrefsOpen(false);$('ttsDock').hidden=true;setReadMode(false);if(heightChanged)schedulePagination(fraction,chapterToken);}
    notify('No readable text found in this chapter');return;
   }
   const clickedIndex=origin?folioSpeechSegmentIndexForPoint(state.tts.segments,origin,point):-1;
   const startIndex=clickedIndex>=0?clickedIndex:chooseVisibleSpeechIndex(state.tts.segments);
   state.tts.index=startIndex;state.tts.chapterTransitioning=false;
   if(clickedIndex>=0)selectSpeechOrigin(origin);
   if(heightChanged)goToSpeechSegment(state.tts.segments[startIndex]);
   if(state.tts.mode==='playing')speakNext(token);
   else{state.tts.needsRestart=true;updateTTSUI();}
  }catch(e){if(token===state.tts.token){stopSpeech();console.error(e);notify('Could not prepare narration');}}
 };
 if(heightChanged)requestAnimationFrame(prepare);else prepare();
}

function folioSetTTSPrefsOpen(open){
 const dock=$('ttsDock'),btn=$('ttsPrefsToggle');
 const next=Boolean(open&&dock&&!dock.hidden);
 dock?.classList.toggle('tts-prefs-open',next);
 btn?.setAttribute('aria-expanded',String(next));
 btn?.classList.toggle('on',next);
}
function toggleSpeech(){if(state.tts.mode==='playing')pauseSpeech();else if(state.tts.mode==='paused')resumeSpeech();else startSpeech()}
function showDock(deferLayout=false){flushFolioAnchor();const prevHeight=$('readingShell')?.clientHeight||0;folioSetTTSPrefsOpen(false);$('ttsDock').hidden=false;setReadMode(true);updateTTSUI();if(!deferLayout&&($('readingShell')?.clientHeight||0)!==prevHeight)schedulePagination(pageFraction(),state.renderToken,0)}
// Explicit Stop/Close cancels only a chapter request owned by this narration.
// Restage the visible location so media and font callbacks remain valid.
function folioCancelNarrationChapter(){
 const r=folioChapterRequest;
 if(!folioChapterRequestPending()||r.narrationToken!==state.tts.token||!state.tts.chapterTransitioning)return false;
 const here=folioCaptureHistoryPosition();
 stopSpeech();
 void renderChapter(state.chapter,here?.fraction??pageFraction(),{location:here?.location});
 return true;
}
function folioStopNarrationIntent(){if(!folioCancelNarrationChapter())stopSpeech()}
function closeDock(){if(folioVirtualTrial){stopSpeech();folioSetTTSPrefsOpen(false);folioTrialSpeechPanel(false);return;}flushFolioAnchor();const prevHeight=$('readingShell')?.clientHeight||0;folioSetTTSPrefsOpen(false);$('ttsDock').hidden=true;setReadMode(false);if(!folioCancelNarrationChapter()){stopSpeech();if(($('readingShell')?.clientHeight||0)!==prevHeight)schedulePagination(pageFraction(),state.renderToken)}}
const pendingBookRemovals=new Set();
async function removeBookById(id){if(folioHotZip?.id===id)folioForgetHotZip();
 const rec=getBookRecord(id);
 if(!rec||pendingBookRemovals.has(id))return;
 if(!confirm(`Remove “${rec.title}” from your library?\n\nThis deletes its EPUB file, reading progress, and bookmarks from this browser. Other books and reading preferences are not affected.`))return;
 pendingBookRemovals.add(id);
 try{
  // Delete from persistent storage first so a failed operation leaves the book intact.
  if(state.db)await database('readwrite',store=>store.delete(id));
  folioForgetHotReader(id);
  if(folioIsFavorite(id))state.settings.libraryFavorites=folioFavoriteIds().filter(item=>item!==id);
  state.settings.libraryCollections=folioCollections().map(c=>({...c,books:c.books.filter(item=>item!==id)}));
  safeSave(STORAGE.settings,state.settings);
  if(state.book?.id===id){state.loadToken++;toLibrary();folioForgetHotReader(id)}
  state.temporary.delete(id);folioForgetTrialPlans(id);const cacheCleared=await folioEraseTrialDisk(id);
  delete state.progress[id];delete state.bookmarks[id];
  safeSave(STORAGE.progress,state.progress);safeSave(STORAGE.bookmarks,state.bookmarks);
  const cover=state.coverUrls.get(id);if(cover){URL.revokeObjectURL(cover);state.coverUrls.delete(id)}
  await refreshLibrary();
  notify(cacheCleared?`Removed “${rec.title}” and its saved reading data`:`Removed “${rec.title}”; layout cache cleanup failed. Clear browser site data to remove any remaining cache.`);
 }catch(error){console.error('Book removal failed',error);notify('Could not remove the book. Please try again.')}
 finally{pendingBookRemovals.delete(id)}
}
async function removeCurrentBook(){if(state.book)await removeBookById(state.book.id)}

