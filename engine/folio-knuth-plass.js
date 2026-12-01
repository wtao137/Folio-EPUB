/* Folio paragraph typesetting — Knuth–Plass active-node / demerit optimization.
 * This module is intentionally self-contained; no CDN, build step or EPUB mutation.
 * Copyright (c) Folio contributors; MIT License.
 * It typesets eligible horizontal prose paragraphs and yields to the browser for
 * complex EPUB constructs. Original nodes are held in-memory and are restorable.
 */
(function(root, factory){
 'use strict';
 const api = factory();
 if(typeof module === 'object' && module.exports) module.exports = api;
 if(root) root.FolioKnuthPlass = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function(){
 'use strict';
 const OPEN = new Set(Array.from('（［｛【〔〖〈《「『“‘([{'));
 const CLOSE = new Set(Array.from('），。！？；：、］｝】〕〗〉》」』”’﹐﹑﹒,.!?;:%‰)]}'));
 const NONSTART = new Set(Array.from('）］｝】〕〗〉》」』、，。！？；：”’﹐﹑﹒)]}'));
 const JOINERS = /[\u00a0\u200b\u200d\u2060\ufeff]/u;
 const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
 const IDEOGRAPH = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u;
 // A Han ideographic variation sequence is one glyph, not a second
 // letter. Keep IDEOGRAPH narrow for the BMP-only DOM tracking fast path.
 const HAN_VARIANT=/^\p{Script=Han}[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]$/u;
 const isIdeographToken = t=>t?.kind==='cjk'&&(IDEOGRAPH.test(t.text)||HAN_VARIANT.test(t.text));
 // Optical margin alignment. These caps are deliberately conservative:
 // punctuation ink can extend a little beyond the justified text measure,
 // without moving glyphs inside the line, touching MathML, or changing text.
 // Fractions are of the actual Canvas-measured glyph advance, not of em.
 const OPTICAL_END=new Map([
  ['.',.42],[',',.38],[';',.24],[':',.22],['!',.18],['?',.20],
  ['’',.24],['”',.27],
  ['。',.42],['，',.40],['、',.36],['！',.26],['？',.26],
  ['；',.26],['：',.26],['」',.25],['』',.25],['》',.22],['）',.20],
  ['】',.18],['〉',.22],['〕',.18]
 ]);

 const CJK_PUNCT = /[，。！？；：、（）［］｛｝【】〔〕〖〗〈〉《》「」『』“”‘’﹐﹑﹒]/u;

 // v94.5: Optical *ink* alignment, separate from ordinary empty-bearing trim.
 // CLReq §6.1.3 treats hanging as optional, mainly for simplified Chinese
 // pause/stop marks. These limits are Folio's publication-style choice, NOT
 // standard-mandated fixed fractions. Canvas metrics always bound the effect.
 // Only a SINGLE mark at a non-final line end may use this extra projection.
 const HANG_END_INK = new Map([
  ['，',.13],['、',.08],['。',.13],['﹐',.11],['﹑',.11],['﹒',.11],
  ['：',.17],['；',.12],['？',.10],['！',.10],
  ['”',.07],['’',.07],['」',.055],['』',.055],
  ['）',.055],['》',.055],['〉',.055],['】',.045],['〕',.045],
  ['］',.045],['｝',.045],['〗',.045]
 ]);
 // Open punctuation belongs at line start, never at line end. Follow CLReq
 // §6.3.2.3's half-em leading space trim, plus a tiny measured ink overhang.
 // Actual visible projection is strictly capped (not a full-width hang).
 const HANG_START_INK = new Map([
  ['“',.075],['‘',.075],['「',.060],['『',.060],
  ['（',.060],['《',.065],['〈',.065],['【',.050],
  ['〔',.050],['［',.050],['｛',.050],['〖',.050]
 ]);

 // CLReq-inspired horizontal Chinese punctuation composition. A paired
 // punctuation reduction is deterministic and measured from actual Canvas
 // glyph ink boxes. No letter is scaled or transformed; the ink itself is
 // never allowed to overlap, and the DOM representation uses the same amount.
 const PUNCT_OPEN = new Set(Array.from('（［｛【〔〖〈《「『“‘'));
 const PUNCT_CLOSE = new Set(Array.from('）］｝】〕〗〉》」』”’'));
 const PUNCT_STOP = new Set(Array.from('，。！？；：、﹐﹑﹒'));
 const isZhPunctuation=ch=>PUNCT_OPEN.has(ch)||PUNCT_CLOSE.has(ch)||PUNCT_STOP.has(ch);
 // Ink clearance is categorical: an open bracket following a close bracket
 // needs slightly more breathing room than a comma followed by an opening
 // quotation mark. Caps remain measured from the actual font's side bearings.
 const PUNCT_INK_SAFETY=.085;
 function punctuationClearance(a,b){
  if(PUNCT_CLOSE.has(a)&&PUNCT_OPEN.has(b))return .115;
  if(PUNCT_OPEN.has(a)&&PUNCT_OPEN.has(b))return .10;
  if(PUNCT_CLOSE.has(a)&&PUNCT_CLOSE.has(b))return .10;
  if(PUNCT_STOP.has(a)&&PUNCT_OPEN.has(b))return .115;
  return PUNCT_INK_SAFETY;
 }
 // Keep measured empty-side-bearing clearance: v95.1 retains more visible
 // white space around paired punctuation instead of pushing both ink shapes
 // to within a single pixel. CLReq uses roughly 0.5em as a conventional
 // reduction for two adjacent fullwidth marks, not an obligation to squeeze.
 // Desired contraction is a soft line-breaking cost, NEVER a mandatory trim.
 // In a paragraph containing multiple punctuation categories, the average
 // of their measured elastic capacities guides the candidate line geometry.
 // This avoids both overcompressing repeated strong stops and leaving a
 // close/open quote pair visibly loose on a comfortably fitting line.
 function punctuationPreference(a,b){
  if(PUNCT_STOP.has(a)&&PUNCT_STOP.has(b))return .52;
  if(PUNCT_CLOSE.has(a)&&PUNCT_OPEN.has(b))return .88;
  if(PUNCT_OPEN.has(a)&&PUNCT_OPEN.has(b))return .79;
  if(PUNCT_CLOSE.has(a)&&PUNCT_CLOSE.has(b))return .74;
  if(PUNCT_CLOSE.has(a)&&PUNCT_STOP.has(b))return .70;
  if(PUNCT_STOP.has(a)&&PUNCT_OPEN.has(b))return .74;
  return .70;
 }
 // Outside brackets are not as tight as two punctuation marks. Trim only
 // clearly empty ink-side bearings *before opening* / *after closing* marks,
 // retaining a larger, 0.13em clearance next to full-sized Han glyphs.
 const BRACKET_TEXT_CAP=.115, BRACKET_TEXT_CLEARANCE=.13;
 // A STOP→OPEN pair must be compact even on a loose line. CLReq's normal
 // reduction is about half an ideograph; v93.8 sometimes used just .16em.
 // The fixed portion is bounded by the REAL pair's whitespace and never
 // touches non-punctuation text or spaces explicitly present in the EPUB.
 const STOP_OPEN_BASE=.50; // em; CLReq-inspired reduction of 2em punctuation toward 1.5em

 // Not every run of punctuation should be compressed equally: nested quotation
 // or bracket edges have large blank bearings, while two strong sentence marks
 // should retain enough air to express their emphasis. CLReq permits several
 // composition styles; Folio uses bounded, font-specific optical contraction.
 function punctuationPairCap(a,b){
  const ao=PUNCT_OPEN.has(a),ac=PUNCT_CLOSE.has(a),as=PUNCT_STOP.has(a);
  const bo=PUNCT_OPEN.has(b),bc=PUNCT_CLOSE.has(b),bs=PUNCT_STOP.has(b);
  if(as&&bs)return .19;       // !! / ？！: don't blur a double pause into one.
  if(ac&&bo)return .42;       // Closing quote followed by an opening quote.
  if(ao&&bo)return .40;       // Nested opening quotes or brackets.
  if(ac&&bc)return .32;       // Nested closing punctuation.
  if(as&&bo)return .63;       // Stop + opening quote: limit total contraction to a readable ~0.63em.
  if(ac&&bs)return .35;       // Closing quote and trailing comma/period.
  if(ao&&bc)return .34;       // Empty quoted pair, keep ink separated.
  if(ao&&bs)return .23;       // Unusual mark sequence: avoid over-tightening.
  return .30;
 }


 const WS = /^[ \t\n\r\f\u2000-\u200a\u202f\u205f\u3000]+$/u;
 const ATOM='\uFFFC'; // One native MathML box.
 const CODE_ATOM='\uFFF8'; // Inline code/keyboard/samp is an indivisible native-styled box.
 const NOTE_ATOM='\uFFF9'; // One intact superscript noteref, attached to its preceding word.
 const RUBY_ATOM='\uFFFA'; // One intact <ruby> or inline Word Wise glossed word box.
 const MIXED_CJK_RATIOS=[.15,.3,.45,.6,.75,.9,1];
 const MAX_PARAGRAPH = 2500, MAX_TOKENS = 2100, MAX_PARAGRAPHS = 800, MAX_CJK_SPACERS = 850;
 // Keep at most three previously validated line compositions per paragraph.
 // Snapshots are created *on departure* from a width, so a cold chapter load
 // incurs no template-cloning cost. The stored DOM is detached and bounded.
 const MAX_SAVED_LAYOUTS=3, MAX_SAVED_LAYOUT_CHARS=2400;
 const cacheByDoc = new WeakMap();
 // Canvas metrics belong to a live EPUB document, not a global font-family
 // name. Two books may both declare 'BookSerif' with different @font-face.
 const metricsCacheByDoc = new WeakMap();
 const inkMetricsCacheByDoc = new WeakMap();
 // Exact discretionary-word shape tables can be shared by differently worded
 // paragraphs in one EPUB document. The cache owns no DOM nodes and is reset
 // with the document's font-measurement generation.
 const discretionaryShapesByDoc = new WeakMap();
 const MAX_DISCRETIONARY_SHAPES=96,MAX_DISCRETIONARY_SHAPE_BYTES=512*1024;
 const measureContexts = new WeakMap();
 // Keep Canvas metrics document-local and bounded by estimated retained key
 // size as well as entry count. FIFO hits do not mutate Map order: the hot
 // path remains a single lookup. Evict a batch for entry pressure, and only
 // as many additional entries as necessary for byte pressure.
 const METRIC_WIDTH_ENTRIES=20000,METRIC_INK_ENTRIES=4096;
 const METRIC_WIDTH_BYTES=4*1024*1024,METRIC_INK_BYTES=1024*1024;
 class MetricCache extends Map {
  constructor(entries,bytes,overhead){super();this.maxEntries=entries;this.maxBytes=bytes;this.overhead=overhead;this.bytes=0;this.evictions=0;this.skipped=0;}
  weight(key){return 2*key.length+this.overhead;}
  delete(key){if(!super.delete(key))return false;this.bytes-=this.weight(key);return true;}
  clear(){super.clear();this.bytes=0;}
  set(key,value){
   const weight=this.weight(key);
   // Very large, rarely reused keys must not evict ordinary glyph metrics.
   if(weight>this.maxBytes/16){this.skipped++;return this;}
   if(super.has(key)){super.set(key,value);return this;}
   if(this.size>=this.maxEntries){
    const count=Math.ceil(this.maxEntries/5);let n=0;
    for(const k of this.keys()){this.delete(k);this.evictions++;if(++n>=count)break;}
   }
   while(this.bytes+weight>this.maxBytes&&this.size){this.delete(this.keys().next().value);this.evictions++;}
   super.set(key,value);this.bytes+=weight;return this;
  }
 }

 // Reuse font-ink measurement across validated resizes of one EPUB document.
 // A WeakMap prevents retaining closed chapters, and invalidate() drops the
 // entries when the font/publisher styling changes.
 const paintMeasureByDoc = new WeakMap();
  // Ordinary plans remain document-local. An explicit exchange below
  // requires independently measured, exactly matching solver inputs.
 const planCachesByDoc = new WeakMap();
 // Explicit, session-local exchange of *numeric solver plans* only. Each
 // receiver measures its own font-dependent tokens before a lookup. Never
 // share DOM nodes, measurement contexts, prepared runs or optical repairs.
 const planExchangesByDoc=new WeakMap();
 // Long technical chapters can contain hundreds of different multi-line
 // layouts. Limiting the cache by entry COUNT alone retained megabytes of
 // token arrays and full paragraph strings, even if almost never reused.
 // The estimate is intentionally conservative (JS objects are engine-specific)
 // and the cache is an optimization only: eviction cannot change line breaks.
 const MAX_PLAN_CACHE_BYTES = 4 * 1024 * 1024;
 const MAX_PLAN_CACHE_ENTRIES = 128;
 // Protect a small first-admission working set against sequential scan
 // pollution. Only native chapter exchanges opt in; the remaining capacity
 // is ordinary LRU. Protected records count against the original caps.
 class ScanAnchors {
  constructor(maxEntries,maxBytes){this.maxEntries=Math.floor(maxEntries/4);this.maxBytes=Math.floor(maxBytes/4);this.keys=new Map();this.bytes=0;}
  admit(key,weight){if(!this.keys.has(key)&&this.keys.size<this.maxEntries&&this.bytes+weight<=this.maxBytes){this.keys.set(key,weight);this.bytes+=weight;}}
  // Only an actual cache hit can displace an existing anchor. Sequential
  // first admissions still cannot pollute the protected working set.
  touch(key,weight){
   if(this.keys.has(key)){const existing=this.keys.get(key);this.keys.delete(key);this.keys.set(key,existing);return;}
   if(!this.maxEntries||!Number.isFinite(weight)||weight<0||weight>this.maxBytes)return;
   while(this.keys.size&&(this.keys.size>=this.maxEntries||this.bytes+weight>this.maxBytes))this.remove(this.keys.keys().next().value);
   this.admit(key,weight);
  }
  remove(key){const weight=this.keys.get(key);if(weight!==undefined){this.bytes-=weight;this.keys.delete(key);}}
  clear(){this.keys.clear();this.bytes=0;}
  victim(cache){for(const key of cache.keys())if(!this.keys.has(key))return key;return cache.keys().next().value;}
 }
 class BoundedPlanCache extends Map {
  constructor(scanResistant=false){super();this.bytes=0;this.weights=new Map();this.evictions=0;this.hits=0;this.misses=0;this.revision=0;this.skipped=0;this.anchors=scanResistant?new ScanAnchors(MAX_PLAN_CACHE_ENTRIES,MAX_PLAN_CACHE_BYTES):null;}
  static estimate(key,choice){
   const plan=choice?.best;
   return Math.max(128, 2 * key.length +
    (plan?._tokens?.length||0)*224 + (plan?.lines?.length||0)*320 +
    (plan?.breakpoints?.length||0)*16 + 256);
  }
  get(key){
   const value=super.get(key);
   if(value!==undefined){this.hits++;super.delete(key);super.set(key,value);this.anchors?.touch(key,this.weights.get(key));}else this.misses++;
   return value;
  }
  delete(key){
   const bytes=this.weights.get(key);
   if(bytes!==undefined){this.bytes-=bytes;this.weights.delete(key);}
   this.anchors?.remove(key);const removed=super.delete(key);if(removed)this.revision++;return removed;
  }
  clear(){if(this.size)this.revision++;super.clear();this.weights.clear();this.bytes=0;this.anchors?.clear();}
  set(key,value){
   if(super.has(key))this.delete(key);
   const weight=BoundedPlanCache.estimate(key,value);
   // If the protected working set leaves too little room, evicting every
   // ordinary entry would still end by evicting this newly admitted key.
   // Reject before insertion, so the existing working set survives.
   if(weight>MAX_PLAN_CACHE_BYTES-(this.anchors?.bytes||0)){this.skipped++;return this;}
   super.set(key,value);this.revision++;this.weights.set(key,weight);this.bytes+=weight;this.anchors?.admit(key,weight);
   while(this.size>MAX_PLAN_CACHE_ENTRIES || this.bytes>MAX_PLAN_CACHE_BYTES){
    this.delete(this.anchors?this.anchors.victim(this):super.keys().next().value);this.evictions++;
   }
   return this;
  }
 }
 // Cross-document exchange is deliberately opt-in. Its lifetime belongs
 // to a caller's single layout session, not to the app or a global cache.
 // Cache records are numeric solver output, never live DOM. Disk imports
 // are optional hints: validate their shape and enforce the same LRU caps.
 const PLAN_LINE_NUMBERS=['from','to','start','end','ratio','width','goal','spaceCount','naturalSpace','badness','cost','wordSpacing','cjkSpacing','tracking','glyphCount','opticalEnd','paintShift','punctStart','punctRatio','punctCompression','bracketRatio','bracketCompression'];
 function validStoredPlan(plan,tokenCount=null){
  if(plan===null)return false;
  if(!plan||!Array.isArray(plan.lines)||plan.lines.length<2||plan.lines.length>4096||
     !Number.isSafeInteger(plan.breakpoints)||plan.breakpoints<2||!Number.isSafeInteger(plan.nodes)||plan.nodes<1||plan.tolerance!==3||!Number.isFinite(plan.cost))return false;
  let from=0,end=0;
  for(const l of plan.lines){
   if(!l||!PLAN_LINE_NUMBERS.every(k=>Number.isFinite(l[k]))||!['from','to','start','end'].every(k=>Number.isSafeInteger(l[k]))||l.from!==from||l.to<=from||l.start<end||l.end<=l.start||l.goal<=0||l.width<0||typeof l.justify!=='boolean'||typeof l.hyphenate!=='boolean'||typeof l.justifyMode!=='string'||typeof l.opticalChar!=='string'||typeof l.punctStartChar!=='string')return false;
   from=l.to;end=l.end;
  }
  return tokenCount===null||from===tokenCount;
 }
 function createPlanExchange({reusePreparedText=false,scanResistant=false}={}){
  const cache=new BoundedPlanCache(scanResistant),scope={cache,closed:false,rejectedImports:0,
   reusePreparedText:!!reusePreparedText,scanResistant:!!scanResistant,planContext:null,planContextChanges:0,textCache:null,textHits:0,textMisses:0,warmedTexts:0};
  return Object.freeze({
   attach(doc){if(scope.closed||!doc?.body)throw Error('invalid plan exchange document');
    if(planExchangesByDoc.get(doc)!==scope)planExchangesByDoc.set(doc,scope);},
   // A layout change should not permanently reserve space for the old
   // geometry. Keep exact-witness records as ordinary LRU candidates and
   // protect the first useful records of the new context (including hits).
   // Raw tokens are independent of geometry and retain their anchors.
   setPlanContext(context){
    if(scope.closed||!cache.anchors||typeof context!=='string'||scope.planContext===context)return false;
    if(scope.planContext!==null){cache.anchors.clear();scope.planContextChanges++;}
    scope.planContext=context;return true;
   },
   // Warm only immutable lexical inputs, never measured tokens or geometry.
   warmText(text,language=''){
    if(scope.closed||!scope.reusePreparedText||typeof text!=='string'||text.length<50||text.length>1200)return false;
    const hyphenator=paragraphHyphenator(language),hasHyphenator=!!hyphenator?.points;
    const target=sharedPreparedTextCache(scope,hyphenator),key=(hasHyphenator?'hyphen|':'plain|')+text;
    if(target.has(key)||target.size>=24||target.bytes>=256*1024)return false;
    const base=tokenize(text),tokens=hasHyphenator?discretionaryTokens(base,hyphenator):base;
    if(tokens.length<3||tokens.length>MAX_TOKENS||target.bytes+2*key.length+152*tokens.length+128>256*1024)return false;
    target.set(key,tokens);scope.warmedTexts++;return true;
   },
   detach(doc){if(planExchangesByDoc.get(doc)===scope)planExchangesByDoc.delete(doc);},
   close(){scope.closed=true;cache.clear();scope.textCache?.clear();scope.textCache=null;},
   exportRecords(){if(scope.closed)return [];return [...cache].filter(([key,v])=>validStoredPlan(v.best)).map(([key,v])=>[key,JSON.parse(JSON.stringify(v.best))]);},
   // LRU hits change ordering, not the persisted solver records.
   contentRevision(){return scope.closed?null:cache.revision;},
   serializeRecords(){return scope.closed?'[]':JSON.stringify([...cache].filter(([key,v])=>validStoredPlan(v.best)).map(([key,v])=>[key,v.best]));},
   importRecords(records){
    if(scope.closed||cache.size||!Array.isArray(records)||records.length>MAX_PLAN_CACHE_ENTRIES)return false;
    const seen=new Set();let bytes=0;
    for(const row of records){
     if(!Array.isArray(row)||row.length!==2||typeof row[0]!=='string'||!row[0].length||seen.has(row[0])||!validStoredPlan(row[1]))return false;
     seen.add(row[0]);bytes+=BoundedPlanCache.estimate(row[0],{best:row[1]});if(bytes>MAX_PLAN_CACHE_BYTES)return false;
    }
    // Clone only validated plain scalar data; import never retains caller objects.
    for(const [key,best] of records)cache.set(key,{best:best===null?null:JSON.parse(JSON.stringify(best)),baseline:null,imported:true});
    return true;
   },
   stats(){return {closed:scope.closed,entries:cache.size,estimatedBytes:cache.bytes,hits:cache.hits,misses:cache.misses,evictions:cache.evictions,skippedPlans:cache.skipped,skippedTexts:scope.textCache?.skipped||0,rejectedImports:scope.rejectedImports,textEntries:scope.textCache?.size||0,estimatedTextBytes:scope.textCache?.bytes||0,textHits:scope.textHits,textMisses:scope.textMisses,warmedTexts:scope.warmedTexts,planContextChanges:scope.planContextChanges,protectedPlans:cache.anchors?.keys.size||0,protectedPlanBytes:cache.anchors?.bytes||0,protectedTexts:scope.textCache?.anchors?.keys.size||0,protectedTextBytes:scope.textCache?.anchors?.bytes||0};}
  });
 }
 function exchangeKey(doc,planKey,tokens,options){
  const scope=planExchangesByDoc.get(doc);
  if(!scope||scope.closed||doc.fonts?.status!=='loaded')return null;
  // The complete independently measured token vector is the witness, not
  // a sampled font fingerprint or a quantized hash. Reject unexpected
  // objects/nonfinite values rather than serialize them ambiguously.
  // Encode repeated token field names once per distinct record shape.
  // This is a reversible, lossless representation; no font-metric rounding
  // or probabilistic hash is used to accept another document's plan.
  const shapes=[],shapeIds=new Map(),vector=[];
  let lastFields=null,lastId=-1;
  for(const token of tokens){
   const fields=Object.keys(token);
   let id;
   // Compare all keys in order; preserve exact witness serialization.
   if(lastFields&&fields.length===lastFields.length&&fields.every((field,i)=>field===lastFields[i]))id=lastId;
   else{
    const shapeKey=JSON.stringify(fields);id=shapeIds.get(shapeKey);
    if(id===undefined){id=shapes.length;shapes.push(fields);shapeIds.set(shapeKey,id);}
    lastFields=fields;lastId=id;
   }
   const record=[id];
   for(const field of fields){const value=token[field];
    if(value!==null&&typeof value!=='string'&&typeof value!=='boolean'&&
       !(typeof value==='number'&&Number.isFinite(value)))return null;
    // JSON normalizes negative zero. Preserve it explicitly so the numeric
    // witness is exact even for unusual future token measurements.
    record.push(Object.is(value,-0)?[]:value);
   }
   vector.push(record);
  }
  return {scope,key:JSON.stringify([planKey,options.fontSize,options.allowTracking,shapes,vector])};
 }
 function exchangeLookup(witness,tokens,width,indent,options){
  if(!witness)return undefined;
  const stored=witness.scope.cache.get(witness.key);
  if(!stored)return undefined;
  if(stored.best===null)return {best:null,baseline:null};
  if(stored.imported&&!verifyImportedPlan(stored.best,tokens,width,indent,options)){witness.scope.cache.delete(witness.key);witness.scope.cache.hits--;witness.scope.cache.misses++;witness.scope.rejectedImports++;return undefined;}
  // Rebind the receiver's own tokens. Only scalar plan records cross the
  // document boundary, and each rendered instance has its own line records.
  return {best:{...stored.best,lines:stored.best.lines.map(l=>({...l})),_tokens:tokens},baseline:null};
 }
 function exchangePublish(witness,choice,allowNegative=false){
  if(!witness||witness.scope.closed||!choice||choice.baseline)return;
  if(!choice.best){if(allowNegative)witness.scope.cache.set(witness.key,{best:null,baseline:null});return;}
  const {_tokens,...plan}=choice.best;
  witness.scope.cache.set(witness.key,{best:{...plan,lines:plan.lines.map(l=>({...l}))},baseline:null});
 }
 // Pretext-inspired two-stage pipeline: tokenize / locate legal word breaks
 // once per *text*, independently of fonts and column widths. All actual glyph
 // widths remain measured with the browser's font engine at layout time.
 // A prepared paragraph is independent of the current column width. Its
 // styled runs and Canvas-measured boxes are retained across width-only
 // repagination; no DOM measurement is performed by the Knuth-Plass DP.
 // Document-local weak node caches: invalidation of a measuring iframe
 // must not evict a still-valid visible or neighbouring iframe's entries.
 const paragraphCachesByDoc=new WeakMap(),paragraphCacheIdentityByNode=new WeakMap();
 function paragraphCaches(doc){
  let caches=paragraphCachesByDoc.get(doc);
  if(!caches){caches={identity:{},measured:new WeakMap(),eligible:new WeakMap()};paragraphCachesByDoc.set(doc,caches);}
  return caches;
 }
 function paragraphCachesForNode(p,doc){
  const caches=paragraphCaches(doc);
  if(paragraphCacheIdentityByNode.get(p)!==caches.identity){
   // A node adopted out and back must not recover stale measurements from
   // its earlier document. The identity contains no DOM or cache references.
   caches.measured.delete(p);caches.eligible.delete(p);
   paragraphCacheIdentityByNode.set(p,caches.identity);
  }
  return caches;
 }
 // Reuse measured token geometry between identical, independently styled
 // paragraphs *within the same EPUB document*. The weak document key avoids
 // cross-book @font-face collisions; the small bounded map avoids retaining
 // large books. Styled DOM run nodes are NEVER shared between paragraphs.
 const measuredTemplatesByDoc = new WeakMap();
 const MAX_MEASURED_TEMPLATES=48, MAX_MEASURED_TEMPLATE_CHARS=1500;
 const MAX_TEMPLATE_CACHE_BYTES=2*1024*1024;
 // Preserve tokenization results only while the owning chapter is alive.
 // This prevents a closed copyrighted chapter lingering in a global LRU.
 const preparedTextCachesByDoc = new WeakMap();
 const MAX_PREPARED_TEXT = 256;
 const MAX_PREPARED_TEXT_BYTES=3*1024*1024;
 // Entry-count bounds alone do not prevent an EPUB with many distinct, very
 // long paragraphs from retaining tens of megabytes of duplicated token
 // objects. This cache tracks a conservative per-entry cost and evicts the
 // least recently used items; no retained entry affects layout correctness.
 class BoundedReusableCache extends Map {
  constructor(maxEntries,maxBytes,estimate,scanResistant=false){super();this.maxEntries=maxEntries;
   this.maxBytes=maxBytes;this.estimate=estimate;this.bytes=0;this.weights=new Map();this.evictions=0;this.skipped=0;this.anchors=scanResistant?new ScanAnchors(maxEntries,maxBytes):null;}
  get(key){const value=super.get(key);
   if(value!==undefined){super.delete(key);super.set(key,value);this.anchors?.touch(key,this.weights.get(key));}
   return value;}
  delete(key){const weight=this.weights.get(key);
   if(weight!==undefined){this.bytes-=weight;this.weights.delete(key);}
   this.anchors?.remove(key);return super.delete(key);}
  clear(){super.clear();this.weights.clear();this.bytes=0;this.anchors?.clear();}
  set(key,value){if(super.has(key))this.delete(key);
   const weight=this.estimate(key,value);
   // Preserve the ordinary LRU entries if the new key cannot coexist with
   // the protected working set. Exact cached values remain optional hints.
   if(weight>this.maxBytes-(this.anchors?.bytes||0)){this.skipped++;return this;}
   super.set(key,value);this.weights.set(key,weight);this.bytes+=weight;this.anchors?.admit(key,weight);
   while(this.size>this.maxEntries||this.bytes>this.maxBytes){
    this.delete(this.anchors?this.anchors.victim(this):super.keys().next().value);this.evictions++;}
   return this;}
 }
 // Every character in this deliberately narrow BMP repertoire is a single
 // grapheme. If a paragraph includes supplementary Han, combining marks,
 // emoji, ZWJ or arbitrary scripts, retain Intl.Segmenter's exact behavior.
 const FAST_SIMPLE_HAN = /^[\u3400-\u9fff\uf900-\ufaff\x20-\x7e\t\n\r\f，。、…！？；：‘’“”（）《》【】「」『』—·﹐﹑﹒]+$/u;
 // Cache only character classes, not paragraph content. The narrow BMP
 // admission rule means each input unit has one deterministic class. Zero
 // is the uninitialized sentinel; all values are independent of fonts.
 const simpleClassCodes=new Uint8Array(65536),simpleClasses=['','western','space','cjk','math','code','note','ruby'];
 const HAS_SEGMENTER = typeof Intl !== 'undefined' && !!Intl.Segmenter;
 const graphemeSegmenter = HAS_SEGMENTER ? new Intl.Segmenter('und',{granularity:'grapheme'}) : null;
 const own = (item,prop) => Object.prototype.hasOwnProperty.call(item,prop);
 const inRange = (x,a,b) => x>=a && x<b;
 const isCJK = (s)=>HAN.test(s) || CJK_PUNCT.test(s);
 // Fast code-point edges: avoid materializing whole Western words into arrays.
 const first = str => {
  if(!str)return '';
  const c=str.charCodeAt(0);
  if(c>=0xd800&&c<=0xdbff&&str.length>1){const next=str.charCodeAt(1);if(next>=0xdc00&&next<=0xdfff)return str.slice(0,2);}
  return str[0];
 };
 const last = str => {
  if(!str)return '';
  const i=str.length-1, c=str.charCodeAt(i);
  return c>=0xdc00 && c<=0xdfff && i>0 ? str.slice(i-1) : str.slice(i);
 };
 // Count Unicode code points, not grapheme clusters, exactly as the old
 // string iterator did. BMP text requires no array or scan for each code point.
 const glyphLength = str => {
  if(!/[\uD800-\uDBFF]/.test(str))return str.length;
  let count=str.length;
  for(let i=0;i<str.length-1;i++){const c=str.charCodeAt(i);if(c>=0xd800&&c<=0xdbff){const next=str.charCodeAt(i+1);if(next>=0xdc00&&next<=0xdfff){count--;i++;}}}
  return count;
 };
 // Non-fullwidth Latin letters and ASCII digits. Preserve source text:
 // decomposed accents must measure like their precomposed equivalents.
 const autoLatinBase=ch=>ch.charCodeAt(0)<=0x7f?/^[A-Za-z0-9]$/u.test(ch):
  (!/[\uFF21-\uFF3A\uFF41-\uFF5A]/u.test(ch)&&/^\p{Script=Latin}$/u.test(ch)&&/^\p{L}$/u.test(ch));
 const autoLatinMark=ch=>/^\p{M}$/u.test(ch)&&/^\p{Diacritic}$/u.test(ch);
 function autoLatinEdge(text,leading){
  if(leading)return autoLatinBase(first(text));
  // Walk only the trailing diacritics (not the whole word). Variation
  // selectors, enclosing marks and joiners are deliberately not accents.
  let end=text.length,ch=last(text);
  while(ch&&ch.charCodeAt(0)>0x7f&&autoLatinMark(ch)){
   end-=ch.length;
   if(end<=0)return false;
   const code=text.charCodeAt(end-1),prev=text.charCodeAt(end-2);
   ch=code>=0xdc00&&code<=0xdfff&&prev>=0xd800&&prev<=0xdbff?text.slice(end-2,end):text[end-1];
  }
  return autoLatinBase(ch);
 }
 const cls = (str)=> str===ATOM ? 'math' : str===CODE_ATOM ? 'code' : str===NOTE_ATOM ? 'note' : str===RUBY_ATOM ? 'ruby' : WS.test(str) ? 'space' : isCJK(str) ? 'cjk' : 'western';
 function graphemes(text){
  // ASCII-only paragraphs are common in English EPUBs. Running Intl.Segmenter
  // over every one-byte character is unnecessary; ASCII has no multi-codepoint
  // grapheme clusters. Retain the full grapheme algorithm for all other text.
  if(!/[^\x00-\x7F]/.test(text)){
   const result=new Array(text.length);
   for(let i=0;i<text.length;i++)result[i]={part:text[i],start:i,end:i+1};
   return result;
  }
  if(graphemeSegmenter)return Array.from(graphemeSegmenter.segment(text),part=>({part:part.segment,start:part.index,end:part.index+part.segment.length}));
  let offset=0;return Array.from(text,ch=>{const item={part:ch,start:offset,end:offset+ch.length};offset+=ch.length;return item});
 }
 function tokenize(text){
  // Pretext-style direct tokenization of plain Latin runs. This avoids
  // allocating an object for every ASCII codepoint only to concatenate it
  // immediately into a word. The Unicode path remains grapheme-aware.
  if(!/[^\x00-\x7f]/.test(text)){
   const result=[];
   const pattern=/[ \t\n\r\f]+|-|[^ \t\n\r\f-]+/g;
   let match;
   while((match=pattern.exec(text))!==null){
    const part=match[0],start=match.index;
    result.push({text:part,start,end:start+part.length,
     kind:/^[ \t\n\r\f]+$/.test(part)?'space':'western',
     width:0,stretch:0,shrink:0,afterStretch:0,afterShrink:0});
   }
   return result;
  }
  // The Latin-only tokenizer above is already linear. For ordinary BMP
  // Han plus Latin prose, the grapheme iterator needlessly creates hundreds
  // of SegmentData objects; a simple code-unit walk is exactly equivalent.
  // U+2019 is both a closing quotation mark and a typographic apostrophe.
  // Inside a Latin word/number it is not an independent CJK breakpoint.
  // Determine contextual positions once, without contaminating the global
  // BMP character-class cache; retain combining marks in the left context.
  let wordApostrophes=null;
  if(text.includes('’')){
   const pattern=/[\p{Script=Latin}\p{Nd}]\p{M}*’(?=[\p{Script=Latin}\p{Nd}])/gu;
   for(const match of text.matchAll(pattern)){
    if(!wordApostrophes)wordApostrophes=new Set();
    wordApostrophes.add(match.index+match[0].length-1);
   }
  }
  const out=[];
  if(FAST_SIMPLE_HAN.test(text)){
   for(let i=0;i<text.length;i++){
    const part=text[i],code=text.charCodeAt(i),prev=out[out.length-1];
    let id=simpleClassCodes[code];
    if(!id){id=simpleClasses.indexOf(cls(part));simpleClassCodes[code]=id;}
    const kind=wordApostrophes?.has(i)?'western':simpleClasses[id];
    // FAST_SIMPLE_HAN excludes U+2010/U+2011/U+2013, so only ASCII
    // hyphens can create these breaks in the admitted repertoire.
    if(prev && kind==='western' && prev.kind==='western' && prev.text.endsWith('-') && part!=='-'){
     out.push({text:part,start:i,end:i+1,kind,width:0,stretch:0,shrink:0,afterStretch:0,afterShrink:0});continue;
    }
    if(prev && (kind==='western'||kind==='space') && prev.kind===kind && part!=='-'){
     prev.text+=part;prev.end=i+1;
    }else out.push({text:part,start:i,end:i+1,kind,width:0,stretch:0,shrink:0,afterStretch:0,afterShrink:0});
   }
   return out;
  }
  for(const unit of graphemes(text)){
   let kind=wordApostrophes?.has(unit.start)?'western':cls(unit.part);
   // Never expose a soft-hyphen or joiner as an independent CJK line boundary.
   if(JOINERS.test(unit.part))kind='western';
   const prev=out[out.length-1];
   // Preserve line opportunities at hyphens; old tokenizer swallowed every
   // hyphen into a single unbreakable Western run.
   if(prev && kind==='western' && prev.kind==='western' && /[-‐‑–]$/u.test(prev.text) && unit.part!=='-' ) {out.push({text:unit.part,start:unit.start,end:unit.end,kind,width:0,stretch:0,shrink:0,afterStretch:0,afterShrink:0});continue;}
   if(prev && (kind==='western'||kind==='space') && prev.kind===kind && !(/[-‐‑–]$/u.test(unit.part))){
    prev.text+=unit.part;prev.end=unit.end;
   }else out.push({text:unit.part,start:unit.start,end:unit.end,kind,width:0,stretch:0,shrink:0,afterStretch:0,afterShrink:0});
  }
  return out;
 }
 function paragraphHyphenator(language){
  const englishPatterns=!language || /^(en|zh|ja|ko)(?:[-_]|$)/i.test(language);
  return englishPatterns && typeof window!=='undefined'?window.FolioHyphenation:null;
 }
 // Lexical cache validity is independent of page geometry and font metrics.
 // A replacement hyphenator invalidates only discretionary-break records;
 // plain tokens remain correct. Apply the same rule to both cache scopes.
 function validateLexicalHyphenator(cache,hyphenator){
  if(hyphenator?.points&&(cache.hyphenator!==hyphenator||cache.hyphenPoints!==hyphenator.points)){
   if(cache.hyphenator)for(const key of cache.keys())if(key.startsWith('hyphen|'))cache.delete(key);
   cache.hyphenator=hyphenator;cache.hyphenPoints=hyphenator.points;
  }
  return cache;
 }
 function sharedPreparedTextCache(shared,hyphenator){
  if(!shared.textCache)shared.textCache=new BoundedReusableCache(
   128,1024*1024,(k,v)=>2*k.length+152*v.length+128,shared.scanResistant);
  return validateLexicalHyphenator(shared.textCache,hyphenator);
 }
 function preparedTokens(text,hyphenator,doc){
  const scope=planExchangesByDoc.get(doc);
  const shared=scope&&!scope.closed&&scope.reusePreparedText?scope:null;
  const hasHyphenator=!!hyphenator?.points;
  let preparedTextCache;
  if(shared){
   // Raw tokens have no font metrics, DOM nodes or page coordinates.
   // Share only inside the opted-in chapter session; clone before measuring.
   preparedTextCache=sharedPreparedTextCache(shared,hyphenator);
  }else{
   preparedTextCache=preparedTextCachesByDoc.get(doc);
   if(!preparedTextCache){preparedTextCache=new BoundedReusableCache(
    MAX_PREPARED_TEXT,MAX_PREPARED_TEXT_BYTES,(k,v)=>2*k.length+152*v.length+128);
    preparedTextCachesByDoc.set(doc,preparedTextCache);}
   validateLexicalHyphenator(preparedTextCache,hyphenator);
  }
  const key=(hasHyphenator?'hyphen|':'plain|')+text;
  let prepared=preparedTextCache.get(key);
  if(shared){if(prepared!==undefined)shared.textHits++;else shared.textMisses++;}
  else if(prepared!==undefined)preparedTextCache.lexicalHits=(preparedTextCache.lexicalHits||0)+1;
  else preparedTextCache.lexicalMisses=(preparedTextCache.lexicalMisses||0)+1;
  if(!prepared){
   const base=tokenize(text);
   prepared=hasHyphenator?discretionaryTokens(base,hyphenator):base;
   preparedTextCache.set(key,prepared);
  }
  // Reflow can mutate computed widths and glue; never mutate cached tokens.
  return prepared.map(t=>({...t,width:0,stretch:0,shrink:0,afterStretch:0,afterShrink:0,afterAuto:0,punctKern:0,punctBase:0,edgeKern:0,punctStart:0,hyphenWidth:0}));
 }
 function discretionaryTokens(tokens,hyphenator){
  if(!hyphenator?.points)return tokens;
  const result=[];
  for(const t of tokens){
   // Keep technical identifiers, acronyms and mixed-case proper names intact;
   // en-US word patterns are not intended for JavaScript / OpenAI / LHC-style
   // identifiers even when the surrounding paragraph is English prose.
   // Sentence punctuation belongs to the source token, not the dictionary word.
   // Keep outer punctuation attached; reject internal punctuation and identifiers.
   const match=t.kind==='western'&&/^([("'“‘]*)([a-zA-Z]{7,})([.,;:!?\)"'”’]*)$/u.exec(t.text);
   const word=match&&match[2];
   if(!word||/[a-z][A-Z]/.test(word)||/^[A-Z]{2,}$/.test(word)){
    result.push(t);continue;
   }
   const points=hyphenator.points(word).filter(point=>point>=2 && word.length-point>=3);
   // Bound the quadratic exact substring table. An unusually long word
   // with many breakpoints is left intact rather than approximated.
   if(!points.length||points.length>=12||word.length>96){result.push(t);continue;}
   const shapeCount=points.length+1;let shapeIndex=0;
   const leading=match[1].length;
   let prev=0;
   for(const point of points){
    const offset=leading+point;
    result.push({...t,text:t.text.slice(prev,offset),start:t.start+prev,end:t.start+offset,
     shapeCount,shapeIndex:shapeIndex++,hyphenBreak:true,hyphenPenalty:(point===2||word.length-point===3)?720:(point===3||word.length-point===4)?425:(point===4)?335:175,hyphenWidth:0,width:0});prev=offset;
   }
   result.push({...t,text:t.text.slice(prev),start:t.start+prev,end:t.end,
    shapeCount,shapeIndex,hyphenBreak:false,hyphenWidth:0,width:0});
  }
  return result;
 }
 function breakAfter(a,b){
  if(!a || !b || a.kind==='space' && b.kind==='space')return null;
  if(a.kind==='space')return {penalty:0,flagged:false,kind:'space'};
  if(b.kind==='note')return null; // Don't orphan a reference number at the start of a line.
  if(a.kind==='note')return {penalty:10,flagged:false,kind:'note'};
  if(a.hyphenBreak)return {penalty:a.hyphenPenalty||145,flagged:true,kind:'discretionary'};
  if(b.kind==='space')return null;
  const x=last(a.text),y=first(b.text);
  if(JOINERS.test(x)||JOINERS.test(y)||OPEN.has(x)||CLOSE.has(y)||NONSTART.has(y))return null;
  // MathML is an atomic inline box, positioned and shaped by Chromium.
  // Never detach a following punctuation mark or start a new line after a
  // short Latin prefix such as E= when an equation is attached to it.
  if(/[-‐‑–]$/u.test(x)&&b.kind==='ruby')return {penalty:65,flagged:true,kind:'hyphen'};
  if(a.kind==='ruby'||b.kind==='ruby'){
   if(a.kind==='cjk'||b.kind==='cjk'||(a.kind==='ruby'&&b.kind==='ruby'))return {penalty:20,flagged:false,kind:'atom'};
   return {penalty:180,flagged:false,kind:'atom'};
  }
  if(a.kind==='math'||b.kind==='math'||a.kind==='code'||b.kind==='code'){
   if(a.kind==='cjk'||b.kind==='cjk')return {penalty:30,flagged:false,kind:'atom'};
   return {penalty:180,flagged:false,kind:'atom'};
  }
  // Keep ASCII comma/dot/colon bound to adjacent Western text, including
  // abbreviations, decimals, dates and formula-like fragments.
  if(a.kind==='cjk'||b.kind==='cjk')return {penalty:a.kind!==b.kind?18:0,flagged:false,kind:'ideographic'};
  if(/[-‐‑–]$/u.test(x)&&!/^[0-9]/.test(y))return {penalty:65,flagged:true,kind:'hyphen'};
  return null;
 }
 // The solver and persisted-plan witness need the breakpoint table and
 // the number of TeX nodes, not the materialized box/glue/penalty objects.
 // Keep nodesFor's public diagnostic representation unchanged.
 function buildDecomposition(tokens,materialize){
  const nodes=materialize?[]:null;
  let nodeCount=0;
  const breaks=[{i:0,penalty:0,flagged:false,kind:'start'}];
  for(let i=0;i<tokens.length;i++){
   const t=tokens[i];nodeCount++;
   if(nodes){
    if(t.kind==='space')nodes.push({type:'glue',width:t.width,stretch:t.stretch,shrink:t.shrink,start:t.start,end:t.end});
    else nodes.push({type:'box',width:t.width,start:t.start,end:t.end});
   }
   if(i===tokens.length-1)break;
   const possible=breakAfter(t,tokens[i+1]);
   if(!possible)continue;
   if(possible.kind==='ideographic'){
    nodeCount++;
    if(nodes)nodes.push({type:'glue',width:0,stretch:t.afterStretch,shrink:t.afterShrink,start:t.end,end:t.end});
   }else if(possible.kind==='hyphen'||possible.kind==='discretionary'){
    nodeCount++;
    if(nodes)nodes.push({type:'penalty',width:0,penalty:possible.penalty,flagged:true,start:t.end,end:t.end});
   }
   breaks.push({i:i+1,pos:t.end,...possible});
  }
  breaks.push({i:tokens.length,pos:tokens.at(-1)?.end||0,penalty:-10000,flagged:false,kind:'end'});
  return {nodes:nodes||{length:nodeCount},breaks};
 }
 function nodesFor(tokens){return buildDecomposition(tokens,true);}
 function solverDecomposition(tokens){return buildDecomposition(tokens,false);}
 // Allocate contiguous, numerically typed prefix columns. The DP performs
 // random prefix subtraction repeatedly; Float64 preserves subpixel math,
 // while UInt32 is sufficient for token/glyph counts (< 2500 per paragraph).
 // This avoids array growth, .at(-1) lookup and short-lived number boxing.
 function summarize(tokens){
  const n=tokens.length,size=n+1;
  const w=new Float64Array(size),sh=new Float64Array(size);
  const edgeFlags=new Uint8Array(n);let previousPunctuation=false;
  let shapeStart=null,shapeMaxShrink=0;
  const spaces=new Uint32Array(size),spaceWidth=new Float64Array(size);
  const cjkGaps=new Uint32Array(size),cjkCap=new Float64Array(size);
  const letters=new Uint32Array(size),punctCap=new Float64Array(size);
  const punctFixed=new Float64Array(size),punctAim=new Float64Array(size),edgeCap=new Float64Array(size);
  for(let i=0;i<n;i++){
   const t=tokens[i],k=i+1,space=t.kind==='space';
   w[k]=w[i]+t.width+(t.afterAuto||0);
   if(t.shapeCorrection){
    if(!shapeStart)shapeStart=new Array(n);
    shapeStart[i]=t.shapeCorrection;
    for(const delta of t.shapeCorrection)shapeMaxShrink=Math.max(shapeMaxShrink,-delta);
   }
   punctCap[k]=punctCap[i]+Math.max(0,(t.punctKern||0)-(t.punctBase||0));
   punctFixed[k]=punctFixed[i]+(t.punctBase||0);
   punctAim[k]=punctAim[i]+(t.punctAim||0);
   edgeCap[k]=edgeCap[i]+(t.edgeKern||0);
   // These edge properties depend on the measured token sequence, not the
   // line width. Compute once per paragraph rather than per candidate line.
   const punctuation=isZhPunctuation(last(t.text));
   edgeFlags[i]=(PUNCT_OPEN.has(first(t.text))?1:0)|
    (i>0&&previousPunctuation&&punctuation&&tokens[i-1].end===t.start?2:0);
   previousPunctuation=punctuation;
   sh[k]=sh[i]+(t.shrink||0)+(t.afterShrink||0);
   spaces[k]=spaces[i]+(space?1:0);
   spaceWidth[k]=spaceWidth[i]+(space?t.width:0);
   cjkGaps[k]=cjkGaps[i]+(t.afterStretch>0?1:0);
   cjkCap[k]=cjkCap[i]+(t.afterStretch||0);
   letters[k]=letters[i]+(space?1:glyphLength(t.text));
  }
  return {w,sh,spaces,spaceWidth,cjkGaps,cjkCap,letters,punctCap,punctFixed,punctAim,edgeCap,edgeFlags,shapeStart,shapeMaxShrink};
 }
 // Use one coherent physical glue model in the DP and in the renderer.
 // Western spaces may shrink/stretch; Han--Han gaps may only expand. Compare
 // the actual cost of distributing a line's shortfall between both classes.
 function fitMixedGlue(missing,spaces,naturalSpace,cjkGaps,cjkCapacity){
  if(!Number.isFinite(missing))return null;
  const fontEm=cjkGaps?cjkCapacity/(cjkGaps*.145):0;
  const maxCJK=cjkCapacity*.985;
  // 0.025em is a conservative optical adjustment between fullwidth Han
  // glyphs, well below the amount at which letters appear crushed. It also
  // lets a nearly-full line survive a one/two-pixel viewport reduction.
  const maxCJKCompress=cjkGaps*fontEm*.025;
  const maxStretch=spaces*naturalSpace*.92;
  const maxShrink=spaces*naturalSpace*.23;
  if(missing>maxCJK+maxStretch+.35 || missing < -maxShrink-maxCJKCompress-.35)return null;
  // Most Chinese lines have no Latin spaces, and most English lines have no
  // ideographic gaps. Solve those cases analytically (no allocations/loops).
  if(!spaces){
   if(missing < -maxCJKCompress-.35 || missing>maxCJK+.35)return null;
   const stretch=missing;
   const ratio=stretch>=0 ? (maxCJK?stretch/maxCJK:0) :
    (maxCJKCompress?Math.abs(stretch)/maxCJKCompress:0);
   return {justify:Math.abs(stretch)>.035,justifyMode:Math.abs(stretch)>.035?'mixed':'none',
    wordSpacing:0,cjkSpacing:cjkGaps?stretch/cjkGaps:0,
    ratio,badness:(stretch<0?300:165)*ratio**3};
  }
  if(!cjkGaps){
   const wr=missing/(spaces*naturalSpace);
   if(wr<-.23-.001||wr>.92+.001)return null;
   const abs=Math.abs(wr);
   let cost=960*abs**3*(wr<0?1.6:1);
   if(wr>.42)cost+=260+9500*(wr-.42)**2;
   if(wr<-.16)cost+=100+6000*(Math.abs(wr)-.16)**2;
   return {justify:true,justifyMode:'spaces',wordSpacing:missing/spaces,
    cjkSpacing:0,ratio:abs,badness:cost};
  }
  // The candidates are a fixed handful of optical CJK glue ratios. Avoid
  // creating a Set and its iterator in every (break-start, break-end) DP
  // candidate. Duplicate ratios are harmless because a strict < chooses the
  // first minimum, exactly as Set's insertion order did.
  const clamped=Math.max(-maxCJKCompress,Math.min(maxCJK,missing));
  const preferred=Math.min(maxCJK,Math.max(0,missing-spaces*naturalSpace*.16));
  let found=false,bestCost,bestStretch,bestSpace,bestRatio;
  for(let i=0;i<14;i++){
   let stretch;
   if(i===0)stretch=0;
   else if(i===1)stretch=clamped;
   else if(i>=2 && i<=5){
    if(missing>=0)continue;
    stretch=-maxCJKCompress*(i-1)*.25;
   }else if(i>=6 && i<=12){
    stretch=Math.min(maxCJK,cjkGaps*fontEm*.145*MIXED_CJK_RATIOS[i-6]);
   }else stretch=preferred;
   if(i>0&&stretch===0 || i>1&&stretch===clamped)continue;
   const western=missing-stretch;
   const perSpace=western/spaces;
   const wr=naturalSpace>0?perSpace/naturalSpace:0;
   if(wr<-.23-.001 || wr>.92+.001)continue;
   const cr=stretch>=0 ? (cjkCapacity>0?stretch/cjkCapacity:0) :
    (maxCJKCompress>0?Math.abs(stretch)/maxCJKCompress:0);
   const abs=Math.abs(wr);
   const westBad=960*abs**3*(wr<0?1.6:1);
   const river=wr>.42?260+9500*(wr-.42)**2:0;
   const squeezed=wr<-.16?100+6000*(Math.abs(wr)-.16)**2:0;
   const cjkBad=(stretch<0?300:165)*cr**3;
   const cost=westBad+river+squeezed+cjkBad;
   if(!found||cost<bestCost){
    found=true;bestCost=cost;bestStretch=stretch;bestSpace=perSpace;bestRatio=Math.max(abs,cr);
   }
  }
  return found?{justify:true,justifyMode:Math.abs(bestStretch)>.035?'mixed':'spaces',
   wordSpacing:bestSpace,cjkSpacing:bestStretch/cjkGaps,ratio:bestRatio,badness:bestCost}:null;
 }
 // The same safe punctuation capacities participate in both the dynamic
 // program and the DOM renderer. Only the selected fraction of each pair is
 // applied; mark shapes and semantic text are never scaled or substituted.
 function lineMetrics(tokens,prefix,from,to,goal,final,alignment,fontSize=20,allowTracking=true,paragraphIndent=0,scoreOnly=false,scratch=null){
  let start=from,end=to;
  while(start<end&&tokens[start].kind==='space')start++;
  while(end>start&&tokens[end-1].kind==='space')end--;
  if(start>=end)return null;
  const tail=tokens[end-1];
  const flags=prefix.edgeFlags;
  const leadingOpen=flags?!!(flags[start]&1):PUNCT_OPEN.has(first(tokens[start]?.text||''));
  // When the EPUB indents the first line, a small optical hang can sit
  // safely *inside that indent* even when the chosen font has almost no
  // empty leading side-bearing. Ordinary unindented column starts never
  // receive this synthetic protrusion.
  const punctStart=(tokens[start]?.punctStart||0) ||
   (paragraphIndent>8 && start===0 && leadingOpen?Math.min(fontSize*.055,paragraphIndent*.09):0);
  // CLReq §6.1.3: do not apply line-end hanging to punctuation that
  // immediately follows another punctuation mark. A run such as 。” or ？！”
  // should be composed as one cluster, not protrude its final closing mark.
  const previousToken=flags?null:tokens[end-2];
  const adjacentPunctuation=flags?!!(flags[end-1]&2):!!(previousToken && previousToken.end===tail.start &&
    isZhPunctuation(last(previousToken.text)) && isZhPunctuation(last(tail.text)));
  // An optical ink hang is allowed only for a single mark on a sufficiently
  // full, non-final line. It is not a second punctuation-pair compression;
  // tight quote clusters and ragged paragraph ends remain untouched.
  const basicEnd=!final&&!tail.hyphenBreak&&!adjacentPunctuation?(tail.opticalEnd||0):0;
  // Do not compress a punctuation pair across a chosen line break: the
  // trailing token's capacity belongs exclusively to the next line.
  const punctCapacity=Math.max(0,prefix.punctCap[end]-prefix.punctCap[start]-Math.max(0,(tail.punctKern||0)-(tail.punctBase||0)));
  const punctFixed=Math.max(0,prefix.punctFixed[end]-prefix.punctFixed[start]-(tail.punctBase||0));
  const punctAim=Math.max(0,prefix.punctAim[end]-prefix.punctAim[start]-(tail.punctAim||0));
  const preferredRatio=punctCapacity>.001?Math.max(.48,Math.min(.90,punctAim/punctCapacity)):.70;
  const bracketCapacity=Math.max(0,prefix.edgeCap[end]-prefix.edgeCap[start]-(tail.edgeKern||0));
  // Prefix advances preserve shaping when the word is not broken. If a
  // line begins inside a discretionary word, use the measured substring
  // rather than subtracting two context-dependent prefix advances.
  const shape=prefix.shapeStart?.[start];
  const shapeDelta=shape?shape[Math.min(end-start,shape.length)-1]:0;
  const coreWidth=prefix.w[end]-prefix.w[start]+shapeDelta-(tail.afterAuto||0)-punctStart-punctFixed+
    (!final&&tail.hyphenBreak?(tail.hyphenWidth||0):0)-basicEnd;
  const additionalInkHang=basicEnd>0 && tail.opticalExtra>0 && coreWidth>=goal-fontSize*.34
    ?tail.opticalExtra:0;
  const opticalEnd=basicEnd+additionalInkHang;
  // Optical *ink* alignment, not advance-box alignment. The last mark's
  // ink may remain well inside the justified margin after hanging its blank
  // bearing: visually a normal Han ideograph then appears to protrude.
  // Paint only the remaining empty bearing toward the edge, never stretch or
  // shift the Han glyph, and cap to 0.32em for a natural pause-mark gap.
  // Relative positioning changes paint but not Knuth-Plass line measures.
  const paintShift=!scoreOnly && opticalEnd>0 && tail.opticalInkRight>opticalEnd
   ?Math.min(fontSize*.32,Math.max(0,tail.opticalInkRight-opticalEnd-fontSize*.075)):0;
  const opticalChar=!scoreOnly&&opticalEnd>.02?(tail.opticalChar||''):'';
  const naturalWidth=coreWidth-additionalInkHang;
  // Even maximum measured punctuation contraction cannot make this line fit.
  // Reject it BEFORE trying up to four expensive glue distributions. The
  // .35px tolerance matches the final candidate admission below.
  // Western word spaces and (bounded) Han glue can still shrink to fit a
  // natural line that would otherwise be slightly too long. Do not prune
  // until those legal shrink budgets are accounted for.
  const shrinkAllowance=prefix.sh[end]-prefix.sh[start]-(tail.afterShrink||0);
  if(naturalWidth-punctCapacity-bracketCapacity-shrinkAllowance>goal+.35)return null;
  const spaces=prefix.spaces[end]-prefix.spaces[start];
  const gapWidth=prefix.spaceWidth[end]-prefix.spaceWidth[start];
  const naturalSpace=gapWidth/Math.max(1,spaces);
  const cjkGaps=prefix.cjkGaps[end]-prefix.cjkGaps[start]-(tail.afterStretch>0?1:0);
  const cjkCapacity=prefix.cjkCap[end]-prefix.cjkCap[start]-(tail.afterStretch||0);
  const glyphCount=prefix.letters[end]-prefix.letters[start];
  const propose=(ratio,out)=>{
   // Han-to-bracket empty bearings are a *reserve*, not normal punctuation
   // spacing. Use them only when the high-contraction candidates win.
   const edgeRatio=Math.max(0,Math.min(1,(ratio-.80)/.20));
   const compression=punctCapacity*ratio+bracketCapacity*edgeRatio;
   const width=naturalWidth-compression;
   const missing=goal-width;
   const relativeShortfall=Math.max(0,missing)/Math.max(1,goal);
   let tracking=0;
   // Do not allocate a ragged-line record before knowing the candidate
   // uses it. Justified lines get their record from the glue solver; rejected
   // lines allocate neither. Keep identical field values and arithmetic.
   let properties;
   if(final){
    if(missing<-.35)return null;
    properties={justify:false,justifyMode:'none',wordSpacing:0,cjkSpacing:0,
     ratio:relativeShortfall,badness:width<goal*.16?17000:width<goal*.30?6500:width<goal*.44?1100:0};
   }else if(alignment!=='justify'){
    if(missing<-.35)return null;
    properties={justify:false,justifyMode:'none',wordSpacing:0,cjkSpacing:0,
     ratio:relativeShortfall,badness:2300*relativeShortfall**2};
   }else if(cjkGaps>0){
    const fit=fitMixedGlue(missing,spaces,naturalSpace,cjkGaps,cjkCapacity);
    if(fit)properties=fit;
    else if(missing>=-.35 && spaces>0){const q=missing/(spaces*naturalSpace);properties={justify:true,justifyMode:'spaces',wordSpacing:missing/spaces,cjkSpacing:0,ratio:q,badness:3800+6000*Math.max(0,q-.92)**2};}
    else if(missing>=-.35 && cjkGaps>0){const q=missing/Math.max(1,cjkCapacity);properties={justify:true,justifyMode:'mixed',wordSpacing:0,cjkSpacing:missing/cjkGaps,ratio:q,badness:3800+2000*Math.max(0,q-.985)**2};}
    else return null;
   }else if(spaces>0 && naturalSpace>0){
    if(allowTracking && glyphCount>=28 && missing>spaces*naturalSpace*.24)
     tracking=Math.min(fontSize*.014,(missing-spaces*naturalSpace*.24)/glyphCount);
    const fit=fitMixedGlue(missing-tracking*glyphCount,spaces,naturalSpace,0,0);
    if(fit){properties=fit;properties.badness+=3500*(tracking/fontSize)**2;}
    else if(missing>=-.35){tracking=0;const q=missing/(spaces*naturalSpace);properties={justify:true,justifyMode:'spaces',wordSpacing:missing/spaces,cjkSpacing:0,ratio:q,badness:3800+6000*Math.max(0,q-.92)**2};}
    else return null;
   }else if(missing>=-.35){properties={justify:false,justifyMode:'none',wordSpacing:0,cjkSpacing:0,
    ratio:relativeShortfall,badness:50000+20000*relativeShortfall**2};}
   else return null;
   // Mild optical contraction is preferable to leaving two enormous side
   // bearings, but strongly compressed pairs should not distort the rhythm
   // merely to accommodate a poorly chosen line break. A sentence's paired
   // marks share a proportional factor while retaining category caps.
   if(bracketCapacity>.03 && edgeRatio>0)
    properties.badness+=Math.min(420,260+bracketCapacity*5)*edgeRatio*edgeRatio;
   if(punctCapacity>.03){
    const target=preferredRatio;
    properties.badness+=Math.min(155,24+punctCapacity*7)*Math.pow(ratio-target,2);
    if(ratio>.77)properties.badness+=125*Math.pow((ratio-.77)/.23,2);
   }
   // Candidate scoring (local and worker) needs no paint geometry. Keep every field
   // used by fitness, score and candidate selection, but omit paint metadata.
   if(scoreOnly){
    // Scratch records belong to this numerical scoring pass only. The DP
    // must copy a provisional winner before scoring another candidate.
    const record=out||{};
    record.justify=properties.justify;record.ratio=properties.ratio;record.badness=properties.badness;
    record.width=width;record.missing=missing;record.spaces=spaces;record.naturalSpace=naturalSpace;
    record.cjkGaps=cjkGaps;record.goal=goal;record.fontSize=fontSize;
    record.wordSpacing=properties.wordSpacing;record.cjkSpacing=properties.cjkSpacing;
    return record;
   }
   return {justify:properties.justify,justifyMode:properties.justifyMode,
    wordSpacing:properties.wordSpacing,cjkSpacing:properties.cjkSpacing,
    ratio:properties.ratio,badness:properties.badness,
    tracking,glyphCount,width,missing,spaces,naturalSpace,
    cjkGaps,goal,opticalEnd,paintShift,opticalChar,punctStart,
    punctStartChar:punctStart>0?first(tokens[start].text):'',fontSize,
    punctRatio:ratio,punctCompression:punctFixed+punctCapacity*ratio,punctCapacity,
    bracketRatio:edgeRatio,bracketCompression:bracketCapacity*edgeRatio,bracketCapacity};
  };
  if(punctCapacity+bracketCapacity<.035)return propose(0,scratch?.[0]);
  // A tiny bounded candidate set avoids introducing any browser measurements
  // or another optimization pass. The minimum-fit candidate permits the
  // punctuation to save a near-overfull line only when needed.
  const needed=Math.max(0,naturalWidth-goal-.35);
  const required=needed<=.80*punctCapacity
   ?needed/Math.max(.001,punctCapacity)
   :(needed+4*bracketCapacity)/Math.max(.001,punctCapacity+5*bracketCapacity);
  const boundedRequired=Math.max(0,Math.min(1,required));
  // Retain a modest baseline contraction for typographic rhythm. Letting
  // every pair reach zero in this multi-column browser layout can expose
  // inaccurate advance predictions for styled links and inline atoms.
  // From that baseline to the measured maximum, each line is elastic.
  const requiredRatio=Math.max(.48,boundedRequired);
  // Avoid allocating candidates and evaluating the same ratio twice. This
  // is a hot path: KP explores many candidate breaks per long Han paragraph.
  let best=null,slot=0;
  // Without any compressible punctuation the four trial ratios produce
  // identical glyph widths, glue, demerits and break decisions. In long
  // prose this occurs for the majority of candidate lines: evaluate the
  // full mixed-script glue model only once instead of four times. Keep
  // all four trials whenever either kind of punctuation contraction exists.
  const ratioTrials=punctCapacity<=0 && bracketCapacity<=0 ? 1 : 4;
  const loose=final?.28:.48, preferred=final?Math.max(.32,preferredRatio*.75):preferredRatio;
  for(let i=0;i<ratioTrials;i++){
   // A ragged final line has no obligation to pack punctuation tightly.
   // Try an airy setting before the normal pair compression; retain the
   // tighter option only if the natural ink widths cannot fit the column.
   const r=i===0?loose:i===1?preferred:i===2?1:requiredRatio;
   if(i===3 && (Math.abs(r-loose)<.0001 || Math.abs(r-preferred)<.0001 || Math.abs(r-1)<.0001))continue;
   if(i>0&&(r===loose||(punctCapacity===0&&loose<=.80&&r<=.80)))continue;
   const chosen=propose(r,scratch?.[slot]);
   if(chosen && (!best||chosen.badness<best.badness)){
    best=chosen;slot^=1; // the other slot may be overwritten, never the winner
   }
  }
  return best;
 }
 // Apply the same non-final line quality limits during candidate search and
 // final admission. Otherwise the unconstrained winner can be rejected even
 // when a slightly more expensive, fully admissible path exists.
 function acceptableLine(line,fontSize){
  return !!line.justify && !((line.spaces??line.spaceCount)>0 &&
   (line.wordSpacing>Math.max(6.5,(line.naturalSpace||4)*2.0)||
    line.wordSpacing< -Math.max(1.4,(line.naturalSpace||4)*.27))) &&
   !(Math.abs(line.cjkSpacing)>Math.max(5.5,fontSize*.28)||line.cjkSpacing<-fontSize*.026);
 }
 function fitness(line){
  if(!line.justify)return line.missing>line.goal*.2?3:1;
  if(line.ratio<-.12)return 0;
  if(line.ratio<=.15)return 1;
  if(line.ratio<=.42)return 2;
  return 3;
 }
 function score(prev,line,entry,final,lineFit=fitness(line)){
  let cost=prev.cost+12+Math.min(100000,line.badness);
  if(entry.kind==='discretionary')cost+=230;
  else if(entry.kind==='hyphen')cost+=45;
  else if(entry.penalty>0)cost+=entry.penalty*.30;
  if(Math.abs(lineFit-prev.fit)>1)cost+=115;
  if(prev.flagged && entry.flagged)cost+=390;
  // Paragraph-level rhythm: a third or fourth consecutive hyphenated line
  // reads like a broken word ladder. Penalize runs beyond two rather than
  // prohibiting a syllabically valid break when the column is very narrow.
  const hyphenStreak=entry.flagged?(prev.hyphenStreak||0)+1:0;
  if(hyphenStreak>=3)cost+=270*(hyphenStreak-1)**2;
  if(final && prev.flagged)cost+=145;
  // Gentle final-line cadence for long CJK paragraphs. An isolated short
  // ending should be discouraged without forcing new lines or harming short
  // dialogue. The hard fitting and safety rules remain completely unchanged.
  if(final && prev.metrics?.cjkGaps>0 && line.goal>320 && line.width>0){
   const fill=line.width/line.goal;
   if(fill<.68 && fill>.29)cost+=Math.min(820,4300*(.68-fill)**2);
  }
  // Cross-line optical rhythm: the old ratio compares unlike elastic models
  // (Latin word spaces against Han tracking) and loses the *direction* of a
  // correction. The ink-safe physical spacing already solved for each line
  // makes a better, bounded tie-breaker. This is only a soft demerit: it must
  // never invalidate a legal line or force extra letter-spacing.
  if(!final && prev.metrics && prev.metrics.justify && line.justify){
   const prior=prev.metrics;
   const delta=Math.abs((prior.ratio||0)-(line.ratio||0));
   if(delta>.42)cost+=140*(delta-.42)**2;
   if(line.goal>=400){
   // Compare adjacent Han runs only when both lines contain enough gaps to
   // represent prose rather than a single punctuation cluster. The floor
   // ignores normal antialiasing / rounding noise below ~0.6px at 20px.
   if(prior.cjkGaps>=4 && line.cjkGaps>=4){
    const em=Math.max(12,line.fontSize||20);
    const shift=Math.abs(prior.cjkSpacing-line.cjkSpacing)/em;
    if(shift>.033)cost+=Math.min(240,42000*(shift-.033)**2);
    if(prior.cjkSpacing*line.cjkSpacing<-.00016*em*em && shift>.045)
     cost+=Math.min(80,1900*(shift-.045));
   }
   // English/mixed prose: suppress isolated large word-space jumps, but do
   // not punish genuine Han/Latin transitions with different glue types.
   if(prior.spaces>=3 && line.spaces>=3 && prior.naturalSpace>0 && line.naturalSpace>0){
    const a=prior.wordSpacing/prior.naturalSpace;
    const b=line.wordSpacing/line.naturalSpace;
    const variation=Math.abs(a-b);
    if(variation>.32)cost+=Math.min(180,430*(variation-.32)**2);
   }
   }
  }
  if(!final&&prev.metrics&&!prev.metrics.justify&&!line.justify){
   const delta=Math.abs((prev.metrics.missing||0)-line.missing)/Math.max(1,line.goal);
   cost+=Math.min(150,200*delta*delta);
  }
  return cost;
 }
 // Resumable Knuth–Plass solver. The pure DP owns no DOM nodes; it may be
 // paused between candidate breaks and continued on later idle callbacks.
 // Its traversal order, fitness classes, pruning and tie breaking exactly
 // match the previous synchronous optimizer. Each job is scoped to one EPUB
 // document and discarded on typography, font, or chapter invalidation.
 function beginOptimization(tokens,width,firstIndent=0,options={}){
  if(!tokens.length)return null;
  const decomposition=options.geometry?.decomposition||solverDecomposition(tokens);
  const {breaks}=decomposition,prefix=options.geometry?.prefix||summarize(tokens);
  if(breaks.length<2)return null;
  // Allocate the four fitness slots only when a breakpoint becomes reachable.
  // Untouched and unreachable rows remain null, including in the worker clone.
  const dp=new Array(breaks.length).fill(null);dp[0]=[null,null,null,null];
  const live=new Uint8Array(breaks.length);live[0]=1;
  dp[0][1]={cost:0,prev:-1,fit:1,flagged:false};
  return {tokens,width,firstIndent,options,decomposition,breaks,prefix,dp,live,
   k:1,j:0,steps:0,slices:0,startedAt:Date.now()};
 }
 // Reconstruct a saved candidate path from freshly measured inputs in
 // linear time in the number of selected lines. The disk never supplies
 // trusted optical parameters. This verifies feasibility and cost of the
 // stored path, not global optimality against malicious same-origin edits.
 function canonicalLineRecord(tokens,from,to,node,final){return {from:from,to:to,
     start:from?tokens[from]?.start:0,
     end:tokens[to-1]?.end||0,ratio:node.ratio,justify:node.metrics?.justify||false,
     width:node.metrics?.width,goal:node.metrics?.goal,spaceCount:node.metrics?.spaces||0,naturalSpace:node.metrics?.naturalSpace||0,badness:node.metrics?.badness,cost:node.cost,
     justifyMode:node.metrics?.justifyMode||'none',wordSpacing:node.metrics?.wordSpacing||0,
     cjkSpacing:node.metrics?.cjkSpacing||0,tracking:node.metrics?.tracking||0,glyphCount:node.metrics?.glyphCount||0,opticalEnd:node.metrics?.opticalEnd||0,paintShift:node.metrics?.paintShift||0,opticalChar:node.metrics?.opticalChar||'',punctStart:node.metrics?.punctStart||0,punctStartChar:node.metrics?.punctStartChar||'',punctRatio:node.metrics?.punctRatio||0,punctCompression:node.metrics?.punctCompression||0,bracketRatio:node.metrics?.bracketRatio||0,bracketCompression:node.metrics?.bracketCompression||0,
     hyphenate:!final && !!tokens[to-1]?.hyphenBreak};}
 function verifyImportedPlan(plan,tokens,width,indent,options){
  if(!plan||!validStoredPlan(plan,tokens.length))return false;
  const decomposition=options.geometry?.decomposition||solverDecomposition(tokens),prefix=options.geometry?.prefix||summarize(tokens),breaks=decomposition.breaks;
  if(plan.breakpoints!==breaks.length||plan.nodes!==decomposition.nodes.length)return false;
  let previous={cost:0,fit:1,flagged:false},j=0;
  for(let i=0;i<plan.lines.length;i++){
   const saved=plan.lines[i],final=i===plan.lines.length-1;
   if(saved.from!==breaks[j].i)return false;
   let k=j+1;while(k<breaks.length&&breaks[k].i<saved.to)k++;
   if(k>=breaks.length||breaks[k].i!==saved.to||k-j>144||final!==(k===breaks.length-1))return false;
   const goal=width-(j===0?indent:0),m=lineMetrics(tokens,prefix,saved.from,saved.to,goal,final,options.align||'start',options.fontSize||20,options.allowTracking!==false,j===0?indent:0);
   if(!m||!Number.isFinite(m.badness)||(!final&&m.justify&&m.ratio>3)||
      (!final&&options.strictQuality&&!acceptableLine(m,options.fontSize||20)))return false;
   const node={cost:score(previous,m,breaks[k],final),fit:fitness(m),flagged:breaks[k].flagged,hyphenStreak:breaks[k].flagged?(previous.hyphenStreak||0)+1:0,ratio:m.ratio,metrics:m};
   const expected=canonicalLineRecord(tokens,saved.from,saved.to,node,final);
   if(!Object.keys(expected).every(key=>expected[key]===saved[key]))return false;
   previous=node;j=k;
  }
  return previous.cost===plan.cost&&j===breaks.length-1;
 }
 function finishOptimization(task){
  const {tokens,decomposition,breaks,dp,prefix,width,firstIndent,options}=task;
   const finalIndex=breaks.length-1;
   let best=null;
   const finalRow=dp[finalIndex];
   if(finalRow)for(const candidate of finalRow){if(candidate&&(!best||candidate.cost<best.cost))best=candidate;}
   if(!best)return null;
   const lines=[];let index=finalIndex,node=best;
   while(index>0){
    if(!node||node.prev<0)return null;
    const prevIndex=node.prev,previous=dp[prevIndex][node.prevFit];
    const from=breaks[prevIndex].i,to=breaks[index].i,final=index===finalIndex;
    const indent=prevIndex===0?firstIndent:0;
    // Only the chosen path needs paint geometry. Recompute from the same
    // measured prefix and check its exact score before publishing a line.
    const metrics=lineMetrics(tokens,prefix,from,to,width-indent,final,
     options.align||'start',options.fontSize||20,options.allowTracking!==false,indent);
    if(!metrics||!previous||fitness(metrics)!==node.fit||
       metrics.ratio!==node.ratio||score(previous,metrics,breaks[index],final,node.fit)!==node.cost)return null;
    lines.push(canonicalLineRecord(tokens,from,to,{...node,metrics},final));
    node=previous;index=prevIndex;
   }
   lines.reverse();
   // A paragraph containing only one achievable line needs no DOM changes.
   if(lines.length<2)return null;
   return {lines,breakpoints:breaks.length,cost:best.cost,tolerance:3,nodes:decomposition.nodes.length,_tokens:tokens};

 }
 // Worker output is a compact numerical path, not authoritative geometry.
 function finishWorkerPath(task){
  const {breaks,dp}=task;let index=breaks.length-1;
  let best=null;const row=dp[index];
  if(row)for(const candidate of row){if(candidate&&(!best||candidate.cost<best.cost))best=candidate;}
  if(!best)return null;
  const ends=[],costs=[];let node=best;
  while(index>0){
   if(!node||node.prev<0||node.prev>=index)return null;
   ends.push(index);costs.push(node.cost);
   const fit=node.prevFit;index=node.prev;
   if(index===0)break;
   // Archived rows are outside the search window. Decode only the one
   // predecessor actually visited by the chosen path.
   const history=task.history;
   if(history&&index<history.rows){
    const key=index*4+fit;let slot=key;
    // Sparse archives store only reachable states, in ascending slot order.
    // Binary search runs only during final backtracking, never scoring.
    if(history.slots){
     let lo=0,hi=history.slots.length;
     while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);if(history.slots[mid]<key)lo=mid+1;else hi=mid;}
     if(history.slots[lo]!==key)return null;
     slot=lo;
    }
    const link=history.links[slot],cost=history.costs[slot];
    if(!Number.isInteger(link)||link<0||!Number.isFinite(cost))return null;
    node={cost,prev:Math.floor(link/4),prevFit:link%4};
   }else node=dp[index]?.[fit];
  }
  if(ends.length<2)return null;
  return {ends:Uint32Array.from(ends.reverse()),costs:Float64Array.from(costs.reverse()),breakpoints:breaks.length,nodes:task.decomposition.nodes.length};
 }
 // Recompute every line from the untouched local geometry. Reject a malformed
 // path or any mismatching cumulative cost before publishing a canonical plan.
 function materializeWorkerPath(path,task){
  const {tokens,width,firstIndent:indent,options,breaks,prefix,decomposition}=task;
  if(!path||!(path.ends instanceof Uint32Array)||!(path.costs instanceof Float64Array)||
     path.ends.length<2||path.ends.length>4096||path.ends.length!==path.costs.length||
     path.breakpoints!==breaks.length||path.nodes!==decomposition.nodes.length)return null;
  let previous={cost:0,fit:1,flagged:false},j=0;const lines=[];
  for(let i=0;i<path.ends.length;i++){
   const k=path.ends[i],final=i===path.ends.length-1;
   if(k<=j||k>=breaks.length||k-j>144||final!==(k===breaks.length-1))return null;
   const from=breaks[j].i,to=breaks[k].i,goal=width-(j===0?indent:0);
   const m=lineMetrics(tokens,prefix,from,to,goal,final,options.align||'start',options.fontSize||20,options.allowTracking!==false,j===0?indent:0);
   if(!m||!Number.isFinite(m.badness)||(!final&&m.justify&&m.ratio>3)||
      (!final&&options.strictQuality&&!acceptableLine(m,options.fontSize||20)))return null;
   const node={cost:score(previous,m,breaks[k],final),fit:fitness(m),flagged:breaks[k].flagged,hyphenStreak:breaks[k].flagged?(previous.hyphenStreak||0)+1:0,ratio:m.ratio,metrics:m};
   if(node.cost!==path.costs[i])return null;
   lines.push(canonicalLineRecord(tokens,from,to,node,final));previous=node;j=k;
  }
  const plan={lines,breakpoints:breaks.length,cost:previous.cost,tolerance:3,nodes:decomposition.nodes.length,_tokens:tokens};
  return validStoredPlan(plan,tokens.length)?plan:null;
 }
 function advanceOptimization(task,budgetMs=8,deadlineMs=null){
  if(!task)return {finished:true,plan:null};
  const {tokens,width,firstIndent,options,breaks,prefix,dp,live}=task;
  const clock=typeof performance!=='undefined'&&performance.now?()=>performance.now():()=>Date.now();
  const deadline=Number.isFinite(deadlineMs)?deadlineMs:clock()+Math.max(.5,budgetMs);
  let examined=0;
  // Two reusable scoring records per slice; neither escapes into task.dp.
  const scratch=[{},{}];
  const widthLimit=width*1.22+35,alignment=options.align||'start',fontSize=options.fontSize||20,allowTracking=options.allowTracking!==false;
  while(task.k<breaks.length){
   const k=task.k,b=breaks[k],final=k===breaks.length-1;
   for(let j=task.j;j>=0&&k-j<=144;j--){
    task.j=j-1; // checkpoint AFTER this candidate, never score it twice
    const left=breaks[j];
    const rawWidth=prefix.w[b.i]-prefix.w[left.i];
    if(rawWidth>widthLimit && j<k-1){
     const contraction=(prefix.punctCap[b.i]-prefix.punctCap[left.i])+
      (prefix.punctFixed[b.i]-prefix.punctFixed[left.i])+
      (prefix.edgeCap[b.i]-prefix.edgeCap[left.i])+
      (prefix.sh[b.i]-prefix.sh[left.i]);
     // A suffix measured in isolation may be narrower than its prefix
     // difference. Allow the largest possible correction before pruning
     // all earlier candidates; the raw prefix remains nondecreasing.
     if(rawWidth-contraction-(prefix.shapeMaxShrink||0)>widthLimit){task.j=-1;break;}
    }
    if(live[j]){
     const reachable=dp[j];
     const goal=width-(j===0?firstIndent:0);
     const line=lineMetrics(tokens,prefix,left.i,b.i,goal,final,alignment,fontSize,allowTracking,j===0?firstIndent:0,true,scratch);
     if(line && Number.isFinite(line.badness) && (final || !line.justify || line.ratio<=3) &&
        (final||!options.strictQuality||acceptableLine(line,fontSize))){
      const nextFit=fitness(line);
      const targetRow=dp[k]||(dp[k]=[null,null,null,null]);
      const existing=targetRow[nextFit];
      let bestFit=-1,bestCost=existing?.cost;
      for(let f=0;f<4;f++){
       const previous=reachable[f];if(!previous)continue;
       const cost=score(previous,line,b,final,nextFit);
       if((!existing&&bestFit<0)||cost<bestCost){bestCost=cost;bestFit=f;}
      }
      if(bestFit>=0){
       const previous=reachable[bestFit];
       // A target row is never used as a predecessor until k advances.
       // Replace the fields of its provisional winner in place: earlier
       // candidates have no references to it, and snapshots clone the row.
       const streak=b.flagged?(previous.hyphenStreak||0)+1:0;
       if(existing){
        existing.cost=bestCost;existing.prev=j;existing.prevFit=bestFit;
        existing.hyphenStreak=streak;existing.ratio=line.ratio;Object.assign(existing.metrics,line);
       }else targetRow[nextFit]={cost:bestCost,prev:j,prevFit:bestFit,fit:nextFit,flagged:b.flagged,
        hyphenStreak:streak,ratio:line.ratio,metrics:{...line}};
       live[k]=1;
      }
     }
    }
    task.steps++;examined++;
    // Check time inside one long break-node, not only at its boundary.
    // Always complete >= one candidate per call, so tiny idle deadlines
    // cannot starve a partially solved paragraph.
    if((examined&15)===0 && clock()>=deadline){
     task.slices++;
     return {finished:false,task,examined};
    }
   }
   task.k++;task.j=task.k-1;
  }
  task.slices++;
  return {finished:true,plan:finishOptimization(task),examined};
 }
 // Only an already measured, unfinished numerical frontier may cross the
 // worker boundary. No document, styled runs, font loading, or DOM enters it.
 // Generate the worker from the same pure functions, not a second solver.
 let solverWorker=null,solverFlight=null,solverIdle=0,solverDisabled=false,solverSerial=0;
 function closeSolverWorker(disable=false){
  clearTimeout(solverIdle);solverIdle=0;
  if(disable)solverDisabled=true;
  if(solverWorker){solverWorker.terminate();solverWorker=null;}
  if(solverFlight)solverFlight.finish(null);
 }
 function getSolverWorker(){
  if(solverDisabled||typeof Worker!=='function'||typeof Blob!=='function'||typeof URL?.createObjectURL!=='function')return null;
  if(solverWorker)return solverWorker;
  let url;
  try{
   const declarations=[`const PUNCT_OPEN=new Set(${JSON.stringify([...PUNCT_OPEN])});`,
    `const PUNCT_CLOSE=new Set(${JSON.stringify([...PUNCT_CLOSE])});`,
    `const PUNCT_STOP=new Set(${JSON.stringify([...PUNCT_STOP])});`,
    `const MIXED_CJK_RATIOS=${JSON.stringify(MIXED_CJK_RATIOS)};`,
    `const first=${first.toString()};`,`const last=${last.toString()};`,
    `const isZhPunctuation=${isZhPunctuation.toString()};`];
   const code=['"use strict";',...declarations,...[fitMixedGlue,lineMetrics,acceptableLine,fitness,score,finishWorkerPath,advanceOptimization].map(f=>f.toString()),
    `const finishOptimization=finishWorkerPath;self.onmessage=({data:{id,task}})=>{try{task.pathOnly=true;const r=advanceOptimization(task,Infinity);const path=r.plan;self.postMessage({id,path},path?[path.ends.buffer,path.costs.buffer]:[]);}catch(e){self.postMessage({id,failed:true});}};`].join('\n');
   url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
   const w=new Worker(url);solverWorker=w;
   w.onmessage=e=>{if(solverWorker!==w)return;const f=solverFlight;if(!f||e.data?.id!==f.id)return;f.finish(e.data.failed?null:e.data.path);};
   w.onerror=e=>{if(solverWorker===w){e.preventDefault();closeSolverWorker(true);}};
   w.onmessageerror=()=>{if(solverWorker===w)closeSolverWorker(true);};
   return w;
  }catch(e){solverDisabled=true;return null;}
  finally{if(url)URL.revokeObjectURL(url);}
 }
 // The worker is path-only: precomputed edge flags replace text and source
 // offsets, and score-only lineMetrics never reads paint-only ink metadata.
 // Preserve the text/offset fallback if an older geometry has no edge flags.
 // Reuse two empty, read-only token shapes within each snapshot. Structured
 // clone preserves their identity; neither worker solver mutates tokens.
 function solverSnapshot(task){
  const hasFlags=!!task.prefix.edgeFlags,plain={},space={kind:'space'};
  const tokens=task.tokens.map(t=>{
   const isSpace=t.kind==='space';
   if(hasFlags&&!t.hyphenBreak&&!t.hyphenWidth&&!t.punctStart&&!t.punctKern&&
    !t.punctBase&&!t.punctAim&&!t.edgeKern&&!t.afterAuto&&!t.afterStretch&&
    !t.afterShrink&&!t.opticalEnd&&!t.opticalExtra)return isSpace?space:plain;
   const x=hasFlags?(isSpace?{kind:'space'}:{}):{text:t.text,kind:t.kind,start:t.start,end:t.end};
   if(t.hyphenBreak)x.hyphenBreak=t.hyphenBreak;
   if(t.hyphenWidth)x.hyphenWidth=t.hyphenWidth;
   if(t.punctStart)x.punctStart=t.punctStart;
   if(t.punctKern)x.punctKern=t.punctKern;
   if(t.punctBase)x.punctBase=t.punctBase;
   if(t.punctAim)x.punctAim=t.punctAim;
   if(t.edgeKern)x.edgeKern=t.edgeKern;
   if(t.afterAuto)x.afterAuto=t.afterAuto;
   if(t.afterStretch)x.afterStretch=t.afterStretch;
   if(t.afterShrink)x.afterShrink=t.afterShrink;
   if(t.opticalEnd)x.opticalEnd=t.opticalEnd;
   if(t.opticalExtra)x.opticalExtra=t.opticalExtra;
   return x;
  });
  const {st:unusedStretch,...prefix}=task.prefix;
  // Path-only workers need predecessor links for every row, and only the
  // score inputs for rows still in the exact 144-breakpoint search window.
  // Do not change the original local frontier, including its paint geometry.
  const oldest=Math.max(0,task.k-144),dp=new Array(task.dp.length).fill(null);
  // Old rows cannot be scored again, but their links and exact cumulative
  // costs are required for path reconstruction. Pack them into two fresh
  // transferable buffers; never detach the local fallback frontier.
  let history=null;
  if(oldest>1){
   let count=0;
   for(let i=1;i<oldest;i++){const row=task.dp[i];if(row)for(let f=0;f<4;f++)if(row[f])count++;}
   // Dense uses 48 bytes per row; sparse uses 16 per reachable state.
   // Require at least 25% savings to justify the extra lookup and buffer.
   const sparse=count*16<=oldest*48*.75,capacity=sparse?count:oldest*4;
   history={rows:oldest,links:new Int32Array(capacity),costs:new Float64Array(capacity)};
   if(sparse)history.slots=new Uint32Array(count);else history.links.fill(-1);
   let next=0;
   for(let i=1;i<oldest;i++){
    const row=task.dp[i];if(!row)continue;
    for(let f=0;f<4;f++){
     const node=row[f];if(!node)continue;
     const key=i*4+f,slot=sparse?next++:key;
     if(sparse)history.slots[slot]=key;
     history.links[slot]=node.prev*4+node.prevFit;history.costs[slot]=node.cost;
    }
   }
  }
  for(let i=history?oldest:0;i<=task.k&&i<task.dp.length;i++){
   const row=task.dp[i];if(!row)continue;
   dp[i]=row.map(node=>{
    if(!node)return null;
    const m=node.metrics;
    return {cost:node.cost,prev:node.prev,prevFit:node.prevFit,fit:node.fit,flagged:node.flagged,hyphenStreak:node.hyphenStreak,
     ...(m?{metrics:{justify:m.justify,ratio:m.ratio,cjkGaps:m.cjkGaps,cjkSpacing:m.cjkSpacing,
      spaces:m.spaces,naturalSpace:m.naturalSpace,wordSpacing:m.wordSpacing,missing:m.missing}}:{})};
   });
  }
  return {tokens,width:task.width,firstIndent:task.firstIndent,
   options:{align:task.options.align,fontSize:task.options.fontSize,allowTracking:task.options.allowTracking,strictQuality:task.options.strictQuality},
   decomposition:{nodes:{length:task.decomposition.nodes.length}},breaks:task.breaks,prefix,
   dp,history,live:task.live,k:task.k,j:task.j,steps:task.steps,slices:task.slices};
 }
 // A single flight avoids queueing background work ahead of a foreground
 // window. If unavailable, busy, cancelled, or timed out, retain the exact
 // original frontier and resume locally. No worker result touches the DOM.
 // Avoid cloning an almost-complete frontier for a cheap tail. The
 // estimate is deliberately conservative, not a time bound: actual work
 // still runs with the caller's existing cooperative deadline. A decision
 // is recomputed on the next slice, so an unexpectedly costly tail can
 // still be offloaded. No change to numerical traversal or pruning.
 function preferLocalSolverTail(task){
  const remaining=task.breaks.length-task.k;
  if(remaining>128||remaining<32||remaining*4>task.breaks.length)return false;
  const observed=Math.max(4,Math.ceil(task.steps/Math.max(1,task.k-1)));
  return remaining*observed<=2048;
 }
 function solvePendingInWorker(doc,signal){
  const state=cacheByDoc.get(doc),job=state?.refinement,pending=job?.pendingOptimization,task=pending?.task;
  if(state?.invalid||pending?.kind!=='solver'||!task||task.workerAttempted||task.tokens.length<160||task.breaks.length-task.k<32||signal?.aborted||solverFlight||preferLocalSolverTail(task))return null;
  task.workerAttempted=true;
  const w=getSolverWorker();if(!w)return null;
  clearTimeout(solverIdle);solverIdle=0;
  const id=++solverSerial;
  let snapshot;
  try{snapshot=solverSnapshot(task);}catch{solverIdle=setTimeout(()=>closeSolverWorker(),15000);return null;}
  return new Promise(resolve=>{
   let timeout=0;
   const abort=()=>closeSolverWorker();
   const finish=plan=>{
    clearTimeout(timeout);signal?.removeEventListener('abort',abort);
    if(solverFlight?.id===id)solverFlight=null;
    if(solverWorker)solverIdle=setTimeout(()=>closeSolverWorker(),15000);
    const current=cacheByDoc.get(doc)===state&&!state.invalid&&state.refinement===job&&job.pendingOptimization===pending&&!signal?.aborted;
    if(current&&plan&&typeof plan==='object')task.workerPath=plan;
    resolve(current&&!!task.workerPath);
   };
   solverFlight={id,finish,job};signal?.addEventListener('abort',abort,{once:true});
   timeout=setTimeout(()=>closeSolverWorker(true),2500);
   const transfer=snapshot.history?[snapshot.history.links.buffer,snapshot.history.costs.buffer]:[];
   if(snapshot.history?.slots)transfer.push(snapshot.history.slots.buffer);
   try{w.postMessage({id,task:snapshot},transfer);}catch(e){closeSolverWorker(true);}
  });
 }
 function optimize(tokens,width,firstIndent=0,options={}){
  const task=beginOptimization(tokens,width,firstIndent,options);
  if(!task)return null;
  // Preserve the former deadline policy for the initial synchronous pass:
  // an unfinished paragraph stays in native CSS text until idle refinement.
  const response=advanceOptimization(task,Math.max(20,options.timeBudgetMs??48));
  return response.finished?response.plan:null;
 }
 function refitExistingBreaks(tokens,previous,width,indent,options){
  // A few CSS pixels of width change usually do not justify rearranging
  // every Chinese line and rebuilding its DOM. Pretext-like metric reuse:
  // recompute glue for the previous breaks in O(number of tokens), no DP.
  // Constrain stable breaks to within six pixels of the original solution,
  // then require the same strict per-line justification and badness checks.
  // Wider changes still run the full DP.
  if(!previous?.optimizedLines?.length ||
     Math.abs(width-(previous.planOriginWidth??previous.fitWidth??0))>6)return null;
  // Width-only resizing retains the exact same measured glyph/token prefix.
  // This avoids O(paragraph length) reconstruction on every minor resize.
  const prefix=options.geometry?.prefix||summarize(tokens),old=previous.optimizedLines;
  const lines=[];
  for(let i=0;i<old.length;i++){
   const prior=old[i],final=i===old.length-1;
   const goal=width-(i===0?indent:0);
   const metrics=lineMetrics(tokens,prefix,prior.from,prior.to,goal,final,'justify',
    options.fontSize,options.allowTracking,i===0?indent:0);
   const rendered=metrics&&(metrics.width + (metrics.spaces||0)*(metrics.wordSpacing||0) +
    (metrics.glyphCount||0)*(metrics.tracking||0) + (metrics.cjkGaps||0)*(metrics.cjkSpacing||0));
   if(!metrics || (i<old.length-1 && !metrics.justify) ||
      (!final && metrics.badness>3500) || rendered>goal+1)return null;
   lines.push({...prior,ratio:metrics.ratio,justify:metrics.justify,width:metrics.width,goal,
    spaceCount:metrics.spaces,naturalSpace:metrics.naturalSpace,badness:metrics.badness,
    justifyMode:metrics.justifyMode,wordSpacing:metrics.wordSpacing,
    cjkSpacing:metrics.cjkSpacing,tracking:metrics.tracking,glyphCount:metrics.glyphCount,opticalEnd:metrics.opticalEnd||0,paintShift:metrics.paintShift||0,opticalChar:metrics.opticalChar||'',punctStart:metrics.punctStart||0,punctStartChar:metrics.punctStartChar||'',punctRatio:metrics.punctRatio||0,punctCompression:metrics.punctCompression||0,bracketRatio:metrics.bracketRatio||0,bracketCompression:metrics.bracketCompression||0});
  }
  return {lines,breakpoints:previous.breakpoints||0,tolerance:3,
   _tokens:tokens,stable:true};
 }
  function clipsPaint(style){
   return style.overflowX!=='visible'||style.overflowY!=='visible'||
    (style.clipPath&&style.clipPath!=='none')||
    (style.maskImage&&style.maskImage!=='none')||
    (style.webkitMaskImage&&style.webkitMaskImage!=='none')||
    (style.clip&&style.clip!=='auto')||
    /\b(?:paint|content|strict)\b/u.test(style.contain||'');
  }
 function selectEligible(p,win,text=p.textContent||''){
  const tag=p.localName;
  const isProseBlock=tag==='p'||tag==='li'||tag==='dd'||tag==='blockquote'||tag==='figcaption';
  if(!isProseBlock)return false;
  if(p.closest('[hidden],[aria-hidden="true"],[data-folio-popup-note="true"],pre,code,kbd,samp,table,svg,math,rt,ruby,button,script,style,aside,nav,[contenteditable]'))return false;
  // A caption may be under a figure, but a free-standing paragraph within
  // an image/figure group still belongs to the publisher's figure layout.
  if(tag!=='figcaption'&&p.closest('figure'))return false;
  // Reject short/oversized/unsupported-script blocks *before* querying any
  // computed styles or walking inline markup. Headings, short list items,
  // SICP code labels and note fragments often account for half the chapter.
  const minimum=tag==='p'?50:tag==='li'?65:75;
  if(text.length<minimum||text.length>MAX_PARAGRAPH||/[\u2028\u2029]/u.test(text)||
     /\p{Script=Arabic}|\p{Script=Hebrew}|[\u202a-\u202e\u2066-\u2069]/u.test(text))return false;
  const textOnly=p.childElementCount===0;
  if(p.hasAttribute('data-folio-kp')||(!textOnly && p.querySelector('img,svg:not(math svg),br,wbr,hr,button,input,textarea,select,figure,table,pre,[id]:not(a[data-folio-note-ref]),[contenteditable],iframe')))return false;
  if(!textOnly && p.querySelector('math[display="block"],math[id],math [id],math maction,math annotation-xml,.math-display,.displaymath,.equation,.katex-display,.MathJax_Display,mjx-container'))return false;
  if(!textOnly && p.querySelector('[style*="float"],[style*="position"],[style*="display"],[style*="white-space"]'))return false;
  // Only the deepest prose block is reflowed. In particular, a list's own
  // marker and nested list semantics remain entirely browser-controlled.
  if(!textOnly && tag!=='p' && p.querySelector('p,li,dd,blockquote,figcaption,ol,ul,dl,div,section'))return false;
  if(p.childElementCount>72)return false;
  // These live CSSOM objects are only used by the immediately following
  // synchronous preparation call, never put in a document cache or idle job.
  const inlineStyles=textOnly?null:new Map();
  for(const el of textOnly?[]:p.querySelectorAll('*')){
   if(el.closest('math') || (el.localName!=='ruby'&&el.closest('ruby')) || (el.matches('sup,sub')&&el.closest('a[data-folio-note-ref]')))continue;
   if(!el.matches('a,em,i,strong,b,small,span,cite,abbr,dfn,q,u,s,mark,time,font,var,code,kbd,samp,ruby'))return false;
   const inlineStyle=win.getComputedStyle(el);
   inlineStyles.set(el,inlineStyle);
   if(clipsPaint(inlineStyle))return false;
   if(el.matches('code,kbd,samp') && (el.querySelector('math,svg,img,br') || inlineStyle.display!=='inline'))return false;
   if(el.localName==='ruby' && el.querySelector('math,svg,img,br,table,div,p'))return false;
  }
  const cs=win.getComputedStyle(p);
  if(cs.display==='none'||cs.visibility==='hidden'||cs.direction!=='ltr'||cs.writingMode!=='horizontal-tb'||cs.whiteSpace!=='normal'||cs.float!=='none'||cs.position==='absolute'||cs.position==='fixed')return false;
  // Optical margins are only valid when *painted ink*, not merely the
  // layout box, can escape. overflow:visible is insufficient when the source
  // uses clip-path, CSS masking or paint containment. Preserve publisher
  // content by using Chromium's native layout instead of defeating masks.
  if(clipsPaint(cs))return false;
  // Only examine ancestors inside BODY; BODY/HTML clip whole page spreads
  // intentionally. A paint mask or clipping on a containing section is
  // dangerous even when the paragraph itself reports overflow:visible.
  for(let parent=p.parentElement;parent&&parent!==p.ownerDocument.body;parent=parent.parentElement){
   if(clipsPaint(win.getComputedStyle(parent)))return false;
  }
  if(tag==='li' && (cs.display!=='list-item'||cs.listStylePosition==='inside'))return false;
  if(tag==='figcaption' && cs.display!=='block')return false;
  if(!['start','left','justify','-webkit-auto'].includes(cs.textAlign))return false;
  if(cs.textTransform!=='none'||cs.textOverflow!=='clip'||cs.letterSpacing!=='normal'&&Math.abs(parseFloat(cs.letterSpacing)||0)>1)return false;
  const indent=parseFloat(cs.textIndent)||0;
  if(indent < -.1 || indent>Math.min(80,(parseFloat(cs.width)||550)*.22))return false;
  return {cs,inlineStyles};
 }
 function eligibleWithCache(p,win,key,available){
  // Avoid repeating structural querySelectorAll and descendant style checks
  // on pure column-width changes. This cache contains *no measured geometry*.
  const eligibilityCache=paragraphCachesForNode(p,p.ownerDocument).eligible;
  const original=eligibilityCache.get(p),text=p.textContent;
  if(original?.key===key && original.first===p.firstChild &&
     original.elements===p.childElementCount && original.text===text &&
     !p.hasAttribute('data-folio-kp'))return original.yes;
  const fresh=selectEligible(p,win,text||''),yes=!!fresh,cs=fresh?.cs;
  let measure=null;
  if(yes){
   const cssWidth=parseFloat(cs.width)||available;
   measure={widthOffset:Math.max(0,available-cssWidth),padding:(parseFloat(cs.paddingInlineStart)||0)+(parseFloat(cs.paddingInlineEnd)||0),
    border:(parseFloat(cs.borderInlineStartWidth)||0)+(parseFloat(cs.borderInlineEndWidth)||0),
    indent:parseFloat(cs.textIndent)||0,autoSpace:cs.textAutospace==='normal'};
  }
  eligibilityCache.set(p,{key,yes,measure,first:p.firstChild,elements:p.childElementCount,text});
  // A cache hit returns a boolean. Only a fresh check can supply CSSOM.
  return fresh||false;
 }
 function getRuns(p,win,fresh=null){
  // Plain-text paragraphs dominate novels. Avoid walking a DOM subtree or
  // querying each text node's parent style when there is only one text run.
  if(p.childNodes.length===1 && p.firstChild.nodeType===3){
   const node=p.firstChild,text=node.nodeValue;
   if(!text)return {text:'',runs:[]};
   const cs=fresh?.cs||win.getComputedStyle(p);
   if(!opticalInkFont(cs))return {text:'',runs:[]};
   return {text,runs:[{node,type:'text',start:0,end:text.length,
    font:`${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
    fontSize:parseFloat(cs.fontSize)||20,
    letterSpacing:parseFloat(cs.letterSpacing)||0,
    wordSpacing:parseFloat(cs.wordSpacing)||0,
    kerning:cs.fontKerning||'auto',display:cs.display,width:0}]};
  }
  const runs=[];let all='',unsupported=false;
  const styleMemo=new WeakMap();
  const append=(node,type)=>{
   const isAtom=type==='math'||type==='note'||type==='code'||type==='ruby';
   const target=isAtom?node:node.parentElement;
   const content=type==='math'?ATOM:type==='note'?NOTE_ATOM:type==='code'?CODE_ATOM:type==='ruby'?RUBY_ATOM:node.nodeValue;
   if(!content)return;
   let style=styleMemo.get(target);
   if(!style){
    const cs=(target===p?fresh?.cs:fresh?.inlineStyles?.get(target))||win.getComputedStyle(target);
    // Sibling runs share these scalar values within this read-only walk.
    style={font:`${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
     fontSize:parseFloat(cs.fontSize)||20,letterSpacing:parseFloat(cs.letterSpacing)||0,
     wordSpacing:parseFloat(cs.wordSpacing)||0,kerning:cs.fontKerning||'auto',display:cs.display,supported:!!opticalInkFont(cs)};
    styleMemo.set(target,style);
   }
   if(type==='text'&&!style.supported){unsupported=true;return;}
   let atomWidth=0;
   if(isAtom){
    const rect=node.getBoundingClientRect();
    atomWidth=rect.width;
    // A ruby phrase that wrapped onto multiple lines in native layout must yield to browser layout.
    if(type==='ruby'&&(!Number.isFinite(atomWidth)||atomWidth<1||rect.height>(style.fontSize||20)*3.8)){unsupported=true;return;}
   }
   const start=all.length;all+=content;
   const previous=runs[runs.length-1];
   // Adjacent text siblings under one parent are one shaping context in
   // normal inline layout. Keep the original runs for cloning, but mark
   // this exact boundary for joined Canvas measurement within a token.
   const joinPrevious=type==='text'&&previous?.type==='text'&&
    previous.node.nextSibling===node&&previous.node.parentElement===target;
   runs.push({node,type,start,end:all.length,font:style.font,fontSize:style.fontSize,joinPrevious,
    letterSpacing:style.letterSpacing,wordSpacing:style.wordSpacing,
    kerning:style.kerning,display:style.display,width:atomWidth});
  };
  const visit=(element)=>{
   for(const child of element.childNodes){
    if(unsupported)return;
    if(child.nodeType===3)append(child,'text');
    else if(child.nodeType===1){
     if(child.localName==='math')append(child,'math');
     else if(child.localName==='ruby')append(child,'ruby');
     else if(child.localName==='a'&&child.hasAttribute('data-folio-note-ref'))append(child,child.hasAttribute('data-folio-word-ref')||child.querySelector('ruby')?'ruby':'note');
     else if(['code','kbd','samp'].includes(child.localName))append(child,'code');
     else visit(child);
    }
   }
  };
  visit(p);
  return unsupported?{text:'',runs:[]}:{text:all,runs};
 }
 function makeMeasurer(doc,runs){
  let metricsCache=metricsCacheByDoc.get(doc);
  if(!metricsCache){metricsCache=new MetricCache(METRIC_WIDTH_ENTRIES,METRIC_WIDTH_BYTES,96);metricsCacheByDoc.set(doc,metricsCache);}
  let inkMetricsCache=inkMetricsCacheByDoc.get(doc);
  if(!inkMetricsCache){inkMetricsCache=new MetricCache(METRIC_INK_ENTRIES,METRIC_INK_BYTES,160);inkMetricsCacheByDoc.set(doc,inkMetricsCache);}
  let discretionaryShapes=discretionaryShapesByDoc.get(doc);
  if(!discretionaryShapes){
   discretionaryShapes=new BoundedReusableCache(MAX_DISCRETIONARY_SHAPES,MAX_DISCRETIONARY_SHAPE_BYTES,
    (key,value)=>2*key.length+160+(value.prefix?.byteLength||0)+
     (value.corrections?.reduce((bytes,row)=>bytes+(row?.byteLength||0)+24,0)||0));
   discretionaryShapes.hits=0;discretionaryShapes.misses=0;
   discretionaryShapesByDoc.set(doc,discretionaryShapes);
  }
  let ctx=measureContexts.get(doc);
  if(!ctx){
   // Bind the detached canvas to the chapter iframe's own document so
   // measureText() resolves doc.fonts (bundled Libertinus Serif, EB Garamond,
   // and embedded EPUB @font-face rules) rather than the parent window's fonts.
   ctx=doc.createElement('canvas').getContext('2d');
   if(ctx)measureContexts.set(doc,ctx);
  }
  if(!ctx)return null;
  let lastFont='',lastKerning='',failed=false;
  // Share the paint proof's binding check with the actual solver. A failed
  // assignment must never seed a width or ink cache under a different font.
  const readMetrics=(text,run)=>{
   if(failed)return null;
   try{
    if(lastFont!==run.font||lastKerning!==run.kerning){
     if(!bindOpticalInkFont(ctx,run.font,run.kerning)){failed=true;return null;}
     lastFont=run.font;lastKerning=run.kerning;
    }
    const m=ctx.measureText(text);
    if(!Number.isFinite(m.width)||m.width<0){failed=true;return null;}
    return m;
   }catch{failed=true;return null;}
  };
  // When measurement resumes after an idle yield, another paragraph may
  // have used this document's Canvas context. Force font/kerning rebind on
  // each slice, even if this measurer remembers the previous run's font.
  const reset=()=>{lastFont='';lastKerning='';};
  // Share raw Canvas metrics within the current document only. Seed ink
  // for Chinese punctuation that the optical path is likely to request.
  // A run's style is fixed for this measurement session. Reuse its exact
  // cache-key prefix across tokens and cooperative slices, without sharing
  // metric values across documents or changing the existing key format.
  const prefixes=new Map();
  const prefixesFor=run=>{let entry=prefixes.get(run);if(!entry){
   const ink=run.font+'|'+run.kerning+'|'+run.letterSpacing+'|';
   entry={ink,width:ink+run.wordSpacing+'|'};prefixes.set(run,entry);
  }return entry;};
  const single=runs.length===1?prefixesFor(runs[0]):null;
  const inkKeyFor=(run,letter)=>(single||prefixesFor(run)).ink+letter;
  const rememberInk=(key,m,run)=>{
   const advance=m.width;
   if(!Number.isFinite(advance)||advance<0||!Number.isFinite(m.actualBoundingBoxRight)||!Number.isFinite(m.actualBoundingBoxLeft))return null;
   // Canvas bounds can extend beyond the glyph advance (e.g. italic Han
   // or a proportional quotation mark). Keep those negative side bearings:
   // an overhang consumes the neighbouring glyph's empty bearing. Clamping
   // both sides to zero would overstate the safe pair contraction.
   const ink={advance,left:Math.min(advance,-m.actualBoundingBoxLeft),
    right:Math.min(advance,advance-m.actualBoundingBoxRight),fontSize:run.fontSize||20};
   inkMetricsCache.set(key,ink);return ink;
  };
  const measure=(t,run)=>{
   const key=(single||prefixesFor(run)).width+t;
   const cached=metricsCache.get(key);if(cached!==undefined)return cached;
   // Single BMP glyphs have no internal shaping/spacing boundaries.
   const inkKey=run.type==='text'&&t.length===1?inkKeyFor(run,t):null;
   const priorInk=inkKey?inkMetricsCache.get(inkKey):null;
   let raw;
   if(priorInk)raw=priorInk.advance;
   else{
    const m=readMetrics(t,run);if(!m)return NaN;raw=m.width;
    if(inkKey&&isZhPunctuation(t))rememberInk(inkKey,m,run);
   }
   const result=Math.max(0,raw + (run.letterSpacing?run.letterSpacing*Math.max(0,glyphLength(t)-1):0)
    +(run.wordSpacing && t.includes(' ')?run.wordSpacing*(t.match(/ /g)||[]).length:0));
   if(!Number.isFinite(result)){failed=true;return NaN;}
   metricsCache.set(key,result);return result;
  };
  let cursor=0,probeCursor=0;
  const runAt=offset=>{
   const last=runs.length-1;
   const matches=i=>i>=0&&i<=last&&(i===0||runs[i-1].end<=offset)&&(i===last||runs[i].end>offset);
   if(matches(probeCursor))return runs[probeCursor];
   if(matches(cursor)){probeCursor=cursor;return runs[cursor];}
   if(matches(probeCursor+1))return runs[++probeCursor];
   if(matches(cursor+1)){probeCursor=cursor+1;return runs[probeCursor];}
   if(matches(probeCursor-1))return runs[--probeCursor];
   let lo=0,hi=runs.length;
   if(hi>1)while(lo<hi){const mid=(lo+hi)>>1;if(runs[mid].end<=offset)lo=mid+1;else hi=mid;}
   probeCursor=Math.min(lo,last);return runs[probeCursor];
  };
  const get=(start,end,collapsedSpace=false)=>{
   // The ordinary token walk is forward-only. A caller probing a previous
   // offset must nevertheless not silently measure the wrong run.
   if(cursor>0&&start<runs[cursor].start){
    runAt(start);cursor=probeCursor;
   }
   while(cursor<runs.length-1 && runs[cursor].end<=start)cursor++;
   if(collapsedSpace)return measure(' ',runs[cursor]);
   let at=start,idx=cursor,width=0;
   while(at<end&&idx<runs.length){
    const r=runs[idx];let until=Math.min(end,r.end);
    if(until>at){
     if(r.type==='math'||r.type==='note'||r.type==='code'||r.type==='ruby')width+=r.width;
     else{
      let segment=r.node.nodeValue.slice(Math.max(0,at-r.start),until-r.start);
      // Do not insert artificial shaping/letter-spacing breaks merely
      // because an EPUB parser split one parent's text into siblings.
      // Never cross an element, atom, token end or differing style.
      while(until<end&&idx+1<runs.length){
       const next=runs[idx+1];
       if(!next.joinPrevious||next.type!=='text'||next.start!==until||
          next.font!==r.font||next.kerning!==r.kerning||
          next.letterSpacing!==r.letterSpacing||next.wordSpacing!==r.wordSpacing)break;
       until=Math.min(end,next.end);segment+=next.node.nodeValue.slice(0,until-next.start);idx++;
      }
      width+=measure(segment,r);
     }
    }
    at=until;idx++;
   }
   return width;
  };
  get.reset=reset;
  get.failed=()=>failed;
  get.runAt=runAt;
  get.discretionaryShapes=discretionaryShapes;
  // Repeated discretionary words need the same triangular shape table.
  // Only cache words wholly inside a single text run; a styled or atomic
  // boundary can affect shaping even when the visible text is identical.
  get.discretionaryKey=(tokens,first,count)=>{
   const start=tokens[first].start,end=tokens[first+count-1].end,run=runAt(start);
   if(run?.type!=='text'||start<run.start||end>run.end)return null;
   const word=run.node.nodeValue.slice(start-run.start,end-run.start);
   const ends=[];for(let i=0;i<count;i++)ends.push(tokens[first+i].end-start);
   const key=JSON.stringify([run.font,run.kerning,run.letterSpacing,run.wordSpacing,word,ends]);
   return key.length<=1024?key:null;
  };
  get.ink=(offset,letter)=>{
   const run=runAt(offset);
   if(run?.type!=='text')return null;
   const inkKey=inkKeyFor(run,letter);
   const cachedInk=inkMetricsCache.get(inkKey);if(cachedInk!==undefined)return cachedInk;
   // Preserve the signed left bound and original finite-metrics guard.
   const m=readMetrics(letter,run);return m?rememberInk(inkKey,m,run):null;
  };
  get.glyph=(offset,letter)=>{
   // Thousands of hyphenation and punctuation measurements may occur in
   // heavily marked-up books. Resolve the styled run in O(log n), with no
   // repeated linear scan of all emphasized/linked fragments.
   return measure(letter,runAt(offset));
  };
  return get;
 }
 // One small triangular table per discretionary word. Prefix increments
 // are nonnegative and sum to the full shaped word; each interior start
 // stores only the correction needed for its possible line endings.
 function measureDiscretionaryWord(tokens,firstIndex,measure){
  const count=tokens[firstIndex]?.shapeCount;
  if(!Number.isInteger(count)||count<2||count>12||firstIndex+count>tokens.length)return false;
  if(measure.failed())return false;
  const key=measure.discretionaryKey?.(tokens,firstIndex,count)??null;
  const shapeCache=key===null?null:measure.discretionaryShapes;
  const cached=shapeCache?.get(key)||null;
  if(shapeCache){if(cached)shapeCache.hits++;else shapeCache.misses++;}
  if(cached){
   // Immutable tables are shared across paragraphs in this EPUB document.
   // BoundedReusableCache.get already refreshes their LRU position.
   for(let i=0;i<count;i++){
    const token=tokens[firstIndex+i];
    token.shapeAdvance=cached.prefix[i+1]-cached.prefix[i];
    token.shapeCorrection=cached.corrections[i]||null;
   }
   return true;
  }
  const prefix=new Float64Array(count+1),corrections=new Array(count);
  for(let j=1;j<=count;j++){
   const width=measure(tokens[firstIndex].start,tokens[firstIndex+j-1].end);
   if(!Number.isFinite(width)||width<prefix[j-1])return false;
   prefix[j]=width;
  }
  for(let i=1;i<count;i++){
   const row=new Float64Array(count-i);let nonzero=false;
   for(let j=i+1;j<=count;j++){
    const width=measure(tokens[firstIndex+i].start,tokens[firstIndex+j-1].end);
    if(!Number.isFinite(width)||width<0)return false;
    const delta=width-(prefix[j]-prefix[i]);row[j-i-1]=delta;
    if(delta!==0)nonzero=true;
   }
   if(nonzero)corrections[i]=row;
  }
  for(let i=0;i<count;i++){
   const token=tokens[firstIndex+i];
   token.shapeAdvance=prefix[i+1]-prefix[i];
   token.shapeCorrection=corrections[i]||null;
  }
  if(measure.failed())return false;
  if(key!==null)shapeCache?.set(key,{prefix,corrections});
  return true;
 }
 function populateWidths(tokens,text,runs,doc,autoSpace=false,language='',startToken=0,endToken=tokens.length,session=null){
  const measure=session?.measure||makeMeasurer(doc,runs);if(!measure)return false;
  // The same OffscreenCanvas may be used by another paragraph between idle
  // batches. Rebind its font on the first cache miss of each resumed batch.
  if(session)measure.reset();
  const fontSize=runs[0]?.fontSize||20;
  const traditionalChinese=session?session.traditionalChinese:
   /^zh[-_]?(?:Hant|TW|HK|MO)(?:[-_]|$)/i.test(language);
  const chinesePunctuation=session?session.chinesePunctuation:
   !/^(?:ja|ko)(?:[-_]|$)/i.test(language) &&
   (/^zh(?:[-_]|$)/i.test(language)||/\p{Script=Han}/u.test(text));
  // Each token's Canvas/ink geometry depends only on its run and immediate
  // neighbour, so measuring [startToken,endToken) is identical to the full
  // pass. This lets idle refinement yield *before* the DP stage as well.
  for(let i=startToken;i<Math.min(endToken,tokens.length);i++){
   if(measure.failed())return false;
   const t=tokens[i];
   // A source sequence of spaces/tabs/newlines is one rendered space in
   // white-space:normal, not the sum of its original character advances.
   if(t.shapeCount){
    if(t.shapeIndex===0||!Number.isFinite(t.shapeAdvance)){
     if(!measureDiscretionaryWord(tokens,i-t.shapeIndex,measure))return false;
    }
    t.width=t.shapeAdvance;
   }else t.width=measure(t.start,t.end,t.kind==='space' && /^[ \t\n\r\f]+$/u.test(t.text));
   if(t.hyphenBreak){t.hyphenWidth=measure.glyph(t.end-1,'‐');}
   if(measure.failed())return false;
   // Only source text may protrude. Inline math/code/noterefs are opaque boxes.
   // A chosen line-ending punctuation is wrapped *once* at rendering time;
   // Canvas supplies the width discount already here, without DOM reads.
   const edge=last(t.text),fraction=OPTICAL_END.get(edge)||0;
   if(fraction && !t.hyphenBreak && !(traditionalChinese && isZhPunctuation(edge)) && (t.kind==='western'||t.kind==='cjk')){
    // Optical alignment removes only provable *empty* trailing advance,
    // never the ink itself. Halfwidth ASCII punctuation retains the earlier
    // tiny trim. A fullwidth Chinese stop/comma typically contains ~0.5em
    // of blank right bearing; allowing a bounded fraction of that space
    // brings the visible mark substantially closer to the column edge.
    // Reserve at least 0.09em of whitespace to absorb Canvas/DOM variation.
    const ink=chinesePunctuation && isZhPunctuation(edge)?measure.ink(t.end-edge.length,edge):null;
    const localEm=ink?.fontSize||fontSize;
    const outerLimit=ink ? localEm*(PUNCT_STOP.has(edge)?.36:.27) : fontSize*.055;
    const emptyBearing=ink?Math.max(0,ink.right-localEm*.09):outerLimit;
    t.opticalEnd=Math.max(0,Math.min(outerLimit,emptyBearing,
     (ink?.advance||measure.glyph(t.end-edge.length,edge))*fraction));
    t.opticalChar=edge;
    // Move the margin *past* otherwise unused glyph bearings so the final
    // Han character can approach the common text edge. Only a small, capped
    // part of actual punctuation ink may project outside the measure. Closing
    // brackets/quotes get much less allowance than commas and periods.
    // Do not scale/reposition glyphs or apply this to Western punctuation.
    // Keep the actual trailing ink bearing for optical edge alignment.
    // A fullwidth comma's ink can stop 10-15px short of its advance edge;
    // layout-margin trimming alone cannot make its visible ink align.
    t.opticalInkRight=ink&&!traditionalChinese?ink.right:0;
    const inkHang=ink&&!traditionalChinese?HANG_END_INK.get(edge)||0:0;
    const maxTotal=inkHang>0?Math.min(ink.advance*.92,
      ink.right+localEm*inkHang,localEm*.91):t.opticalEnd;
    t.opticalExtra=Math.max(0,maxTotal-t.opticalEnd);
   }else {t.opticalEnd=0;t.opticalExtra=0;t.opticalInkRight=0;}

   if(t.kind==='space'){
    t.stretch=Math.max(1,t.width*.65);
    t.shrink=Math.max(.4,t.width*.32);
   }
   // Opening marks may have leading side bearings. Trim those from a line
   // start only; the same source mark retains its normal advance internally.
   const opening=first(t.text);
   if(chinesePunctuation && t.kind==='cjk' && t.text===opening && PUNCT_OPEN.has(opening)){
    const ink=measure.ink(t.start,opening);
    // Trim leading empty side-bearing, allowing only a tiny optically useful
    // projection of actual ink. The paragraph's first-line indent is kept;
    // on continuation lines the projection is limited to a few CSS pixels.
    // Traditional Chinese horizontal glyphs retain a conservative ink limit.
    const protrusion=(HANG_START_INK.get(opening)||0)*(traditionalChinese?.45:1);
    t.punctStart=ink?Math.max(0,Math.min(ink.advance*.68,
      ink.left+ink.fontSize*protrusion,ink.fontSize*.62)):0;
   }
   const next=tokens[i+1];if(!next)continue;
   if(chinesePunctuation && t.kind==='cjk' && next.kind==='cjk' &&
      t.text===edge && next.text===first(next.text) && t.end===next.start){
    const punctPair=isZhPunctuation(edge)&&isZhPunctuation(next.text);
    const hanToOpen=isIdeographToken(t)&&PUNCT_OPEN.has(next.text);
    const closeToHan=PUNCT_CLOSE.has(edge)&&isIdeographToken(next);
    if(punctPair||hanToOpen||closeToHan){
     const a=measure.ink(t.start,edge),b=measure.ink(next.start,next.text);
     if(a&&b){
      const localEm=Math.min(a.fontSize,b.fontSize);
      if(punctPair){
       // Two punctuation marks: move unused ink-side bearings together,
       // within a category-sensitive cap. Neither glyph is distorted.
       const safe=a.right+b.left-localEm*punctuationClearance(edge,next.text);
       t.punctKern=Math.max(0,Math.min(localEm*punctuationPairCap(edge,next.text),safe));
       // An opening quote after ，/。/、 should never retain its full
       // double side-bearing merely because the line has room to spare.
       // Keep the rest of the compression elastic and font-sensitive.
       if(PUNCT_STOP.has(edge)&&PUNCT_OPEN.has(next.text))
        t.punctBase=Math.min(t.punctKern,localEm*STOP_OPEN_BASE);
       t.punctAim=Math.max(0,t.punctKern-(t.punctBase||0))*punctuationPreference(edge,next.text);
      }else{
       // Han《book》Han: very lightly shorten the outer *empty* bracket
       // side-bearing, not the mark's inner side beside its quoted content.
       // These boundaries are optional and cheaper than changing Han spacing.
       const emptySide=hanToOpen?b.left:a.right;
       const hanSide=hanToOpen?a.right:b.left;
       const safe=emptySide+hanSide-localEm*BRACKET_TEXT_CLEARANCE;
       t.edgeKern=Math.max(0,Math.min(localEm*BRACKET_TEXT_CAP,safe));
      }
     }
    }
   }
   // CSS Text 4 text-autospace:normal inserts 1/8-em inter-script spacing
   // between Han and adjacent Latin/digit runs. This is visible in Chromium
   // Range geometry but absent from Canvas per-token advances. The older
   // 1/4-em estimate systematically over-counted mixed-script line widths.
   if(autoSpace && t.kind!=='space' && next.kind!=='space' &&
      (((HAN.test(last(t.text)) || HAN_VARIANT.test(t.text)) && autoLatinEdge(next.text,true)) ||
       (HAN.test(first(next.text)) && autoLatinEdge(t.text,false)))){
    t.afterAuto=(measure.runAt(t.start)?.fontSize||fontSize)*.125;
   }
   if(isIdeographToken(t) && isIdeographToken(next) && breakAfter(t,next)?.kind==='ideographic'){
    // Full-width CJK glyphs have no natural inter-ideograph glue. Only add
    // bounded *positive* spacing between true ideographs. Never distribute
    // the extra gap before punctuation or across Latin characters.
    t.afterStretch=fontSize*.145;
    t.afterShrink=fontSize*.025;
   }
  }
  return !measure.failed();
 }
 // The initial Canvas measurement of a long paragraph used to run as one
 // uninterrupted task even after v95.21 made its DP phase cooperative.
 // Measure at most a small contiguous token batch before checking time. The
 // same populateWidths() function is used by both the normal and the sliced
 // paths; punctuation optical geometry and original source stay identical.
 function advanceMeasurement(task,budgetMs=6,deadlineMs=null){
  // Build the measuring closure once per paragraph rather than once for each
  // 32-token idle batch. The closure keeps run boundaries and per-document
  // glyph maps; all source-dependent geometry remains exactly measured.
  if(!task.session){
   const measure=makeMeasurer(task.doc,task.runs);
   if(!measure)return {finished:true,failed:true};
   task.session={measure,
    traditionalChinese:/^zh[-_]?(?:Hant|TW|HK|MO)(?:[-_]|$)/i.test(task.language),
    chinesePunctuation:!/^(?:ja|ko)(?:[-_]|$)/i.test(task.language) &&
      (/^zh(?:[-_]|$)/i.test(task.language)||/\p{Script=Han}/u.test(task.text))};
  }
  const clock=typeof performance!=='undefined'&&performance.now?()=>performance.now():()=>Date.now();
  const deadline=Number.isFinite(deadlineMs)?deadlineMs:clock()+Math.max(.5,Number(budgetMs)||6);
  const {tokens,text,runs,doc,autoSpace,language}=task;
  let blocks=0;
  while(task.cursor<tokens.length){
   const end=Math.min(tokens.length,task.cursor+32);
   if(!populateWidths(tokens,text,runs,doc,autoSpace,language,task.cursor,end,task.session))
    return {finished:true,failed:true};
   task.cursor=end;blocks++;
   // Do not schedule a redundant idle turn after the final batch.
   if(task.cursor>=tokens.length)break;
   // The token loop is deterministic. Complete a full 32-token batch before
   // yielding; never return without making progress even on a busy main thread.
   if(clock()>=deadline){task.slices++;return {finished:false,measured:task.cursor};}
  }
  task.slices++;
  return {finished:true,measured:task.cursor};
 }
 // Range.cloneContents() drops an inline ancestor when a line begins and
 // ends in one of its text nodes. That silently changes Latin words from the
 // English font to the Chinese fallback! Clone the exact *ancestor chain*
 // for each text run instead, joining adjacent runs with common ancestors.
 // Apply identical priority during creation, retargeting and overflow repair.
 function setGlueSpacing(node,spacing){
  node.style.setProperty('width',Math.max(0,spacing).toFixed(4)+'px','important');
  node.style.setProperty('margin-inline-start',Math.min(0,spacing).toFixed(4)+'px','important');
 }
 function setTrackSpacing(node,spacing){
  node.style.setProperty('letter-spacing',spacing.toFixed(4)+'px','important');
  node.style.setProperty('margin-inline-end','0px','important');
 }
 function cloneInlineRange(doc,p,runs,start,end,gaps=[]){
  const fragment=doc.createDocumentFragment();
  // Plain, directly owned text needs neither ancestor reconstruction nor
  // a gap walker. Keep the same text-node boundaries as the general path.
  if(!gaps.length&&runs.length===1){
   const run=runs[0];
   if(run.type==='text'&&run.node.parentElement===p){
    const from=Math.max(start,run.start)-run.start;
    const to=Math.min(end,run.end)-run.start;
    if(to>from)fragment.appendChild(doc.createTextNode(run.node.nodeValue.slice(from,to)));
    return fragment;
   }
  }
  let originalStack=[],copyStack=[],gapIndex=0;
  const appendGap=(pos)=>{
   const gap=gaps[gapIndex];if(!gap||gap.pos!==pos)return;
   // Ignore out-of-line records but always consume the matching entry.
   // Otherwise an unexpected boundary gap stalls the caller's while loop.
   if(pos<=start||pos>=end){gapIndex++;return;}
   // Native inline box: geometry is exact, no visible or textual Unicode
   // space is introduced. Selection, textContent and dict lookup survive.
   const spacer=doc.createElement('span');
   spacer.className=gap.kind==='punct'?'folio-kp-punct-kern':gap.kind==='edge'?'folio-kp-punct-kern folio-kp-bracket-edge':'folio-kp-ideograph-glue';
   spacer.setAttribute('aria-hidden','true');
   // Synthetic glue geometry belongs to the solver, not publisher span CSS.
   setGlueSpacing(spacer,gap.width);
   (copyStack.at(-1)||fragment).appendChild(spacer);
   gapIndex++;
  };
  // Find the first intersecting original styled run in O(log n), rather than
  // rescanning all earlier runs for every output line.
  let lo=0,hi=runs.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(runs[mid].end<=start)lo=mid+1;else hi=mid;}
  for(let runIndex=lo;runIndex<runs.length;runIndex++){
   const run=runs[runIndex];
   if(run.start>=end)break;
   const from=Math.max(start,run.start)-run.start;
   const to=Math.min(end,run.end)-run.start;
   if(to<=from)continue;
   let el=run.node.parentElement,target=fragment;
   if(el===p){
    // Direct paragraph children have no ancestor chain to allocate or reverse.
    // Clear the previous inline branch so a later nested run starts afresh.
    originalStack.length=0;copyStack.length=0;
   }else if(originalStack.length && originalStack.at(-1)===el){
    // Consecutive runs in the same inline branch already have a clone.
    target=copyStack.at(-1);
   }else{
    const parents=[];
    while(el && el!==p){parents.push(el);el=el.parentElement;}
    if(el!==p)return null;
    parents.reverse();
    let same=0;
    while(same<parents.length&&same<originalStack.length&&parents[same]===originalStack[same])same++;
    originalStack.length=same;copyStack.length=same;
    for(let i=same;i<parents.length;i++){
     const cloned=parents[i].cloneNode(false);
     (i?copyStack[i-1]:fragment).appendChild(cloned);
     originalStack.push(parents[i]);copyStack.push(cloned);
    }
    target=copyStack.at(-1)||fragment;
   }
   if(run.type==='math'||run.type==='note'||run.type==='code'||run.type==='ruby'){
    target.appendChild(run.node.cloneNode(true));
    continue;
   }
   const source=run.node.nodeValue;
   let at=from;
   while(gapIndex<gaps.length && gaps[gapIndex].pos<=run.start+to){
    const local=gaps[gapIndex].pos-run.start;
    if(local<at){gapIndex++;continue;}
    // Dense Chinese text can have many sequential ideographic glue nodes.
    // Represent a stretch of them with ONE tracked inline span. The negative
    // terminal margin cancels letter-spacing after its final glyph, leaving
    // precisely the same N-1 adjustable gaps with far fewer DOM children.
    // Confine this to BMP ideographs in a single original text node: nested
    // emphasis, supplementary graphemes and punctuation keep atomic spans.
    let count=0;
    const width=gaps[gapIndex].width;
    if(gaps[gapIndex].kind!=='punct' && local>at && local<to && local>=1 &&
       IDEOGRAPH.test(source[local-1]) && IDEOGRAPH.test(source[local])){
     let boundary=local, idx=gapIndex;
     // The initial pair is already verified; each consecutive pair shares
     // the verified right glyph of its predecessor as its left glyph.
     while(idx<gaps.length && boundary<to &&
       gaps[idx].pos===run.start+boundary &&
       Math.abs(gaps[idx].width-width)<.002 &&
       (boundary===local||IDEOGRAPH.test(source[boundary]))){
      count++;boundary++;idx++;
     }
     // The final BMP base can still be followed by a combining mark or
     // variation selector. Do not split that grapheme into separate nodes.
     const suffix=source.codePointAt(boundary);
     if(count>=3 && Math.abs(run.letterSpacing||0)<.001 &&
        (suffix===undefined||!/[\p{M}\u200d]/u.test(String.fromCodePoint(suffix)))){
      const begin=local-1;
      if(begin>at)target.appendChild(doc.createTextNode(source.slice(at,begin)));
      const cluster=doc.createElement('span');cluster.className='folio-kp-cjk-track';
      // A tracked inline span with N ideographs paints an unwanted EXTRA
      // letter-spacing after glyph N. Chromium includes that invisible final
      // advance in scrollWidth even if margin-inline-end cancels line layout.
      // Track only the first N-1 glyphs, letting their *last* spacing form
      // the genuine gap before an ordinary final glyph. Same visual positions
      // and N-1 elastic spaces, but no phantom terminal overflow or repair.
      setTrackSpacing(cluster,width);
      cluster.textContent=source.slice(begin,boundary-1);
      target.appendChild(cluster);
      target.appendChild(doc.createTextNode(source.slice(boundary-1,boundary)));
      at=boundary;gapIndex+=count;continue;
     }
    }
    if(local>at)target.appendChild(doc.createTextNode(source.slice(at,local)));
    appendGap(gaps[gapIndex].pos);
    at=local;
   }
   if(to>at)target.appendChild(doc.createTextNode(source.slice(at,to)));
  }
  return fragment;
 }
 function anchorInfo(anchor,p){
  if(!anchor?.node || !p.contains(anchor.node))return null;
  try{
   const r=p.ownerDocument.createRange();r.selectNodeContents(p);
   r.setEnd(anchor.node,anchor.kind==='element'?0:Math.min(anchor.offset||0,anchor.node.length||0));
   return {paragraph:p,offset:r.toString().length,kind:anchor.kind};
  }catch{return null;}
 }
 function restoreAnchor(remembered){
  if(!remembered?.paragraph?.isConnected)return null;
  const p=remembered.paragraph;
  const walk=p.ownerDocument.createTreeWalker(p,NodeFilter.SHOW_TEXT);
  let remaining=remembered.offset,tail=null;
  while(walk.nextNode()){
   const n=walk.currentNode;
   if(n.length>remaining)return {doc:p.ownerDocument,node:n,offset:remaining};
   remaining-=n.length;tail=n;
  }
  // A caret exactly after the paragraph's last grapheme is a valid DOM
  // position. Returning length-1 quietly moves reading/search anchors one
  // UTF-16 unit backward (or into a surrogate pair) after a quality toggle.
  return tail?{doc:p.ownerDocument,node:tail,offset:tail.length}:null;
 }
 // Atomic quality is a transaction: source text alone is insufficient to
 // certify prepared fragments if a styled run or ancestor has changed.
 // Observe only while the detached atomic job is active. Page translation
 // is the sole permitted body style change; all other source changes abort.
 // DOM observers do not see insertRule/deleteRule, CSSStyleRule.style,
 // adoptedStyleSheets or FontFaceSet mutations. Certify the observable CSSOM
 // and face set on each synchronous slice, then again before committing.
 // Exact strings and identities avoid collisions. Unreadable/oversized CSS
 // is not a proof of equality: keep the original native layout in that case.
 // Capture once, then compare the same exact record stream in place. A
 // matching prefix already obeys the capture's size bound. Never allocate
 // another snapshot or read the remaining CSS/fonts after a mismatch.
 const ATOMIC_FACE_FIELDS=['family','style','weight','stretch','unicodeRange','variant','featureSettings','variationSettings','display','ascentOverride','descentOverride','lineGapOverride','sizeAdjust','status'];
 function atomicEnvironment(doc,expected=null){
  try{
   const records=expected?null:[],seen=new Set();let ruleCount=0,sheetCount=0,chars=0,cursor=0;
   const put=expected?(value)=>{
    if(cursor>=expected.length||value!==expected[cursor++])throw Error('CSS environment changed');
   }:(value)=>{if(typeof value==='string'){chars+=value.length;if(chars>1048576)throw Error('CSS environment too large');}records.push(value);};
   const win=doc.defaultView;if(!win)throw Error('missing layout viewport');
   // CSSOM text and viewport dimensions do not describe the active state of
   // queries such as prefers-color-scheme, reduced-motion or forced-colors.
   // Check each distinct query once per synchronous witness, including nested
   // grouping rules and import/stylesheet media. No listeners or long-lived
   // MediaQueryList cache are needed; a changed match aborts the transaction.
   const mediaMatches=new Map();
   const media=(list)=>{
    const query=list?.mediaText||'';put(query);
    if(!query)return;
    if(!mediaMatches.has(query))mediaMatches.set(query,win.matchMedia(query).matches);
    put(mediaMatches.get(query));
   };
   const visitRules=(rules,sheetDepth,groupDepth=0)=>{
    if(groupDepth>32)throw Error('CSS groups too deep');
    put(rules.length);
    for(const rule of rules){
     if(++ruleCount>2048)throw Error('too many CSS rules');
     // Outer cssText already includes nested rule text. Only walk the nested
     // lists for their structure and conditional state, avoiding duplication.
     if(!groupDepth)put(rule.cssText);
     media(rule.media);
     if(rule.type===3){put(rule.styleSheet);visit(rule.styleSheet,sheetDepth+1);}
     else if(rule.cssRules)visitRules(rule.cssRules,sheetDepth,groupDepth+1);
    }
   };
   const visit=(sheet,depth=0)=>{
    if(!sheet||depth>8||seen.has(sheet))throw Error('unknown CSS import graph');
    seen.add(sheet);if(++sheetCount>64)throw Error('too many stylesheets');
    put(sheet);put(!!sheet.disabled);media(sheet.media);
    visitRules(sheet.cssRules,depth);
    seen.delete(sheet);
   };
   // An iframe can resize without a mutation inside its document or a
   // change to CSSOM text. Media queries and viewport units then invalidate
   // detached measurements. Include the layout viewport in the witness.
   put(win.innerWidth);put(win.innerHeight);put(win.devicePixelRatio);
   // Focus and focus-visible may change computed typography without a DOM
   // mutation, CSSOM edit or viewport change. Read the focused element and
   // its pseudo-class state rather than searching the entire source tree.
   const focused=doc.activeElement;
   put(focused);put(doc.hasFocus());
   put(!!focused?.matches(':focus'));put(!!focused?.matches(':focus-visible'));
   const sheets=doc.styleSheets,adopted=doc.adoptedStyleSheets;
   put(sheets.length);for(const sheet of sheets)visit(sheet);
   put(adopted?.length||0);if(adopted)for(const sheet of adopted)visit(sheet);
   const fonts=doc.fonts;put(fonts);put(fonts?.status||'');
   if(fonts){put(fonts.size);if(fonts.size>256)throw Error('too many font faces');
    for(const face of fonts){put(face);for(const key of ATOMIC_FACE_FIELDS)put(face[key]);}
   }
   return expected?cursor===expected.length:records;
  }catch{return null;}
 }
 function closeAtomicGuard(job){
  if(!job)return;
  // Invalidation, restoration and detached document release must not leave
  // an abandoned numerical job occupying the one global worker flight.
  if(solverFlight?.job===job)closeSolverWorker();
  job.sourceObserver?.disconnect();job.sourceObserver=null;
  if(job.fontObserver){for(const name of ['loading','loadingdone','loadingerror'])job.fontSet?.removeEventListener(name,job.fontObserver);}
  job.fontObserver=null;job.fontSet=null;job.environment=null;job.sourceInspect=null;
 }
 // Clear the active reference before stopping a worker: its finish callback
 // must observe that this job is stale, including same-preparation resizes.
 function discardRefinement(state){
  const job=state.refinement;if(!job)return;
  state.refinement=null;closeAtomicGuard(job);
  job.remaining=[];job.cursor=0;job.results=[];
  job.pendingOptimization=null;job.lookahead=null;
 }
 function startAtomicGuard(doc,job){
  const Observer=doc.defaultView?.MutationObserver;
  if(!Observer){job.sourceChanged=true;return;}
  const scratch=doc.createElement('div').style;
  const withoutTranslation=value=>{
   scratch.cssText=value||'';
   const transform=scratch.getPropertyValue('transform');
   // Only the reader's horizontal page translation is geometry-neutral.
   if(scratch.getPropertyPriority('transform') || (transform &&
      !/^translate3d\(-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?px,\s*0px,\s*0px\)$/i.test(transform)))return null;
   scratch.removeProperty('transform');return scratch.cssText;
  };
  const inspect=records=>{
   let after;
   if(records.some(r=>{
    if(r.type!=='attributes'||r.target!==doc.body||r.attributeName!=='style')return true;
    const before=withoutTranslation(r.oldValue);
    if(after===undefined)after=withoutTranslation(doc.body.getAttribute('style'));
    return before===null||after===null||before!==after;
   }))job.sourceChanged=true;
  };
  job.environment=atomicEnvironment(doc);
  if(!job.environment){job.sourceChanged=true;return;}
  job.fontSet=doc.fonts;
  job.fontObserver=()=>{job.sourceChanged=true;};
  for(const name of ['loading','loadingdone','loadingerror'])job.fontSet?.addEventListener(name,job.fontObserver);
  job.sourceInspect=inspect;
  job.sourceObserver=new Observer(inspect);
  job.sourceObserver.observe(doc.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeOldValue:true});
  if(doc.head)job.sourceObserver.observe(doc.head,{subtree:true,childList:true,characterData:true,attributes:true});
  job.sourceObserver.observe(doc.documentElement,{attributes:true,childList:true});
 }
 function atomicSourceValid(doc,state,job){
  if(!job.atomic)return true;
  job.sourceInspect?.(job.sourceObserver?.takeRecords()||[]);
  if(!job.sourceChanged){
   if(job.environment&&atomicEnvironment(doc,job.environment)===true)return true;
   job.sourceChanged=true;
  }
  // The live DOM has not been changed by this transaction. Drop its entire
  // detached result and cached measurements, not merely the changed block.
  invalidate(doc);
  if(state.stats){state.stats.progressiveRemaining=0;state.stats.progressivePrepared=0;state.stats.atomicSourceChanged=true;state.stats.readingWindowPending=false;}
  return false;
 }
 function restore(doc,anchor,discard=null){
  const state=cacheByDoc.get(doc);
  // An empty entries map is not proof that the engine is idle: the
  // initial budget may have deferred every paragraph before a commit.
  // Disabling quality layout must discard that unfinished job as well.
  if(!state)return anchor;
  let memory=null;
  for(const [p,record] of state.entries){
   // Only the private measurement caller supplies an explicit set of source
   // blocks which will never be displayed again. Do not reconstruct their
   // original DOM merely to remove it. Retained blocks use ordinary restore.
   if(discard?.has(p)){p.remove();continue;}
   if(anchor?.node && p.contains(anchor.node))memory=anchorInfo(anchor,p);
   p.replaceChildren(...record.original.childNodes);
   p.removeAttribute('data-folio-kp');
   p.style.removeProperty('--folio-kp-indent');
  }
  discardRefinement(state);state.entries.clear();state.deferredPending=[];state.key='';state.invalid=true;if(state.stats){state.stats.enabled=false;state.stats.processed=0;state.stats.lines=0;state.stats.progressiveRemaining=0;state.stats.progressiveReady=false;state.stats.readingWindowPending=false;}
  return memory?restoreAnchor(memory)||anchor:anchor;
 }
 // The measurement window owns the discarded nodes and its immutable source
 // can reconstruct them on a failed overlap. No anchor or display DOM is used.
 // Called only after restoring the original source nodes and verifying the
 // complete nested chapter's structural/style witness. Never retain cached
 // paragraph geometry: eligibility is recomputed against the full layout.
 function retainRestoredMeasurements(doc,paragraphs){
  const state=cacheByDoc.get(doc),caches=paragraphCachesByDoc.get(doc);
  if(!state||!state.invalid||state.entries.size||state.deferredPending?.length||!Array.isArray(paragraphs)||
     paragraphs.some(p=>p?.ownerDocument!==doc||!doc.body.contains(p)))return null;
  if(!caches)return 0;
  caches.eligible=new WeakMap();let retained=0;
  for(const p of paragraphs){
   const m=caches.measured.get(p);if(!m)continue;
   if(m.key===state.preparationKey&&m.sourceText===p.textContent&&m.runs.every(r=>p.contains(r.node)))retained++;
   else caches.measured.delete(p);
  }
  return retained;
 }
 function restoreMeasurementOverlap(doc,discard){
  if(!Array.isArray(discard)||discard.some(p=>p?.ownerDocument!==doc))throw Error('invalid measurement discard');
  restore(doc,null,new Set(discard));
 }
 // CSS family strings can contain commas, semicolons and literal pipes.
 // Structured fields avoid ambiguous concatenation and include the scalar
 // font size and atomic display mode used by the solver and eligibility.
 function measuredRunSignature(language,runs){
  return JSON.stringify([language,runs.map(r=>[r.start,r.end,r.font,r.fontSize,
   r.letterSpacing,r.wordSpacing,r.kerning,r.type,r.display,r.width,!!r.joinPrevious])]);
 }
 function solverContinuationMatches(pending,current){
  const input=pending?.kind==='solver'?pending.input:null;
  return !!(input&&input.preparationKey===current.preparationKey&&
   input.width===current.width&&input.optimizeWidth===current.optimizeWidth&&input.indent===current.indent&&
   input.autoSpace===current.autoSpace&&input.signature===current.signature&&input.text===current.text&&
   input.tokens===current.tokens&&input.geometry===current.geometry&&pending.task?.tokens===current.tokens);
 }
 function canonicalPlanKey(current,alignment){
  return JSON.stringify([current.preparationKey,current.optimizeWidth,current.indent,alignment,
   current.autoSpace,current.signature,current.text,"strict-quality-punct-hyphen-v7"]);
 }
 function prepareMeasuredParagraph(p,doc,preparationKey,autoSpace,sourceRoot=null,cooperative=null,liveText=p.textContent,fresh=null){
  const measuredParagraphCache=paragraphCachesForNode(p,doc).measured;
  const old=measuredParagraphCache.get(p);
  // The original text nodes are reattached by restore(). A missing first
  // original node means an external EPUB mutation invalidated this entry.
  // On width-only reflow original source nodes remain in a detached element.
  const sourceStable=!!sourceRoot && old?.runs?.length && sourceRoot.contains(old.runs[0].node);
  if(old && old.key===preparationKey && old.autoSpace===autoSpace &&
      (sourceStable || (old.sourceText===liveText &&
       (!old.runs.length || p.contains(old.runs[0].node))))){
   return {...old,cached:true};
  }
  const awaiting=cooperative?.pending?.kind==='measurement'?
   cooperative.pending.task:null;
  // The page-layout key is checked by the idle coordinator before continuing.
  // Also check paragraph identity and preparation key here so a stale
  // continuation cannot be resumed after a different font/run is selected.
  const resumed=awaiting?.paragraph===p && awaiting.preparationKey===preparationKey &&
   awaiting.autoSpace===autoSpace && awaiting.sourceText===liveText ? awaiting:null;
  if(resumed){
   const progress=advanceMeasurement(resumed,cooperative.budgetMs,cooperative.deadlineMs);
   if(!progress.finished)return {preparationPending:true,
    continuation:{kind:'measurement',task:resumed}};
   if(progress.failed)return null;
   const geometry={decomposition:solverDecomposition(resumed.tokens),prefix:summarize(resumed.tokens)};
   const prepared={key:preparationKey,autoSpace,text:resumed.text,runs:resumed.runs,
    tokens:resumed.tokens,geometry,signature:resumed.signature,sourceText:resumed.sourceText};
   measuredParagraphCache.set(p,prepared);
   if(resumed.templateKey){
    const templates=resumed.templates;
    templates.set(resumed.templateKey,{tokens:resumed.tokens,geometry});
   }
   return {...prepared,cached:false,templateReused:false};
  }
  const {text,runs}=getRuns(p,doc.defaultView,fresh);
  if(!runs.length || !text.trim())return null;
  const language=(p.closest('[lang]')?.getAttribute('lang')||
   doc.documentElement.getAttribute('lang')||doc.documentElement.getAttribute('xml:lang')||'').trim();
  const hyphenator=paragraphHyphenator(language);
  // Every measured width depends on the exact styled-run sequence, its
  // kerning, and atomic MathML/code/noteref dimensions. Key *all* of them.
  // A chapter-specific document cache is essential because EPUBs may embed
  // unrelated fonts with the same CSS family string.
  const signature=measuredRunSignature(language,runs);
  let templates=measuredTemplatesByDoc.get(doc);
  if(!templates){templates=new BoundedReusableCache(MAX_MEASURED_TEMPLATES,
   MAX_TEMPLATE_CACHE_BYTES,(k,v)=>2*k.length+280*(v.tokens?.length||0)+256+
    (v.tokens||[]).reduce((bytes,t)=>bytes+(t.shapeCorrection?.byteLength||0)+(t.shapeCount?24:0),0));
   measuredTemplatesByDoc.set(doc,templates);}
  const templateKey=text.length<=MAX_MEASURED_TEMPLATE_CHARS?
   JSON.stringify([preparationKey,autoSpace,signature,!!hyphenator?.points,text]):null;
  if(templateKey){
   const template=templates.get(templateKey);
   if(template){
    // BoundedReusableCache.get already refreshes the LRU order.
    const prepared={key:preparationKey,autoSpace,text,runs,tokens:template.tokens,
     geometry:template.geometry,signature,sourceText:liveText};
    measuredParagraphCache.set(p,prepared);
    return {...prepared,cached:true,templateReused:true};
   }
  }
  const tokens=preparedTokens(text,hyphenator,doc);
  if(tokens.length<3||tokens.length>MAX_TOKENS)return null;
  // A long paragraph should yield even before DP: Canvas text/ink
  // measurements are the other significant uninterruptible workload.
  // Small paragraphs continue through the old immediate path, without
  // adding background scheduling overhead.
  if(cooperative && tokens.length>=160){
   const task={kind:'measurement',paragraph:p,preparationKey,autoSpace,
    doc,text,sourceText:liveText,runs,tokens,language,signature,templates,templateKey,
    cursor:0,slices:0};
   const progress=advanceMeasurement(task,cooperative.budgetMs,cooperative.deadlineMs);
   if(!progress.finished)return {preparationPending:true,
    continuation:{kind:'measurement',task}};
   if(progress.failed)return null;
  }else if(!populateWidths(tokens,text,runs,doc,autoSpace,language))return null;
  const geometry={decomposition:solverDecomposition(tokens),prefix:summarize(tokens)};
  const prepared={key:preparationKey,autoSpace,text,runs,tokens,geometry,signature,sourceText:liveText};
  measuredParagraphCache.set(p,prepared);
  if(templateKey){
   templates.set(templateKey,{tokens,geometry});
  }
  return {...prepared,cached:false,templateReused:false};
 }
 function hangLastGlyph(doc,line,ch,amount,paintShift=0){
  // The cloned text may be nested in <em>, <span> or a footnote-free link.
  // Descend into the final text node without touching original source nodes.
  const walker=doc.createTreeWalker(line,4); // NodeFilter.SHOW_TEXT
  let tail=null,at=-1;
  // Start at the final visible text node and stop at the first non-space
  // suffix. Trailing whitespace nodes remain untouched. The original
  // forward walk visited every text node even when only the tail mattered.
  for(let node=walker.lastChild();node;node=walker.previousNode()){
   const match=/\S(?=\s*$)/u.exec(node.nodeValue||'');
   if(match){tail=node;at=match.index;break;}
  }
  if(!tail || tail.nodeValue.slice(at,at+ch.length)!==ch)return false;
  // Split *after* the punctuation first to leave trailing whitespace intact.
  if(at+ch.length<tail.nodeValue.length)tail.splitText(at+ch.length);
  const glyph=at>0?tail.splitText(at):tail;
  const wrapper=doc.createElement('span');
  wrapper.className='folio-kp-optical-end';
  wrapper.style.setProperty('margin-inline-end',(-amount).toFixed(4)+'px','important');
  // Inline transforms are ignored by CSS; position:relative translates the
  // punctuation's *ink* without changing its measured advance or text order.
  if(paintShift>.01){
   wrapper.style.setProperty('position','relative','important');
   wrapper.style.setProperty('inset-inline-start',paintShift.toFixed(4)+'px','important');
  }
  // Keep the original glyph's painted position. In v94.9, an additional
  // left paint-offset crowded the pause mark into the preceding Han text.
  // Its measured line-end bearing already provides a clean optical margin;
  // a restrained (~0.08 em) ink projection is sufficient without paint nudges.
  glyph.replaceWith(wrapper);wrapper.appendChild(glyph);
  return true;
 }
 function trimFirstGlyph(doc,line,ch,amount){
  if(!amount)return true;
  const walker=doc.createTreeWalker(line,4);
  let node;
  while((node=walker.nextNode())){
   const src=node.nodeValue||'';
   const offset=src.search(/\S/u);
   if(offset<0)continue;
   if(src.slice(offset,offset+ch.length)!==ch)return false;
   if(offset>0)node=node.splitText(offset);
   if(ch.length<node.nodeValue.length)node.splitText(ch.length);
   const marked=node;
   const wrapper=doc.createElement('span');wrapper.className='folio-kp-punct-start';
   wrapper.style.setProperty('margin-inline-start',(-amount).toFixed(4)+'px','important');
   marked.replaceWith(wrapper);wrapper.appendChild(marked);
   return true;
  }
  return false;
 }
 // The discretionary glyph is measured as a standalone glyph in the run
 // ending at the breakpoint. Render that same font even if the last word
 // is inside an emphasized/linked span rather than the paragraph font.
 function discretionaryHyphenRun(runs,end){
  if(!Number.isInteger(end)||end<=0)return null;
  const offset=end-1;let lo=0,hi=runs.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(runs[mid].end<=offset)lo=mid+1;else hi=mid;}
  const run=runs[lo];return run?.type==='text'&&run.start<=offset&&offset<run.end?run:null;
 }
 function setDiscretionaryHyphen(line,runs,end){
  const run=discretionaryHyphenRun(runs,end);if(!run)return false;
  line.style.setProperty('--folio-kp-hyphen-font',run.font,'important');
  line.style.setProperty('--folio-kp-hyphen-kerning',run.kerning,'important');
  line.classList.add('folio-kp-hyphenated');return true;
 }
 function fitParagraph(p,available,doc,preparationKey,previous=null,cooperative=null,initialPass=false,fresh=null){
  const win=doc.defaultView,style=paragraphCachesForNode(p,doc).eligible.get(p)?.measure;
  // The reader spread and a publisher's inner text container do NOT always
  // scale together. SICP, for instance, retains a ~626px inner text box when
  // the spread grows from 848px to 860px. Reusing (spread - text) as a fixed
  // offset makes a resized line 12px too long and clips it. The reader already
  // flushed geometry before calling typeset(): batch clientWidth reads for
  // candidate blocks *before* any writes, never in the dynamic program.
  // clientWidth is the inline content+padding width, independent of a
  // multi-column element's potentially fragmented bounding rectangle.
  const physicalWidth=p.clientWidth || parseFloat((fresh?.cs||win.getComputedStyle(p)).width)||available;
  const width=style?Math.min(available,physicalWidth)-style.padding:Math.min(available,physicalWidth);
  if(!Number.isFinite(width)||width<170)return null;
  const indent=style?.indent||0;
  // The source is not modified during synchronous measurement. Do not retain
  // this snapshot across yields: each fit call reads the live text again.
  let liveText;
  const optimizeWidth=width-(HAN.test(previous?.sourceText||(liveText=p.textContent))?.35:1.7);
  // DOM-last optical tolerance. A previously validated line still fits if
  // its available measure grows by at most 0.35% (capped at 2px). Keep the same
  // precise justification rather than mutate dozens of line spans simply
  // to distribute a visually imperceptible fractional-pixel surplus.
  // Never do this on a shrink, after a font/style change, or after a failed
  // validation. Retain the ORIGINAL checked width across repeated resizes:
  // small increments must never accumulate into a large unjustified gap.
  if(previous?.validatedSafe && previous.prepKey===preparationKey &&
     Number.isFinite(previous.fitWidth) &&
     optimizeWidth>=previous.fitWidth-0.03 &&
     optimizeWidth-previous.fitWidth<=Math.min(2.05,previous.fitWidth*.0035) &&
     previous.optimizedLines?.length>=2 && previous.layoutSignature &&
     !previous.optimizedLines.some(l=>l.punctCapacity>.02)){
    return {reuse:true,cachedPreparation:true,retainedOpticalFit:true,
     layoutSignature:previous.layoutSignature,lines:previous.lines,chars:previous.chars,
     optimizedLines:previous.optimizedLines,breakpoints:previous.breakpoints,
     fastSafe:previous.fastSafe};
  }
  // An EPUB page often revisits an exact earlier column width (settings
  // panel, window snapping, switching 1/2/3 columns). Reuse its *validated*
  // rendered layout, including nested HTML/MathML/footnote nodes, rather than
  // rerunning Knuth-Plass and cloning every styled text run.
  const saved=previous?.prepKey===preparationKey?
   previous.layoutCache?.get(optimizeWidth.toFixed(2)):null;
  if(saved && saved.fragments?.length && saved.prepKey===preparationKey){
   // Consume the detached, previously checked DOM nodes. They can be
   // snapshotted again on the next departure; never keep a live rendering
   // simultaneously in the cache, where later spacing retargeting could
   // mutate its stored styles.
   previous.layoutCache.delete(optimizeWidth.toFixed(2));
   return {...saved.data,fragments:saved.fragments,
    baselineFragments:null,cachedPreparation:true,restoredLayout:true,
    fitWidth:optimizeWidth,validatedSafe:true,validatedWidth:optimizeWidth};
  }
  const prepared=prepareMeasuredParagraph(p,doc,preparationKey,style?.autoSpace||false,previous?.original||null,cooperative,liveText??p.textContent,fresh);
  if(prepared?.preparationPending)return {optimizationPending:true,
   continuation:prepared.continuation,measurementPending:true};
  if(!prepared)return null;
  const {text,runs,tokens:measuredTokens,geometry}=prepared;
  let hasInlineMath=false;
  for(const r of runs){
   if(r.type!=='math'&&r.type!=='code'&&r.type!=='ruby')continue;
   hasInlineMath=true;
   if(!Number.isFinite(r.width)||r.width<1||r.width>width*.88||r.display?.includes('block'))return null;
  }
  const runSignature=prepared.signature;
  const alignment='justify'; // Opt-in quality mode requests fully justified prose.
  // Scope the canonical plan to the actual preparation generation and
  // exact solver inputs. A new font/style preparation can preserve its
  // CSS family signature while changing glyph metrics or hyphenation.
  // A cooperative solver already owns the exact measured token vector and
  // canonical plan key. Keep checking live width and source preparation;
  // reuse the key only if every input (including geometry identity) agrees.
  const pending=cooperative?.pending;
  const autoSpace=!!style?.autoSpace;
  const solverOptions={align:alignment,fontSize:runs[0]?.fontSize||20,
   allowTracking:!hasInlineMath,geometry,strictQuality:true};
  let stabilized=false;
  let choice=null;
  // Stable single-pixel reflow is solved algebraically from existing line
  // boundaries; never incur a full DP or DOM rebuilding if spacing still fits.
  if(previous?.optimizedLines && previous.prepKey===preparationKey){
   const stable=refitExistingBreaks(measuredTokens,previous,optimizeWidth,indent,solverOptions);
   if(stable){choice={best:stable,baseline:null};stabilized=true;}
  }
  if(!choice){
   // Successful algebraic refits never touch a plan cache. Delay the full
   // paragraph key, cache allocation and continuation check until needed.
   const current={preparationKey,width,optimizeWidth,indent,autoSpace,
    signature:runSignature,text,tokens:measuredTokens,geometry};
   const sameInput=solverContinuationMatches(pending,current);
   const planKey=sameInput?pending.key:canonicalPlanKey(current,alignment);
   const solverInput=()=>sameInput?pending.input:current;
   let planCache=planCachesByDoc.get(doc);
   if(!planCache){planCache=new BoundedPlanCache();planCachesByDoc.set(doc,planCache);}
   choice=planCache.get(planKey);
   if(choice===undefined){
    const tokens=measuredTokens;
    // Do not serialize on ordinary local-cache hits or repeatedly probe
    // the exchange on every cooperative slice of the same active solver.
    const resumed=sameInput;
    const saved=resumed?pending.witness:null;
    const witness=resumed?(saved&&saved.scope===planExchangesByDoc.get(doc)&&
     !saved.scope.closed&&doc.fonts?.status==='loaded'?saved:null):exchangeKey(doc,planKey,tokens,solverOptions);
    choice=resumed?undefined:exchangeLookup(witness,tokens,optimizeWidth,indent,solverOptions);
    if(choice!==undefined){planCache.set(planKey,choice);}
    else{
    if(!sameInput&&tokens.some(t=>t.kind!=='space'&&t.width>width*.94)){return null;}
    let plan;
    if(cooperative){
     const previousTask=resumed?pending.task:null;
     const task=previousTask||beginOptimization(tokens,optimizeWidth,indent,solverOptions);
     // Recheck the returned canonical path against the original measured
     // token vector. Invalid or unavailable worker results leave the frontier
     // unchanged and take the ordinary cooperative path.
     let response;
     if(task?.workerPath){
      const candidate=task.workerPath;delete task.workerPath;
      const plan=materializeWorkerPath(candidate,{tokens,width:optimizeWidth,firstIndent:indent,options:solverOptions,
       breaks:geometry.decomposition.breaks,prefix:geometry.prefix,decomposition:geometry.decomposition});
      if(plan){task.workerAccepted=true;response={finished:true,plan};}
     }
     response=response||advanceOptimization(task,cooperative.budgetMs??6,cooperative.deadlineMs);
     if(!response.finished)return {optimizationPending:true,
      continuation:{kind:'solver',key:planKey,task,witness,input:solverInput()},chars:text.length};
     plan=response.plan;
    }else if(initialPass){
     // A synchronous timeout is not a negative feasibility result. Keep the
     // candidate frontier and resume it with the normal idle budget.
     const task=beginOptimization(tokens,optimizeWidth,indent,solverOptions);
     if(!task)return null;
     const response=advanceOptimization(task,48);
     if(!response.finished)return {optimizationPending:true,
      continuation:{kind:'solver',key:planKey,task,witness,input:solverInput()},chars:text.length};
     plan=response.plan;
    }else plan=optimize(tokens,optimizeWidth,indent,{...solverOptions});
    choice={best:plan,baseline:null};
    // BoundedPlanCache uses size-aware true LRU eviction. A big paragraph
    // cannot displace the entire chapter's useful short plans.
    // Never poison the cache with a timeout. An idle continuation is allowed
    // to revisit the same paragraph, even if its initial pass ran out of time.
    if(plan || cooperative)planCache.set(planKey,choice);
    exchangePublish(witness,choice,!!cooperative||!!initialPass);
    }
   }
  }
  // The prefix sum was already built for the DP. Reuse it here instead
  // of allocating a fresh token slice and filter for every candidate line.
  const gapPrefix=geometry.prefix.cjkGaps;
  const lineGlueCount=line=>gapPrefix[Math.max(line.from,line.to-1)]-gapPrefix[line.from];
  const overfull=plan=>plan?.lines.some(line=>line.width+(line.spaceCount||0)*(line.wordSpacing||0)+(line.glyphCount||0)*(line.tracking||0)+
   lineGlueCount(line)*(line.cjkSpacing||0)>line.goal+.8);
  if(!choice?.best||overfull(choice.best)){return null;}
  // An optimized paragraph must never contain mid-paragraph ragged lines.
  // If its natural glue cannot be fitted attractively, Chromium's native
  // justified layout is preferable to isolated words and large rivers.
  const poorLine=choice.best.lines.some((line,i,lines)=>i<lines.length-1&&
   !acceptableLine(line,runs[0]?.fontSize||20));
  if(poorLine)return null;
  // Cached solver plans are canonical, uncalibrated layout data. Each
  // rendering must own its mutable optimizedLines: validate() repairs CJK
  // spacing in that rendering. Sharing line records with the solver cache
  // applies an already calibrated plan a second time on replay.
  // Treat a paragraph's line layout as immutable data. Do not reconstruct
  // existing line DOM when this fingerprint is unchanged. This is the crucial
  // DOM-last optimization; resizing may leave most paragraphs untouched.
  const hyphenStyles=choice.best.lines.map(l=>l.hyphenate?discretionaryHyphenRun(runs,l.end):null);
  if(choice.best.lines.some((l,i)=>l.hyphenate&&!hyphenStyles[i]))return null;
  const lineSignatures=choice.best.lines.map((l,i)=>JSON.stringify([
   l.start,l.end,l.hyphenate?1:0,l.justify?1:0,
   l.wordSpacing.toFixed(3),l.cjkSpacing.toFixed(3),l.tracking.toFixed(4),Number(l.opticalEnd||0).toFixed(3),Number(l.paintShift||0).toFixed(3),Number(l.punctStart||0).toFixed(3),Number(l.punctRatio||0).toFixed(3),Number(l.bracketRatio||0).toFixed(3),
   hyphenStyles[i]?.font||'',hyphenStyles[i]?.kerning||''
  ]));
  const layoutSignature=JSON.stringify(lineSignatures);
  const lineLayout=choice.best.lines.map((l,i)=>({start:l.start,end:l.end,
   hyphenFont:hyphenStyles[i]?.font||'',hyphenKerning:hyphenStyles[i]?.kerning||'',
   hyphenate:l.hyphenate,justify:l.justify,justifyMode:l.justifyMode,
   wordSpacing:l.wordSpacing,cjkSpacing:l.cjkSpacing,tracking:l.tracking,opticalEnd:l.opticalEnd||0,paintShift:l.paintShift||0,opticalChar:l.opticalChar||'',punctStart:l.punctStart||0,punctStartChar:l.punctStartChar||'',punctRatio:l.punctRatio||0,punctCompression:l.punctCompression||0,bracketRatio:l.bracketRatio||0,bracketCompression:l.bracketCompression||0}));
  if(previous && previous.layoutSignature===layoutSignature){
   return {reuse:true,cachedPreparation:prepared.cached,layoutSignature,lineSignatures,lineLayout,
    optimizedLines:choice.best.lines.map(line=>({...line})),fitWidth:optimizeWidth,
    planOriginWidth:stabilized?(previous.planOriginWidth??previous.fitWidth):optimizeWidth,
    keptBreakPlan:stabilized,breakpoints:choice.best.breakpoints,
    lines:previous.lines,chars:previous.chars,fastSafe:previous.fastSafe};
  }
  // If every break stays in the same place, geometry alone can change. Avoid
  // cloning and replacing line contents; retarget only CSS spacing properties.
  // Keep the old renderer when a CJK glue run appears or disappears.
  if(previous?.lineLayout?.length===lineLayout.length && lineLayout.every((l,i)=>{
   const old=previous.lineLayout[i];
   return old.start===l.start && old.end===l.end && old.hyphenate===l.hyphenate &&
    old.hyphenFont===l.hyphenFont && old.hyphenKerning===l.hyphenKerning &&
    old.justify===l.justify && old.justifyMode===l.justifyMode &&
    Math.abs((old.opticalEnd||0)-(l.opticalEnd||0))<.002 &&
    Math.abs((old.paintShift||0)-(l.paintShift||0))<.002 &&
    Math.abs((old.punctStart||0)-(l.punctStart||0))<.002 &&
    Math.abs((old.punctRatio||0)-(l.punctRatio||0))<.002 &&
    Math.abs((old.bracketRatio||0)-(l.bracketRatio||0))<.002 &&
    (Math.abs(old.cjkSpacing)>.035)===(Math.abs(l.cjkSpacing)>.035) &&
    Math.sign(old.cjkSpacing)===Math.sign(l.cjkSpacing);
  })){
   return {retarget:true,cachedPreparation:prepared.cached,layoutSignature,lineSignatures,lineLayout,
    optimizedLines:choice.best.lines.map(line=>({...line})),fitWidth:optimizeWidth,
    planOriginWidth:stabilized?(previous.planOriginWidth??previous.fitWidth):optimizeWidth,
    keptBreakPlan:stabilized,breakpoints:choice.best.breakpoints,
    lines:lineLayout.length,chars:text.length,fastSafe:previous.fastSafe};
  }
  function fragmentsFor(plan,checked=false){
   if(!plan||(!checked&&overfull(plan)))return null;
   const fragments=[];
   const spacerBudget=plan.lines.reduce((sum,line)=>sum+(Math.abs(line.cjkSpacing)>.035?
    lineGlueCount(line):0),0);
   if(spacerBudget>MAX_CJK_SPACERS)return null;
   for(let i=0;i<plan.lines.length;i++){
    const line=plan.lines[i];
    // Render measured ideographic glue explicitly, never via the browser's
    // independent text-align:justify algorithm. This is essential for mixed
    // Chinese-English lines: Latin words retain their own natural kerning.
    const gaps=[];
    const tok=plan._tokens;
    // These nonnegative prefix sums already exist for the solver. If no
    // applicable spacing capacity is present, there cannot be a paint gap.
    // Include fixed punctuation even when its adjustable ratio is zero.
    const prefix=geometry.prefix,from=line.from,to=Math.max(from,line.to-1);
    const needsGaps=tok!==measuredTokens ||
     prefix.punctFixed[to]>prefix.punctFixed[from] ||
     ((line.punctRatio||0)>0 && prefix.punctCap[to]>prefix.punctCap[from]) ||
     ((line.bracketRatio||0)>0 && prefix.edgeCap[to]>prefix.edgeCap[from]) ||
     (Math.abs(line.cjkSpacing)>.035 && prefix.cjkGaps[to]>prefix.cjkGaps[from]);
    if(needsGaps)for(let k=line.from;k<line.to-1;k++){
     const t=tok[k];
     if(t.end<=line.start || t.end>=line.end)continue;
     const pairedTrim=(t.punctBase||0)+Math.max(0,t.punctKern-(t.punctBase||0))*(line.punctRatio||0);
     if(pairedTrim>.025)
      gaps.push({pos:t.end,width:-pairedTrim,kind:'punct'});
     else if(t.edgeKern*(line.bracketRatio||0)>.025)
      gaps.push({pos:t.end,width:-t.edgeKern*line.bracketRatio,kind:'edge'});
     else if(Math.abs(line.cjkSpacing)>.035 && t.afterStretch>0)
      gaps.push({pos:t.end,width:line.cjkSpacing,kind:'cjk'});
    }
    const content=cloneInlineRange(doc,previous?.original||p,runs,line.start,line.end,gaps);
    if(!content)return null;
    const span=doc.createElement('span');span.className='folio-kp-line';
    span.append(content);
    if(line.punctStart>.02){
     if(!trimFirstGlyph(doc,span,line.punctStartChar,line.punctStart))return null;
     span.classList.add('folio-kp-punct-start-line');
    }
    if(line.opticalEnd>.02){
     // A margin on the *last glyph*, not a negative margin on the whole
     // block: preserves the publisher's nested italic/bold elements and
     // allows real ink to protrude while consuming less layout width.
     const ch=line.opticalChar;
     if(!ch || !hangLastGlyph(doc,span,ch,line.opticalEnd,line.paintShift||0))return null;
     span.classList.add('folio-kp-optical-line');
    }
    if(i===0&&indent>0)span.style.setProperty('padding-inline-start',indent+'px','important');
    if(line.hyphenate&&!setDiscretionaryHyphen(span,runs,line.end))return null;
    // The plan and renderer must use identical glue: Western word spacing is
    // applied explicitly, rather than asking the browser to choose a different
    // justification strategy after the Knuth–Plass optimization.
    if(line.justify){
     if(Math.abs(line.tracking)>.005){
      span.classList.add('folio-kp-microtrack');
      span.style.setProperty('letter-spacing',line.tracking.toFixed(4)+'px','important');
     }
     if(Math.abs(line.wordSpacing)>.01){
      span.classList.add('folio-kp-space-fit');
      span.style.setProperty('word-spacing',line.wordSpacing.toFixed(4)+'px','important');
     }
     if(Math.abs(line.cjkSpacing)>.035){
      span.classList.add('folio-kp-cjk-fit');
      // Pure Han widths are already reliable; only cross-script lines need
      // an extra browser geometry read to reconcile text-autospace.
      // A bounded index walk avoids another copied token array per line.
      for(let k=line.from;k<line.to;k++)if(plan._tokens[k].kind==='western'){
       span.classList.add('folio-kp-mixed-fit');break;
      }
     }
     if(line.justifyMode==='none')span.classList.add('folio-kp-natural-fit');
    }else span.classList.add('folio-kp-ragged');
    fragments.push(span);
   }
   const exact=fragments.map(el=>el.textContent).join('');
   return exact===prepared.sourceText && exact===p.textContent?fragments:null;
  }
  const fragments=fragmentsFor(choice.best,true);
  if(!fragments){return null;}
  const baselineFragments=choice.baseline?fragmentsFor(choice.baseline):null;
  return {fragments,baselineFragments,baselineLines:choice.baseline?.lines.length||0,
   cachedPreparation:prepared.cached,layoutSignature,lineSignatures,lineLayout,
   // v95.24: fragmentsFor has already checked the complete byte-exact source.
   // Retain that immutable string until commit; detached DOM textContent scans
   // on EVERY idle slice and AGAIN at commit only duplicate the same work.
   sourceText:prepared.sourceText,
   hasMixedFit:fragments.some(l=>l.classList.contains('folio-kp-mixed-fit'))||!!baselineFragments?.some(l=>l.classList.contains('folio-kp-mixed-fit')),
   hasOpticalMarks:choice.best.lines.some(l=>l.opticalEnd>.02||l.punctStart>.02),
   needsPositiveGlueReview:choice.best.lines.some(l=>l.cjkSpacing>.15),
   optimizedLines:choice.best.lines.map(line=>({...line})),fitWidth:optimizeWidth,
   planOriginWidth:stabilized?(previous?.planOriginWidth??previous?.fitWidth):optimizeWidth,
   keptBreakPlan:stabilized,
   fastSafe:runs.every(r=>r.type==='text'&&r.font===runs[0].font&&
    r.letterSpacing===0&&r.wordSpacing===0) &&
    (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) || !/[a-zA-Z0-9]/u.test(text)) &&
    !choice.best.lines.some(l=>l.spaceCount===0&&l.justify),
   lines:choice.best.lines.length,chars:text.length,breakpoints:choice.best.breakpoints,tolerance:choice.best.tolerance};
 }
 function retargetLineSpacing(p,previous,result){
  const old=previous.lineLayout,newLayout=result.lineLayout;
  let count=0;
  for(let i=0;i<newLayout.length;i++){
   const line=p.children[i],now=newLayout[i],was=old[i];
   if(!line?.classList.contains('folio-kp-line'))return false;
   // Only properties explicitly modeled by the DP change; all source nodes,
   // noteref anchors, MathML and inline styles remain in place.
   if(Math.abs(now.wordSpacing-was.wordSpacing)>.002){
    if(Math.abs(now.wordSpacing)>.01)line.style.setProperty('word-spacing',now.wordSpacing.toFixed(4)+'px','important');
    else line.style.removeProperty('word-spacing');count++;
   }
   if(Math.abs(now.tracking-was.tracking)>.002){
    if(Math.abs(now.tracking)>.005)line.style.setProperty('letter-spacing',now.tracking.toFixed(4)+'px','important');
    else line.style.removeProperty('letter-spacing');count++;
   }
   // Reset previously applied CJK glue when the new optimal adjustment is
   // zero. Old logic only updated nonzero glue, leaving stale spacing on
   // otherwise correctly reused lines after a width change.
   if(Math.abs(now.cjkSpacing-was.cjkSpacing)>.002){
    const gaps=line.querySelectorAll('.folio-kp-ideograph-glue');
    for(const gap of gaps){
     setGlueSpacing(gap,now.cjkSpacing);
    }
    for(const track of line.querySelectorAll('.folio-kp-cjk-track')){
     setTrackSpacing(track,now.cjkSpacing);
    }
    count++;
   }
  }
  result.spacingUpdates=count;
  return true;
 }
 function spliceReusedLines(previous,result){
  if(!previous?.lineSignatures||!result?.lineSignatures)return;
  const prior=previous.lineSignatures,next=result.lineSignatures;
  const existing=previous.fragments,newLines=result.fragments;
  if(!existing || !newLines)return;
  const rebuilt=newLines.slice();
  // Reuse only aligned prefixes and suffixes. The middle may have gained/lost
  // lines; matching its indices would risk changing the reading order.
  let head=0;
  while(head<prior.length&&head<next.length&&prior[head]===next[head]){
   newLines[head]=existing[head];head++;
  }
  let tail=0;
  while(tail<prior.length-head&&tail<next.length-head&&
        prior[prior.length-1-tail]===next[next.length-1-tail]){
   newLines[next.length-1-tail]=existing[prior.length-1-tail];tail++;
  }
  // A cached alternate layout may share old line nodes with a later one.
  // Never trust a signature alone: the source text must remain byte-exact.
  // Revert to the freshly built lines if an EPUB's inline markup has changed
  // how adjacent text runs are represented.
  const expected=previous.original?.textContent;
  if(expected!==undefined && newLines.map(n=>n.textContent).join('')!==expected){
   newLines.splice(0,newLines.length,...rebuilt);
   result.reusedLines=0;
  }else result.reusedLines=head+tail;
 }
 // Snapshot only when leaving a previously checked width. Cloning here is
 // cheaper than rebuilding the marked-up text on every later return, and
 // avoids burdening one-time cold reading. Even if prefix/suffix nodes are
 // reused in a new layout, these saved templates stay independent.
 function snapshotDepartingLayout(p,previous,prepKey){
  if(!previous?.validatedSafe || previous.prepKey!==prepKey ||
     !Number.isFinite(previous.fitWidth) ||
     (previous.chars||0)>MAX_SAVED_LAYOUT_CHARS)return;
  const cache=previous.layoutCache||(previous.layoutCache=new Map());
  const key=previous.fitWidth.toFixed(2);
  if(cache.has(key))return;
  const lines=[...p.children];
  if(lines.length!==previous.lines ||
     !lines.every(l=>l.classList.contains('folio-kp-line')))return;
  const {original,fragments,baselineFragments,layoutCache,
   validatedSafe,validatedWidth,...data}=previous;
  cache.set(key,{prepKey,data,fragments:lines.map(n=>n.cloneNode(true))});
  while(cache.size>MAX_SAVED_LAYOUTS)cache.delete(cache.keys().next().value);
 }
 // This visibility rule is owned by the opt-in quality engine rather than
 // the 2MB reader shell. One tiny stylesheet is installed per EPUB document;
 // an ordinary chapter never enters the optical path or changes its CSS.
 function ensureOpticalVisibilityStyle(doc){
  const id='folio-kp-optical-visibility';
  if(doc.getElementById(id))return;
  const css=doc.createElement('style');css.id=id;
  css.textContent='body :is(p,li,dd,blockquote,figcaption)[data-folio-kp],'+
   'body :is(p,li,dd,blockquote,figcaption)[data-folio-kp]>span.folio-kp-line,'+
   'body :is(p,li,dd,blockquote,figcaption)[data-folio-kp] .folio-kp-optical-end'+
   '{overflow:visible!important}';
  (doc.head||doc.documentElement).appendChild(css);
 }
 // Prioritize what will actually be painted on the first spread.  Folio's
 // staging reader already has its final column count and lightweight native
 // wrapping before the engine runs.  Probe only the leading fragment boxes;
 // stop as soon as the paragraph flow has left the first physical spread.
 // This is a geometry READ phase, before the first KP DOM mutation, so it
 // cannot create layout thrash.  It deliberately excludes complex content
 // from any promise of exact KP coverage: those nodes remain browser-owned.
 function visibleOpeningParagraphs(doc,paragraphs,fraction=0){
  if(paragraphs.length<48)return null;
  const box=doc.body.getBoundingClientRect();
  if(!(box.width>80 && box.height>50))return null;
  const f=Math.min(1,Math.max(0,Number(fraction)||0));
  let spread=0,stride=box.width;
  if(f>0.001){
   const gap=parseFloat(doc.defaultView.getComputedStyle(doc.body).columnGap)||0;
   stride=box.width+gap;
   const last=Math.max(0,Math.ceil((doc.body.scrollWidth+gap)/stride)-1);
   spread=Math.round(f*last);
  }
  const left=box.left+spread*stride-1.5,right=left+box.width+3;
  let begin=0,probed=0;
  // A restored chapter may open halfway through a book. Locate the target
  // spread using a sparse binary search over monotonically flowing block
  // fragment positions, then inspect only neighboring paragraphs. If an EPUB
  // uses unusual positioned/hidden markup, fall back to the prior safe path.
  if(spread>0){
   let low=0,high=paragraphs.length;
   while(low<high){
    const mid=(low+high)>>1;
    const r=paragraphs[mid].getClientRects()[0];probed++;
    if(!r||!Number.isFinite(r.left))return null;
    if(r.left<left)low=mid+1;
    else high=mid;
   }
   begin=Math.max(0,low-3);
  }
  let last=-1,first=-1,offscreen=0;
  for(let i=begin;i<Math.min(paragraphs.length,begin+160);i++){
   let here=false,later=false;
   for(const r of paragraphs[i].getClientRects()){
    if(r.width<1||r.height<1)continue;
    if(r.left<right&&r.right>left)here=true;
    else if(r.left>=right)later=true;
   }
   probed++;
   if(here){if(first<0)first=i;last=i;offscreen=0;}
   else if(first>=0&&later){if(++offscreen>=2)break;}
  }
  if(first<0||last<0)return null;
  return {first,last,priorityStart:Math.max(0,first-(spread>0?3:1)),
   targetEnd:Math.min(paragraphs.length-1,last+(spread>0?3:1)),probed,spread};
 }

 // The initial ~300ms budget is a FIRST-PAINT budget, not a permanent limit.
 // Prepare the remaining paragraphs in idle slices, without mutating the
 // active chapter on every slice. A final batched commit avoids repeated
 // Chromium multicolumn pagination and preserves native DOM until ready.
 // Map the priority window followed by the two source-order tails without
 // allocating chapter-sized numeric arrays. The deferred path needs only
 // its final paragraph queue; the synchronous path needs no order array.
 function prioritizedParagraphIndex(order,start,count){
  if(order<count)return start+order;
  const tail=order-count;
  return tail<start?tail:order;
 }
 function prioritizedParagraphs(paragraphs,start,count){
  const queue=new Array(paragraphs.length);
  for(let i=0;i<queue.length;i++)queue[i]=paragraphs[prioritizedParagraphIndex(i,start,count)];
  return queue;
 }
 // A static querySelectorAll snapshot is already a stable ordered collection.
 // Fresh jobs can defer an untouched suffix without copying each paragraph.
 // Existing-composition jobs still visit the suffix to restore old line DOM.
 function deferredParagraphTail(paragraphs,offset,priorityStart,priorityCount){
  return {paragraphs,offset,priorityStart,priorityCount,length:paragraphs.length-offset};
 }
 function queuedParagraphAt(queue,index){
  const original=queue.promoted?.get(index)??index;
  return queue.paragraphs?queue.paragraphs[prioritizedParagraphIndex(queue.offset+original,queue.priorityStart,queue.priorityCount)]:queue[original];
 }
 // Static source-order snapshot: locate the anchor without scanning all
 // paragraphs. Disconnects or unexpected order simply leave scheduling alone.
 function sourceParagraphIndex(paragraphs,p){
  let low=0,high=paragraphs.length;
  while(low<high){
   const mid=low+Math.floor((high-low)/2),other=paragraphs[mid];
   if(other===p)return mid;
   if(!other?.isConnected||typeof other.compareDocumentPosition!=='function')return -1;
   const relation=other.compareDocumentPosition(p);
   if(relation&1)return -1;
   if(relation&4)low=mid+1;
   else if(relation&2)high=mid;
   else return -1;
  }
  return -1;
 }
 function originalQueueIndex(queue,source){
  const start=queue.priorityStart,count=queue.priorityCount;
  return (source>=start&&source<start+count?source-start:source<start?source+count:source)-queue.offset;
 }
 // A bounded sparse permutation preserves every pending candidate exactly
 // once, including a partial solver at the frontier. Never reorder atomic
 // jobs, their lookahead, or a finished queue awaiting commit.
 function prioritizeRefinement(doc,anchor){
  const state=cacheByDoc.get(doc),job=state?.refinement,q=job?.remaining;
  if(!job||state.invalid||job.atomic||!q?.paragraphs||job.cursor>=q.length||
     job.key!==state.key||job.preparationKey!==state.preparationKey||job.lookahead||
     !anchor?.node?.isConnected||anchor.node.ownerDocument!==doc)return 0;
  const p=(anchor.node.nodeType===1?anchor.node:anchor.node.parentElement)?.closest?.('p,li,dd,blockquote,figcaption');
  if(!p||!doc.body.contains(p))return 0;
  const index=sourceParagraphIndex(q.paragraphs,p);
  if(index<0)return 0;
  const first=Math.max(0,index-12),end=Math.min(q.paragraphs.length-1,index+12);
  if(q.lastPriority===index)return 0;
  // At most 100 swaps across the entire job. A single-pass reader must
  // not create a chapter-sized permutation or continually postpone work.
  let budget=100-(q.prioritySwaps||0);
  if(budget<=0)return 0;
  let front=job.cursor+(job.pendingOptimization||solverFlight?.job===job?1:0),swaps=0;
  for(let source=first;source<=end&&front<q.length&&budget>0;source++){
   const original=originalQueueIndex(q,source);
   if(original<0||original>=q.length)continue;
   const current=q.priorityInverse?.get(original)??original;
   if(current<front)continue;
   if(current!==front){
    const displaced=q.promoted?.get(front)??front;
    const forward=q.promoted||(q.promoted=new Map()),inverse=q.priorityInverse||(q.priorityInverse=new Map());
    if(original===front){forward.delete(front);inverse.delete(original);}
    else{forward.set(front,original);inverse.set(original,front);}
    if(displaced===current){forward.delete(current);inverse.delete(displaced);}
    else{forward.set(current,displaced);inverse.set(displaced,current);}
    swaps++;budget--;
   }
   front++;
  }
  q.lastPriority=index;q.prioritySwaps=(q.prioritySwaps||0)+swaps;
  if(state.stats)state.stats.progressivePrioritySwaps=(state.stats.progressivePrioritySwaps||0)+swaps;
  return swaps;
 }
 function typeset(doc,available,config={}){
  if(!doc?.body)return {enabled:false,processed:0};
  let state=cacheByDoc.get(doc);
  if(!state){state={entries:new Map(),key:'',invalid:true,stats:null,preparationKey:''};cacheByDoc.set(doc,state);}
  if(!config.enabled){const anchor=restore(doc,config.anchor);return {enabled:false,processed:0,anchor};}
  ensureOpticalVisibilityStyle(doc);
  const preparationKey=(config.prepKey||config.key||'')+'|'+(doc.fonts?.status||'');
  const key=JSON.stringify([Math.round(available*64)/64,config.key||'',preparationKey,...(config.deferAll?['atomic']:[])]);
  // Global geometry, font generation and source identity gate all reuse.
  // Restore complex paragraphs individually without discarding safe neighbours.
  const appendCompatible=!!(config.appendOnly && !state.invalid && state.key===key &&
   state.available===available && state.entries.size && doc.fonts?.status==='loaded' &&
   !state.deferredPending?.length && [...state.entries].every(([p,record])=>
    p.parentNode===doc.body && record.sourceText===p.textContent &&
    p.childElementCount===record.lines));
  const appendKeep=new Set();
  if(appendCompatible&&!config.appendMeasurementsOnly)for(const [p,record] of state.entries){
   if(record.validatedSafe && record.fastSafe && !record.needsPositiveGlueReview &&
    (!record.hasOpticalMarks || record.optimizedLines?.every(l=>
     /^[.,;:!?]?$/.test(l.opticalChar||'')&&!l.punctStartChar)))appendKeep.add(p);
  }
  const appendReuse=appendKeep.size>0;
  if(config.appendOnly&&!appendCompatible)invalidate(doc);
  if(!config.appendOnly&&state.key===key&&!state.invalid)return {...state.stats,anchor:config.anchor,unchanged:true};
  state.windowTried=new WeakSet();
  const preparationChanged=!!state.preparationKey&&state.preparationKey!==preparationKey;
  // Preparation generations can change without a different computed font
  // string (e.g. font-face replacement). Do not reuse the measured widths
  // from the previous preparation merely because the family name matches.
  if(preparationChanged){
   metricsCacheByDoc.delete(doc);inkMetricsCacheByDoc.delete(doc);discretionaryShapesByDoc.delete(doc);
   paintMeasureByDoc.delete(doc);measuredTemplatesByDoc.delete(doc);planCachesByDoc.delete(doc);
   paragraphCachesByDoc.delete(doc);
  }
  const canReuse=!!(!config.deferAll && state.entries.size && !state.invalid && state.preparationKey===preparationKey);
  // A real font or source-style change must restore the author's source
  // before remeasuring. A width-only change does NOT touch existing DOM.
  let anchor=config.anchor;
  if(!canReuse)anchor=restore(doc,anchor);
  else discardRefinement(state);
  let appendRestoredParagraphs=0,appendPreservedMeasurements=0;
  if(appendCompatible){
   const {measured:measuredParagraphCache,eligible:eligibilityCache}=paragraphCaches(doc);
   let remembered=null;
   for(const [p,record] of state.entries){
    if(appendKeep.has(p))continue;
    if(anchor?.node&&p.contains(anchor.node))remembered=anchorInfo(anchor,p);
    p.replaceChildren(...record.original.childNodes);
    p.removeAttribute('data-folio-kp');
    p.style.removeProperty('--folio-kp-indent');
    state.entries.delete(p);
    // Source-certified append does not change inherited font rules. The
    // original text nodes are now attached again: keep their measurement
    // only when the entire source and every recorded run still agree.
    const measured=measuredParagraphCache.get(p);
    if(measured && measured.key===preparationKey &&
       measured.sourceText===p.textContent && measured.runs.every(r=>p.contains(r.node)))
     appendPreservedMeasurements++;
    else measuredParagraphCache.delete(p);
    eligibilityCache.delete(p);
    appendRestoredParagraphs++;
   }
   if(remembered)anchor=restoreAnchor(remembered)||anchor;
  }
  let anchorMemory=null;
  if(anchor?.node){
   const p=anchor.node.parentElement?.closest?.('p,li,dd,blockquote,figcaption');
   if(p)anchorMemory=anchorInfo(anchor,p);
  }
  const win=doc.defaultView;
  const start=win.performance?.now?.()||Date.now();
  let processed=0,skipped=0,lines=0,chars=0,fastSafe=0,reusedPreparations=0,newPreparations=0;
  let unchangedParagraphs=0,updatedParagraphs=0,reusedLineNodes=0,restoredParagraphs=0;
  let retargetedParagraphs=0,spacingUpdates=0,stabilizedParagraphs=0,retainedOpticalFits=0,restoredLayouts=0;
  const pending=[],toNative=[],toRetarget=[];
  const timestamps={};
  const paragraphs=doc.body.querySelectorAll('p,li,dd,blockquote,figcaption');
  // A single large XHTML chapter should not monopolize an entire 300ms
  // animation frame. The existing idle pipeline finishes the remaining
  // paragraphs off the first-interaction path, then commits once with the
  // reader's preserved text anchor. Small chapters retain the old budget.
  // An explicit budget (tests / caller policy) always wins.
  const defaultBudget=paragraphs.length>=48?120:paragraphs.length>=28?190:300;
  // Existing direct API users keep the explicit budget policy. In the live
  // reader, only chapter-opening spread 0 uses geometry-driven prioritization;
  // an existing anchor or a saved later-page position uses the old safe path.
  const firstPaintProbe= !config.deferAll && config.visibleFirstPaint && !Number.isFinite(config.budgetMs)
   ? visibleOpeningParagraphs(doc,paragraphs,config.visibleFraction) : null;
  const count=firstPaintProbe?firstPaintProbe.targetEnd-firstPaintProbe.priorityStart+1:0;
  // Keep the emergency long-task bound, but do not count the mandatory
  // Chromium visibility probe against the compositor's useful work budget.
  const initialBudget=config.deferAll?0:Number.isFinite(config.budgetMs)?Math.max(0,config.budgetMs)
   :firstPaintProbe?Math.min(320,Math.max(150,count*24)):defaultBudget;
  const compositionStart=firstPaintProbe?(win.performance?.now?.()||Date.now()):start;
  // A capped chapter must not spend its entire budget before the reader's
  // restored location. Prefer a bounded local neighbourhood, then preserve
  // source order for the remaining work. This changes scheduling only, not
  // line plans, quality thresholds, or the chapter-wide memory cap.
  let priorityRange=firstPaintProbe?.spread>0?firstPaintProbe:null;
  if(paragraphs.length>MAX_PARAGRAPHS&&!config.appendOnly&&!firstPaintProbe){
   const anchorParagraph=anchor?.node?.ownerDocument===doc&&anchor.node.isConnected
    ? (anchor.node.nodeType===1?anchor.node:anchor.node.parentElement)?.closest?.('p,li,dd,blockquote,figcaption'):null;
   const anchorIndex=anchorParagraph?Array.prototype.indexOf.call(paragraphs,anchorParagraph):-1;
   if(anchorIndex>=0){
    priorityRange={priorityStart:Math.max(0,anchorIndex-12),targetEnd:Math.min(paragraphs.length-1,anchorIndex+12)};
   }else if(Number(config.visibleFraction)>0.001){
    const probe=visibleOpeningParagraphs(doc,paragraphs,config.visibleFraction);
    if(probe?.spread>0)priorityRange=probe;
   }
  }
  const priorityCount=priorityRange?priorityRange.targetEnd-priorityRange.priorityStart+1:0;
  const priorityStart=priorityRange?.priorityStart||0;
  let budgetStopped=false,initialContinuation=null,appendRetainedParagraphs=0;
  const retainedValidation=[];
  let remaining=config.deferAll?(priorityRange?prioritizedParagraphs(paragraphs,priorityStart,priorityCount):paragraphs):[];
  if(config.deferAll)skipped=paragraphs.length;
  for(let orderIndex=0;!config.deferAll&&orderIndex<paragraphs.length;orderIndex++){
   const paragraphIndex=priorityRange?prioritizedParagraphIndex(orderIndex,priorityStart,priorityCount):orderIndex;
   const p=paragraphs[paragraphIndex];
   const previous=canReuse?state.entries.get(p):null;
   if(appendReuse&&previous&&appendKeep.has(p)){
    processed++;chars+=previous.chars;lines+=previous.lines;
    unchangedParagraphs++;reusedPreparations++;fastSafe++;appendRetainedParagraphs++;
    if(previous.hasOpticalMarks)retainedValidation.push([p,previous]);
    continue;
   }
   // Atomic callers intentionally prepare every eligible candidate off-DOM.
   // Do not infer this policy from a zero time budget: timer resolution can
   // let a synchronous candidate slip through that boundary.
   if(processed>=MAX_PARAGRAPHS || budgetStopped ||
      (firstPaintProbe&&(priorityRange?orderIndex>=priorityCount:paragraphIndex>firstPaintProbe.targetEnd))||
      (win.performance?.now?.()||Date.now())-compositionStart>initialBudget){
    if(!canReuse){
     if(processed<MAX_PARAGRAPHS){
      budgetStopped=true;
      remaining=deferredParagraphTail(paragraphs,orderIndex,priorityStart,priorityCount);
     }
     skipped+=paragraphs.length-orderIndex;break;
    }
    if(!budgetStopped && processed<MAX_PARAGRAPHS)budgetStopped=true;
    if(budgetStopped && processed<MAX_PARAGRAPHS)remaining.push(p);
    if(previous)toNative.push([p,previous]);skipped++;continue;
   }
   // Already prepared paragraphs have proven eligible. Re-running DOM-based
   // eligibility would read cloned line markup, not the original EPUB source.
   const fresh=previous?null:eligibleWithCache(p,win,preparationKey,available);
   if(!previous && !fresh){skipped++;continue;}
   const result=fitParagraph(p,available,doc,preparationKey,previous,null,true,fresh);
   if(result?.optimizationPending){
    // Stop the synchronous pass at the first incomplete solver, so its
    // continuation is the first item in the idle queue. Never lose a
    // paragraph simply because the machine was busy during first paint.
    initialContinuation=previous?null:result.continuation;
    budgetStopped=true;
    if(!canReuse){
     remaining=deferredParagraphTail(paragraphs,orderIndex,priorityStart,priorityCount);
     skipped+=paragraphs.length-orderIndex;break;
    }
    remaining.push(p);
    if(previous)toNative.push([p,previous]);skipped++;continue;
   }
   if(!result){if(previous)toNative.push([p,previous]);skipped++;continue;}
   if(result.restoredLayout)restoredLayouts++;
   if(result.keptBreakPlan)stabilizedParagraphs++;
   if(result.retainedOpticalFit)retainedOpticalFits++;
   if(result.fastSafe)fastSafe++;
   if(result.cachedPreparation)reusedPreparations++;else newPreparations++;
   processed++;chars+=result.chars;lines+=result.lines;
   if(result.reuse){unchangedParagraphs++;continue;}
   if(result.retarget && previous){toRetarget.push([p,result,previous]);retargetedParagraphs++;reusedLineNodes+=result.lines;continue;}
   if(previous)spliceReusedLines(previous,result);
   reusedLineNodes+=result.reusedLines||0;
   pending.push([p,result,previous]);updatedParagraphs++;
  }
  timestamps.solve=(win.performance?.now?.()||Date.now())-start;
  // ONE mutation batch: restore ineligible originals and replace only the
  // modified paragraphs. Detached source roots preserve the original nodes,
  // footnote targets, data, and exact byte-for-byte source text.
  for(const [p,previous] of toNative){
   p.replaceChildren(...previous.original.childNodes);
   p.removeAttribute('data-folio-kp');
   state.entries.delete(p);restoredParagraphs++;
  }
  for(const [p,result,previous] of toRetarget){
   snapshotDepartingLayout(p,previous,preparationKey);
   if(retargetLineSpacing(p,previous,result)){
    spacingUpdates+=result.spacingUpdates||0;
    state.entries.set(p,{...previous,...result,original:previous.original,fragments:previous.fragments});
   }else{
    // Unexpected EPUB mutation: retain native source instead of risking wrong
    // spacing on a partially changed line tree.
    p.replaceChildren(...previous.original.childNodes);
    p.removeAttribute('data-folio-kp');state.entries.delete(p);restoredParagraphs++;
    processed--;skipped++;lines-=result.lines;chars-=result.chars;
   }
  }
  for(const [p,result,previous] of pending){
   snapshotDepartingLayout(p,previous,preparationKey);
   const original=previous?.original||doc.createElement(p.localName);
   if(!previous)while(p.firstChild)original.appendChild(p.firstChild);
   p.replaceChildren(...result.fragments);
   p.setAttribute('data-folio-kp','');
   state.entries.set(p,{...result,original,prepKey:preparationKey,
    layoutCache:previous?.layoutCache||new Map()});
  }
  // A previously validated paragraph whose line breaks are unchanged does
  // not require another expensive multicolumn scrollWidth/layout pass for a
  // sub-2px glue adjustment.  Keep the browser check for new breakpoints,
  // mixed Han/Latin geometry and changes beyond that narrow stable window.
  // ASCII optical edges still receive the normal post-mount ink validation.
  const validation=retainedValidation;
  let trustedSpacingUpdates=0;
  for(const [p,result] of pending){
   if(result.restoredLayout){
    const saved=state.entries.get(p);
    if(saved){saved.validatedSafe=true;saved.validatedWidth=result.fitWidth;}
   }else validation.push([p,result]);
  }
  for(const [p,result,previous] of toRetarget){
   const hasMixed=!!p.querySelector('.folio-kp-mixed-fit');
   const hasPunctAdjustment=!!p.querySelector('.folio-kp-punct-kern,.folio-kp-punct-start');
   const smallDelta=Math.abs((result.fitWidth||0)-(previous.validatedWidth||0))<=2;
   if(previous.validatedSafe && smallDelta && !hasMixed && !hasPunctAdjustment &&
      result.keptBreakPlan && result.lines===previous.lines){
    const saved=state.entries.get(p);
    if(saved){saved.validatedSafe=true;saved.validatedWidth=result.fitWidth;}
    trustedSpacingUpdates++;
   }else validation.push([p,result]);
  }
  state.deferredPending=validation;
  state.refinement=remaining.length?{
   key,preparationKey,available,remaining,cursor:0,results:[],atomic:!!config.deferAll,
   pendingOptimization:initialContinuation,
   elapsedMs:0,attempted:0,eligible:0,startedAt:Date.now()
  }:null;
  if(state.refinement?.atomic)startAtomicGuard(doc,state.refinement);
  state.key=key;state.invalid=false;state.preparationKey=preparationKey;state.available=available;
  state.stats={enabled:true,processed,skipped,lines,chars,fastSafe,
   reusedPreparations,newPreparations,unchangedParagraphs,updatedParagraphs,appendRetainedParagraphs,appendRestoredParagraphs,appendPreservedMeasurements,
   reusedLineNodes,restoredParagraphs,retargetedParagraphs,spacingUpdates,stabilizedParagraphs,trustedSpacingUpdates,retainedOpticalFits,restoredLayouts,
   elapsedMs:(win.performance?.now?.()||Date.now())-start,timestamps,
   firstPaintBudgetMs:initialBudget,
   ...(config.deferAll?{atomicDeferred:true}:{}),
   visibleFirstPaintTarget:firstPaintProbe?.targetEnd??null,
   visibleFirstPaintFirst:firstPaintProbe?.first??null,
   visibleFirstPaintProbed:firstPaintProbe?.probed??0,
   visibleFirstPaintSpread:firstPaintProbe?.spread??null,
   visibleFirstPaintPriorityStart:firstPaintProbe?.priorityStart??null,
   cappedPriorityStart:paragraphs.length>MAX_PARAGRAPHS?priorityRange?.priorityStart??null:null,
   cappedPriorityEnd:paragraphs.length>MAX_PARAGRAPHS?priorityRange?.targetEnd??null:null,
   initialSolverDeferred:!!initialContinuation,
   progressiveRemaining:remaining.length,progressiveReady:false,progressivePrepared:0,
   progressiveCommitted:0,progressiveElapsedMs:0};
  if(!config.deferValidation)validate(doc);
  const remapped=anchorMemory?restoreAnchor(anchorMemory):null;
  return {...state.stats,anchor:remapped||anchor};
 }
 // Idle preparation does not mutate active EPUB DOM. Every slice checks the
 // exact document/layout generation; font and width changes invalidate the
 // pending job. The final commit happens once, after ALL candidates have been
 // processed, avoiding a repagination per paragraph (and visible flicker).
 // One bounded lookahead, only while the current atomic job owns a real
 // numerical worker flight. Never advance the current solver or publish DOM.
 // Traverse the two ends in descending distance order. The old stable sort
 // preferred the lower source index on ties; preserve that exact ordering.
 function selectReadingWindowVictims(first,last,count,index,entries,needed,sections=false){
  const victims=[];
  let left=0,right=count-1;
  while(victims.length<needed&&left<=right){
   const leftDistance=index-left,rightDistance=right-index;
   if(Math.max(leftDistance,rightDistance)<=50)break;
   let e;
   if(leftDistance>=rightDistance){e=first;first=first.nextElementSibling;while(sections&&first&&first.localName!=='p')first=first.nextElementSibling;left++;}
   else{e=last;last=last.previousElementSibling;while(sections&&last&&last.localName!=='p')last=last.previousElementSibling;right--;}
   if(entries.has(e))victims.push(e);
  }
  return victims;
 }
 // Revalidate the live block sequence in one walk. A saved prose certificate
 // cannot authorize inserted stray text or a foreign-namespace lookalike.
 // Retain just the endpoints; eviction follows the verified sibling sequence
 // synchronously, so even a full budget needs no chapter-sized array.
 function readingWindowHeadingSafe(node){
  if(node.namespaceURI!=='http://www.w3.org/1999/xhtml'||!node.textContent.trim()||node.style.length||node.hasAttribute('hidden')||node.hasAttribute('dir')||node.getAttribute('aria-hidden')==='true'||node.hasAttribute('data-folio-kp'))return false;
  let seen=0,length=0;
  function visit(parent,depth){
   for(let n=parent.firstChild;n;n=n.nextSibling){
    if(++seen>256)return false;
    if(n.nodeType===3){length+=(n.nodeValue||'').length;if(length>2200)return false;continue;}
    if(n.nodeType!==1||n.namespaceURI!=='http://www.w3.org/1999/xhtml')return false;
    // Reader-generated Latin font wrappers are leaves, not authored spans.
    if(n.localName==='span'&&n.className==='folio-latin'&&n.attributes.length===1){
     if(n.childElementCount||!visit(n,depth))return false;
    }else{
     if(depth>=4||!/^(?:em|strong|b|i|span|u|s|small|cite|dfn|var|mark)$/.test(n.localName))return false;
     for(const a of n.attributes)if(a.name!=='xmlns'&&!a.name.startsWith('xmlns:'))return false;
     if(!visit(n,depth+1))return false;
    }
   }
   return true;
  }
  return visit(node,0)&&!/[\u0590-\u08ff\u2028-\u202e\u2066-\u2069]/u.test(node.textContent);
 }
 function readingWindowStructure(body,heading,anchor,sections=false){
  let count=0,index=-1,first=null,last=null;
  for(let node=body.firstChild;node;node=node.nextSibling){
   if(node.nodeType!==1){
    if(node.nodeType!==3||/[^\t\n\r ]/u.test(node.nodeValue||''))return null;
    continue;
   }
   if(node.namespaceURI!=='http://www.w3.org/1999/xhtml')return null;
   if(sections&&/^h[1-6]$/.test(node.localName)){
    if(!readingWindowHeadingSafe(node))return null;
    continue;
   }
   if(node===heading){if(count!==0)return null;continue;}
   if(node.localName!=='p'||node.namespaceURI!=='http://www.w3.org/1999/xhtml')return null;
   if(node===anchor)index=count;
   if(!first)first=node;
   last=node;count++;
  }
  return index>=0?{first,last,index,count}:null;
 }
 // Prepare a bounded replacement window without touching live prose.
 function beginReadingWindow(doc,anchor,options={}){
  const sections=options.sectionHeadings===true;
  const state=cacheByDoc.get(doc),body=doc?.body;
  if(!body||!state||state.invalid||state.refinement||state.deferredPending?.length||
     state.entries.size>MAX_PARAGRAPHS||state.stats?.processed!==state.entries.size||
     doc.fonts?.status!=='loaded'||!anchor?.node?.isConnected||anchor.node.ownerDocument!==doc)return false;
  // The reader's plain-prose certificate permits one leading H1. It is
  // not a typesetting candidate; a caret in it selects the first paragraph.
  const heading=body.firstElementChild?.localName==='h1'?body.firstElementChild:null;
  if(!sections&&heading&&(heading.hasAttribute('style')&&heading.style.length||heading.hasAttribute('hidden')||heading.hasAttribute('dir')||heading.getAttribute('aria-hidden')==='true'||[...heading.children].some(el=>el.localName!=='span'||el.className!=='folio-latin'||el.childElementCount)))return false;
  const anchorElement=(anchor.node.nodeType===1?anchor.node:anchor.node.parentElement)?.closest(sections?'p,h1,h2,h3,h4,h5,h6':'p,h1');
  if(anchorElement?.parentNode!==body)return false;
  const adjacent=(e,forward)=>{do{e=forward?e.nextElementSibling:e.previousElementSibling;}while(sections&&e&&/^h[1-6]$/.test(e.localName));return e;};
  const p=sections&&anchorElement.localName!=='p'?(adjacent(anchorElement,true)||adjacent(anchorElement,false)):anchorElement===heading&&heading?heading.nextElementSibling:anchorElement;
  if(p?.parentNode!==body||p.localName!=='p')return false;
  if(body.childElementCount-(heading?1:0)<=MAX_PARAGRAPHS)return false;
  // Ordinary turns inside an already composed region must not traverse the
  // entire chapter merely to decide that no window is needed.
  const tried=state.windowTried||(state.windowTried=new WeakSet());
  let first=p,last=p;
  for(let i=0;i<12;i++){const e=adjacent(first,false);if(!e||e===heading)break;first=e;}
  for(let i=0;i<12;i++){const e=adjacent(last,true);if(!e)break;last=e;}
  const remaining=[];
  for(let e=first;e;e=adjacent(e,true)){
   if(e.localName!=='p')return false;
   if(!state.entries.has(e)&&!tried.has(e))remaining.push(e);
   if(e===last)break;
  }
  if(!remaining.length)return false;
  // The reader can supply a live source-policy check. Run it only when
  // local demand exists, before scanning the whole chapter or creating an
  // atomic job. A rejected request leaves no failure markers or DOM writes.
  if(options.authorize!==undefined){
   try{if(typeof options.authorize!=='function'||options.authorize()!==true)return false;}catch{return false;}
  }
  const free=MAX_PARAGRAPHS-state.entries.size,needed=Math.max(0,remaining.length-free);
  const structure=readingWindowStructure(body,heading,p,sections);
  if(!structure||structure.count<=MAX_PARAGRAPHS)return false;
  const {first:head,last:tail,index,count}=structure,start=Math.max(0,index-12),end=Math.min(count-1,index+12);
  const victims=needed?selectReadingWindowVictims(head,tail,count,index,state.entries,needed,sections):[];
  if(!free&&!victims.length)return false;
  const job={key:state.key,preparationKey:state.preparationKey,available:state.available,remaining,cursor:0,results:[],atomic:true,
   windowVictims:victims,windowFailures:new Set(),pendingOptimization:null,elapsedMs:0,attempted:0,eligible:0,startedAt:Date.now()};
  state.refinement=job;startAtomicGuard(doc,job);
  if(job.sourceChanged){discardRefinement(state);return false;}
  Object.assign(state.stats,{progressiveRemaining:remaining.length,progressiveReady:false,progressivePrepared:0,
   readingWindowPending:true,readingWindowStart:start,readingWindowEnd:end});
  return true;
 }
 function cancelReadingWindow(doc){
  const state=cacheByDoc.get(doc),job=state?.refinement;
  if(!job?.windowVictims)return false;
  discardRefinement(state);
  Object.assign(state.stats,{progressiveRemaining:0,progressiveReady:false,progressivePrepared:0,readingWindowPending:false});
  return true;
 }
 function refinementCapacity(state,job){return Math.max(0,MAX_PARAGRAPHS-(state.stats?.processed||0))+(job.windowVictims?.length||0);}
 function canPrefetchPendingMeasurement(doc){
  const state=cacheByDoc.get(doc),job=state?.refinement;
  return !!(job?.atomic&&!state.invalid&&solverFlight?.job===job&&
   job.pendingOptimization?.kind==='solver'&&job.cursor+1<job.remaining.length&&
   !job.lookahead&&job.results.length+1<refinementCapacity(state,job));
 }
 function prefetchPendingMeasurement(doc,config={}){
  if(!canPrefetchPendingMeasurement(doc))return {attempted:false};
  const state=cacheByDoc.get(doc),job=state.refinement;
  const start=performance.now(),limit=Math.max(1,Math.min(12,Number(config.budgetMs)||1));
  if(!atomicSourceValid(doc,state,job))return {attempted:false,stale:true,sourceChanged:true};
  const index=job.cursor+1,p=queuedParagraphAt(job.remaining,index);
  // Mark the single opportunity even for ineligible paragraphs. The normal
  // frontier still performs eligibility and source checks in original order.
  job.lookahead={index,paragraph:p,pending:null};
  if(!p.isConnected||!doc.body.contains(p)||state.entries.has(p))return {attempted:false};
  const fresh=eligibleWithCache(p,doc.defaultView,job.preparationKey,job.available);
  if(!fresh)return {attempted:false};
  if(performance.now()-start>=limit)return {attempted:false};
  const style=paragraphCachesForNode(p,doc).eligible.get(p)?.measure;
  const prepared=prepareMeasuredParagraph(p,doc,job.preparationKey,!!style?.autoSpace,null,
   {budgetMs:Math.max(1,limit-(performance.now()-start)),deadlineMs:start+limit},undefined,fresh);
  if(prepared?.preparationPending)job.lookahead.pending=prepared.continuation;
  if(state.stats){
   state.stats.lookaheadAttempts=(state.stats.lookaheadAttempts||0)+1;
   if(prepared?.preparationPending)state.stats.lookaheadPartial=(state.stats.lookaheadPartial||0)+1;
   else if(prepared)state.stats.lookaheadComplete=(state.stats.lookaheadComplete||0)+1;
  }
  return {attempted:true,partial:!!prepared?.preparationPending,complete:!!prepared&&!prepared.preparationPending};
 }
 function refine(doc,config={}){
  const state=cacheByDoc.get(doc),job=state?.refinement;
  if(!job || state.invalid || job.key!==state.key ||
     job.preparationKey!==state.preparationKey)
   return {done:true,stale:true,ready:false};
  // All stages share the coordinator's clock and deadline. Include the
  // source guard and paragraph preparation, rather than granting a fresh
  // full budget to measurement and then another to the numerical solver.
  const win=doc.defaultView,now=()=>typeof performance!=='undefined'&&performance.now?performance.now():Date.now();
  const start=now(),limit=Math.max(1,Math.min(35,Number(config.budgetMs)||12)),deadlineMs=start+limit;
  if(!atomicSourceValid(doc,state,job))return {done:true,stale:true,ready:false,sourceChanged:true};
  let attempted=0,eligible=0,continuationEligibilitySkips=0,visited=0;
  while(job.cursor<job.remaining.length && (visited===0 || now()-start<limit)){
   visited++;
   if(job.results.length>=refinementCapacity(state,job)){
    job.cursor=job.remaining.length;break;
   }
   const p=queuedParagraphAt(job.remaining,job.cursor);
   if(job.lookahead&&job.lookahead.index<=job.cursor){
    const ahead=job.lookahead;job.lookahead=null;
    if(ahead.index===job.cursor&&ahead.paragraph===p&&!job.pendingOptimization&&ahead.pending){
     job.pendingOptimization=ahead.pending;
     if(state.stats)state.stats.lookaheadResumed=(state.stats.lookaheadResumed||0)+1;
    }
   }
   if(!p.isConnected||!doc.body.contains(p)||state.entries.has(p)){
    job.pendingOptimization=null;job.cursor++;continue;
   }
   attempted++;job.attempted++;
   // A pending measurement/DP task has already passed structural eligibility.
   // All work remains detached; do a final source identity check at commit.
   // This avoids repeatedly traversing the whole DOM to re-run the same
   // eligibility checks after every 32-token measurement slice.
   if(job.pendingOptimization)continuationEligibilitySkips++;
   const fresh=job.pendingOptimization?null:eligibleWithCache(p,win,job.preparationKey,job.available);
   if(!job.pendingOptimization && !fresh){
    job.windowFailures?.add(p);
    job.pendingOptimization=null;job.cursor++;continue;
   }
   // Stop the DP at a safe candidate boundary when the idle budget expires.
   // The continuation retains only measured tokens and DP tables, never
   // live DOM subtrees. A subsequent call resumes at exactly the next break.
   const budgetLeft=Math.max(1,limit-(now()-start));
   const priorTask=job.pendingOptimization?.task;
   const result=fitParagraph(p,job.available,doc,job.preparationKey,null,
    {budgetMs:budgetLeft,deadlineMs,pending:job.pendingOptimization},false,fresh);
   if(priorTask?.workerAccepted&&state.stats){state.stats.workerAccepted=(state.stats.workerAccepted||0)+1;priorTask.workerAccepted=false;}
   if(result?.optimizationPending){
    job.pendingOptimization=result.continuation;
    break;
   }
   job.pendingOptimization=null;job.cursor++;
   if(!result || result.reuse || result.retarget || !result.fragments){job.windowFailures?.add(p);continue;}
   // An EPUB's author content must remain unchanged throughout the operation.
   if(result.sourceText!==p.textContent)continue;
   job.results.push([p,result]);eligible++;job.eligible++;
  }
  job.elapsedMs+=now()-start;
  const ready=job.cursor>=job.remaining.length;
  if(ready){
   // Commit still needs the detached results and (for atomic jobs) its
   // source witness, but no longer needs the chapter-wide node snapshot.
   job.remaining={length:job.cursor};job.pendingOptimization=null;job.lookahead=null;
  }
  if(state.stats){
   state.stats.progressiveRemaining=job.remaining.length-job.cursor;
   state.stats.progressiveReady=ready;
   state.stats.progressivePrepared=job.results.length;
   state.stats.progressiveElapsedMs=job.elapsedMs;
   state.stats.eligibilityContinuationSkips=(state.stats.eligibilityContinuationSkips||0)+continuationEligibilitySkips;
  }
  return {done:ready,ready,stale:false,attempted,eligible,
   remaining:job.remaining.length-job.cursor,prepared:job.results.length,
   elapsedMs:now()-start,
   optimizationInProgress:!!job.pendingOptimization,
   measurementInProgress:job.pendingOptimization?.kind==='measurement',
   optimizationSlices:job.pendingOptimization?.task?.slices||0};
 }
 function commitRefinement(doc,anchor=null){
  const state=cacheByDoc.get(doc),job=state?.refinement;
  if(!job||job.cursor<job.remaining.length||state.invalid||
     job.key!==state.key||job.preparationKey!==state.preparationKey)
   return {committed:0,stale:true,anchor};
  if(!atomicSourceValid(doc,state,job))return {committed:0,stale:true,sourceChanged:true,anchor};
  closeAtomicGuard(job);
  let remembered=null,committed=0,lines=0,chars=0;
  const validation=[];
  if(job.windowVictims){
   const accepted=job.results.filter(([p,result])=>p.isConnected&&!state.entries.has(p)&&doc.body.contains(p)&&result.sourceText===p.textContent);
   const victims=job.windowVictims.filter(p=>p.isConnected&&state.entries.has(p)&&!p.contains(anchor?.node||null));
   const free=Math.max(0,MAX_PARAGRAPHS-state.entries.size);
   job.results=accepted.slice(0,free+victims.length);
   const exchanges=Math.max(0,job.results.length-free);
   for(const p of job.windowFailures)state.windowTried.add(p);
   for(const p of victims.slice(0,exchanges)){
    const record=state.entries.get(p);
    p.replaceChildren(...record.original.childNodes);p.removeAttribute('data-folio-kp');p.style.removeProperty('--folio-kp-indent');
    state.entries.delete(p);state.stats.processed--;state.stats.skipped++;state.stats.lines-=record.lines;state.stats.chars-=record.chars;
   }
   state.stats.readingWindowPending=false;
   state.stats.readingWindowCommits=(state.stats.readingWindowCommits||0)+(job.results.length?1:0);
   state.stats.readingWindowExchanges=(state.stats.readingWindowExchanges||0)+exchanges;
   state.stats.readingWindowFills=(state.stats.readingWindowFills||0)+job.results.length-exchanges;
  }
  for(const [p,result] of job.results){
   if(!p.isConnected||state.entries.has(p)||!doc.body.contains(p)||
      result.sourceText!==p.textContent)continue;
   if(anchor?.node&&p.contains(anchor.node))remembered=anchorInfo(anchor,p);
   const original=doc.createElement(p.localName);
   while(p.firstChild)original.appendChild(p.firstChild);
   p.replaceChildren(...result.fragments);
   p.setAttribute('data-folio-kp','');
   state.entries.set(p,{...result,original,prepKey:job.preparationKey,
    layoutCache:new Map(),readingWindow:!!job.windowVictims});
   validation.push([p,result]);committed++;lines+=result.lines;chars+=result.chars;
  }
  if(state.stats){
   state.stats.processed+=committed;
   state.stats.newPreparations+=committed;
   state.stats.updatedParagraphs+=committed;
   state.stats.skipped=Math.max(0,state.stats.skipped-committed);
   state.stats.lines+=lines;state.stats.chars+=chars;
   state.stats.progressivePrepared=job.results.length;
   state.stats.progressiveCommitted=committed;
   state.stats.progressiveElapsedMs=job.elapsedMs;
   state.stats.progressiveRemaining=0;
   state.stats.progressiveReady=false;
  }
  if(validation.length)state.deferredPending.push(...validation);
  state.refinement=null;
  return {committed,stale:false,anchor:remembered?restoreAnchor(remembered)||anchor:anchor};
 }
 // v94.8: Glyph ink, rather than scrollWidth, determines whether an optical
 // mark can be painted. The reader deliberately clips off-page columns and
 // publishers can add masks. If the whole mark cannot be painted inside its
 // own column's safe ink gutter, the entire optimized paragraph is restored.
 // This pass runs ONLY after a real composition, never inside Knuth-Plass DP.
 // The outer masks belong to the reader shell, not the iframe. Both
 // components must agree on the exact paintable gutter of every spread.
 function opticalOuterGutter(left,right,fontSize){
  if(![left,right,fontSize].every(Number.isFinite)||Math.min(left,right)<16)return 0;
  return Math.max(0,Math.min(8,fontSize*.32,left-10,right-10));
 }
 // Canvas cannot reproduce arbitrary CSS OpenType features or axis overrides.
 // Do not certify a hanging mark using a potentially different glyph outline.
 function opticalInkFont(cs){
  const normal=value=>!value||value==='normal';
  if(!normal(cs.fontFeatureSettings)||!normal(cs.fontVariationSettings)||
     !normal(cs.fontVariantAlternates)||!normal(cs.fontVariantEastAsian)||
     !normal(cs.fontVariantNumeric)||!normal(cs.fontVariantPosition)||
     !normal(cs.fontVariantCaps)||!normal(cs.fontVariantLigatures)||!normal(cs.fontLanguageOverride)||
     (cs.fontSizeAdjust&&cs.fontSizeAdjust!=='none')||
     (cs.textRendering&&cs.textRendering!=='auto')||
     (cs.fontStretch&&cs.fontStretch!=='normal'&&cs.fontStretch!=='100%')||
     (cs.fontOpticalSizing&&cs.fontOpticalSizing!=='auto')||
     (cs.direction&&cs.direction!=='ltr')||(cs.writingMode&&cs.writingMode!=='horizontal-tb'))return null;
  const font=cs.font||`${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const kerning=cs.fontKerning||'auto';
  if(!font||!['auto','normal','none'].includes(kerning))return null;
  return {font,kerning};
 }
 function bindOpticalInkFont(ctx,font,kerning){
  // Canvas silently ignores invalid font assignments. If the getter did
  // not change, distinguish a valid equivalent spelling from a rejected
  // assignment using a different, known valid font. Never cache the latter.
  const previous=ctx.font;
  ctx.font=font;
  if(ctx.font===previous&&font!==previous){
   ctx.font='10px sans-serif';
   if(ctx.font===previous)ctx.font='11px serif';
   const sentinel=ctx.font;
   if(sentinel===previous)return false;
   ctx.font=font;
   if(ctx.font===sentinel)return false;
  }
  if(!ctx.font)return false;
  try{ctx.fontKerning=kerning}catch{}
  if(ctx.fontKerning!==kerning&&(kerning!=='auto'||ctx.fontKerning!==undefined))return false;
  // The actualBoundingBoxLeft/Right reference is the text alignment point.
  ctx.textAlign='left';ctx.direction='ltr';
  return true;
 }
 function opticalPaintBoundaries(doc,pending,allowAdjust=true,markLists=null){
  // A batch consisting exclusively of explicit no-mark plans needs no
  // body geometry, viewport metrics or Canvas initialization for ink.
  if(pending.every(([,result])=>result?.hasOpticalMarks===false))
   return {checked:0,unsafe:new Set(),paintAdjustments:[],measurements:0,cacheHits:0,inspectedParagraphs:0,inspectedLines:0};
  // An unavailable ink proof must not certify a paragraph as safe. Keep
  // no-mark paragraphs on the cheap path and inspect unknown legacy plans.
  const unavailable=()=>{
   const unsafe=new Set();
   for(const [p,result] of pending){
    if(!p.isConnected||result?.hasOpticalMarks===false)continue;
    if(result?.hasOpticalMarks===true){unsafe.add(p);continue;}
    try{if(p.querySelectorAll('.folio-kp-optical-end,.folio-kp-punct-start').length)unsafe.add(p);}
    catch{unsafe.add(p);}
   }
   return {checked:0,unsafe,paintAdjustments:[],measurements:0,cacheHits:0,inspectedParagraphs:0,inspectedLines:0};
  };
  try{
  const win=doc.defaultView,body=doc.body,br=body.getBoundingClientRect();
  const style=win.getComputedStyle(body),columns=Math.max(1,parseInt(style.columnCount,10)||1);
  const gap=Math.max(0,parseFloat(style.columnGap)||0);
  const colWidth=(br.width-gap*(columns-1))/columns;
  if(![br.left,br.width,colWidth,gap,columns].every(Number.isFinite)||!(colWidth>80))return unavailable();
  const step=colWidth+gap;
  // Each spread has real external page margins; its inner columns have a
  // separate inter-column gutter. Do not mistake a zero column-gap in the
  // single-column reading mode for zero *paintable* page margin.
  const viewportWidth=doc.documentElement.clientWidth||win.innerWidth,viewportHeight=win.innerHeight;
  if(!Number.isFinite(viewportWidth)||viewportWidth<=0||!Number.isFinite(viewportHeight)||viewportHeight<=0)return unavailable();
  // body.getBoundingClientRect() includes the current page translation.
  // Its resolved CSS left is the unshifted shell margin (Folio positions
  // body absolutely); use that to certify offscreen and translated spreads.
  const cssLeft=parseFloat(style.left);
  const origin=Number.isFinite(cssLeft)?cssLeft:br.left;
  const outerLeft=Math.max(0,origin),outerRight=Math.max(0,viewportWidth-origin-br.width);
  const innerGutter=Math.min(12,Math.max(0,gap*.38));
  const outerGutter=opticalOuterGutter(outerLeft,outerRight,parseFloat(style.fontSize)||20);
  // The shell overlaps the column by half a pixel when no gutter is open.
  // Retain a small rounding reserve when it is open as well.
  const outerLeftGutter=outerGutter-.5,outerRightGutter=outerGutter-.5;
  let record=allowAdjust?paintMeasureByDoc.get(doc):null;
  if(!record){
   const canvas=doc.createElement('canvas'),ctx=canvas.getContext('2d');
   if(!ctx)return unavailable();
   record={ctx,inkCache:new MetricCache(METRIC_INK_ENTRIES,METRIC_INK_BYTES,128)};if(allowAdjust)paintMeasureByDoc.set(doc,record);
  }
  const {ctx,inkCache}=record;
  const unsafe=new Set(),paintAdjustments=[];let checked=0,measurements=0,cacheHits=0;
  let inspectedParagraphs=0,inspectedLines=0;
  for(const [p,result] of pending){
   if(!p.isConnected || result?.hasOpticalMarks===false)continue;
   // One descendant query per paragraph, instead of one query per visual
   // line. Long Chinese chapters routinely contain hundreds of mostly
   // unmarked lines, so the old loop repeatedly walked empty subtrees.
   const marks=p.querySelectorAll('.folio-kp-optical-end,.folio-kp-punct-start');
   if(markLists)markLists.set(p,marks);
   if(!marks.length)continue;
   inspectedParagraphs++;
   const adjustmentStart=paintAdjustments.length;
   let activeLine=null,safeColumnLeft=0,safeColumnRight=0,columnRight=0,lr=null;
   try{
   for(const mark of marks){
    const line=mark.closest('.folio-kp-line');
    // Only direct, optimized line children belong to this paragraph. A
    // publisher's nested content must not borrow the parent line's budget.
    if(!line || line.parentElement!==p)continue;
    if(line!==activeLine){
     activeLine=line;inspectedLines++;
     lr=line.getBoundingClientRect();
     if(![lr.left,lr.right,lr.top,lr.bottom].every(Number.isFinite)||lr.right<=lr.left||lr.bottom<=lr.top){unsafe.add(p);break;}
     const idx=Math.max(0,Math.floor((lr.left-br.left+Math.min(colWidth*.10,12))/step));
     const left=br.left+idx*step,right=left+colWidth;
     columnRight=right;
     const slot=idx%columns;
     safeColumnLeft=left-(slot===0?outerLeftGutter:innerGutter);
     safeColumnRight=right+(slot===columns-1?outerRightGutter:innerGutter);
    }
    const opening=mark.classList.contains('folio-kp-punct-start');
    const content=mark.textContent.trim(),ch=opening?first(content):last(content);
    if(!ch){unsafe.add(p);break;}
    const cs=win.getComputedStyle(mark),r=mark.getBoundingClientRect();
    if(!Number.isFinite(r.left)){unsafe.add(p);break;}
    const inkFont=opticalInkFont(cs);
    if(!inkFont){unsafe.add(p);break;}
    const {font,kerning}=inkFont;
    const key=font+'\0'+kerning+'\0'+ch;let box=inkCache.get(key);
    if(!box){
     if(!bindOpticalInkFont(ctx,font,kerning)){unsafe.add(p);break;}
     const m=ctx.measureText(ch);measurements++;
     box={left:m.actualBoundingBoxLeft,right:m.actualBoundingBoxRight};
     if(Number.isFinite(box.left)&&Number.isFinite(box.right))inkCache.set(key,box);}
    else cacheHits++;
    checked++;
    if(!Number.isFinite(box.left)||!Number.isFinite(box.right)){
     unsafe.add(p);break;
    }
    const inkLeft=r.left-box.left,inkRight=r.left+box.right;
    if(!Number.isFinite(inkLeft)||!Number.isFinite(inkRight)||inkRight<=inkLeft){unsafe.add(p);break;}
    const inView=lr.left>=-0.5&&lr.right<=viewportWidth+0.5&&
     lr.top<viewportHeight&&lr.bottom>0;
    const safeLeft=Math.max(safeColumnLeft,inView?1.5:-Infinity);
    const safeRight=Math.min(safeColumnRight,inView?viewportWidth-1.5:Infinity);
    // The KP plan measures glyph *advances*, but browser painting of a
    // proportional quoted mark can end further inside the edge than the
    // plan predicts. One post-layout, ink-aware calibration (read-only here)
    // brings the final ink to within ~0.08em of its real column measure.
    // This affects only a single hangable mark, never following text,
    // never changes a line break, and never lets ink cross the safe gutter.
    let paintDelta=0;
    if(allowAdjust && !opening && HANG_END_INK.has(ch) && inkRight<columnRight-1.3 &&
       inkLeft>=safeLeft && inkRight<=safeRight){
     const fontSize=parseFloat(cs.fontSize)||20;
     const prior=parseFloat(mark.style.insetInlineStart)||0;
     const desiredRight=Math.min(columnRight-fontSize*.075,safeRight-1);
     paintDelta=Math.max(0,Math.min(fontSize*.33-prior,desiredRight-inkRight));
     if(paintDelta>.35){paintAdjustments.push([mark,prior+paintDelta]);}
     else paintDelta=0;
    }
    if(inkLeft<safeLeft-0.01||inkRight+paintDelta>safeRight-0.01){unsafe.add(p);break;}
   }
   }catch{unsafe.add(p);}
   // Do not write a calibration for a paragraph that is about to be restored.
   if(unsafe.has(p))paintAdjustments.length=adjustmentStart;
  }
  return {checked,unsafe,paintAdjustments,measurements,cacheHits,inspectedParagraphs,inspectedLines};
  }catch{return unavailable();}
 }
 // Cross-document replay has no optimizer state. Recheck actual ink without
 // performing another calibration, and compare the actual line geometry and
 // computed fonts with the already validated source. No DOM writes here.
 function verifyClonedInk(doc,paragraphs,source){
  if(paragraphs.length!==source.length||doc.fonts.status!=='loaded')return false;
  const win=doc.defaultView;
  const sameStyle=(a,b)=>{const x=win.getComputedStyle(a),y=b.ownerDocument.defaultView.getComputedStyle(b);return ['font','fontKerning','fontFeatureSettings','fontVariationSettings','fontStretch','fontVariantCaps','fontVariantAlternates','fontVariantEastAsian','fontVariantNumeric','fontVariantPosition','fontVariantLigatures','fontLanguageOverride','fontSizeAdjust','textRendering','fontOpticalSizing','letterSpacing','wordSpacing','lineHeight','writingMode','direction','visibility','overflowX','overflowY','transform','textShadow','clipPath'].every(k=>x[k]===y[k]);};
  const pending=[];let expectedMarks=0;
  for(let i=0;i<paragraphs.length;i++){
   const p=paragraphs[i],q=source[i];if(!p.isConnected||!q.isConnected||!sameStyle(p,q)||p.innerHTML!==q.innerHTML)return false;
   const lines=[...p.children].filter(e=>e.classList.contains('folio-kp-line')),old=[...q.children].filter(e=>e.classList.contains('folio-kp-line'));
   if(lines.length!==old.length)return false;
   for(let j=0;j<lines.length;j++){
    const l=lines[j],o=old[j];if(!sameStyle(l,o)||Math.abs(l.clientWidth-o.clientWidth)>1||Math.abs(l.scrollWidth-o.scrollWidth)>1)return false;
    const marks=l.querySelectorAll('.folio-kp-optical-end,.folio-kp-punct-start'),previous=o.querySelectorAll('.folio-kp-optical-end,.folio-kp-punct-start');
    if(marks.length!==previous.length)return false;
    expectedMarks+=marks.length;
    for(let k=0;k<marks.length;k++)if(!sameStyle(marks[k],previous[k]))return false;
   }
   pending.push([p,{}]);
  }
  const paint=opticalPaintBoundaries(doc,pending,false);
  return paint.checked===expectedMarks&&!paint.unsafe.size;
 }
 // Mixed-script geometry is an optional post-layout correction. A failed
 // Range read must not consume the entire deferred validation batch, and
 // no partial correction for an unmeasurable line may reach the write phase.
 function collectMixedFitCalibration(doc,pending){
  const win=doc.defaultView,calibration=[];
  let calibrationRange=null,calibrationCandidates=0,calibrationSkipped=0,calibrationFailures=0;
  try{
   for(const [p,result] of pending){
    if(!p.isConnected||result.hasMixedFit===false){calibrationSkipped++;continue;}
    calibrationCandidates++;
    for(const line of p.children){
     if(!line.classList.contains('folio-kp-mixed-fit'))continue;
     const start=calibration.length;
     try{
      const gaps=line.querySelectorAll('.folio-kp-ideograph-glue');
      if(gaps.length<2)continue;
      let hasNegativeGlue=false;
      for(const gap of gaps)if(parseFloat(gap.style.marginInlineStart)<0){hasNegativeGlue=true;break;}
      if(hasNegativeGlue)continue;
      if(!calibrationRange)calibrationRange=doc.createRange();
      calibrationRange.selectNodeContents(line);
      const rendered=calibrationRange.getBoundingClientRect().width;
      const lineStyle=win.getComputedStyle(line);
      const goal=line.getBoundingClientRect().width-(parseFloat(lineStyle.paddingInlineStart)||0);
      const size=parseFloat(lineStyle.fontSize)||20;
      if(![rendered,goal,size].every(Number.isFinite)||rendered<=0||goal<=0||size<=0){calibrationFailures++;continue;}
      const delta=goal-rendered;
      if(Math.abs(delta)<.8)continue;
      const adjustment=Math.max(-size*.075,Math.min(size*.095,delta/gaps.length));
      if(Math.abs(adjustment)<.02)continue;
      for(const gap of gaps){
       const prior=parseFloat(gap.style.width)||0;
       if(!Number.isFinite(prior)||prior<0)throw Error('invalid mixed-fit glue');
       const next=Math.max(0,Math.min(size*.195,prior+adjustment));
       if(Math.abs(next-prior)>.01)calibration.push([gap,next]);
      }
     }catch{
      calibration.length=start;calibrationFailures++;
      // A broken Range need not be reusable for the next line.
      try{calibrationRange?.detach?.();}catch{}
      calibrationRange=null;
     }
    }
   }
  }finally{try{calibrationRange?.detach?.();}catch{}}
  return {calibration,calibrationCandidates,calibrationSkipped,calibrationFailures};
 }
 // Call after the pagination engine has already measured the column spread.
 // Otherwise scrollWidth on each paragraph forces an early whole-chapter layout.
 // Native fallback is still retained for any actual browser overflow.
 function validate(doc,anchor=null){
  const state=cacheByDoc.get(doc);
  if(!state?.deferredPending?.length)return {changed:false,checked:0};
  const pending=state.deferredPending;
  state.deferredPending=[];
  const win=doc.defaultView;
  const started=win.performance?.now?.()||Date.now();
  const {calibration,calibrationCandidates,calibrationSkipped,calibrationFailures}=collectMixedFitCalibration(doc,pending);
  for(const [gap,width] of calibration)setGlueSpacing(gap,width);
  let checked=0,removed=0,changed=calibration.length>0;
  let keptRepairLines=0,keptRepairParagraphs=0;
  // A font's ink-side bearing, fractional CJK glue, and Chromium's rounded
  // scrollWidth sometimes disagree by a few pixels on narrow columns. Avoid
  // discarding a whole carefully composed paragraph when a tiny, legal local
  // reduction of *positive* Han glue is enough to make the physical line fit.
  // The correction is deliberately bounded: no punctuation or actual glyph
  // advances are altered, negative glue is never made more negative, and each
  // repaired paragraph undergoes a fresh browser overflow read below.
  const repairs=[];
  const repairsByParagraph=new Map();
  // Width snapshots belong to the entire read phase, not to an individual
  // paragraph: any style write can move later multicolumn fragments.
  const repairWidths=new Map(),repairLineWidths=new Map(),markLists=new Map();
  let repairWidthReads=0,repairLineWidthReads=0,repairWidthReuses=0,repairLineWidthReuses=0,sharedMarkScans=0;
  const readRepairWidth=(node,cache)=>{const value=node.scrollWidth-node.clientWidth;cache.set(node,value);return value;};
  for(const [p,result] of pending){
   if(!p.isConnected || result.fastSafe || result.needsPositiveGlueReview===false)continue;
   repairWidthReads++;
   if(readRepairWidth(p,repairWidths)<=2)continue;
   const children=p.children,lines=result.optimizedLines||[];
   for(let i=0;i<lines.length&&i<children.length;i++){
    const line=children[i],metric=lines[i];
    if(!line.classList.contains('folio-kp-line') || !(metric.cjkSpacing>.15))continue;
    // scrollWidth's excess must be repaired on its *own* (trailing) edge.
    // A legal opening-quote trim belongs to the opposite edge and cannot
    // excuse a 3px overrun caused by positive Han spacing on the first line.
    // Subtract only the actual end-glyph optical allowance, then let the
    // existing bounded positive-glue repair resolve minor physical overflow.
    const optical=Math.max(0,(metric.opticalEnd||0)+(metric.paintShift||0));
    repairLineWidthReads++;
    const excess=readRepairWidth(line,repairLineWidths)-optical;
    if(!(excess>1.5))continue;
    const glues=[];
    let count=0;
    for(const el of line.querySelectorAll('.folio-kp-cjk-track,.folio-kp-ideograph-glue')){
     if(el.classList.contains('folio-kp-cjk-track')){
      // A compact track deliberately excludes the final glyph of its
      // run. Its last letter-spacing is the genuine gap before that
      // untracked glyph, not a phantom trailing advance.
      const n=el.textContent.length;
      if(n){glues.push([el,n,true]);count+=n;}
     }else{
      glues.push([el,1,false]);count++;
     }
    }
    if(!count)continue;
    const step=Math.min(metric.cjkSpacing*.78,(excess+.45)/count);
    if(step<.035)continue;
    const correction={p,line,index:i,newValue:metric.cjkSpacing-step,glues};
    repairs.push(correction);
    if(!repairsByParagraph.has(p))repairsByParagraph.set(p,[]);
    repairsByParagraph.get(p).push(correction);
   }
  }
  // Do all writes together. Reading the corrected geometry afterward is one
  // layout flush, not an O(paragraphs) sequence of forced synchronous reflows.
  for(const repair of repairs){
   const spacing=repair.newValue;
   for(const [node,,track] of repair.glues){
    if(track)setTrackSpacing(node,spacing);
    else setGlueSpacing(node,spacing);
   }
  }
  // Read all overflow geometry together, BEFORE restoring any paragraph.
  // A write/read cycle for each failing paragraph forces repeated whole-
  // chapter multicolumn layout, even if there are only a few failures.
  const paint=opticalPaintBoundaries(doc,pending,true,markLists);
  // Batch every paint correction after all geometry reads. A per-mark
  // relative-position write inside opticalPaintBoundaries would force
  // quadratic Chromium reflows on image-heavy or punctuation-heavy EPUBs.
  for(const [mark,shift] of paint.paintAdjustments||[]){
   mark.style.setProperty('position','relative','important');
   mark.style.setProperty('inset-inline-start',shift.toFixed(4)+'px','important');
  }
  if(paint.paintAdjustments?.length)changed=true;
  // A single correction invalidates ALL prior width snapshots, even if it
  // belonged to another paragraph. The node lists remain valid: the two
  // correction phases only write style properties, not DOM structure.
  if(repairs.length||paint.paintAdjustments?.length){repairWidths.clear();repairLineWidths.clear();}
  const overflow=[];
  // Final overflow checks are a read-only phase after every paint shift.
  // Index the first end mark of each direct child in document order once,
  // rather than querying every line again in the two distinct safety tests.
  // No cache survives this paragraph or the subsequent restoration writes.
  let endMarkScans=0,endMarkLineLookups=0,lineGeometryReads=0,lineGeometryReuses=0;
  for(const [p,result] of pending){
   if(!p.isConnected)continue;
   const saved=state.entries.get(p);
   if(result.fastSafe && !result.hasOpticalMarks && !result.needsPositiveGlueReview && !paint.unsafe.has(p)){
    if(saved){saved.validatedSafe=true;saved.validatedWidth=result.fitWidth;}
    continue;
   }
   checked++;
   const excess=repairWidths.has(p)?(repairWidthReuses++,repairWidths.get(p)):p.scrollWidth-p.clientWidth;
   let endMarks=null;
   const lineExcesses=new Map();
   const endMark=line=>{
    if(!line)return undefined;
    if(!endMarks){
     endMarks=new Map();
     let marks=markLists.get(p);
     if(marks){sharedMarkScans++;}else{endMarkScans++;marks=p.querySelectorAll('.folio-kp-optical-end');}
     for(const mark of marks){
      if(!mark.classList.contains('folio-kp-optical-end'))continue;
      let child=mark.parentElement;
      // A child which itself is the mark is not returned by its own
      // querySelector; match only descendants, as in the original checks.
      while(child&&child!==p&&child.parentElement!==p)child=child.parentElement;
      if(child&&child!==p&&!endMarks.has(child))endMarks.set(child,mark);
     }
    }
    endMarkLineLookups++;return endMarks.get(line);
   };
   const lineExcess=line=>{
    if(lineExcesses.has(line)){lineGeometryReuses++;return lineExcesses.get(line);}
    let value;
    if(repairLineWidths.has(line)){repairLineWidthReuses++;value=repairLineWidths.get(line);}
    else{value=line.scrollWidth-line.clientWidth;lineGeometryReads++;}
    lineExcesses.set(line,value);return value;
   };
   let safe=excess<=2 && !paint.unsafe.has(p);
   if(!safe && !paint.unsafe.has(p)){
    // A negative start margin exposes the *empty* left bearing of an
    // opening punctuation outside the inline box. Chromium counts that
    // invisible margin in the parent's scrollWidth even when the glyph's
    // ink is safely inside the text edge. Validate the actual individual
    // line boxes before calling this a genuine overflow; permit only the
    // precise measured leading trim plus a 2px browser rounding margin.
    let edgeAllowance=0;
    for(const [i,line] of (result.optimizedLines||[]).entries()){
     const lastMark=endMark(p.children[i]);
     const actualShift=lastMark?(parseFloat(lastMark.style.insetInlineStart)||0):(line.paintShift||0);
     edgeAllowance=Math.max(edgeAllowance,line.punctStart||0,(line.opticalEnd||0)+actualShift);
    }
    if(edgeAllowance>.02 && excess<=edgeAllowance+2.1){
     safe=true;
     let i=0;
     for(const line of p.children){
      const measured=result.optimizedLines[i++];
      // The line scroll rect still includes the *empty* glyph advance
      // eliminated by a negative end margin. We only disregard an excess
      // bounded by that exact glyph's font-ink-limited optical trim.
      const mark=endMark(line);
      const actualShift=mark?(parseFloat(mark.style.insetInlineStart)||0):(measured?.paintShift||0);
      if(lineExcess(line)>(measured?.opticalEnd||0)+actualShift+2.1){safe=false;break;}
     }
    }
   }
   // Fragmented paragraphs can have a benign aggregate scrollWidth even
   // when an individual line overflows its own column. Review the lines
   // that use CJK composition or optical edges independently. A relative
   // paint shift and the negative end margin are distinct legal allowances;
   // the ink-boundary check above separately constrains the actual glyph.
   if(safe && (result.hasOpticalMarks || result.needsPositiveGlueReview)){
    for(const line of p.children){
     if(!line.classList.contains('folio-kp-line'))continue;
     const mark=endMark(line);
     const allowance=mark?Math.max(0,-(parseFloat(mark.style.marginInlineEnd)||0))+
      Math.max(0,parseFloat(mark.style.insetInlineStart)||0):0;
     if(lineExcess(line)>allowance+2.1){safe=false;break;}
    }
   }
   if(safe){
    if(saved){saved.validatedSafe=true;saved.validatedWidth=result.fitWidth;}
    // Keep the optimizer's retained plan synchronized with the actually
    // rendered spacing; otherwise an incremental reflow could compare against
    // stale CJK glue values and reintroduce the same overflow.
    const retainedCorrections=repairsByParagraph.get(p)||[];
    if(retainedCorrections.length){keptRepairParagraphs++;keptRepairLines+=retainedCorrections.length;}
    for(const repair of retainedCorrections){
     if(result.optimizedLines?.[repair.index])result.optimizedLines[repair.index].cjkSpacing=repair.newValue;
     if(result.lineLayout?.[repair.index])result.lineLayout[repair.index].cjkSpacing=repair.newValue;
     if(saved?.optimizedLines?.[repair.index])saved.optimizedLines[repair.index].cjkSpacing=repair.newValue;
     if(saved?.lineLayout?.[repair.index])saved.lineLayout[repair.index].cjkSpacing=repair.newValue;
    }
   }else overflow.push([p,result,saved]);
  }
  const baseline=[];
  // Save the anchor before either baseline or native replacement.
  let anchorMemory=null;
  for(const [p] of overflow)if(anchor?.node&&p.contains(anchor.node)){anchorMemory=anchorInfo(anchor,p);break;}
  for(const [p,result,saved] of overflow){
   if(result.baselineFragments && !paint.unsafe.has(p)){
    p.replaceChildren(...result.baselineFragments);
    baseline.push([p,result,saved]);
   }
  }
  // One read phase for any attempted baseline alternatives.
  const toRestore=overflow.filter(([p,result])=>!result.baselineFragments||paint.unsafe.has(p));
  for(const [p,result,saved] of baseline){
   if(p.scrollWidth<=p.clientWidth+2){
    state.stats.lines+=result.baselineLines-result.lines;
    if(saved){saved.lines=result.baselineLines;saved.validatedSafe=true;saved.validatedWidth=result.fitWidth;}
    changed=true;
   }else toRestore.push([p,result,saved]);
  }
  // One final write phase for all genuinely invalid paragraphs.
  for(const [p,result,saved] of toRestore){
   if(saved?.original)p.replaceChildren(...saved.original.childNodes);
   p.removeAttribute('data-folio-kp');
   state.entries.delete(p);
   if(saved?.readingWindow)state.windowTried?.add(p);
   state.stats.processed--;state.stats.skipped++;state.stats.lines-=result.lines;state.stats.chars-=result.chars;
   removed++;changed=true;
  }
  changed=changed||keptRepairLines>0;
  state.stats.validationCalibrationCandidatesTotal=(state.stats.validationCalibrationCandidatesTotal||0)+calibrationCandidates;
  state.stats.validationCalibrationSkippedTotal=(state.stats.validationCalibrationSkippedTotal||0)+calibrationSkipped;
  state.stats.validationCalibrationFailures=calibrationFailures;
  state.stats.validationCalibrationFailuresTotal=(state.stats.validationCalibrationFailuresTotal||0)+calibrationFailures;
  state.stats.validationMs=(win.performance?.now?.()||Date.now())-started;
  state.stats.validationChecked=checked;
  for(const [key,value] of Object.entries({validationEndMarkScans:endMarkScans,validationEndMarkLineLookups:endMarkLineLookups,validationLineGeometryReads:lineGeometryReads,validationLineGeometryReuses:lineGeometryReuses,validationRepairWidthReads:repairWidthReads,validationRepairLineWidthReads:repairLineWidthReads,validationRepairWidthReuses:repairWidthReuses,validationRepairLineWidthReuses:repairLineWidthReuses,validationSharedMarkScans:sharedMarkScans})){
   state.stats[key]=value;state.stats[key+'Total']=(state.stats[key+'Total']||0)+value;
  }
  state.stats.validationInkChecked=paint.checked;
  state.stats.validationInkMeasurements=paint.measurements;
  state.stats.validationInkCacheHits=paint.cacheHits;
  state.stats.validationInkFallbacks=paint.unsafe.size;
  state.stats.validationInkParagraphs=paint.inspectedParagraphs||0;
  state.stats.validationInkLines=paint.inspectedLines||0;
  // Incremental chapters may validate multiple batches. Per-batch counters
  // cannot be compared across builds because scheduler timing varies; retain
  // cumulative glyph/paragraph/line counts for reproducible diagnostics.
  state.stats.validationInkCheckedTotal=(state.stats.validationInkCheckedTotal||0)+paint.checked;
  state.stats.validationInkLinesTotal=(state.stats.validationInkLinesTotal||0)+(paint.inspectedLines||0);
  state.stats.validationInkParagraphsTotal=(state.stats.validationInkParagraphsTotal||0)+(paint.inspectedParagraphs||0);
  state.stats.validationInkMeasurementsTotal=(state.stats.validationInkMeasurementsTotal||0)+paint.measurements;
  state.stats.validationInkCacheHitsTotal=(state.stats.validationInkCacheHitsTotal||0)+paint.cacheHits;
  // The progressive compositor may validate several batches. Preserve
  // per-batch fields for compatibility and add cumulative counters so a
  // later clean batch cannot hide an earlier unsafe paragraph restoration.
  state.stats.validationFallbacks=removed;
  state.stats.validationFallbacksTotal=(state.stats.validationFallbacksTotal||0)+removed;
  state.stats.validationCheckedTotal=(state.stats.validationCheckedTotal||0)+checked;
  state.stats.validationRepairLinesTotal=(state.stats.validationRepairLinesTotal||0)+keptRepairLines;
  state.stats.validationRepairLines=keptRepairLines;
  state.stats.validationRepairParagraphs=keptRepairParagraphs;
  const remapped=anchorMemory?restoreAnchor(anchorMemory):null;
  return {changed,checked,removed,anchor:remapped?{...anchor,...remapped}:anchor};
 }
 // Drop references to an already detached rendering without touching its
 // nodes: the virtual controller may need that exact DOM for rollback.
 function releaseDetached(doc){
  const s=cacheByDoc.get(doc);if(!s)return;
  if([...s.entries.keys()].some(p=>doc.body.contains(p)))throw Error('cannot release mounted quality layout');
  discardRefinement(s);cacheByDoc.delete(doc);
 }
 function invalidate(doc){const s=cacheByDoc.get(doc);if(s){discardRefinement(s);s.invalid=true;if(s.stats){s.stats.progressiveReady=false;s.stats.readingWindowPending=false;}}paragraphCachesByDoc.delete(doc);metricsCacheByDoc.delete(doc);inkMetricsCacheByDoc.delete(doc);discretionaryShapesByDoc.delete(doc);paintMeasureByDoc.delete(doc);measuredTemplatesByDoc.delete(doc);planCachesByDoc.delete(doc);
  // Retain only bounded, unmeasured lexical tokens, keyed by complete text
  // and hyphenation generation. They contain no DOM, font or page geometry.
  // Weak document ownership still releases the cache when the iframe dies.
 }
 function stats(doc){return cacheByDoc.get(doc)?.stats||null;}
 // Diagnostics contain counts/estimated bytes only, never text or font data.
 function cacheStats(doc){const plans=planCachesByDoc.get(doc);return {
  plans:plans?.size||0,estimatedPlanBytes:plans?.bytes||0,
  planEvictions:plans?.evictions||0,planSkipped:plans?.skipped||0,planHits:plans?.hits||0,planMisses:plans?.misses||0,planByteBudget:MAX_PLAN_CACHE_BYTES,
  planEntryBudget:MAX_PLAN_CACHE_ENTRIES,
  measuredTemplates:measuredTemplatesByDoc.get(doc)?.size||0,
  estimatedTemplateBytes:measuredTemplatesByDoc.get(doc)?.bytes||0,
  templateByteBudget:MAX_TEMPLATE_CACHE_BYTES,
  preparedTexts:preparedTextCachesByDoc.get(doc)?.size||0,
  preparedTextHits:preparedTextCachesByDoc.get(doc)?.lexicalHits||0,
  preparedTextMisses:preparedTextCachesByDoc.get(doc)?.lexicalMisses||0,
  estimatedPreparedTextBytes:preparedTextCachesByDoc.get(doc)?.bytes||0,
  preparedTextByteBudget:MAX_PREPARED_TEXT_BYTES,
  glyphWidths:metricsCacheByDoc.get(doc)?.size||0,
  estimatedGlyphWidthBytes:metricsCacheByDoc.get(doc)?.bytes||0,
  glyphWidthByteBudget:METRIC_WIDTH_BYTES,
  glyphWidthEvictions:metricsCacheByDoc.get(doc)?.evictions||0,
  glyphWidthSkipped:metricsCacheByDoc.get(doc)?.skipped||0,
  estimatedGlyphInkBytes:inkMetricsCacheByDoc.get(doc)?.bytes||0,
  glyphInkByteBudget:METRIC_INK_BYTES,
  glyphInkEvictions:inkMetricsCacheByDoc.get(doc)?.evictions||0,
  discretionaryShapes:discretionaryShapesByDoc.get(doc)?.size||0,
  discretionaryShapeHits:discretionaryShapesByDoc.get(doc)?.hits||0,
  discretionaryShapeMisses:discretionaryShapesByDoc.get(doc)?.misses||0,
  estimatedDiscretionaryShapeBytes:discretionaryShapesByDoc.get(doc)?.bytes||0,
  discretionaryShapeByteBudget:MAX_DISCRETIONARY_SHAPE_BYTES,
  discretionaryShapeEvictions:discretionaryShapesByDoc.get(doc)?.evictions||0,
  discretionaryShapeSkipped:discretionaryShapesByDoc.get(doc)?.skipped||0,
  estimatedPaintInkBytes:paintMeasureByDoc.get(doc)?.inkCache?.bytes||0,
  paintInkByteBudget:METRIC_INK_BYTES
 };}
 return {typeset,beginReadingWindow,prioritizeRefinement,opticalOuterGutter,cancelReadingWindow,refine,solvePendingInWorker,canPrefetchPendingMeasurement,prefetchPendingMeasurement,commitRefinement,validate,verifyClonedInk,restore,retainRestoredMeasurements,restoreMeasurementOverlap,releaseDetached,invalidate,stats,cacheStats,createPlanExchange,tokenize,discretionaryTokens,breakAfter,optimize,nodesFor,populateWidths,version:'1.52.99-document-shared-shape-cache'};
});
