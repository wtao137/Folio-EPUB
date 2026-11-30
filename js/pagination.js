'use strict';
function folioScheduleProgressiveWrap(doc,token){
 if(folioVirtualTrial&&!folioVirtualTrial.restoring)return;
 const kp=window.FolioKnuthPlass,frame=$('readerFrame');
 // The preview solver is invalidated when the detached tail mounts.
 if(folioChapterMountJob?.doc===doc){
  if(folioProgressiveWrapJob?.doc===doc)folioCancelProgressiveWrap();
  return;
 }
 const progress=kp?.stats?.(doc);
 if(!state.settings.qualityWrap || !(progress?.progressiveRemaining||progress?.progressiveReady) ||
    doc!==frame.contentDocument || token!==state.renderToken){
  if(folioProgressiveWrapJob?.doc===doc)folioCancelProgressiveWrap();
  return;
 }
 const layoutKey=folioPageLayoutKey(frame);
 if(folioProgressiveWrapJob && !folioProgressiveWrapJob.cancelled &&
    folioProgressiveWrapJob.doc===doc && folioProgressiveWrapJob.token===token &&
    folioProgressiveWrapJob.layoutKey===layoutKey&&folioProgressiveWrapJob.revision===folioLayoutVersion(doc)&&
    folioProgressiveWrapJob.fontStatus===(doc.fonts?.status||''))return;
 folioCancelProgressiveWrap();
 const job={doc,token,layoutKey,revision:folioLayoutVersion(doc),fontStatus:doc.fonts?.status||'',cancelled:false,idleId:null,usesIdle:false,ticket:null,lastRefineAt:performance.now(),paused:false,resume:null,usesFrame:false,workerWait:null,selectionWake:null,speechWake:null,focusWake:null,ready:!!progress.progressiveReady,readyAt:progress.progressiveReady?performance.now():null};
 folioProgressiveWrapJob=job;
 const valid=()=>!job.cancelled&&job===folioProgressiveWrapJob&&
  state.settings.qualityWrap&&state.renderToken===token&&
  $('readerFrame').contentDocument===doc&&!$('readerView').hidden&&
  layoutKey===folioPageLayoutKey($('readerFrame'))&&
  job.revision===folioLayoutVersion(doc)&&job.fontStatus===(doc.fonts?.status||'');
 const next=(delay=0)=>{
  if(job.idleId!==null)return;
  if(job.workerWait&&(job.workerWait.prefetchTried||!kp.canPrefetchPendingMeasurement?.(doc)))return;
  if(!valid()){if(job===folioProgressiveWrapJob)folioCancelProgressiveWrap();return;}
  const ticket=Symbol();job.ticket=ticket;
  const step=deadline=>{
   if(job.ticket!==ticket)return;
   job.ticket=null;job.idleId=null;
   if(!valid()){if(job===folioProgressiveWrapJob)folioCancelProgressiveWrap();return;}
   if(document.visibilityState==='hidden'){job.paused=true;return;}
   const quiet=folioPageTurnQuietDelay(doc);
   if(quiet>0){next(Math.ceil(quiet));return;}
   // Preparation only measures and builds detached fragments. A static text
   // selection need not block it; the final DOM commit still protects it.
   // Keep the stricter gate for speech, focused controls and navigation.
   if(folioBackgroundLayoutBusy(doc,false)){
    // Avoid a per-frame retry loop during long speech/modal sessions.
    if(job.workerWait){job.workerWait.prefetchTried=true;return;}
    if(state.tts.mode!=='stopped'){
     // Speech can last for minutes, including a paused session. Stop wakes
     // the parked job immediately; keep a slow fallback for other transitions.
     folioParkProgressiveWrap(job,next,'speech');
     return;
    }
    if(folioHasProtectedFocus(doc)){
     // A focused EPUB control/link may stay focused indefinitely. Defer
     // until focus leaves; recheck all guards in the next scheduled slice.
     // Removing a focused node does not always dispatch focusout.
     folioParkProgressiveWrap(job,next,'focus');
     return;
    }
    if(!$('pageJumpInput').hidden){
     folioParkProgressiveWrap(job,next,'pageJump');
     return;
    }
    next(120);return;
   }
   if(job.ready&&folioHasTextSelection(doc)){
    // A prepared job can wait for the real selection event instead of
    // repeatedly scheduling animation frames while the reader copies text.
    // Keep a slow fallback for browsers that miss a selectionchange event.
    folioParkProgressiveWrap(job,next,'selection');
    return;
   }
   if(job.ready){
    // Any completed queue with no fragments and no deferred native styles
    // is a no-op on the live DOM. The engine must still finalize and verify
    // its source guard (and record failed reading-window candidates).
    const readyStats=kp.stats?.(doc);
    if(readyStats?.progressiveReady&&readyStats.progressivePrepared===0&&
       !folioDeferredNativeJustification.has(doc)){
     const done=kp.commitRefinement(doc);
     if(done.stale&&done.sourceChanged)folioRecoverAtomicSourceChange(doc,token);
     else folioCancelProgressiveWrap();
     return;
    }
    let commitInputPending=false;
    try{commitInputPending=!!navigator.scheduling?.isInputPending?.();}catch{}
    const commitDelay=folioCommitInputDelay(job.readyAt??performance.now(),performance.now(),commitInputPending);
    if(commitDelay){next(commitDelay);return;}
    // Publish prepared DOM and pagination before the same paint.
    const flushed=flushFolioAnchor();
    const page=state.paging.page,chapter=state.chapter,frac=pageFraction();
    // A verified saved location (including bounded-reading recovery) is
    // more precise than a new caret sampled near the top of the spread.
    // Normal navigation clears or updates the current anchor in goToPage.
    const current=state.readingAnchor;
    const retained=!flushed&&current?.doc===doc&&current.folioPage===page&&current.folioChapter===chapter&&
     pageForReadingAnchor(current,doc,doc.body,state.paging.step,state.paging.pages)===page?current:null;
    const anchor=flushed||retained||visibleReadingAnchor()||current;
    const witness=folioQualityCommitWitness.get(doc);
    const done=kp.commitRefinement(doc,anchor);
    if(done.stale){if(done.sourceChanged)folioRecoverAtomicSourceChange(doc,token);else folioCancelProgressiveWrap();return;}
    const nativeRestored=folioFinishLongProseLayout(doc);
    if(done.anchor?.node?.isConnected)state.readingAnchor={...done.anchor,folioPage:page,folioChapter:chapter};
    folioCancelProgressiveWrap();
    if(done.committed>0||nativeRestored>0){
     invalidateFolioPageLayout(doc);
     folioCancelScheduledPagination();
     paginateChapter(frac,token,false,false,false,witness);
    }
    return;
   }
   let inputPending=false;
   try{inputPending=!!navigator.scheduling?.isInputPending?.();}catch{}
   const budget=folioRefineIdleBudget(deadline,performance.now()-job.lastRefineAt,inputPending);
   // A single optional idle lookahead overlaps the worker, without touching
   // the in-flight frontier. If the worker finishes first, this callback
   // simply becomes the next normal refinement slice.
   if(job.workerWait){
    job.workerWait.prefetchTried=true;
    if(inputPending||!budget)return;
    const ahead=kp.prefetchPendingMeasurement?.(doc,{budgetMs:budget});
    if(ahead?.stale&&valid()){
     if(ahead.sourceChanged)folioRecoverAtomicSourceChange(doc,token);
     else folioCancelProgressiveWrap();
    }
    return;
   }
   if(!budget){next(inputPending?24:0);return;}
   job.lastRefineAt=performance.now();
   const result=kp.refine(doc,{budgetMs:budget});
   if(!valid()){if(job===folioProgressiveWrapJob)folioCancelProgressiveWrap();return;}
   if(result.stale){if(result.sourceChanged)folioRecoverAtomicSourceChange(doc,token);else folioCancelProgressiveWrap();return;}
   if(!result.ready){
    // Native reading now uses the same optional numerical worker as bounded
    // windows. Never advance the local frontier while its snapshot is in
    // flight. No DOM or Canvas work leaves the main thread. The engine's
    // exact result verification and timeout fallback remain authoritative.
    if(result.optimizationInProgress&&!result.measurementInProgress&&kp.solvePendingInWorker&&typeof AbortController==='function'){
     const controller=new AbortController();
     let work=null;
     try{work=kp.solvePendingInWorker(doc,controller.signal);}catch{controller.abort();}
     if(work){
      const flight={controller,prefetchTried:false};job.workerWait=flight;
      const resume=()=>{
       if(job.workerWait!==flight)return;
       job.workerWait=null;
       if(!valid()){if(job===folioProgressiveWrapJob)folioCancelProgressiveWrap();return;}
       next();
      };
      Promise.resolve(work).then(resume,resume);
      next();return;
     }
    }
    next();return;
   }
   // Queue the visual transaction for a frame; recheck all guards at commit.
   job.ready=true;job.readyAt=performance.now();next();
  };
  // Hidden tabs must not spend CPU or hold a permanent wake-up timer.
  // The visibility listener below resumes this exact job once, and the
  // ordinary token/layout checks prevent a detached chapter from resuming.
  if(document.visibilityState==='hidden'){job.paused=true;return;}
  job.paused=false;job.usesFrame=false;
  if(delay>0){
   job.usesIdle=false;
   job.idleId=setTimeout(()=>{
    if(job.ticket!==ticket)return;
    job.ticket=null;job.idleId=null;next();
   },delay);
  }else if(job.ready){
   job.usesFrame=true;job.usesIdle=false;job.idleId=requestAnimationFrame(()=>step(null));
  }else if(typeof requestIdleCallback==='function'){
   job.usesIdle=true;job.idleId=requestIdleCallback(step,{timeout:1200});
  }else{
   job.usesIdle=false;job.idleId=setTimeout(()=>step(null),24);
  }
 };
 job.resume=next;
 // The first frame and page controls are ready before any idle refinement.
 next();
}
// v95.26: progressively determine which code listings need a keyboard tab
// stop. Only the first few blocks can delay the initial page. The remainder
// are handled in bounded idle slices; data never leaves the EPUB iframe.
// The job must not touch a detached chapter after a font/width/book change.
let folioCodeFocusJob=null;
const folioCodeAutoTabIndex=new WeakSet();
const folioScrollGestureCache=new WeakMap();
let folioScrollGeometryEpoch=0;
function folioCancelCodeFocusCallback(job){
 job.ticket=null;
 if(job.timer!==null){
  if(job.usesIdle&&typeof cancelIdleCallback==='function')cancelIdleCallback(job.timer);
  else clearTimeout(job.timer);
  job.timer=null;
 }
}
function folioCancelCodeFocusJob(){
 const job=folioCodeFocusJob;
 if(!job)return;
 job.cancelled=true;
 folioCancelCodeFocusCallback(job);
 folioCodeFocusJob=null;
}
function folioCodeScrollGeometry(el){
 // Short-lived per-element geometry avoids repeated layout getters on every
 // high-frequency touchpad/wheel tick; full reflow always bumps the epoch.
 const now=performance.now(),cached=folioScrollGestureCache.get(el);
 if(cached&&cached.epoch===folioScrollGeometryEpoch&&now-cached.time<160)return cached;
 const g={time:now,epoch:folioScrollGeometryEpoch,
  w:el.scrollWidth,cw:el.clientWidth,h:el.scrollHeight,ch:el.clientHeight};
 folioScrollGestureCache.set(el,g);
 return g;
}
function folioPrepareCodeScrollports(doc,token){
 folioCancelCodeFocusJob();
 folioScrollGeometryEpoch++;
 const blocks=doc.body?.querySelectorAll('pre');
 if(!blocks?.length)return;
 const job={doc,token,blocks,revision:folioLayoutVersion(doc),layoutKey:folioPageLayoutKey($('readerFrame')),index:0,timer:null,ticket:null,usesIdle:false,cancelled:false,paused:false,resume:null};
 folioCodeFocusJob=job;
 const valid=()=>!job.cancelled&&folioCodeFocusJob===job&&
  state.renderToken===token&&$('readerFrame').contentDocument===doc&&!$('readerView').hidden&&
  job.revision===folioLayoutVersion(doc);
 const validLayout=()=>valid()&&job.layoutKey===folioPageLayoutKey($('readerFrame'));
 const scan=(limit,deadline)=>{
  let processed=0;
  while(valid()&&job.index<blocks.length&&processed<limit){
   if(deadline&&processed>=4&&deadline.timeRemaining()<1)break;
   const el=blocks[job.index++];processed++;
   if(!el.isConnected)continue;
   // Authored tab stops are not modified; avoid redundant layout queries.
   if(el.hasAttribute('tabindex')&&!folioCodeAutoTabIndex.has(el))continue;
   const overflow=el.scrollWidth>el.clientWidth+2||el.scrollHeight>el.clientHeight+2;
   if(overflow){
    if(!el.hasAttribute('tabindex')){el.tabIndex=0;folioCodeAutoTabIndex.add(el)}
   }else if(folioCodeAutoTabIndex.has(el)){
    if(el.getAttribute('tabindex')==='0')el.removeAttribute('tabindex');
    folioCodeAutoTabIndex.delete(el);
   }
  }
  return processed;
 };
 const next=()=>{
  if(!validLayout()){if(folioCodeFocusJob===job)folioCancelCodeFocusJob();return}
  if(job.index>=blocks.length){folioCodeFocusJob=null;return}
  if(document.visibilityState==='hidden'){job.paused=true;return;}
  if(job.timer!==null)return;
  job.paused=false;
  const ticket=Symbol();job.ticket=ticket;
  const callback=deadline=>{
   // A queued callback from before suspension must not clear a newer timer.
   if(job.ticket!==ticket)return;
   job.ticket=null;job.timer=null;
   if(!validLayout()){if(folioCodeFocusJob===job)folioCancelCodeFocusJob();return}
   if(document.visibilityState==='hidden'){job.paused=true;return;}
   const quiet=folioPageTurnQuietDelay(doc);
   if(quiet>0){
    const waitTicket=Symbol();job.ticket=waitTicket;job.usesIdle=false;
    job.timer=setTimeout(()=>{
     if(job.ticket!==waitTicket)return;
     job.ticket=null;job.timer=null;next();
    },Math.ceil(quiet));return;
   }
   scan(32,deadline);
   next();
  };
  if(typeof requestIdleCallback==='function'){
   job.usesIdle=true;job.timer=requestIdleCallback(callback,{timeout:700});
  }else{
   job.usesIdle=false;job.timer=setTimeout(()=>callback(null),32);
  }
 };
 job.resume=next;
 if(document.visibilityState!=='hidden')scan(12,null);
 next();
}
// Pausing idle work on visibility changes saves wakeups on background tabs.
// Do not cancel the calculation state: returning to the same visible chapter
// resumes at the original token/candidate without redoing already measured
// Canvas widths or Knuth–Plass DP. Leaving the reader cancels outright.
document.addEventListener('visibilitychange',()=>{
 const hidden=document.visibilityState==='hidden';
 const wrap=folioProgressiveWrapJob,code=folioCodeFocusJob;
 if(hidden){
  if(wrap&&!wrap.cancelled){
   folioPauseProgressiveWrap(wrap);
  }
  if(code&&!code.cancelled){
   folioCancelCodeFocusCallback(code);
   code.paused=true;
  }
 }else{
  if(wrap?.paused&&!wrap.cancelled){wrap.paused=false;wrap.resume?.()}
  if(code?.paused&&!code.cancelled){code.paused=false;code.resume?.()}
 }
});
// Two chapter-local solver exchanges for the current open-book session.
// Only numeric plans and exact measured-token witnesses cross documents.
const folioNativePlanExchanges=new Map();
let folioNativePlanSession=null,folioNativeTextWarm=null;
// Keep completed lexical records, but release the bounded text snapshot
// and cancel its outstanding callback independently on navigation.
function folioStopNativeTextWarmScan(slot=folioNativeTextWarm){
 const job=slot?.job;if(!job)return;
 slot.job=null;
 if(job.handle!==null){if(job.idle)window.cancelIdleCallback?.(job.handle);else clearTimeout(job.handle);}
 clearTimeout(job.expiry);job.candidates=null;job.ticket=null;
}
function folioClearNativeTextWarm(){
 const slot=folioNativeTextWarm;if(!slot)return;
 folioNativeTextWarm=null;folioStopNativeTextWarmScan(slot);slot.exchange.close();
}
function folioWarmNextChapterText(path,body,lang){
 const kp=window.FolioKnuthPlass,next=state.chapter+1;
 if(FOLIO_LOW_MEMORY||!state.book||!state.settings.qualityWrap||!kp?.createPlanExchange||
    document.visibilityState==='hidden'||!body||state.spine[next]?.path!==path||folioNativePlanExchanges.has(next))return;
 const session=JSON.stringify([state.book.id,state.loadToken]);
 if(folioNativePlanSession!==session)return;
 if(folioNativeTextWarm?.session===session&&folioNativeTextWarm.chapter===next)return;
 folioClearNativeTextWarm();
 // Snapshot only a bounded prefix while the sanitized source is in scope.
 const candidates=folioCollectNativeTextWarmCandidates(body,lang);
 if(candidates.length)folioScheduleNativeTextWarm(path,next,session,candidates);
}
function folioCollectNativeTextWarmCandidates(body,lang){
 const candidates=[],walker=body.ownerDocument.createTreeWalker(body,NodeFilter.SHOW_ELEMENT);
 const end=performance.now()+2;let visited=0;
 while(visited<384&&candidates.length<24&&performance.now()<end){
  const el=walker.nextNode();if(!el)break;visited++;
  if(el.localName!=='p'||el.childNodes.length!==1||el.firstChild.nodeType!==Node.TEXT_NODE||
     el.closest('[hidden],[aria-hidden="true"],aside,nav,pre,code,table,svg,math,figure,[data-folio-popup-note]'))continue;
  const text=el.firstChild.nodeValue||'';
  if(text.length<50||text.length>1200||/[\u2028\u2029]/u.test(text)||
     /\p{Script=Arabic}|\p{Script=Hebrew}|[\u202a-\u202e\u2066-\u2069]/u.test(text))continue;
  const language=(el.closest('[lang]')?.getAttribute('lang')||lang||'').trim();
  if(language.length>128)continue;
  candidates.push({text,lang:language});
 }
 return candidates;
}
// Separate lexical scope: no detached DOM or TreeWalker crosses into idle work.
function folioScheduleNativeTextWarm(path,next,session,candidates){
 const exchange=window.FolioKnuthPlass.createPlanExchange({reusePreparedText:true,scanResistant:true});
 const job={candidates,handle:null,ticket:null,idle:false,expiry:null,attempted:0,slices:0,generation:chapterPrefetch.version};
 candidates=null;
 const slot={chapter:next,session,exchange,job};folioNativeTextWarm=slot;
 const valid=()=>folioNativeTextWarm===slot&&slot.job===job&&state.book&&state.settings.qualityWrap&&
  document.visibilityState!=='hidden'&&folioNativePlanSession===session&&
  JSON.stringify([state.book.id,state.loadToken])===session&&state.chapter+1===next&&
  state.spine[next]?.path===path&&state.chapterCache.has(path)&&job.generation===chapterPrefetch.version;
 const finish=()=>{
  folioStopNativeTextWarmScan(slot);
  if(folioNativeTextWarm===slot&&!exchange.stats().textEntries)folioClearNativeTextWarm();
 };
 const schedule=()=>{
  if(!valid()){finish();return;}
  job.idle=typeof window.requestIdleCallback==='function'&&typeof window.cancelIdleCallback==='function';
  const ticket={};job.ticket=ticket;
  const callback=deadline=>{if(job.ticket!==ticket)return;job.ticket=null;run(deadline);};
  job.handle=job.idle?window.requestIdleCallback(callback):setTimeout(()=>callback(null),32);

 };
 function run(deadline){
  job.handle=null;if(!valid()){finish();return;}
  const end=performance.now()+4;let attempted=0;job.slices++;
  try{
   while(job.attempted<job.candidates.length&&attempted<4&&
         performance.now()<end&&(!deadline||deadline.timeRemaining()>1)){
    const candidate=job.candidates[job.attempted];job.candidates[job.attempted++]=null;attempted++;
    exchange.warmText(candidate.text,candidate.lang);
   }
   if(job.attempted>=job.candidates.length||exchange.stats().estimatedTextBytes>=256*1024){finish();return;}
   schedule();
  }catch(error){finish();console.debug('Text prewarm skipped:',error);}
 }
 job.expiry=setTimeout(finish,2500);schedule();
}
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState==='hidden')folioClearNativeTextWarm();
});
function folioClearNativePlanExchanges(){
 folioClearNativeTextWarm();
 for(const exchange of folioNativePlanExchanges.values())exchange.close();
 folioNativePlanExchanges.clear();folioNativePlanSession=null;
}
function folioAttachNativePlanExchange(doc,availableWidth,bodyStyle){
 const kp=window.FolioKnuthPlass;
 if(FOLIO_LOW_MEMORY||!state.book||state.chapter<0||!state.settings.qualityWrap||!kp?.createPlanExchange||!doc?.body)return;
 const session=JSON.stringify([state.book.id,state.loadToken]);
 if(folioNativePlanSession!==session){folioClearNativePlanExchanges();folioNativePlanSession=session;}
 const chapter=state.chapter;
 let exchange=folioNativePlanExchanges.get(chapter);
 if(exchange)folioNativePlanExchanges.delete(chapter);
 else if(folioNativeTextWarm?.session===session&&folioNativeTextWarm.chapter===chapter){
  folioStopNativeTextWarmScan();exchange=folioNativeTextWarm.exchange;folioNativeTextWarm=null;
 }else exchange=kp.createPlanExchange({reusePreparedText:true,scanResistant:true});
 if(folioNativeTextWarm&&folioNativeTextWarm.chapter!==chapter+1)folioClearNativeTextWarm();
 folioNativePlanExchanges.set(chapter,exchange);
 while(folioNativePlanExchanges.size>2){
  const oldest=folioNativePlanExchanges.keys().next().value;
  folioNativePlanExchanges.get(oldest).close();folioNativePlanExchanges.delete(oldest);
 }
 // Use the measured column width rather than viewport height, theme or
 // page fraction: none of those alone invalidates the solver geometry.
 const s=state.settings;
 exchange.setPlanContext?.(JSON.stringify([availableWidth,s.enFont,s.zhFont,s.forceBookFonts,s.fontSize,
  s.lineHeight,s.paragraphSpace,doc.documentElement.lang||'',doc.defaultView?.devicePixelRatio||1,
  bodyStyle.fontSize,bodyStyle.fontFamily,bodyStyle.fontWeight,bodyStyle.fontStyle,bodyStyle.letterSpacing]));
 exchange.attach(doc);
}
function folioCapturePaginationAnchor(doc){
 if(!doc?.body||doc!==$('readerFrame').contentDocument)return;
 // Capture the current visible text before any geometry-changing CSS
 // resets. The page count and chapter fraction can shift after late images,
 // fonts or a window resize, but this in-document anchor remains meaningful.
 flushFolioAnchor();
 // A newly committed chapter has no previous readable page to anchor.
 // Avoid a premature elementFromPoint()/Range layout pass before its first
 // Knuth–Plass composition. Existing chapters still capture their anchor.
 if(state.paging.step>0 && (!state.readingAnchor||state.readingAnchor.doc!==doc||
    !state.readingAnchor.node?.isConnected||state.readingAnchor.folioPage!==state.paging.page)){
  state.readingAnchor=visibleReadingAnchor();
  if(state.readingAnchor){
   state.readingAnchor.folioPage=state.paging.page;
   state.readingAnchor.folioChapter=state.chapter;
  }
 }
}
// A completed refinement has already passed the exact same solver context.
// Reuse that fact only for source-certified, fully mounted prose, checking
// fresh measured geometry and the full layout revision after commit.
const folioQualityCommitWitness=new WeakMap();
const folioQualityCommitStats={reused:0,rejected:0};
// Native column calibration is intentionally independent of the source DOM.
// A zero-size, hidden shadow host in the application document reproduces the
// measured multicol width/gap with no publisher selectors or reader mutations.
const folioNativeColumnCalibration=new Map();
const folioColumnProbeStats={hits:0,probes:0,evictions:0};
function folioCalibratedNativeColumns(doc,body,cs,width,gap,cols){
 const info=folioChapterMountJob?.doc===doc&&folioChapterMountJob.container?folioChapterMountJob.info:folioSourceCoordinateInfo(doc);
 const container=!!info?.nativePreviewCounts;
 // Direct prose has a separate whole-source certificate. Use the same
 // calibrated pitch in native reading and in certified bounded reading.
 const direct=!!info&&!info.boundedOnly&&folioProseSourceInfo.get(doc)===info&&folioPageSourceByDoc.has(doc);
 if((!container&&!direct)||
  !Number.isFinite(width)||width<100||!Number.isFinite(gap)||gap<0||!Number.isInteger(cols)||cols<1||cols>3||
  cs.columnWidth!=='auto'||cs.columnFill!=='auto'||cs.direction!=='ltr'||cs.writingMode!=='horizontal-tb'||
  ['paddingLeft','paddingRight','paddingTop','paddingBottom','borderLeftWidth','borderRightWidth','borderTopWidth','borderBottomWidth'].some(k=>parseFloat(cs[k])!==0))return null;
 // The source certificate excludes publisher CSS. Recheck that premise
 // even on a memo hit, since CSSOM mutations need not change source identity.
 if(!folioOnlyReaderStyleRules(doc))return null;
 const view=doc.defaultView,unitZoom=c=>!c.zoom||c.zoom==='1'||c.zoom==='normal';
 // The two documents must share their CSS pixel scale. A scaled reader is
 // not certified by an unscaled probe. Do not cache failures.
 const outerRoot=getComputedStyle(document.documentElement),outerBody=getComputedStyle(document.body);
 if(!view||view.devicePixelRatio!==window.devicePixelRatio||!unitZoom(cs)||!unitZoom(view.getComputedStyle(doc.documentElement))||
  !unitZoom(outerRoot)||!unitZoom(outerBody)||Math.round(width*64)/64!==width)return null;
 // A transform on an ancestor of the isolated probe may alter its measured
 // pitch. Preserve the fresh-probe path in that environment, never reuse or
 // publish a shared calibration obtained under a transformed outer shell.
 const untransformed=style=>['transform','translate','rotate','scale','perspective'].every(k=>!style[k]||style[k]==='none');
 const cacheable=untransformed(outerRoot)&&untransformed(outerBody);
 const key=JSON.stringify([width,gap,cols,view.devicePixelRatio,window.visualViewport?.scale||1]);
 const prior=cacheable?folioNativeColumnCalibration.get(key):null;
 if(prior){folioNativeColumnCalibration.delete(key);folioNativeColumnCalibration.set(key,prior);folioColumnProbeStats.hits++;return prior;}
 folioColumnProbeStats.probes++;
 let host;
 try{
  host=document.createElement('div');host.style.cssText='all:initial!important;position:fixed!important;left:0!important;top:0!important;width:0!important;height:0!important;visibility:hidden!important;pointer-events:none!important;overflow:hidden!important;contain:strict!important;';
  const shadow=host.attachShadow({mode:'closed'}),box=document.createElement('div');
  box.style.cssText=`all:initial;display:block;position:absolute;left:0;top:0;box-sizing:border-box;width:${width}px;height:32px;margin:0;padding:0;border:0;writing-mode:horizontal-tb;direction:ltr;column-count:${cols};column-width:auto;column-gap:${gap}px;column-fill:auto;overflow:visible;`;
  const probes=Array.from({length:cols*5+1},(_,i)=>{const e=document.createElement('div');e.style.cssText='all:initial;display:block;height:1px;margin:0;padding:0;border:0;break-inside:avoid;'+(i<cols*5?'break-after:column':'');return e;});
  box.append(...probes);shadow.append(box);document.body.append(host);
  if(box.getBoundingClientRect().width!==width)return null;
  const rows=probes.map(e=>{const r=e.getClientRects();if(r.length!==1)throw Error('fragmented native column probe');const q=r[0];return [q.left,q.top,q.width,q.height];});
  const [x,y,w,h]=rows[0],stride=rows[1][0]-x,actualGap=stride-w;
  // The probe only corrects layout-unit rounding, never a different CSS
  // geometry. Require uniform columns and an independently close gap/width.
  const nominalWidth=Math.floor((width-gap*(cols-1))/cols*64+1e-6)/64;
  if(!(stride>0)||!(w>0)||h!==1||actualGap<0||Math.abs(actualGap-gap)>1/32||Math.abs(w-nominalWidth)>1/32||
   rows.some((r,i)=>!r.every(Number.isFinite)||r[0]!==x+i*stride||r[1]!==y||r[2]!==w||r[3]!==h))return null;
  const value=Object.freeze({step:stride*cols,colWidth:w,gap:actualGap});
  if(cacheable){
   folioNativeColumnCalibration.set(key,value);
   while(folioNativeColumnCalibration.size>16){folioNativeColumnCalibration.delete(folioNativeColumnCalibration.keys().next().value);folioColumnProbeStats.evictions++;}
  }
  return value;
 }catch{return null;}finally{host?.remove();}
}
// Only a fully source-certified append may borrow its measured preview width.
// This witness is used for composition, never to publish a page index.
const folioAppendWidthStats={captured:0,used:0,verified:0,rejected:0,recovered:0};
const folioNestedAppendStats={captured:0,committed:0,measurements:0,rejected:0,richContextRejected:0};
// Nested Han must restore the source before binding its coordinate tree.
// This narrower witness can retain measurements, never composed lines or
// a continuous-page certificate. The private tail has identical font policy.
function folioCaptureNestedAppendWidth(job){
 const doc=job.doc,frame=$('readerFrame'),body=doc.body;
 if(job.info?.standardRichPrefix&&!folioRichNestedContext(job.doc,job.standardRichContext||false)){
  folioNestedAppendStats.richContextRejected++;return null;
 }
 if(!job.standardQuality||(job.info?.standardRichPrefix&&!job.standardRichWitness)||job.atomicQuality||job.standardFontRejected||
    !folioStandardTailFontCurrent(job)||doc!==frame.contentDocument||body.className||
    [...body.style].some(name=>name!=='transform'&&name!=='--folio-columns')||
    doc.fonts?.status!=='loaded'||folioCurrentPageIndexStatus(doc)!=='preview')return null;
 const cs=doc.defaultView.getComputedStyle(body),cols=parseInt(cs.columnCount,10),gap=parseFloat(cs.columnGap)||0;
 const width=body.getBoundingClientRect().width,innerWidth=parseFloat(doc.defaultView.getComputedStyle(job.target).width);
 if(!Number.isFinite(width)||width<100||!Number.isFinite(innerWidth)||innerWidth<100||!Number.isInteger(cols)||cols<1||cols>3||gap<0)return null;
 folioAppendWidthStats.captured++;folioNestedAppendStats.captured++;
 return {doc,body,width,cols,gap,key:folioPageLayoutKey(frame),styleKey:readerStyleMemo.key,token:job.token,nested:true,target:job.target,innerWidth,info:job.info,fontKey:job.standardFontKey};
}
// Store exact prepared author markup for the bounded rich prefix before
// composition. Coordinate hashes only identify text, not emphasis or styles.
// Ignore the temporary native marker and the empty style left by restore().
function folioRichNestedLeafWitness(el){
 return JSON.stringify([el.localName,[...el.attributes].filter(a=>a.name!==FOLIO_PENDING_NATIVE_ATTR&&!(a.name==='style'&&!el.style.cssText)).map(a=>[a.name,a.value]),el.innerHTML]);
}
// Snapshot the *actual* style environment of the first composition, not
// just the settings key. CSSOM edits can leave style.textContent unchanged.
// This ephemeral certificate is bounded and fails closed on opaque sheets.
function folioRichNestedContext(doc,expected=null){
 if(expected===false)return null;
 try{
  const attr=el=>Array.from(el.attributes,a=>[a.name,a.value]);
  const root=JSON.stringify(attr(doc.documentElement));
  const body=JSON.stringify([attr(doc.body).filter(a=>a[0]!=='style'),
   [...doc.body.style].filter(n=>n!=='transform').map(n=>[n,doc.body.style.getPropertyValue(n),doc.body.style.getPropertyPriority(n)])]);
  if(expected&&(root!==expected.root||body!==expected.body))return null;
  if(doc.adoptedStyleSheets?.length||doc.styleSheets.length>16||
     (expected&&doc.styleSheets.length!==expected.sheets.length))return null;
  let count=0,chars=0,index=0;const sheets=[];
  for(const sheet of doc.styleSheets){
   const rules=sheet.cssRules,media=sheet.media?.mediaText||'',prior=expected?.sheets[index++];
   if(prior&&(prior.sheet!==sheet||prior.owner!==sheet.ownerNode||prior.disabled!==sheet.disabled||prior.media!==media||prior.rules.length!==rules.length))return null;
   if((count+=rules.length)>1024)return null;
   const texts=[];
   for(let i=0;i<rules.length;i++){
    const text=rules[i].cssText;if((chars+=text.length)>262144)return null;
    if(prior){if(text!==prior.rules[i])return null;}else texts.push(text);
   }
   if(!expected)sheets.push({sheet,owner:sheet.ownerNode,disabled:sheet.disabled,media,rules:texts});
  }
  return expected||{root,body,sheets};
 }catch{return null;}
}
function folioCaptureRichNestedSource(job){
 if(!job?.standardQuality||!job.info?.standardRichPrefix||!folioStandardTailFontCurrent(job)||job.target.children.length!==job.keep)return;
 job.standardRichWitness=Array.from(job.target.children,el=>({el,source:folioRichNestedLeafWitness(el)}));
}
// Flat section previews have their own certificate. Preserve only measured
// source runs, never line boxes or the preview page index. Dense primers can
// change native styles at full mount, so keep their original cold path.
function folioCaptureSectionMeasurementSource(job){
 if(!job?.sectionPrefix||job.info.densePrimer||job.doc.body.childElementCount!==job.keep||
    !job.doc.fonts||job.doc.fonts.size!==0||!folioOnlyReaderStyleRules(job.doc))return;
 job.sectionMeasureSource=Array.from(job.doc.body.children,el=>({el,source:folioRichNestedLeafWitness(el)}));
}
function folioSectionMeasurementContext(job){
 const d=job.doc,frame=$('readerFrame');
 if(!job.sectionMeasureSource||job.sectionFontRejected||!state.settings.qualityWrap||
    d!==frame.contentDocument||d.fonts?.status!=='loaded'||d.fonts.size!==0||!folioOnlyReaderStyleRules(d)||
    job.sectionFontKey!==folioRichAppendFontKey())return null;
 const context=folioRichNestedContext(d);if(!context)return null;
 return {context,key:folioPageLayoutKey(frame),styleKey:readerStyleMemo.key};
}
function folioRetainSectionMeasurements(job){
 const witness=job.sectionMeasureContext,source=job.sectionMeasureSource,d=job.doc;
 if(!witness||!source||job.sectionFontRejected||!state.settings.qualityWrap||
    d!==$('readerFrame').contentDocument||folioDeferredNativeJustification.get(d)?.length||
    job.sectionFontKey!==folioRichAppendFontKey()||d.fonts?.status!=='loaded'||d.fonts.size!==0||
    witness.key!==folioPageLayoutKey($('readerFrame'))||witness.styleKey!==readerStyleMemo.key||
    !folioOnlyReaderStyleRules(d)||!folioRichNestedContext(d,witness.context)||
    d.body.childElementCount!==job.info.blocks||!source.every(({el,source},i)=>
     d.body.children[i]===el&&folioRichNestedLeafWitness(el)===source))return null;
 return window.FolioKnuthPlass?.retainRestoredMeasurements?.(d,source.map(x=>x.el).filter(e=>e.localName==='p'))??null;
}
function folioNestedAppendSource(job,binding){
 if(!binding||!folioStandardTailFontCurrent(job))return false;
 if(job.info.standardRichPrefix){
  const witness=job.standardRichWitness;
  return !!witness&&!!folioRichNestedContext(job.doc,job.standardRichContext||false)&&witness.length===job.keep&&witness.every(({el,source},i)=>binding.nodes[i]===el&&el.parentNode===job.target&&folioRichNestedLeafWitness(el)===source);
 }
 // A coordinate hash alone does not certify style or run structure. Inspect
 // the restored prefix as well; only Folio's own font/primer markup is allowed.
 for(let i=0;i<job.keep;i++){
  const p=binding.nodes[i];if(p?.parentNode!==job.target||p.localName!=='p')return false;
  for(const a of p.attributes){if(a.name==='xmlns'||a.name.startsWith('xmlns:')||a.name===FOLIO_PENDING_NATIVE_ATTR||(a.name==='style'&&!p.style.cssText))continue;return false;}
  for(const n of p.childNodes){if(n.nodeType===Node.TEXT_NODE)continue;
   if(n.nodeType!==Node.ELEMENT_NODE||n.localName!=='span'||n.className!=='folio-latin'||n.attributes.length!==1||n.childNodes.length!==1||n.firstChild.nodeType!==Node.TEXT_NODE)return false;
  }
 }
 return true;
}
function folioRichAppendFontKey(){
 const s=state.settings;return JSON.stringify([s.enFont,s.zhFont,s.forceBookFonts,s.fontSize]);
}
// Restricted publisher rules cannot observe the absent tail. Still require
// the original style node, text, active state and live CSSOM to match the
// certificate captured before first composition. CSSOM edits do not change
// style.textContent, so a text-only comparison is not sufficient.
function folioPublisherAppendStyle(doc,source,witness=null){
 try{
  if(!source||doc.adoptedStyleSheets?.length||!folioStandardPrefixPublisherCSS(source))return null;
  let publisher=null;
  for(const sheet of doc.styleSheets){
   if(sheet.ownerNode?.id?.startsWith('folio'))continue;
   if(publisher)return null;
   publisher=sheet;
  }
  const node=publisher?.ownerNode;
  if(!node||node.localName!=='style'||node.parentNode!==doc.head||node.attributes.length||
     publisher.disabled||publisher.media?.mediaText||node.textContent!==source.replace(/\r\n?/g,'\n'))return null;
  const rules=Array.from(publisher.cssRules,r=>r.cssText);
  if(witness)return witness.sheet===publisher&&witness.node===node&&rules.length===witness.rules.length&&
   rules.every((rule,i)=>rule===witness.rules[i])?witness:null;
  return {sheet:publisher,node,rules,source};
 }catch{return null;}
}
function folioAppendStyleCurrent(doc,witness){
 return witness?!!folioPublisherAppendStyle(doc,witness.source,witness):folioOnlyReaderStyleRules(doc);
}
function folioCaptureAppendWidth(job){
 const doc=job.doc,frame=$('readerFrame'),body=doc.body;
 const rich=!!(job.emphasisPrefix&&job.info?.standardEmphasisPrefix);
 if(!state.settings.qualityWrap||!job.qualityAtStage||job.container||((job.info?.standardPaintCSS||job.info?.standardGeometryCSS)&&!job.publisherAppendStyle)||(rich&&job.richFontKey!==folioRichAppendFontKey())||(!rich&&(job.info?.boundedOnly||(job.info?.hasAnchorIds&&!job.info.anchorQualitySafe&&!job.info.anchorHanPrefixSafe)))||
    folioProseSourceInfo.get(doc)!==job.info||doc.fonts?.status!=='loaded'||
    doc!==frame.contentDocument||folioCurrentPageIndexStatus(doc)!=='preview'||
    !folioAppendStyleCurrent(doc,job.publisherAppendStyle))return null;
 const cs=doc.defaultView.getComputedStyle(body),cols=parseInt(cs.columnCount,10),gap=parseFloat(cs.columnGap)||0;
 const width=body.getBoundingClientRect().width;
 if(!Number.isFinite(width)||width<100||!Number.isInteger(cols)||cols<1||cols>3||gap<0)return null;
 folioAppendWidthStats.captured++;
 return {doc,body,width,cols,gap,key:folioPageLayoutKey(frame),styleKey:readerStyleMemo.key,token:job.token,anchored:!!job.info.hasAnchorIds,rich,info:job.info,publisherAppendStyle:job.publisherAppendStyle};
}
// Only a previously readable chapter may update saved progress here. A
// newly staged chapter restores its explicit location after pagination.
function folioSyncVerifiedReflowProgress(doc,reflow,anchoredPage){
 if(!reflow||!state.book||doc!==$('readerFrame').contentDocument||
    !folioVerifiedPageRecord(doc)||folioVirtualTrial||state.noteReturn||
    state.spine[state.chapter]?.folioDetached||state.progress[state.book.id]?.chapter!==state.chapter)return;
 if(anchoredPage!==null&&state.readingAnchor?.node?.isConnected&&state.readingAnchor.doc===doc){
  state.readingAnchor.folioPage=state.paging.page;
  state.readingAnchor.folioChapter=state.chapter;
  saveProgress();
 }else if(folioAnchorJob?.doc===doc){
  // Failed mapping: sample the actual verified fallback spread. If there
  // is no resolvable anchor, do not persist a stale generated DOM path.
  flushFolioAnchor();saveProgress(true);
 }
}
function paginateChapter(fraction=pageFraction(),token=state.renderToken,requireExact=false,deferQuality=false,appendOnly=false,commitWitness=null,appendWidth=null){
 if(token!==state.renderToken||!state.book)return;
 const frame=$('readerFrame'),doc=frame.contentDocument,body=doc?.body;
 if(!body||frame.clientWidth<1||frame.clientHeight<1)return;
 // A late-Han preview originally staged in native mode is not a quality
 // solver window. A preference change while loading still requires the
 // exact drain; a quality-staged certified prefix can compose directly.
 const lateHanMount=folioChapterMountJob;
 if(state.settings.qualityWrap&&lateHanMount?.doc===doc&&!lateHanMount.container&&!lateHanMount.qualityAtStage&&
    (lateHanMount.info.hasAnchorIds||lateHanMount.info.firstHanIndex>=lateHanMount.keep)){
  if(!folioDeferredNativeJustification.has(doc)){
   folioPendingNativeStyle(doc);const deferred=[];
   for(const block of body.children){
    if(block.localName!=='p'||deferred.length>=FOLIO_INITIAL_PROSE_LIMIT)continue;
    block.setAttribute(FOLIO_PENDING_NATIVE_ATTR,'');deferred.push(block);
   }
   folioDeferredNativeJustification.set(doc,deferred);
  }
  folioCompleteChapterMount(true);return;
 }
 // For anchored plain prose the certificate is valid only for the staged
 // quality prefix. Retire the source coordinate certificate on completion;
 // the separately guarded append transaction may retain verified KP lines.
 if(state.settings.qualityWrap&&folioProseSourceInfo.get(doc)?.hasAnchorIds&&
    !(folioChapterMountJob?.doc===doc&&folioChapterMountJob.qualityAtStage&&(folioChapterMountJob.info.anchorQualitySafe||folioChapterMountJob.info.anchorHanPrefixSafe||folioChapterMountJob.emphasisPrefix))){
  folioProseSourceInfo.delete(doc);folioContiguousProseChapters.delete(doc);
 }
 // Once the reader has moved inside the preview, a resize/font/theme reflow
 // must not reinterpret its provisional page fraction as a chapter position.
 if(folioChapterMountJob?.doc===doc&&!folioChapterMountJob.extending&&folioPreviewReadingPosition(doc)){
  folioCompleteChapterMount(true);return;
 }
 if(folioCodeFocusJob?.doc!==doc)folioCancelCodeFocusJob();
 if(folioIsFixedPage(doc)){
  const fit=folioFitFixedPage(doc);if(!fit)return;
  folioPublishPageIndex(doc,folioPageLayoutKey(frame),body,
   {page:0,pages:1,physicalPages:[0],columns:1,step:0,gap:0,restore:0,...fit});
  $('readerView').classList.remove('two-column','three-column');
  $('folioLeftMask').style.width='0px';$('folioRightMask').style.width='0px';
  $('edgePrev').style.width='28px';$('edgeNext').style.width='28px';
  goToPage(0,false,false,true);folioIndexDeferredImages(doc);syncTocHighlight();return;
 }
 const layoutKey=folioPageLayoutKey(frame);
 if(folioIncrementalPageJob?.doc===doc){
  if(!requireExact&&folioPageJobCurrent(folioIncrementalPageJob))return;
  folioCancelIncrementalPageJob();
 }
 if(['verified','preview'].includes(folioPageIndex.status(doc,layoutKey,state.paging))&&state.paging.step>0){
  // A font/image/change-to-EPUB-content invalidates this memo explicitly.
  // Otherwise not even a DOM geometry read is needed to respond to a stale
  // resize callback or a second fonts.ready scheduling request.
  const desired=Math.round(clamp(Number(fraction)||0,0,1)*(state.paging.pages-1));
  if(desired!==state.paging.page)goToPage(desired,false,true,true);
  return;
 }
 const reflow=state.paging.step>0;
 folioCapturePaginationAnchor(doc);
 // Layout metrics for in-chapter TOC anchors are invalid after fonts,
 // images or a viewport change causes a new pagination geometry.
 folioTocTarget=null;
 folioSpeechLayoutEpoch++;
 // Reset translation before collecting measurements. The multicol element's scrollWidth
 // includes columns that extend beyond its fixed-width box.
 folioSetPageTranslation(body,0);
 // A fixed 2-/3-column breakpoint could produce columns too narrow for prose.
 // Choose the largest count for which each individual column is wide enough.
 // At 20px text the minimum is 440px; larger text requires proportionally
 // wider columns. When this is impossible, a single column is preferable.
 const frameWidth=frame.clientWidth;
 // The srcdoc already contained this plan BEFORE <body> was parsed. For the
 // typical first pagination, the following comparison performs zero writes:
 // an early full layout in an incorrect default column count is avoided.
 // A resize or new font setting updates exactly one scoped CSS rule.
 const columnPlan=folioSetColumnPlan(doc,frameWidth);
 const wantedColumns=columnPlan.columns;
 const bodyStyle=doc.defaultView.getComputedStyle(body);
 const candidateGap=parseFloat(bodyStyle.columnGap)||0;
 // clientWidth rounds to integer pixels, but multicol layout retains 1/64 px
 // precision. Rounding the spread width here drifts by several pixels over a
 // long chapter and can hide the first digit behind the margin mask.
 // A wide publisher table must be sized to ONE column, not to the full
 // multicolumn body. Browser CSS percentages refer to the body spread and
 // can otherwise create a 900px table inside a 440px column.
 const reuseAppendWidth=!!(appendWidth&&(appendOnly||appendWidth.nested)&&!deferQuality&&state.settings.qualityWrap&&
  appendWidth.doc===doc&&appendWidth.body===body&&appendWidth.token===token&&
  appendWidth.key===layoutKey&&appendWidth.styleKey===readerStyleMemo.key&&
  appendWidth.cols===wantedColumns&&appendWidth.gap===candidateGap&&doc.fonts?.status==='loaded'&&
  // Anchored sources retire their coordinate certificate before composition.
  // The one-shot width witness was captured while that exact job was live.
  (appendWidth.nested?(!folioProseSourceInfo.has(doc)&&folioExtendedSourceInfo.get(doc)===appendWidth.info&&
    appendWidth.target===folioContainerPreviewRoot(body,appendWidth.info.containerPath)&&appendWidth.fontKey===folioRichAppendFontKey()):
   appendWidth.rich?(!folioProseSourceInfo.has(doc)&&folioExtendedSourceInfo.get(doc)===appendWidth.info):appendWidth.anchored?!folioProseSourceInfo.has(doc):
   folioProseSourceInfo.has(doc)&&!folioProseSourceInfo.get(doc).boundedOnly)&&folioAppendStyleCurrent(doc,appendWidth.publisherAppendStyle));
 if(appendWidth)folioAppendWidthStats[reuseAppendWidth?'used':'rejected']++;
 // Rich append may reuse measurements only under the same one-shot geometry
 // witness. If it fails, discard the previous solver state before composing.
 if((appendWidth?.rich||appendWidth?.nested)&&!reuseAppendWidth){window.FolioKnuthPlass?.invalidate?.(doc);appendOnly=false;}
 const compositionBounds=reuseAppendWidth?null:body.getBoundingClientRect();
 const compositionWidth=reuseAppendWidth?appendWidth.width:compositionBounds.width;
 const availableWidth=Math.max(100,(compositionWidth-(wantedColumns-1)*candidateGap)/wantedColumns);
 // Knuth–Plass optimizes all feasible breaks *before* measuring the complete
 // multi-column page geometry. A captured text anchor is remapped by character
 // offset if the paragraph DOM must be restored/recreated on width/font changes.
 const certifiedCommit=!!(window.FolioKnuthPlass&&state.settings.qualityWrap&&folioProseSourceInfo.has(doc)&&!folioProseSourceInfo.get(doc).boundedOnly&&
  folioChapterMountJob?.doc!==doc&&doc.fonts?.status==='loaded');
 const qualityContext=certifiedCommit?JSON.stringify([layoutKey,readerStyleMemo.key,wantedColumns,
  availableWidth,candidateGap,doc.documentElement.lang||'',doc.fonts?.status||'',
  bodyStyle.fontSize,bodyStyle.fontFamily,bodyStyle.fontWeight,bodyStyle.fontStyle,bodyStyle.letterSpacing]):null;
 const committedStats=commitWitness?window.FolioKnuthPlass?.stats?.(doc):null;
 const reuseCommittedQuality=!!(commitWitness&&certifiedCommit&&!appendOnly&&!deferQuality&&
  commitWitness===folioQualityCommitWitness.get(doc)&&commitWitness.body===body&&
  commitWitness.revision+1===folioLayoutVersion(doc)&&commitWitness.context===qualityContext&&
  committedStats?.enabled&&committedStats.progressiveRemaining===0&&!committedStats.progressiveReady);
 if(commitWitness)folioQualityCommitStats[reuseCommittedQuality?'reused':'rejected']++;
 let folioPendingKpParagraphs=0;
 const atomicPreview=folioChapterMountJob?.doc===doc&&folioChapterMountJob.atomicQuality;
 if(window.FolioKnuthPlass&&!deferQuality&&!atomicPreview&&!reuseCommittedQuality){
  folioAttachNativePlanExchange(doc,availableWidth,bodyStyle);
  const result=window.FolioKnuthPlass.typeset(doc,availableWidth,{
   enabled:!!state.settings.qualityWrap,
   deferAll:folioAtomicContainerQuality.has(doc),
   appendOnly,
   appendMeasurementsOnly:!!(reuseAppendWidth&&appendWidth.rich),
   deferValidation:true,
   // On a chapter opening at the start, compose the paragraphs that actually
   // intersect the visible first spread (plus one neighbor), not a fixed
   // DOM-prefix time slice. Reflows anchored later in the book retain the
   // existing budget and reading-anchor semantics.
   // The independently certified rich chapter also needs only its first
   // visible spread synchronously; do not change native styles, staged
   // mount eligibility, or the existing continuous-page certificate.
   visibleFirstPaint:(!!folioDeferredNativeJustification.get(doc)?.length||
    ((folioSectionWindowSource.has(doc)||folioChapterMountJob?.doc===doc&&folioChapterMountJob.sectionPrefix)&&Math.abs(Number(fraction)||0)<1e-8))&&
    (!state.readingAnchor?.node || state.readingAnchor.node.ownerDocument!==doc),
   visibleFraction:clamp(Number(fraction)||0,0,1),
   anchor:state.readingAnchor,
   key:readerStyleMemo.key+'|'+wantedColumns+'|'+(doc.documentElement.lang||''),
   // The preparation key is independent of page width, column count, and
   // paragraph line breaks. Reuse Canvas glyph metrics on width-only reflow.
   prepKey:JSON.stringify([state.settings.enFont,state.settings.zhFont,
    state.settings.forceBookFonts,state.settings.fontSize,
    doc.documentElement.lang||'',doc.fonts?.status||''])
  });
  folioPendingKpParagraphs=result.progressiveRemaining||(result.progressiveReady?1:0);
  if(result.anchor)state.readingAnchor=result.anchor;
  if(result.progressiveRemaining===0&&!result.progressiveReady)folioFinishLongProseLayout(doc);
  const richPreview=folioChapterMountJob;
  if(richPreview?.doc===doc&&richPreview.standardRichWitness&&richPreview.standardRichContext===undefined)
   richPreview.standardRichContext=folioRichNestedContext(doc);
  if(richPreview?.doc===doc&&richPreview.sectionMeasureSource&&richPreview.sectionMeasureContext===undefined)
   richPreview.sectionMeasureContext=folioSectionMeasurementContext(richPreview);
 }
 if(certifiedCommit&&!deferQuality)folioQualityCommitWitness.set(doc,{body,revision:folioLayoutVersion(doc),context:qualityContext});
 else folioQualityCommitWitness.delete(doc);
 const certifiedProse=folioProseSourceInfo.has(doc)&&!folioProseSourceInfo.get(doc).boundedOnly;
 const tables=certifiedProse?[]:[...doc.body.querySelectorAll('table')];
 for(const table of tables){
  // A previous pass may have applied a *temporary* inline width. Restore the
  // publisher's exact original CSS value and priority before measuring again.
  // Removing style.width unconditionally destroyed authored table widths.
  const original=folioTableOriginalWidth.get(table);
  if(original){
   if(original.value)table.style.setProperty('width',original.value,original.priority);
   else table.style.removeProperty('width');
  }
  table.removeAttribute('data-folio-fitted-table');
 }
 let fitted=false;
 for(const table of tables){
  const actual=table.getBoundingClientRect().width;
  const tooWide=Math.max(table.scrollWidth,actual)>availableWidth+2;
  // Do not create a hidden preview button for every ordinary table.
  // Technical EPUBs may contain hundreds of narrow tables: these unused
  // DOM nodes still incur style and multicolumn pagination work.
  // Only calculate complex cell spans at narrow viewport widths.
  const offerPreview=tooWide||(availableWidth<480&&
   folioTableHasThreeColumns(table));
  let preview=table.nextElementSibling;
  if(offerPreview&&!preview?.matches?.('[data-folio-expand-table]')){
   preview=doc.createElement('button');
   preview.type='button';preview.className='folio-expand-table-button';
   preview.setAttribute('data-folio-expand-table','');
   preview.textContent='View table ↗';
   table.after(preview);
  }
  if(preview?.matches?.('[data-folio-expand-table]')&&preview.hidden===offerPreview)preview.hidden=!offerPreview;
  if(tooWide){
   if(!folioTableOriginalWidth.has(table))folioTableOriginalWidth.set(table,{
    value:table.style.getPropertyValue('width'),priority:table.style.getPropertyPriority('width')
   });
   table.setAttribute('data-folio-fitted-table','');
   table.style.setProperty('width',Math.floor(availableWidth*64)/64+'px','important');
   fitted=true;
  }
 }
 if(fitted)void doc.body.offsetWidth; // Flush once after the batch of writes.
 // Focusability beyond the first code blocks is inexpensive to settle in
 // idle slices. Reading all scrollWidth/scrollHeight values before the first
 // page paints makes very large technical EPUB chapters unnecessarily slow.
 // Do the first twelve immediately; the rest are processed asynchronously.
 if(certifiedProse){folioCancelCodeFocusJob();folioScrollGeometryEpoch++;}
 else folioPrepareCodeScrollports(doc,token);
 // Fit image/caption groups after the final column width is known but before
 // occupiedReaderSpreads counts the meaningful pages.
 if(!certifiedProse)fitReaderFigures(doc,body);
 // A certified committed-prose pass skips composition, table/figure writes
 // and code-focus preparation. Between the two reads only JS bookkeeping
 // occurs; reuse the full rect within this synchronous pass, never across
 // pagination calls. Other paths may have changed layout and must remeasure.
 const bodyBounds=reuseCommittedQuality&&certifiedProse&&compositionBounds?compositionBounds:body.getBoundingClientRect();
 if(reuseAppendWidth){
  const finalStyle=doc.defaultView.getComputedStyle(body);
  if(bodyBounds.width!==appendWidth.width||(parseFloat(finalStyle.columnGap)||0)!==appendWidth.gap||
     parseInt(finalStyle.columnCount,10)!==appendWidth.cols||doc.fonts?.status!=='loaded'||
     (appendWidth.nested&&parseFloat(doc.defaultView.getComputedStyle(appendWidth.target).width)!==appendWidth.innerWidth)){
   // Nothing has been published. Restore the solver and run the ordinary
   // measured-width path; retain the remapped anchor from the first attempt.
   folioAppendWidthStats.recovered++;
   window.FolioKnuthPlass?.invalidate?.(doc);
   invalidateFolioPageLayout(doc);
   return paginateChapter(fraction,token,requireExact,deferQuality,false);
  }
  folioAppendWidthStats.verified++;
 }
 // Column geometry has now been flushed; validate KP line boxes without
 // forcing the browser to lay out the entire chapter a second time.
 const qualityValidation=window.FolioKnuthPlass?.validate?.(doc,state.readingAnchor);
 if(qualityValidation?.anchor)state.readingAnchor=qualityValidation.anchor;
 const cs=doc.defaultView.getComputedStyle(body),width=bodyBounds.width,nominalGap=parseFloat(cs.columnGap)||0;
 const cols=Math.max(1,parseInt(cs.columnCount,10)||1);
 const calibrated=folioCalibratedNativeColumns(doc,body,cs,width,nominalGap,cols);
 const gap=calibrated?.gap??nominalGap;
 // Chromium quantizes each column width down to its 1/64 CSS-pixel layout
 // unit. Use the actual column pitch, not the leftover fractional width of
 // the containing box, to avoid cumulative drift across dozens of spreads.
 const idealColumnWidth=(width-gap*(cols-1))/cols;
 const colWidth=calibrated?.colWidth??Math.floor(idealColumnWidth*64+1e-6)/64;
 // A multicolumn spread advances by its layout box width plus one gap.
 // Never estimate that origin from paragraph rectangles: hanging indents,
 // positioned spans, and list markers are not column boundaries. Using them
 // caused a small offset to compound on every page and crop leading digits.
 const stride=calibrated?.step??(colWidth+gap)*cols;
 // Clickable margins must match the responsive body precisely (including custom page width).
 const leftMargin=Math.max(0,bodyBounds.left),rightMargin=Math.max(0,frame.clientWidth-leftMargin-width);
 // The masks and dividers are outer-document overlays, not part of the
 // iframe's multicolumn flow. Keep their writes after all occupancy reads.
 // Apply them before publishing pages or sampling the visible reading anchor.
 const applyChrome=()=>{
  const shell=$('readingShell');
  const css=(name,value)=>{if(shell.style.getPropertyValue(name)!==value)shell.style.setProperty(name,value);};
  const width=(id,value)=>{const el=$(id),v=value+'px';if(el.style.width!==v)el.style.width=v;};
  css('--folio-divider-one',(leftMargin+colWidth+gap/2)+'px');
  css('--folio-divider-two',(leftMargin+2*colWidth+1.5*gap)+'px');
  // Preserve the certified optical gutter and navigation safety band.
  const opticalGutter=state.settings.qualityWrap
   ?(window.FolioKnuthPlass?.opticalOuterGutter?.(leftMargin,rightMargin,Number(state.settings.fontSize))??0):0;
  width('folioLeftMask',Math.max(0,leftMargin-opticalGutter+(opticalGutter?0:.5)));
  width('folioRightMask',Math.max(0,rightMargin-opticalGutter+(opticalGutter?0:.5)));
  css('--folio-optical-gutter',opticalGutter+'px');
  width('edgePrev',Math.max(0,leftMargin-10));
  width('edgeNext',Math.max(0,rightMargin-10));
 };
 // scrollWidth is useful for raw column geometry, but not for deciding how
 // many *readable* pages exist: a publisher's trailing padding, min-height,
 // forced break, or empty box can create entire phantom spreads. Ignore any
 // spread with no text glyphs, illustration, or meaningful horizontal rule.
 // Short chapters fitting on one spread cannot have an interior blank spread;
 // skip the text-node scan entirely for this very common case.
 const rawColumns=Math.max(1,Math.ceil((Math.max(width,body.scrollWidth)+gap-1)/(colWidth+gap)));
 const rawPages=Math.max(1,Math.ceil(rawColumns/cols));
 // Plain, publisher-unstyled prose fills every intervening spread. On such
 // chapters, prove that the last visible glyph occupies the final raw spread,
 // then reuse the contiguous physical range. This avoids thousands of DOM
 // Range/getBoundingClientRect calls at first paint and final KP commit.
 // Every other book retains the authoritative glyph-occupancy walk.
 const contiguous=rawPages>1?folioContinuousTextPages(doc,body,stride,rawPages,cols,gap,layoutKey,bodyBounds.left):null;
 // For genuinely large *complex* chapters, the first physical spread is
 // displayed immediately while an idle generator verifies EVERY occupied
 // spread. No speculative logical page count is ever published. Opening at a
 // bookmark/anchor, or pending KP/layout mutation, keeps the synchronous path.
 const incrementalEligible=!requireExact&&rawPages>=18&&rawPages<=20000&&
  !contiguous&&Math.abs(Number(fraction)||0)<1e-8&&
  !state.readingAnchor&&!state.noteReturn&&
  !folioIsFixedPage(doc)&&!doc.querySelector('img[data-folio-deferred-image]')&&
  folioHasEnoughPageBlocks(body)&&
  folioFirstSpreadHasInk(doc,body,stride,bodyBounds.left);
 const scanEnvironment=incrementalEligible&&doc.defaultView?.MutationObserver?folioScanEnvironment(doc):null;
 if(scanEnvironment){
  applyChrome();
  $('readerView').classList.toggle('two-column',cols===2);
  $('readerView').classList.toggle('three-column',cols===3);
  folioBeginIncrementalPageJob(doc,body,stride,cols,gap,rawPages,token,layoutKey,scanEnvironment,bodyBounds.left);
  // The KP refinement job works off-DOM until commit. On commit it invokes
  // invalidateFolioPageLayout, cancelling any stale occupancy generator
  // before the visible line nodes change, then performs a fresh pagination.
  if(folioPendingKpParagraphs)folioScheduleProgressiveWrap(doc,token);
  return;
 }
 const physicalPages=rawPages===1?[0]:(contiguous||occupiedReaderSpreads(doc,body,stride,bodyBounds.left));
 const pages=physicalPages.length;
 applyChrome();
 folioPublishPageIndex(doc,layoutKey,body,
  {page:0,pages,physicalPages,columns:cols,step:stride,gap,restore:clamp(Number(fraction)||0,0,1)});
 $('readerView').classList.toggle('two-column',cols===2);$('readerView').classList.toggle('three-column',cols===3);
 const anchoredPage=pageForReadingAnchor(state.readingAnchor,doc,body,stride,pages);
 goToPage(anchoredPage??Math.round(state.paging.restore*(pages-1)),false,anchoredPage!==null,true);
 folioSyncVerifiedReflowProgress(doc,reflow,anchoredPage);
 folioIndexDeferredImages(doc);
 // An anchor-preserving resize need not schedule a new anchor probe; refresh
 // the current section label after the new column geometry is finalized.
 syncTocHighlight();
 folioScheduleProgressiveWrap(doc,token);
}
// Cold-load edge safety: resolve only publisher rules which can actually
// produce a negative indentation or inline margin. The previous implementation
// queried getComputedStyle for every paragraph, even though ordinary books
// contain no such rules; in a staged multicolumn iframe this triggered a very
// expensive first style/layout calculation. CSSOM matching happens before any
// geometry reads and never changes the source markup.
function folioEdgeSensitiveBlocks(doc){
 const selector='p,li,blockquote,dd,dt,h1,h2,h3,h4,h5,h6';
 const chosen=new Set(),visitedSheets=new Set();let broad=false;
 const risky=value=>/(?:^|\s)-\s*(?:\d|\.\d)/.test(value)||/\b(?:calc|min|max|clamp|var)\s*\(/i.test(value);
 const visit=rules=>{
  for(const rule of rules){
   // CSSStyleRule.cssRules exists in modern Chromium even when empty.
   // Inspect the rule itself before visiting nested CSS rules.
   if(!rule.selectorText||!rule.style){
    // CSSImportRule has styleSheet rather than cssRules. An inaccessible
    // imported sheet cannot certify the absence of inherited indentation.
    if(rule.type===3){try{if(rule.styleSheet)visitSheet(rule.styleSheet);else broad=true;}catch{broad=true;}}
    else if(rule.cssRules)visit(rule.cssRules);
    if(broad)return;continue;
   }
   // CSS nesting selectors are scoped to their parent rule. A standalone
   // querySelectorAll("& p") cannot establish the actual matching elements.
   // Fall back to the authoritative computed-style scan for nested rules.
   if(rule.cssRules?.length){broad=true;return;}
   const st=rule.style;
   const indent=risky(st.getPropertyValue('text-indent'));
   const margin=['margin','margin-left','margin-right','margin-inline','margin-inline-start','margin-inline-end'].some(k=>risky(st.getPropertyValue(k)));
   if(!indent&&!margin)continue;
   let elements;
   try{elements=doc.querySelectorAll(rule.selectorText)}catch{broad=true;return;}
   for(const el of elements){
    if(el===doc.body||el===doc.documentElement){if(indent)broad=true;continue;}
    if(el.matches?.(selector))chosen.add(el);
    if(indent&&el.querySelectorAll){
     for(const item of el.querySelectorAll(selector))chosen.add(item);
    }
   }
  }
 };
 const visitSheet=sheet=>{
  if(visitedSheets.has(sheet))return;
  visitedSheets.add(sheet);
  try{const rules=sheet.cssRules;if(rules)visit(rules);else broad=true;}catch{broad=true;}
 };
 for(const sheet of doc.styleSheets){
  // Folio's CSS has its own fixed protection rules. Inspect only EPUB CSS.
  if(sheet.ownerNode?.id?.startsWith('folio'))continue;
  visitSheet(sheet);
  if(broad)break;
 }
 // querySelectorAll on body does not include body or html itself. Their
 // text-indent is inherited, so root inline styles require the safe scan.
 if(!broad)for(const root of [doc.documentElement,doc.body]){
  if(root?.style&&risky(root.style.getPropertyValue('text-indent'))){broad=true;break;}
 }
 if(broad)return doc.body.querySelectorAll(selector);
 for(const el of doc.body.querySelectorAll('[style]')){
  const st=el.style;if(!st)continue;
  const indent=risky(st.getPropertyValue('text-indent'));
  const margin=['margin','margin-left','margin-right','margin-inline','margin-inline-start','margin-inline-end'].some(k=>risky(st.getPropertyValue(k)));
  if(!indent&&!margin)continue;
  if(el.matches(selector))chosen.add(el);
  if(indent)for(const child of el.querySelectorAll(selector))chosen.add(child);
 }
 // When an imported stylesheet cannot be examined, use the original safe
 // path rather than assuming its negative-indentation rules are absent.
 return broad?doc.body.querySelectorAll(selector):chosen;
}
// EPUB styles can indent the first line negatively or use three- and
// four-digit ordered-list markers. Both can extend outside a CSS column and
// disappear beneath the navigation mask. Make room INSIDE each column,
// without modifying any EPUB file or globally discarding normal paragraph
// first-line indentation.
// One structural scan for the cold safety pass; keep per-type order and
// the existing 320-block contrast limit. Do not retain nodes across calls.
function folioCollectSafetyBlocks(doc){
 const lists=[],preformatted=[],objects=[],contrast=[];
 for(const el of doc.body.querySelectorAll('ol,ul,pre,figure,table,blockquote')){
  switch(el.localName){
   case 'ol':case 'ul':lists.push(el);break;
   case 'pre':preformatted.push(el);break;
   case 'figure':case 'table':objects.push(el);break;
  }
  if(contrast.length<320&&(el.localName==='pre'||el.localName==='blockquote'))contrast.push(el);
 }
 return {lists,preformatted,objects,contrast};
}
function protectColumnEdges(doc,blocks=folioCollectSafetyBlocks(doc)){
 const win=doc.defaultView;
 let measure=null;
 const edits=[];
 const markerWidthCache=new Map();
 for(const list of blocks.lists){
  const style=win.getComputedStyle(list);
  if(style.listStylePosition==='inside'||style.listStyleType==='none')continue;
  const size=parseFloat(style.fontSize)||20;
  const children=Array.from(list.children).filter(el=>el.tagName.toLowerCase()==='li');
  let minWidth=size*2.2;
  if(list.tagName.toLowerCase()==='ol'){
   const start=list.hasAttribute('start')?Number(list.getAttribute('start')):(list.hasAttribute('reversed')?children.length:1);
   let maxNum=Math.abs(start+children.length-1);
   for(const li of children)if(li.hasAttribute('value'))maxNum=Math.max(maxNum,Math.abs(Number(li.getAttribute('value'))||0));
   const digits=Math.max(1,String(Math.floor(maxNum)).length);
   // The widest numeral (8) plus punctuation is a safe bound for proportional fonts.
   measure??=doc.createElement('canvas').getContext('2d');
   measure.font=style.font||`${size}px ${style.fontFamily}`;
   const marker=style.listStyleType.includes('roman')?'M'.repeat(Math.max(4,Math.min(9,digits*3)))+'.':
     style.listStyleType.includes('alpha')?'WWW.':'8'.repeat(digits)+'.';
   const markerKey=measure.font+'\0'+marker;
   let markerWidth=markerWidthCache.get(markerKey);
   if(markerWidth===undefined){markerWidth=measure.measureText(marker).width;markerWidthCache.set(markerKey,markerWidth)}
   minWidth=Math.max(size*2.45,markerWidth+size*.74);
  }
  const current=parseFloat(style.paddingInlineStart)||0;
  if(current+0.5<minWidth)edits.push([list,'padding-inline-start',`${Math.ceil(minWidth)}px`]);
 }
 // Read computed values first, then write once. This avoids repeated forced
 // layout on large EPUB chapters with thousands of paragraphs.
 for(const el of folioEdgeSensitiveBlocks(doc)){
  const st=win.getComputedStyle(el),indent=parseFloat(st.textIndent)||0;
  const padding=parseFloat(st.paddingInlineStart)||0;
  if(indent < -0.5 && padding+indent < 6){
   edits.push([el,'padding-inline-start',`${Math.ceil(-indent+6)}px`]);
  }
  const margin=parseFloat(st.marginInlineStart)||0;
  if(margin < -0.5)edits.push([el,'margin-inline-start','0px']);
 }
 // Preformatted blocks are omitted from the ordinary paragraph-indent pass.
 // Some EPUB CSS gives them a negative margin/indent or no inner gutter;
 // masked CSS columns then cut off their first characters and left border.
 // Keep the publisher's nonnegative spacing, and only repair unsafe values.
 for(const pre of blocks.preformatted){
  const style=win.getComputedStyle(pre);
  if(style.position==='absolute'||style.position==='fixed')continue;
  const size=parseFloat(style.fontSize)||16;
  const marginStart=parseFloat(style.marginInlineStart)||0;
  const marginEnd=parseFloat(style.marginInlineEnd)||0;
  const paddingStart=parseFloat(style.paddingInlineStart)||0;
  const paddingEnd=parseFloat(style.paddingInlineEnd)||0;
  const minimumGutter=Math.max(10,Math.min(16,Math.ceil(size*.65)));
  if(marginStart<2)edits.push([pre,'margin-inline-start','2px']);
  if(marginEnd<2)edits.push([pre,'margin-inline-end','2px']);
  if(paddingStart<minimumGutter-.5)edits.push([pre,'padding-inline-start',minimumGutter+'px']);
  if(paddingEnd<minimumGutter-.5)edits.push([pre,'padding-inline-end',minimumGutter+'px']);
  if((parseFloat(style.textIndent)||0)<-.5)edits.push([pre,'text-indent','0px']);
 }
 // Publisher pull quotes/figures sometimes bleed into the navigation mask.
 // Clamp only negative margins, leaving normal indented quotations intact.
 for(const el of blocks.objects){
  const st=win.getComputedStyle(el);
  if(st.position==='absolute'||st.position==='fixed')continue;
  if((parseFloat(st.marginInlineStart)||0)<-.5)edits.push([el,'margin-inline-start','0px']);
  if((parseFloat(st.marginInlineEnd)||0)<-.5)edits.push([el,'margin-inline-end','0px']);
 }
 for(const [el,name,value] of edits)el.style.setProperty(name,value,'important');
}
// Only the initial staging call can supply this source certificate: one
// optional text-only H1, text-only paragraphs, no publisher CSS/attributes.
// Script font wrapping adds spans, not math, lists, or author decorations.
function folioPrepareChapterSafety(doc,certifiedPlain){
 if(certifiedPlain)return;
 window.FolioMathSpacing?.repair(doc);
 const blocks=folioCollectSafetyBlocks(doc);
 protectColumnEdges(doc,blocks);
 repairReaderBlockContrast(doc,blocks.contrast);
}
// getClientRects accounts for elements which fragment across several columns.
function folioPageForPaintedRect(rect,p,origin){
 if(!rect||!Number.isFinite(rect.left)||!Number.isFinite(rect.width)||!Number.isFinite(rect.height)||
    rect.width<=0||rect.height<=0||!Number.isFinite(origin)||!Number.isFinite(p.step)||p.step<0||
    !Number.isSafeInteger(p.pages)||p.pages<1)return null;
 if(p.step===0)return 0;
 const physical=Math.max(0,Math.floor((rect.left-origin+1)/p.step));
 if(!Number.isSafeInteger(physical))return null;
 const page=folioLogicalPage(p,physical);
 return Number.isSafeInteger(page)&&page>=0&&page<p.pages?page:null;
}
// The first painted fragment is the stable start; navigation to a fragmented
// object may instead stay on the current page if it is already visible there.
// Canonical positions may be reused only by the verified TOC index.
function folioElementPageCandidate(el,p=state.paging,origin=null,preferredPage=null,probe=null){
 const doc=el?.ownerDocument,body=doc?.body;
 if(!el?.isConnected||!body||doc!==$('readerFrame').contentDocument||!body.contains(el))return null;
 let first=null;
 try{
  const left=origin??body.getBoundingClientRect().left;
  if(!Number.isFinite(left)){if(probe)probe.failed=true;return null;}
  for(const rect of el.getClientRects()){
   if(probe&&(!Number.isFinite(rect.left)||!Number.isFinite(rect.width)||!Number.isFinite(rect.height)))probe.failed=true;
   const page=folioPageForPaintedRect(rect,p,left);
   if(page===null)continue;
   if(preferredPage===null||page===preferredPage)return page;
   if(first===null)first=page;
  }
 }catch{if(probe)probe.failed=true;/* Do not abort other TOC entries. */}
 return first;
}
function elementPage(el){
 const p=state.paging;
 return folioElementPageCandidate(el,p,null,p.page)??0;
}
function goToElement(el){
 if(!el)return;
 folioDrainIncrementalPageJob();
 if(!el.isConnected||el.ownerDocument!==$('readerFrame').contentDocument)return;
 const probe={failed:false},page=folioElementPageCandidate(el,state.paging,null,state.paging.page,probe);
 if(page===null&&probe.failed)return;
 folioSuspendNarrationFollow();goToPage(page??0);
 if(!el.id)return;
 const index=folioTocIndicesForPath(state.spine[state.chapter]?.path).find(i=>state.toc[i].hash===el.id);
 if(index!==undefined){
  folioTocTarget={doc:el.ownerDocument,chapter:state.chapter,page:state.paging.page,index};
  syncTocHighlight();
 }
}
// Debounce layout invalidation across the timer AND the animation frame.
// A late font/image/resize event must not override a newer page turn with the
// page fraction it captured when the work was first scheduled.
let folioPaginationSequence=0,folioPaginationFrame=0,folioPaginationPending=null;
const FOLIO_PAGINATION_MAX_WAIT=240;
function folioCancelScheduledPagination(){
 folioPaginationSequence++;
 clearTimeout(state.resizeTimer);state.resizeTimer=0;
 if(folioPaginationFrame)cancelAnimationFrame(folioPaginationFrame);
 folioPaginationFrame=0;folioPaginationPending=null;
}
function schedulePagination(frac=pageFraction(),token=state.renderToken,delayMs=65){
 if(token!==state.renderToken||!state.book)return;
 if(folioVirtualTrial&&!folioVirtualTrial.restoring){if(!folioTrialGeometryValid(folioVirtualTrial))folioTrialExit();return;}
 const doc=$('readerFrame').contentDocument,now=performance.now();
 let pending=folioPaginationPending;
 if(!pending||pending.doc!==doc||pending.token!==token){
  folioCancelScheduledPagination();
  pending=folioPaginationPending={doc,token,started:now,frac,urgent:false};
 }
 pending.frac=frac;
 if(folioCurrentPageIndexStatus(doc)==='stale')folioMarkPageIndexUncertain(doc);
 // Once queued for paint, merge further requests instead of cancelling the
 // frame. The callback reads the latest visible location and geometry.
 if(folioPaginationFrame)return;
 if(delayMs<=0||now-pending.started>=FOLIO_PAGINATION_MAX_WAIT)pending.urgent=true;
 const deadline=pending.urgent?now:Math.min(now+Math.max(0,delayMs),pending.started+FOLIO_PAGINATION_MAX_WAIT);
 const delay=Math.max(0,deadline-now);
 // An immediate request cannot be postponed by a later passive event.
 if(state.resizeTimer&&pending.urgent&&pending.armedUrgent)return;
 // Late media notifications often share the same bounded deadline. Keep the
 // existing timer and the newest fraction, rather than cancelling/rearming it.
 if(state.resizeTimer&&pending.deadline===deadline){pending.armedUrgent=pending.urgent;return;}
 clearTimeout(state.resizeTimer);
 pending.deadline=deadline;pending.armedUrgent=pending.urgent;
 const sequence=folioPaginationSequence;
 const valid=()=>sequence===folioPaginationSequence&&pending===folioPaginationPending&&token===state.renderToken&&
  doc===$('readerFrame').contentDocument&&!!state.book&&!$('readerView').hidden;
 const timer=setTimeout(()=>{
  if(state.resizeTimer!==timer)return;
  state.resizeTimer=0;
  if(!valid()){if(pending===folioPaginationPending)folioCancelScheduledPagination();return;}
  const frame=requestAnimationFrame(()=>{
   if(folioPaginationFrame!==frame)return;
   folioPaginationFrame=0;
   if(!valid()){if(pending===folioPaginationPending)folioCancelScheduledPagination();return;}
   folioPaginationPending=null;
   paginateChapter(state.paging.step>0?pageFraction():pending.frac,token);
  });
  folioPaginationFrame=frame;
 },delay);
 state.resizeTimer=timer;
}
// A bookmark belongs to one logical page, not to an arbitrary 2.5% of a
// chapter (which can cover several pages in long books). Compare within half
// a page, while retaining compatibility with fraction-only legacy bookmarks.
function folioBookmarkPageTolerance(){
 if(folioPageIndexPending($('readerFrame').contentDocument))return 1e-7;
 return state.paging.pages<=1?1:0.49/(state.paging.pages-1);
}
function folioBookmarkResolvedPage(x,doc,record){
 // Cache only numeric pages under a verified layout certificate. New layout
 // records automatically discard old geometry after fonts or reflow.
 const cache=record&&typeof x.location==='object'?(record.bookmarkPages??(record.bookmarkPages=new WeakMap())):null;
 if(cache?.has(x.location))return cache.get(x.location);
 const a=folioResolveReadingLocation(doc,x.location);
 const page=a?pageForReadingAnchor(a,doc,doc.body,state.paging.step,state.paging.pages):null;
 if(cache)cache.set(x.location,page);
 return page;
}
function folioBookmarkPageContext(){
 const doc=$('readerFrame').contentDocument;
 const record=doc?.fonts?.status==='loading'?null:folioVerifiedPageRecord(doc);
 return {doc,record,page:state.paging.page,fraction:getPageFraction(),tolerance:folioBookmarkPageTolerance()};
}
function folioBookmarkOnCurrentPage(x,context=folioBookmarkPageContext()){
 if(x.chapter!==state.chapter)return false;
 const {doc,record,page,fraction,tolerance}=context;
 // Prefer the same content anchor used by bookmark navigation. Fractions
 // can refer to a different page after changing fonts or column geometry.
 if(x.location&&doc&&state.paging.step>0&&(record||x.location.v===3||x.estimatedFraction)){
  const resolved=folioBookmarkResolvedPage(x,doc,record);
  if(resolved!==null)return resolved===page;
 }
 if(x.estimatedFraction)return false;
 return Math.abs(x.fraction-fraction)<=tolerance;
}
// Bookmark arrays are replaced by native/virtual mutations and backup import.
// Keep only the active source's chapter ordinals, in original storage order.
// Small and unusually large arrays retain the conservative linear path.
let folioBookmarkChapterIndex=null;
function folioBookmarkChapterOrdinals(items,chapter){
 if(items.length<128||items.length>50000){folioBookmarkChapterIndex=null;return null;}
 let c=folioBookmarkChapterIndex;
 if(!c||c.source!==items||c.length!==items.length){
  const byChapter=new Map();
  for(let i=0;i<items.length;i++){
   const key=items[i].chapter;let group=byChapter.get(key);
   if(!group)byChapter.set(key,group=[]);
   group.push(i);
  }
  c=folioBookmarkChapterIndex={source:items,length:items.length,byChapter};
 }
 return c.byChapter.get(chapter)||FOLIO_EMPTY_BOOKMARKS;
}
function folioFindChapterBookmark(items,chapter,predicate){
 const ordinals=folioBookmarkChapterOrdinals(items,chapter);
 if(!ordinals)return items.findIndex(x=>x.chapter===chapter&&predicate(x));
 for(const i of ordinals)if(predicate(items[i]))return i;
 return -1;
}
function hasNearbyBookmark(){
 if(!state.book)return false;
 const items=state.bookmarks[state.book.id]||FOLIO_EMPTY_BOOKMARKS;
 if(!items.length){folioBookmarkChapterIndex=null;return false;}
 const context=folioBookmarkPageContext();return folioFindChapterBookmark(items,state.chapter,x=>folioBookmarkOnCurrentPage(x,context))>=0;
}
function folioBookmarkExcerpt(anchor){
 const node=anchor?.node;if(!node)return '';
 const text=node.textContent||'';
 let start=node.nodeType===Node.TEXT_NODE?Math.max(0,Math.min(text.length-1,anchor.offset||0)):0;
 if(start>0&&/[\uDC00-\uDFFF]/u.test(text[start]))start--;
 let end=Math.min(text.length,start+200);
 if(end<text.length&&/[\uDC00-\uDFFF]/u.test(text[end]))end--;
 return Array.from(text.slice(start,end).replace(/\s+/gu,' ').trim()).slice(0,90).join('');
}
