'use strict';
async function renderChapter(index,fraction=0,opts={}){
 const handoff=opts.boundedHandoff,speech=opts.boundedSpeech;
 const handoffValid=()=>!handoff||(folioTrialGeometryValid(handoff)&&handoff.boundary&&handoff.adapter?.snapshot().mode==='virtual'&&
  (!speech||(state.tts.token===speech.token&&state.tts.chapterTransitioning&&state.tts.mode!=='stopped')));
 if(folioVirtualTrial&&!folioVirtualTrial.restoring&&(!handoff||folioVirtualTrial!==handoff||!handoffValid()))return;
 if(!state.book||index<0||index>=state.spine.length||!handoffValid())return;
 // If an earlier chapter is still only partially mounted, finish its
 // authoritative DOM before attempting an asynchronous transition. A new
 // chapter can fail to load; the old, still-visible book must remain complete.
 if(!handoff){
  folioDrainIncrementalPageJob();
  // The pending two-frame anchor belongs to the still-visible chapter.
  // Capture before the render token advances, even if staging later fails.
  flushFolioAnchor();
 }
 folioCancelScheduledPagination();
 folioCancelCodeFocusJob();
 folioCloseProgressNavigator();
 closePageJump(false);closeIllustration(false);closeTablePreview(false);hideNotePopup();folioHideSelectionBar();
 // Stop scheduling superseded speculative work before the requested load.
 // Any existing promise for this chapter is still reused by renderContent.
 cancelNeighborPreparation();
 if(folioNativeTextWarm&&folioNativeTextWarm.chapter!==index)folioClearNativeTextWarm();
 folioCancelProgressiveWrap();
 // A direct bounded handoff keeps the original render identity alive until
 // commit: its verified window and deferred native tail remain recoverable.
 let token=handoff?state.renderToken:++state.renderToken;
 const request={book:state.book,load:state.loadToken,token,narrationToken:opts.narrationToken};
 const prior={doc:$('readerFrame').contentDocument,chapter:state.chapter};
 const sessionCurrent=()=>request.book===state.book&&request.load===state.loadToken&&token===state.renderToken&&!$('readerView').hidden;
 const requestCurrent=()=>folioChapterRequest===request&&sessionCurrent();
 folioChapterRequest=request;folioSetChapterPending(false);
 let ownFrame=null,stagedMount=null,committed=false;
 // The old chapter stays visible during preparation. Give subtle feedback
 // only when the new chapter is actually taking a while to load.
 const preparingTimer=setTimeout(()=>{
  if(requestCurrent())folioSetChapterPending(true);
 },260);
 cancelPendingChapterStage();
 if(!opts.keepSpeech)stopSpeech();else selectSpeechOrigin(null);
 const entry=state.spine[index];
 try{
  const sliceHash=entry.folioDetached?(opts.hash||entry.folioSliceHash||''):'';
  const prepared=await renderContent(entry.path,token,true,null,sliceHash);
  if(!requestCurrent()||!handoffValid())return;
  if(!prepared)throw new Error('Chapter content is unavailable');
  const trialResume=folioTrialResume(prepared,fraction,opts,index);
  // A private native prefix serves only as a fallback when the explicitly
  // opted-in quality trial is eligible. Do not compose it before the trial.
  // If the trial declines, finish the authoritative native layout immediately.
  const trialCandidate=!!(!prepared.plainProse?.hasAnchorIds&&state.settings.qualityWrap&&$('folioVirtualOptIn').checked&&
   !state.noteReturn&&!entry.folioDetached&&$('ttsDock').hidden&&!opts.hash&&!opts.searchMatch&&
   !Number.isInteger(opts.noteOriginIndex)&&window.FolioVirtualAdapterResearch&&window.Intl?.Segmenter&&
   (trialResume||(!opts.location&&Math.abs(Number(fraction)||0)<1e-8))&&(prepared.plainProse||folioTrialContainerSource(prepared)));
  const resumePacket=trialResume?folioSourceFirstPaintStage(prepared,0,{},trialCandidate,true):null;
  const boundedResume=resumePacket?.preStage?trialResume:null;
  const layoutFraction=boundedResume?0:fraction;
  const chapterPacket=boundedResume?resumePacket:folioSourceFirstPaintStage(prepared,fraction,opts,trialCandidate);
  const deferTrialQuality=!!(trialCandidate&&chapterPacket?.preStage);
  const loadingStage=prepareChapterStage(chapterPacket);
  ownFrame=pendingChapterStage?.frame;
  const frame=await loadingStage;
  if(!requestCurrent()||pendingChapterStage?.frame!==frame||!handoffValid())return;
  const stagedDoc=frame.contentDocument;
  if(!stagedDoc?.body)throw new Error('Browser blocked book rendering');
  folioBindPageSource(stagedDoc,prepared);
  // Do potentially expensive font wrapping and publisher-style corrections
  // before the new page becomes visible.
   if(!folioIsFixedPage(stagedDoc)){
    // Structural eligibility is checked against untouched source XHTML.
    // It is deliberately independent of the Knuth-Plass enabled setting.
    let early=pendingChapterStage?.preStage;
    if(early?.container&&state.settings.qualityWrap&&!(early.standardQuality&&!$('folioVirtualOptIn').checked)&&(!early.atomicQuality||!$('folioVirtualOptIn').checked)){
     const template=stagedDoc.createElement('template');template.innerHTML=early.tailHTML;
     const target=folioContainerPreviewRoot(stagedDoc.body,early.info.previewInner?early.info.containerPath:null);
     if(!target)throw Error('Certified container prefix structure changed');
     target.append(template.content);
     pendingChapterStage.preStage=early=null;
    }
    // If quality changed while a native late-Han prefix was loading,
    // restore its source tail before fonts or quality measurements.
    if(early&&!early.container&&!early.qualityAtStage&&state.settings.qualityWrap&&(early.info.hasAnchorIds||early.info.firstHanIndex>=early.keep)){
     const template=stagedDoc.createElement('template');template.innerHTML=early.tailHTML;
     stagedDoc.body.append(template.content);
     folioChapterHanSamples.set(stagedDoc.body,early.info.hanSample);
     pendingChapterStage.preStage=early=null;
    }
    if(early?.container){
     folioChapterHanSamples.set(stagedDoc.body,early.info.previewHan||'');
     if(early.atomicQuality)folioAtomicContainerQuality.add(stagedDoc);
    }
    if(early&&!early.container&&!early.sectionPrefix){
     folioProseSourceInfo.set(stagedDoc,early.info);
     folioChapterHanSamples.set(stagedDoc.body,early.info.hanSample);
     if(!early.info.boundedOnly)folioContiguousProseChapters.set(stagedDoc,{blocks:early.info.blocks});
    }
    // A standard-mode reopen can still resolve the source witness without
    // enrolling the styled document in the native continuity/commit paths.
    if(!early&&prepared.plainProse?.boundedOnly&&stagedDoc.body.childElementCount===prepared.plainProse.blocks)
     folioExtendedSourceInfo.set(stagedDoc,prepared.plainProse);
    if(!early&&prepared.containerCoordinates&&folioCoordinateTreeBinding(stagedDoc,prepared.containerCoordinates))
     folioExtendedSourceInfo.set(stagedDoc,prepared.containerCoordinates);
    const inspectedPlain=folioInspectPlainProse(stagedDoc);
    if(early?.sectionPrefix)folioChapterHanSamples.set(stagedDoc.body,early.info.hanSample);
    if(!early&&!inspectedPlain&&folioInspectSectionWindowSource(stagedDoc))folioSectionWindowSource.add(stagedDoc);
    const certifiedPlain=!!inspectedPlain&&!!prepared.plainProse&&!prepared.plainProse.boundedOnly;
    if(early?.standardQuality&&state.settings.qualityWrap){
     const target=folioContainerPreviewRoot(stagedDoc.body,early.info.containerPath);
     if(!target)throw Error('Certified quality container structure changed');
     folioMarkEmphasisPrefixNative(stagedDoc,target);
    }else if(early?.sectionPrefix&&early.info.densePrimer&&state.settings.qualityWrap){
     folioMarkEmphasisPrefixNative(stagedDoc,stagedDoc.body);
    }else if(early?.emphasisPrefix&&state.settings.qualityWrap){
     if(!early.info.noNativePrimer)folioMarkEmphasisPrefixNative(stagedDoc,stagedDoc.body);
    }else if(early&&!early.container&&!early.sectionPrefix&&state.settings.qualityWrap){
     // The original full-source primer marks the first 800 paragraphs.
     // Mirror it on the prefix and later on the tail, without first parsing
     // the entire tail in the iframe's cold critical path.
     folioPendingNativeStyle(stagedDoc);
     const deferred=[];
     for(const block of stagedDoc.body.children){
      if(block.localName!=='p'||deferred.length>=FOLIO_INITIAL_PROSE_LIMIT)continue;
      block.setAttribute(FOLIO_PENDING_NATIVE_ATTR,'');deferred.push(block);
     }
     folioDeferredNativeJustification.set(stagedDoc,deferred);
    }else if(!early?.atomicQuality&&!early?.sectionPrefix)folioPrimeLongProseLayout(stagedDoc);
    if(handoff){
     const oldMount=folioChapterMountJob;folioChapterMountJob=null;
     try{folioStageChapterMount(stagedDoc,token,layoutFraction,boundedResume?{}:opts,inspectedPlain);stagedMount=folioChapterMountJob;}
     finally{folioChapterMountJob=oldMount;}
    }else folioStageChapterMount(stagedDoc,token,layoutFraction,boundedResume?{}:opts,inspectedPlain);
    // Choose the final column count before publisher-font inspection. In
    // styled XHTML, applyScriptFonts may read getComputedStyle() and force a
    // full column layout. Doing that in default two columns and then changing
    // to three caused two complete layouts of an enormous chapter.
    folioPrimeStagedColumns(stagedDoc,frame.clientWidth);
    applyScriptFonts(stagedDoc);
    folioPrepareChapterSafety(stagedDoc,certifiedPlain);
    folioCaptureRichNestedSource(handoff?stagedMount:folioChapterMountJob);
    folioCaptureSectionMeasurementSource(handoff?stagedMount:folioChapterMountJob);
   }
   // Start decoding likely first-spread images while waiting for fonts; never
   // hold up the chapter swap for image decoding.
   folioWarmEarlyChapterImages(stagedDoc,token);
   // v41's staging refactor accidentally stopped attaching remote CJK fonts.
   // Start the stylesheet while the old chapter is still painted; bound the
   // wait to avoid delaying transitions if the CDN is slow or offline.
   // Wait for remote stylesheet resolution and FontFaceSet readiness together,
   // within ONE budget. The old sequential waits could block the staged
   // chapter for 220 + 160 ms. Late fonts still trigger repagination below.
   if(!folioIsFixedPage(stagedDoc)){
    // In a certified bounded prefix, demand the bundled face before testing
    // FontFaceSet.status. A newly parsed iframe can report loaded until its
    // first actual layout, which otherwise rejects the trial just as the
    // embedded font starts loading. Never force a full-chapter layout here.
    if(deferTrialQuality&&BUNDLED_EN_FONT_RULES[state.settings.enFont])void stagedDoc.body.scrollWidth;
    if(entry.folioDetached)void loadRemoteReaderFonts(stagedDoc,token);
    else await folioWaitForStagedFonts(stagedDoc,token);
   }
   if(!requestCurrent()||pendingChapterStage?.frame!==frame||!handoffValid())return;
  // Synchronize appearance if the user switched tone/typography during load.
  if(!state.settings.qualityWrap)folioFinishLongProseLayout(stagedDoc);
  const styles=readerStyleParts();
  const fontStyle=stagedDoc.getElementById('folioFontStyle');
  const readerStyle=stagedDoc.getElementById('folioReaderStyle');
  // An identical style-text assignment still invalidates the staged iframe's
  // font/style tree. Only write if appearance changed during loading.
  const stagedFonts=compactReaderFontRules(styles.fonts);
  if(fontStyle&&fontStyle.textContent!==stagedFonts)fontStyle.textContent=stagedFonts;
  if(readerStyle&&!readerStyle.textContent.startsWith(styles.layout)){
   readerStyle.textContent=styles.layout;
  }
  // Preferences or viewport may change while fonts are pending. Refresh the
  // scoped topology before any post-commit geometry consumer runs.
  folioPrimeStagedColumns(stagedDoc,frame.clientWidth);
  if(handoff){
   if(!handoffValid()||pendingChapterStage?.frame!==frame)return;
   // No await between retiring the old verified session and committing the
   // staged chapter. Never mount the outgoing tail just to discard it.
   folioTrialSave(handoff);flushFolioProgress();
   const speechMode=speech?state.tts.mode:null;
   folioTrialClose(handoff);folioCancelChapterMount();folioCancelIncrementalPageJob();
   if(speech){
    // Invalidate old utterances and source maps; transfer only live play/pause intent.
    speech.committedToken=state.tts.token;
    state.tts.mode=speechMode;state.tts.chapterTransitioning=true;
    $('ttsDock').hidden=false;updateTTSUI('Preparing next chapter…');
   }
   token=++state.renderToken;request.token=token;
   if(stagedMount){stagedMount.token=token;folioChapterMountJob=stagedMount;}
  }
  if(!commitChapterStage(frame,!!entry.folioDetached))return;
  committed=true;
  if(folioChapterRequest===request)folioRetireChapterRequest();
  cancelFolioAnchorJob();
  // State, CSS column layout, progress and navigation are committed together,
  // synchronously within one browser task; no intermediate frame can paint.
  state.readingAnchor=null;
  state.chapter=index;
  state.paging={page:0,pages:1,columns:2,step:0,gap:0,restore:layoutFraction};
  $('chapterInfo').textContent=`Chapter ${index+1} / ${state.spine.length}`;
  const doc=frame.contentDocument;

 setReadMode(!$('ttsDock').hidden);
 initNoteReferences(doc,entry.path);
 doc.addEventListener('click',event=>{
  if(!event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.button!==0||folioVirtualTrial)return;
  const block=clickedSpeechBlock(event.target);
  if(!block)return;
  event.preventDefault();event.stopImmediatePropagation();
  const pt=doc.caretPositionFromPoint?.(event.clientX,event.clientY)||doc.caretRangeFromPoint?.(event.clientX,event.clientY);
  const node=pt?.offsetNode||pt?.startContainer||null,offset=pt?.offset??pt?.startOffset??0;
  startSpeech(block,node?.nodeType===3?{node,offset}:null);
 },{capture:true});
 doc.addEventListener('click',handleNoteClick,{capture:true});
 doc.addEventListener('pointerover',handleNotePointerOver);
 doc.addEventListener('pointerout',handleNotePointerOut);
 doc.addEventListener('focusin',handleNoteFocusIn);
 doc.addEventListener('focusout',handleNoteFocusOut);
 doc.addEventListener('click',event=>{const a=event.target.closest?.('a[data-book-href]');if(!a||a.hasAttribute('data-folio-note-ref'))return;event.preventDefault();const ref=splitRef(entry.path,a.getAttribute('data-book-href'));if(ref.external){if(/^https?:/i.test(ref.href)&&confirm('Open an external link outside this book?'))window.open(ref.href,'_blank','noopener,noreferrer');return}if(!state.noteReturn&&state.spine.some(item=>item.path===ref.path&&!item.folioDetached))folioRecordReadingJump();navigateToPath(ref.path,ref.hash)});
 doc.addEventListener('click',handleWordClick);
 doc.addEventListener('click',handleIllustrationClick);
 doc.addEventListener('click',handleTablePreviewClick);
 doc.addEventListener('selectionchange',folioHandleSelectionChange);
 doc.addEventListener('pointerup',folioHandleSelectionPointerEnd,{passive:true});
 doc.addEventListener('pointercancel',folioHandleSelectionPointerEnd,{passive:true});
 doc.addEventListener('keyup',folioHandleSelectionKeyUp,{passive:true});
 doc.addEventListener('wheel',handleReaderWheel,{passive:false});
 // A pointer can reach a code listing far beyond the first twelve before the
 // idle focusability scan does. Make that one scrollport keyboard-accessible
 // immediately, without synchronously measuring every other listing.
 doc.addEventListener('pointerdown',event=>{
  folioSelPointerDown=true;
  folioHideSelectionBar();
  if(typeof folioPrefetchWordFromPointerDown==='function')folioPrefetchWordFromPointerDown(event);
  const pre=event.target?.closest?.('pre');
  if(!pre||pre.hasAttribute('tabindex'))return;
  const g=folioCodeScrollGeometry(pre);
  if(g.w>g.cw+2||g.h>g.ch+2){pre.tabIndex=0;folioCodeAutoTabIndex.add(pre)}
 },{passive:true});
 doc.addEventListener('pointerdown',()=>{if(!$('folioProgressNavigator').hidden)folioCloseProgressNavigator();},true);
 initFolioSwipe(doc);
 doc.addEventListener('keydown',event=>{
  // The iframe is a separate document: forward global library/search/help keys.
  if(!$('folioShortcuts').hidden)return;
  if(((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='f')||event.key==='?'||(event.shiftKey&&event.key==='/')||(event.key.toLowerCase()==='r'&&state.tts.followSuspended)){folioGlobalShortcuts(event);if(event.defaultPrevented)return}
  if(event.key.toLowerCase()==='g'&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!state.drawer&&!event.target?.closest?.('a,button,input,textarea,select,[contenteditable="true"]')){event.preventDefault();folioOpenProgressNavigator();return}
  if(event.key==='b'&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!state.drawer&&!event.target?.closest?.('a,button,input,textarea,select,[contenteditable="true"]')){event.preventDefault();toggleBookmark();return}
  if(event.key==='Escape'){
   if(!$('folioProgressNavigator').hidden){event.preventDefault();folioCloseProgressNavigator(true);return;}
   const source=event.target?.closest?.('pre,math[display="block"]');
   if(source){source.blur();event.preventDefault();return}
   if(state.drawer)closeDrawer();
   else if(!$('folioWordCard').hidden)hideWordCard();
   else if(!$('folioNotePopup').hidden){event.preventDefault();hideNotePopup();}
   else if(state.noteReturn){event.preventDefault();returnFromNote()}
   return;
  }
  if(event.key==='F3'&&!state.drawer&&!event.target?.closest?.('input,textarea,select,[contenteditable="true"]')&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&folioGoToAdjacentSearchResult(event.shiftKey?-1:1)){
   event.preventDefault();return;
  }
  if(state.drawer||event.altKey||event.ctrlKey||event.metaKey||!state.book)return;
  if(event.target?.closest?.('a,button,input,textarea,select,[contenteditable="true"]'))return;
  // When the keyboard focus is inside scrollable code or an equation,
  // let the browser move its scrollbar instead of turning the EPUB page.
  // Ordinary prose and short, non-scrollable <pre> retain navigation keys.
  const scroller=event.target?.closest?.('pre,math[display="block"]');
  if(scroller){
   const g=folioCodeScrollGeometry(scroller);
   if(event.key==='Escape'){scroller.blur();return}
   if(['ArrowLeft','ArrowRight'].includes(event.key)&&g.w>g.cw+2)return;
   if(['ArrowUp','ArrowDown','PageUp','PageDown',' ','Home','End'].includes(event.key)&&
      g.h>g.ch+2)return;
  }
  if(handleFolioNavigationKeydown(event))return;
  if(event.key==='Home'){event.preventDefault();folioJumpToChapterEdge(false)}
  else if(event.key==='End'){event.preventDefault();folioJumpToChapterEdge(true)}
 });
 doc.addEventListener('keyup',handleFolioNavigationKeyup);
 folioObserveChapterMedia(doc,token);
 // The temporary preview is never authoritative in the quality trial.
 // Detached glossary/footnote views skip Knuth-Plass for instant jump latency.
 const deferNativeQuality=deferTrialQuality&&folioChapterMountJob?.doc===doc&&state.settings.qualityWrap;
 paginateChapter(layoutFraction,token,false,deferNativeQuality||!!entry.folioDetached);
 if(folioChapterMountJob?.doc===doc)folioEnsureChapterPreviewCoverage(doc,token);
 const virtualStarted=folioChapterMountJob?.doc===doc&&folioTryVirtual(doc,prepared,token,boundedResume,deferNativeQuality);
 if(!virtualStarted){
  if(boundedResume||deferNativeQuality){folioDrainIncrementalPageJob();paginateChapter(fraction,token,true);}
  else if(folioChapterMountJob?.doc===doc)folioScheduleChapterMount(token);
  if(opts.location)folioRestoreSavedLocation(doc,opts.location);
 }
 if(Number.isInteger(opts.noteOriginIndex)&&opts.noteOriginIndex>=0){
  const saved={refIndex:opts.noteOriginIndex},witness=folioNavigationWitness(doc,token);
  requestAnimationFrame(()=>{if(folioNavigationWitnessCurrent(witness))folioRestoreNoteOrigin(saved)});
 }
 if(opts.searchMatch)folioScheduleSearchLocation(doc,token,opts.searchMatch);
 // A chapter can be restaged by a layout/appearance change after a search.
 // Restore paint-only highlighting without moving the reader's current page.
 else if(folioSearch.activeIndex>=0&&folioSearch.term&&folioSearch.results[folioSearch.activeIndex]?.chapter===index){
  requestAnimationFrame(()=>{
   if(token!==state.renderToken)return;
   const r=folioSearch.results[folioSearch.activeIndex];
   const match=folioFindRenderedSearchRange(doc,{term:folioSearch.term,ratio:r.ratio,ordinal:r.ordinal,before:r.before,after:r.after});
   if(match)folioPaintRenderedSearchHighlights(doc,match);
  });
 }
 if(opts.hash){const target=doc.getElementById(opts.hash)||doc.getElementsByName(opts.hash)[0];if(target){goToElement(target);folioFlashJumpTarget?.(target);}}
 renderTOC();setButtonState();saveProgress();if(!state.noteReturn)scheduleNeighborPreparation(index);folioEnsureAssetSweep();
 }catch(e){if(sessionCurrent()&&(committed||requestCurrent())){console.error(e);notify(`Chapter could not be displayed: ${e.message}`)}}
 finally{
  clearTimeout(preparingTimer);
  const owned=requestCurrent();
  // Clean up this request's staged frame, never a newer request's frame.
  if(ownFrame&&pendingChapterStage?.frame===ownFrame)cancelPendingChapterStage();
  if(owned){
   folioRetireChapterRequest();
   if(!committed&&!handoff){
    try{folioRecoverVisibleChapter(prior,request)}catch(e){console.debug('Chapter recovery skipped:',e)}
   }
  }
 }}
function folioRememberNoteReturn(origin){
 if(state.noteReturn)return;
 // Capture current reading progress before switching to a note. Every note
 // is temporary navigation, even if its file is listed in the reading spine.
 flushFolioAnchor();saveProgress();
 const doc=$('readerFrame').contentDocument;
 const refs=doc?.querySelectorAll('a[data-folio-note-ref]');
 const index=origin&&refs?Array.prototype.indexOf.call(refs,origin):-1;
 state.noteReturn={chapter:state.chapter,fraction:pageFraction(),percent:overallProgress(state.chapter,pageFraction()),refIndex:index,location:state.progress[state.book.id]?.location};
 $('noteBack').hidden=false;
}
function folioRestoreNoteOrigin(prior){
 if(prior?.refIndex<0||!Number.isInteger(prior?.refIndex))return;
 const doc=$('readerFrame').contentDocument;
 const ref=doc?.querySelectorAll('a[data-folio-note-ref]')[prior.refIndex];
 if(ref?.isConnected)goToElement(ref);
}
function returnFromNote(){
 const prior=state.noteReturn;if(!prior)return;
 const pending=folioChapterRequestPending(),doc=$('readerFrame').contentDocument;
 state.noteReturn=null;
 $('noteBack').hidden=true;
 // A revealed note can belong to a document already replaced by a nested
 // cross-chapter note. Only repaginate the actual visible source document.
 let revealed=false;
 for(const node of [prior.nestedInlineNode,prior.inlineNode]){
  if(!node?.isConnected)continue;
  node.style.removeProperty('display');
  node.removeAttribute('data-folio-revealed-note');
  if(node.ownerDocument===doc)revealed=true;
 }
 const wasDetached=state.spine.some(item=>item.folioDetached);
 state.spine=state.spine.filter(item=>!item.folioDetached);
 // A pending note load must not commit after Back to text. Restage through
 // the ordinary render path so the replacement owns a fresh render token.
 if(pending||wasDetached||prior.chapter!==state.chapter){
  stopSpeech();
  if(!pending&&wasDetached&&typeof folioResumeSuspendedReader==='function'&&folioResumeSuspendedReader(prior.chapter)){
   folioRestoreNoteOrigin(prior);
   return;
  }
  void renderChapter(prior.chapter,prior.fraction,{noteOriginIndex:prior.refIndex,location:prior.location});
  return;
 }
 if(revealed){invalidateFolioPageLayout(doc);paginateChapter(prior.fraction,state.renderToken);}
 else if(!prior.location||!folioRestoreSavedLocation(doc,prior.location))goToPage(Math.round(prior.fraction*Math.max(0,state.paging.pages-1)));
 folioRestoreNoteOrigin(prior);
 saveProgress();
}
function navigateToNoteLocation(path,hash='',origin=null){
 if(!zipFile(state.zip,path)){notify('The footnote target is missing from this EPUB');return}
 // Inline footnote asides are normally withheld from the prose flow. Reveal the
 // real note at its source location on click, and repaginate before jumping.
 if(path===state.spine[state.chapter]?.path&&hash){
  const doc=$('readerFrame').contentDocument;
  if(folioChapterMountJob?.doc===doc&&!doc.getElementById(hash))folioCompleteChapterMount(true,true);
  const node=doc?.getElementById(hash)||doc?.getElementsByName(hash)?.[0];
  const hiddenNote=node?.closest('[data-folio-popup-note="true"]');
  if(hiddenNote){
   if(state.noteReturn?.nestedInlineNode&&state.noteReturn.nestedInlineNode!==hiddenNote){
    state.noteReturn.nestedInlineNode.style.removeProperty('display');
    state.noteReturn.nestedInlineNode.removeAttribute('data-folio-revealed-note');
   }
   if(state.noteReturn?.inlineNode&&state.noteReturn.inlineNode!==hiddenNote){
    state.noteReturn.inlineNode.style.removeProperty('display');
    state.noteReturn.inlineNode.removeAttribute('data-folio-revealed-note');
   }
   folioRememberNoteReturn(origin);
   // A nested note in an endnote chapter must not replace the original
   // return destination. The original text remains the eventual destination.
   if(state.noteReturn.chapter===state.chapter)state.noteReturn.inlineNode=hiddenNote;
   else state.noteReturn.nestedInlineNode=hiddenNote;
   hiddenNote.style.setProperty('display','block','important');
   hiddenNote.setAttribute('data-folio-revealed-note','');
   $('noteBack').hidden=false;
   invalidateFolioPageLayout(doc);
   paginateChapter(pageFraction(),state.renderToken);
   if(node.isConnected&&(state.noteReturn?.inlineNode===hiddenNote||state.noteReturn?.nestedInlineNode===hiddenNote)){
    goToElement(node);folioFlashJumpTarget?.(node);
   }
   return;
  }
 }
 folioRememberNoteReturn(origin);
 const i=state.spine.findIndex(item=>item.path===path);
 if(i>=0){
  if(i===state.chapter){
   const doc=$('readerFrame').contentDocument;
   if(folioChapterMountJob?.doc===doc&&hash&&!doc.getElementById(hash))folioCompleteChapterMount(true,true);
   const node=hash?(doc?.getElementById(hash)||doc?.getElementsByName(hash)?.[0]):null;
   if(node){goToElement(node);folioFlashJumpTarget?.(node);return;}
   if(state.spine[i]?.folioDetached&&hash){
    state.spine[i].folioSliceHash=hash;
    stopSpeech();void renderChapter(i,0,{hash});closeDrawer();
   }
  }else{
   if(state.spine[i]?.folioDetached&&hash)state.spine[i].folioSliceHash=hash;
   stopSpeech();void renderChapter(i,0,{hash});closeDrawer();
  }
  return;
 }
 // Non-linear endnotes/glossaries are displayed in a temporary section, without
 // changing either the original spine progress or stored book position.
 state.spine=state.spine.filter(item=>!item.folioDetached);
 const label=/gloss/i.test(path)?'Glossary':'Footnotes';
 state.spine.push({path,label,weight:0,folioDetached:true,folioSliceHash:hash});
 $('noteBack').hidden=false;
 stopSpeech();void renderChapter(state.spine.length-1,0,{hash});closeDrawer();
}
function navigateToPath(path,hash=''){
 // Match a manifested foreign-format href to its readable spine fallback.
 // This never allows loading arbitrary external or non-spine resources.
 path=state.meta?.pathAliases?.get(path)||path;
 const i=state.spine.findIndex(x=>x.path===path);
  if(i<0){
   const resource=state.meta?.auxiliary?.get(path);
   if(!resource){notify('This section is not in the reading spine');return}
   // These are explicitly declared non-linear EPUB content documents; keep the
   // source spread and its progress intact, and offer the normal return button.
   folioRememberNoteReturn();
   state.spine=state.spine.filter(item=>!item.folioDetached);
   state.spine.push({...resource,folioDetached:true,folioAuxiliary:true,weight:0});
   $('noteBack').hidden=false;
   stopSpeech();void renderChapter(state.spine.length-1,0,{hash});closeDrawer();
   return;
  }
 if(state.noteReturn&&!state.spine[i]?.folioDetached){
  const wasDetached=Boolean(state.spine[state.chapter]?.folioDetached);
  const oldNote=state.noteReturn.inlineNode;
  if(oldNote?.isConnected){oldNote.style.removeProperty('display');oldNote.removeAttribute('data-folio-revealed-note')}
  state.noteReturn=null;state.spine=state.spine.filter(item=>!item.folioDetached);
  $('noteBack').hidden=true;
  if(wasDetached&&!folioChapterRequestPending()&&typeof folioResumeSuspendedReader==='function'&&folioResumeSuspendedReader(i,hash)){
   closeDrawer();return;
  }
  if(oldNote?.isConnected&&i===state.chapter){invalidateFolioPageLayout(oldNote.ownerDocument);paginateChapter(pageFraction(),state.renderToken)}
 }
 // A same-chapter jump must supersede an earlier asynchronous transition.
 // Reuse the prepared chapter through the normal commit path instead of
 // invalidating the visible document's token and leaving its callbacks stale.
 if(i===state.chapter&&hash&&folioChapterRequestPending()){
  stopSpeech();void renderChapter(i,0,{hash});closeDrawer();return;
 }
 if(i===state.chapter&&hash){const doc=$('readerFrame').contentDocument;
  if(folioChapterMountJob?.doc===doc&&(folioChapterMountJob.info?.hasAnchorIds||folioChapterMountJob.info?.standardAnchorIds))folioCompleteChapterMount(true,true);
  const node=doc.getElementById(hash)||doc.getElementsByName(hash)[0];if(node){goToElement(node);return}}
 stopSpeech();void renderChapter(i,0,{hash});closeDrawer();
}
$('noteBack').addEventListener('click',returnFromNote);
// v56: Fast, bounded wheel navigation. A 400ms global cooldown made a
// physical wheel or trackpad feel unresponsive during deliberate fast turns.
// Accumulate small deltas and pace turns at GPU-friendly intervals; never turn
// multiple pages for a single large wheel event or queue unlimited inertia.
const readerWheel={sum:0,lastInput:0,lastTurn:-Infinity,sign:0,pending:0,timer:0,book:null,queueStart:0};
const FOLIO_WHEEL_THRESHOLD=90,FOLIO_WHEEL_INTERVAL=64,FOLIO_WHEEL_BACKLOG=5;
function folioReaderNavigationBlocked(){
 return !state.book||!!state.drawer||
  ['folioImageViewer','folioTableViewer','folioWordCard','folioNotePopup','folioProgressNavigator'].some(id=>!$(id).hidden);
}
function cancelFolioWheelQueue(){
 if(readerWheel.timer)clearTimeout(readerWheel.timer);
 readerWheel.timer=0;readerWheel.sum=0;readerWheel.pending=0;readerWheel.sign=0;readerWheel.book=null;readerWheel.queueStart=0;
}
function drainFolioWheelQueue(){
 readerWheel.timer=0;
 if(!readerWheel.pending||folioReaderNavigationBlocked()||readerWheel.book!==state.book||
    performance.now()-readerWheel.queueStart>4700){cancelFolioWheelQueue();return}
 const sign=Math.sign(readerWheel.pending),now=performance.now();
 const wait=Math.max(0,FOLIO_WHEEL_INTERVAL-(now-readerWheel.lastTurn));
 if(wait>0){readerWheel.timer=setTimeout(drainFolioWheelQueue,Math.ceil(wait));return}
 // Keep a few deliberate wheel steps through an in-flight chapter change,
 // rather than spending the queue repeatedly requesting the same chapter.
 if(folioBoundaryNavigation&&folioBoundaryNavigation.book===state.book&&
    folioBoundaryNavigation.from===state.chapter&&folioBoundaryNavigation.token===state.renderToken){
  readerWheel.timer=setTimeout(drainFolioWheelQueue,FOLIO_WHEEL_INTERVAL);
  return;
 }
 const p=state.paging;
 if((sign>0&&state.chapter===state.spine.length-1&&p.page>=p.pages-1&&!folioPageIndexPending($('readerFrame').contentDocument)&&folioChapterMountJob?.doc!==$('readerFrame').contentDocument)||
    (sign<0&&state.chapter===0&&p.page<=0)){
  cancelFolioWheelQueue();return;
 }
 readerWheel.pending-=sign;readerWheel.lastTurn=now;
 changePage(sign);
 if(readerWheel.pending)readerWheel.timer=setTimeout(drainFolioWheelQueue,FOLIO_WHEEL_INTERVAL);
 else readerWheel.queueStart=0;
}
function handleReaderWheel(event){
 if(event.ctrlKey||event.metaKey||folioReaderNavigationBlocked())return;
 // Scrolling an opened widget should scroll that widget, not turn the book.
 if(event.target?.closest?.('input,textarea,select,[contenteditable="true"],.folio-note-popup,.word-card,.folio-image-stage,.folio-table-contents'))return;
 // Code has its own scrollport. Shift+wheel and a horizontal trackpad
 // gesture inspect the full source line; vertical wheel scrolls a tall
 // listing, otherwise it continues to turn EPUB pages as before.
 const scroll=event.target?.closest?.('pre,math[display="block"]');
 if(scroll){
  const horizontal=event.shiftKey||Math.abs(event.deltaX)>Math.abs(event.deltaY);
  const delta=(horizontal?(event.shiftKey&&Math.abs(event.deltaX)<=Math.abs(event.deltaY)?event.deltaY:event.deltaX):event.deltaY)*
   (event.deltaMode===1?24:event.deltaMode===2?Math.max(1,scroll.clientHeight):1);
  const g=folioCodeScrollGeometry(scroll);
  const max=horizontal?g.w-g.cw:g.h-g.ch;
  const before=horizontal?scroll.scrollLeft:scroll.scrollTop;
  const next=Math.max(0,Math.min(Math.max(0,max),before+delta));
  if(max>2){
   // An overflowing code/math box owns its gesture even at the scroll edge.
   // Otherwise the last tick of a touchpad swipe can unexpectedly turn the
   // whole EPUB page while the reader is inspecting the code.
   if(event.cancelable)event.preventDefault();
   if(Math.abs(next-before)>.5){
    if(horizontal)scroll.scrollLeft=next;else scroll.scrollTop=next;
   }
   return;
  }
  // Horizontal trackpad movement is not a reading-page navigation intent.
  if(horizontal){if(event.cancelable)event.preventDefault();return;}
 }
 const primary=Math.abs(event.deltaY)>=Math.abs(event.deltaX)?event.deltaY:event.deltaX;
 if(!primary)return;
 if(event.cancelable)event.preventDefault();
 const value=primary*(event.deltaMode===1?28:event.deltaMode===2?440:1);
 const sign=Math.sign(value),now=performance.now();
 if(now-readerWheel.lastInput>200||sign!==readerWheel.sign){
  cancelFolioWheelQueue();
 }
 readerWheel.lastInput=now;readerWheel.sign=sign;readerWheel.book=state.book;
 // A large single notch contributes at most one spread; high-resolution
 // touchpad events can still combine to form several intentional turns.
 readerWheel.sum+=sign*Math.min(FOLIO_WHEEL_THRESHOLD,Math.abs(value));
 while(Math.abs(readerWheel.sum)>=FOLIO_WHEEL_THRESHOLD){
  readerWheel.pending=clamp(readerWheel.pending+sign,-FOLIO_WHEEL_BACKLOG,FOLIO_WHEEL_BACKLOG);
  readerWheel.sum-=sign*FOLIO_WHEEL_THRESHOLD;
 }
 if(readerWheel.pending){
  if(!readerWheel.queueStart)readerWheel.queueStart=now;
  if(!readerWheel.timer)drainFolioWheelQueue();
 }
}

// Keep arrow/PageUp/PageDown/Space held for rapid paging even on platforms with
// slow keyboard autorepeat. Native repeat events refresh a short watchdog; the
// synthetic timer never queues pages and stops on keyup, blur, or focus changes.
const folioHeldNav={key:null,step:0,timer:0,lastNative:0,sawRepeat:false,book:null};
const FOLIO_KEY_INITIAL_DELAY=270,FOLIO_KEY_INTERVAL=72;
function stopFolioHeldNavigation(){
 clearTimeout(folioHeldNav.timer);folioHeldNav.timer=0;
 folioHeldNav.key=null;folioHeldNav.step=0;folioHeldNav.sawRepeat=false;folioHeldNav.book=null;
}
function folioHeldNavigationTick(){
 folioHeldNav.timer=0;
 if(!folioHeldNav.key||folioHeldNav.book!==state.book||folioReaderNavigationBlocked()||document.visibilityState==='hidden'){
  stopFolioHeldNavigation();return;
 }
 // Some operating systems disable keyboard autorepeat entirely. The prior
 // 750ms proof-of-repeat watchdog made a genuinely held arrow stop after a
 // handful of pages. Rely on keyup/blur/visibility/focus changes and bound the
 // no-repeat fallback to a conservative 12s in case an iframe loses keyup.
 // Once native repeat is observed, its absence is a stronger lost-key signal.
 const stale=performance.now()-folioHeldNav.lastNative;
 if(stale>(folioHeldNav.sawRepeat?1500:12000)){stopFolioHeldNavigation();return}
 if(!(folioBoundaryNavigation&&folioBoundaryNavigation.book===state.book&&
      folioBoundaryNavigation.from===state.chapter&&folioBoundaryNavigation.token===state.renderToken))changePage(folioHeldNav.step);
 folioHeldNav.timer=setTimeout(folioHeldNavigationTick,FOLIO_KEY_INTERVAL);
}
function handleFolioNavigationKeydown(event){
 const key=event.key;
 const step=key===' '? (event.shiftKey?-1:1) :
            ['ArrowRight','PageDown'].includes(key)?1:
            ['ArrowLeft','PageUp'].includes(key)?-1:0;
 if(!step)return false;
 if(folioReaderNavigationBlocked()||event.ctrlKey||event.altKey||event.metaKey)return false;
 event.preventDefault();
 if(folioHeldNav.key===key){
  // Suppress duplicate native repeats: the controlled timer owns the pace.
  folioHeldNav.lastNative=performance.now();
  if(event.repeat)folioHeldNav.sawRepeat=true;
  return true;
 }
 stopFolioHeldNavigation();
 folioHeldNav.key=key;folioHeldNav.step=step;folioHeldNav.book=state.book;
 folioHeldNav.lastNative=performance.now();
 changePage(step);
 folioHeldNav.timer=setTimeout(folioHeldNavigationTick,FOLIO_KEY_INITIAL_DELAY);
 return true;
}
function handleFolioNavigationKeyup(event){
 if(folioHeldNav.key===event.key)stopFolioHeldNavigation();
}

// v80: Press-and-hold page arrows. Ordinary taps still turn once via the
// existing click handler. A hold starts after a short deliberate delay and
// then turns at a bounded pace, without queuing navigation while a chapter
// transition is being staged. Only genuine pointer clicks are suppressed.
const folioPointerNav={button:null,pointerId:null,step:0,timer:0,turns:0,
 started:0,x:0,y:0,book:null};
const folioPointerClickSuppression=new WeakMap();
function folioStopPointerNavigation(suppressClick=false){
 const h=folioPointerNav;
 clearTimeout(h.timer);
 if(suppressClick&&h.button&&h.turns)
  folioPointerClickSuppression.set(h.button,performance.now()+900);
 if(h.button)h.button.classList.remove('folio-holding');
 h.button=null;h.pointerId=null;h.step=0;h.timer=0;h.turns=0;h.book=null;
}
function folioPointerNavigationTick(){
 const h=folioPointerNav;
 h.timer=0;
 if(!h.button||!h.button.isConnected||h.book!==state.book||
    folioReaderNavigationBlocked()||document.visibilityState==='hidden'){
  folioStopPointerNavigation(true);return;
 }
 h.button.classList.add('folio-holding');
 // A chapter may still be parsing; do not cancel/restart it on each tick.
 if(!(folioBoundaryNavigation&&folioBoundaryNavigation.book===state.book&&
      folioBoundaryNavigation.from===state.chapter&&folioBoundaryNavigation.token===state.renderToken)){
  if(!folioCanNavigateContainerPreview(h.step))folioDrainIncrementalPageJob();
  const atEnd=h.step>0&&state.chapter===state.spine.length-1&&
   state.paging.page>=state.paging.pages-1;
  const atStart=h.step<0&&state.chapter===0&&state.paging.page<=0;
  if(atEnd||atStart){folioStopPointerNavigation(true);return;}
  changePage(h.step);
  h.turns++;
 }
 // Faster after the first second, but never unlimited or concurrent turns.
 const interval=performance.now()-h.started>=1100?62:93;
 h.timer=setTimeout(folioPointerNavigationTick,interval);
}
function folioInstallPointerNavigation(button,step){
 button.addEventListener('pointerdown',event=>{
  if(event.button!==0||!event.isPrimary||folioReaderNavigationBlocked())return;
  folioStopPointerNavigation();
  const h=folioPointerNav;
  h.button=button;h.pointerId=event.pointerId;h.step=step;
  h.book=state.book;h.started=performance.now();h.x=event.clientX;h.y=event.clientY;
  h.timer=setTimeout(folioPointerNavigationTick,320);
 });
 button.addEventListener('pointermove',event=>{
  if(folioPointerNav.button!==button||folioPointerNav.pointerId!==event.pointerId)return;
  if(Math.hypot(event.clientX-folioPointerNav.x,event.clientY-folioPointerNav.y)>18)
   folioStopPointerNavigation(true);
 });
 button.addEventListener('pointerup',event=>{
  if(folioPointerNav.button===button&&folioPointerNav.pointerId===event.pointerId)
   folioStopPointerNavigation(true);
 });
 button.addEventListener('pointercancel',()=>{if(folioPointerNav.button===button)folioStopPointerNavigation(true)});
 button.addEventListener('pointerleave',()=>{if(folioPointerNav.button===button)folioStopPointerNavigation(true)});
 button.addEventListener('click',event=>{
  // A real click after holding must not add an unintended extra page.
  const until=folioPointerClickSuppression.get(button)||0;
  if(event.detail>0&&performance.now()<until){
   folioPointerClickSuppression.delete(button);
   event.preventDefault();event.stopImmediatePropagation();
  }else if(until)folioPointerClickSuppression.delete(button);
 },true);
}
for(const [id,step] of [['prevPage',-1],['nextPage',1],['edgePrev',-1],['edgeNext',1]])
 folioInstallPointerNavigation($(id),step);
window.addEventListener('blur',()=>folioStopPointerNavigation(true));
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState==='hidden')folioStopPointerNavigation(true);
});

// Horizontal swipe navigation is opt-in by gesture, not by text taps.
// Ignore interactive links/footnotes and active selections; suppress the
// synthetic click after a swipe so it cannot open a dictionary card.
function initFolioSwipe(doc){
 let start=null,suppressClickUntil=0;
 doc.addEventListener('pointerdown',event=>{
  if(event.pointerType!=='touch'||!event.isPrimary||state.drawer){start=null;return}
  if(event.target?.closest?.('a,button,input,select,textarea,pre,math[display="block"],[contenteditable="true"]')){start=null;return}
  start={id:event.pointerId,x:event.clientX,y:event.clientY,time:performance.now()};
 },{passive:true});
 doc.addEventListener('pointercancel',()=>{start=null},{passive:true});
 doc.addEventListener('pointerup',event=>{
  if(!start||event.pointerId!==start.id)return;
  const swipe=start;start=null;
  const dx=event.clientX-swipe.x,dy=event.clientY-swipe.y;
  if(performance.now()-swipe.time>750||Math.abs(dx)<68||Math.abs(dx)<Math.abs(dy)*1.45)return;
  if(doc.getSelection()?.toString().trim())return;
  suppressClickUntil=performance.now()+420;
  if(!state.drawer)changePage(dx>0?-1:1);
 },{passive:true});
 doc.addEventListener('click',event=>{
  if(performance.now()<suppressClickUntil){event.preventDefault();event.stopImmediatePropagation()}
 },{capture:true});
}

// Restricted reconstruction of technical EPUB tables and mathematical notes.
// Unlike importing chapter HTML into the top-level document, this copies only
// non-executable semantic content. All URLs, scripts, event handlers and styles
// are intentionally discarded. MathML uses an explicit tag/attribute whitelist.
const FOLIO_MATH_NS='http://www.w3.org/1998/Math/MathML';
const FOLIO_MATH_TAGS=new Set('math mrow mi mn mo mtext mspace mfrac msqrt mroot msup msub msubsup munder mover munderover mtable mtr mtd mlabeledtr menclose mpadded mphantom mstyle mfenced semantics'.split(' '));
function folioCopySafeMath(node,depth=0,budget={nodes:0}){
 if(depth>24||budget.nodes>=2001){budget.truncated=true;return null;}
 budget.nodes++;
 if(node.nodeType===Node.TEXT_NODE){const raw=node.nodeValue||'',value=raw.slice(0,Math.min(8000,budget.textRemaining??8000));if(raw.length>value.length)budget.truncated=true;if(budget.textRemaining!==undefined)budget.textRemaining-=value.length;return document.createTextNode(value);}
 if(node.nodeType!==Node.ELEMENT_NODE||node.namespaceURI!==FOLIO_MATH_NS)return null;
 const tag=node.localName.toLowerCase();
 if(!FOLIO_MATH_TAGS.has(tag))return null;
 const copy=document.createElementNS(FOLIO_MATH_NS,tag);
 for(const attr of ['display','mathvariant','stretchy','form','accent','accentunder']){
  const v=node.getAttribute(attr);
  if(v&&/^[a-zA-Z-]{1,32}$/.test(v))copy.setAttribute(attr,v);
 }
 for(const attr of ['linethickness','width','height','depth','lspace','rspace']){
  const v=node.getAttribute(attr);
  if(v&&/^(?:0|[0-9]{1,3}(?:\.[0-9]{1,3})?(?:px|em|ex|rem|%)?)$/.test(v))copy.setAttribute(attr,v);
 }
 for(const child of node.childNodes){if(budget.nodes>=2001||budget.textRemaining===0){budget.truncated=true;break;}const item=folioCopySafeMath(child,depth+1,budget);if(item)copy.append(item)}
 return copy;
}
// Preserve publisher table meaning (caption/row groups/inline math/images), but
// never adopt arbitrary EPUB CSS or attributes into Folio's UI document.
const FOLIO_TABLE_TAGS=new Set('em i strong b sup sub small mark code kbd samp br span p div ul ol li figure figcaption blockquote ruby rt rp q cite'.split(' '));
function folioCopyTableInline(source,target,depth=0,budget={nodes:0}){
 if(depth>24||budget.nodes>45000)return;
 for(const node of source.childNodes){
  if(budget.nodes++>45000)break;
  if(node.nodeType===Node.TEXT_NODE){target.append(document.createTextNode((node.nodeValue||'').slice(0,100000)));continue}
  if(node.nodeType!==Node.ELEMENT_NODE)continue;
  if(node.namespaceURI===FOLIO_MATH_NS){const math=folioCopySafeMath(node);if(math)target.append(math);continue}
  const tag=node.localName.toLowerCase();
  if(tag==='img'){
   const src=node.currentSrc||node.getAttribute('src')||'';
   if(/^(?:blob:|data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,)/i.test(src)){
    const img=document.createElement('img');img.src=src;img.alt=(node.getAttribute('alt')||'').slice(0,500);
    img.decoding='async';img.loading='lazy';target.append(img);
   }else if(node.getAttribute('alt'))target.append(document.createTextNode(node.getAttribute('alt').slice(0,500)));
   continue;
  }
  if(['script','style','svg','iframe','object','embed','form','audio','video','button','input','select','textarea'].includes(tag))continue;
  if(!FOLIO_TABLE_TAGS.has(tag)){folioCopyTableInline(node,target,depth+1,budget);continue}
  const el=document.createElement(tag);
  if(node.hasAttribute('lang'))el.lang=node.getAttribute('lang').slice(0,40);
  folioCopyTableInline(node,el,depth+1,budget);
  target.append(el);
 }
}
let folioTableReturnFocus=null;
function closeTablePreview(restoreFocus=true){
 const dialog=$('folioTableViewer');if(dialog.hidden)return;
 dialog.hidden=true;$('folioTableContents').replaceChildren();
 const target=folioTableReturnFocus;folioTableReturnFocus=null;
 if(restoreFocus!==false)folioRestorePreviewFocus(target,$('readerFrame'));
}
function handleTablePreviewClick(event){
 const button=event.target?.closest?.('[data-folio-expand-table]');
 if(!button)return;
 event.preventDefault();event.stopPropagation();
 const source=button.previousElementSibling;
 if(!source||source.tagName.toLowerCase()!=='table')return;
 const table=document.createElement('table'),budget={nodes:0};
 const caption=Array.from(source.children).find(el=>el.localName?.toLowerCase()==='caption');
 if(caption){const copy=document.createElement('caption');folioCopyTableInline(caption,copy,0,budget);table.append(copy)}
 // Rebuild header/body/footer groups instead of flattening all rows. This
 // keeps semantic headers and their relationship to grouped data intact.
 const copyRow=(row,section)=>{
  const targetRow=document.createElement('tr');
  for(const cell of Array.from(row.cells).slice(0,50)){
   const targetCell=document.createElement(cell.tagName.toLowerCase()==='th'?'th':'td');
   folioCopyTableInline(cell,targetCell,0,budget);
   targetCell.colSpan=Math.max(1,Math.min(30,cell.colSpan||1));
   // Preserve alignment of scientific columns without copying untrusted CSS.
   const align=cell.getAttribute('align')||cell.style.textAlign;
   if(['left','right','center','justify','start','end'].includes(align))targetCell.style.textAlign=align;
   if(cell.hasAttribute('headers'))targetCell.setAttribute('headers',cell.getAttribute('headers').slice(0,500));
   if(cell.id&&/^[A-Za-z][\w:.-]{0,80}$/.test(cell.id))targetCell.id=cell.id;
   targetCell.rowSpan=Math.max(1,Math.min(200,cell.rowSpan||1));
   if(targetCell.tagName==='TH'){
    const scope=cell.getAttribute('scope');
    if(['row','col','rowgroup','colgroup'].includes(scope))targetCell.scope=scope;
   }
   targetRow.append(targetCell);
  }
  section.append(targetRow);
 };
 let rowCount=0;
 for(const child of source.children){
  const tag=child.localName?.toLowerCase();
  if(['thead','tbody','tfoot'].includes(tag)){
   const group=document.createElement(tag);
   for(const row of child.rows||[])if(rowCount++<600)copyRow(row,group);
   if(group.rows.length)table.append(group);
  }else if(tag==='tr'&&rowCount++<600)copyRow(child,table);
 }
 // Some EPUB tables lack explicit DOM section children; table.rows remains
 // the source of truth if markup parsing reconstructed a nonstandard table.
 if(!rowCount)for(const row of Array.from(source.rows).slice(0,600))copyRow(row,table);
 $('folioTableContents').replaceChildren(table);
 folioTableReturnFocus=button;
 $('folioTableViewer').hidden=false;
 $('folioTableClose').focus({preventScroll:true});
}
$('folioTableClose').addEventListener('click',closeTablePreview);
$('folioTableViewer').addEventListener('pointerdown',e=>{if(e.target===$('folioTableViewer'))closeTablePreview()});
document.addEventListener('keydown',e=>{
 if($('folioTableViewer').hidden)return;
 if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();closeTablePreview()}
 else if(e.key==='Tab'){
  const close=$('folioTableClose'),contents=$('folioTableContents');
  if(document.activeElement!==close&&document.activeElement!==contents){e.preventDefault();close.focus()}
  else{e.preventDefault();(document.activeElement===close?contents:close).focus({preventScroll:true})}
 }
},{capture:true});
// Illustration preview only activates for unlinked book images. Never intercept
// hyperlinks, footnotes, dictionary word clicks, or text selection.
let folioImageReturnFocus=null;
function folioSetIllustrationState(status){
 const stage=$('folioImageStage'),message=$('folioImageStatus');
 stage.dataset.imageState=status;
 stage.setAttribute('aria-busy',String(status==='loading'));
 message.textContent=status==='loading'?'Loading illustration…':status==='error'?'This illustration could not be displayed.':'';
 message.hidden=status==='ready'||status==='idle';
}
function folioUpdateIllustrationState(){
 const img=$('folioImageLarge');
 if($('folioImageViewer').hidden||!img.hasAttribute('src')||!img.complete)return;
 folioSetIllustrationState(img.naturalWidth>0?'ready':'error');
}
$('folioImageLarge').addEventListener('load',folioUpdateIllustrationState);
$('folioImageLarge').addEventListener('error',folioUpdateIllustrationState);
function setIllustrationZoom(mode='page'){
 // A tall illustration in width mode must become larger, not just rescale
 // within the same fitted height. Natural size is separate from both modes.
 if(!['page','width','actual'].includes(mode))mode='page';
 const stage=$('folioImageStage');
 stage.dataset.fit=mode;
 stage.classList.toggle('is-actual-size',mode==='actual');
 for(const [id,value] of [['folioImageFitPage','page'],['folioImageFitWidth','width'],['folioImageZoom','actual']])
  $(id).setAttribute('aria-pressed',String(value===mode));
 stage.scrollTop=0;stage.scrollLeft=0;
}
for(const [id,mode] of [['folioImageFitPage','page'],['folioImageFitWidth','width'],['folioImageZoom','actual']])
 $(id).addEventListener('click',()=>setIllustrationZoom(mode));
function closeIllustration(restoreFocus=true){
 const modal=$('folioImageViewer');if(modal.hidden)return;
 modal.hidden=true;
 folioSetIllustrationState('idle');
 setIllustrationZoom('page');
 $('folioImageLarge').removeAttribute('src');
 $('folioImageLarge').alt='';$('folioImageCaption').textContent='';$('folioImageCaption').hidden=true;
 const target=folioImageReturnFocus;folioImageReturnFocus=null;
 if(restoreFocus!==false)folioRestorePreviewFocus(target,$('readerFrame'));
}
function handleIllustrationClick(event){
 if(state.drawer||!state.book||!$('folioImageViewer').hidden)return;
 const el=event.target?.closest?.('img');
 if(!el||el.closest('a,button,[role="button"]')||event.defaultPrevented)return;
 if(event.view?.getSelection?.()?.toString().trim())return;
 const rect=el.getBoundingClientRect();
 if(rect.width<70||rect.height<45||!el.currentSrc&&!el.src)return;
 event.preventDefault();event.stopPropagation();
 const modal=$('folioImageViewer'),large=$('folioImageLarge');
 setIllustrationZoom('page');
 folioSetIllustrationState('loading');
 large.src=el.currentSrc||el.src;
 large.alt=el.getAttribute('alt')||'Book illustration';
 const figure=el.closest('figure');
 const caption=figure?.querySelector('figcaption')?.textContent?.trim()||el.getAttribute('alt')?.trim()||'';
 $('folioImageCaption').textContent=caption;
 $('folioImageCaption').hidden=!caption;
 const frame=$('readerFrame'),active=document.activeElement,inner=active===frame?frame.contentDocument?.activeElement:null;
 folioImageReturnFocus=inner&&inner!==frame.contentDocument.body&&folioCanRestorePreviewFocus(inner)?inner:active;
 modal.hidden=false;
 folioUpdateIllustrationState();
 $('folioImageClose').focus({preventScroll:true});
}
$('folioImageClose').addEventListener('click',closeIllustration);
$('folioImageViewer').addEventListener('pointerdown',event=>{if(event.target===$('folioImageViewer'))closeIllustration()});
document.addEventListener('keydown',event=>{
 if($('folioImageViewer').hidden)return;
 if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();closeIllustration();return}
 if(event.key==='Tab'){
   const focusables=['folioImageFitPage','folioImageFitWidth','folioImageZoom','folioImageClose','folioImageStage'].map($);
   const index=focusables.indexOf(document.activeElement);
   const next=index<0?(event.shiftKey?focusables.length-1:0):(index+(event.shiftKey?-1:1)+focusables.length)%focusables.length;
   event.preventDefault();focusables[next].focus({preventScroll:true});
 }
},{capture:true});
// A fast repeat-click at a chapter edge used to cancel and restart the same
// staged iframe. Reuse one in-flight transition unless another navigation has
// superseded it. Normal page turning remains immediate and GPU-translated.
let folioBoundaryNavigation=null;
function navigateBoundaryChapter(target,fraction){
 const existing=folioBoundaryNavigation,book=state.book,from=state.chapter;
 if(existing&&existing.book===book&&existing.from===from&&
    existing.target===target&&existing.token===state.renderToken)
  return existing.promise;
 const promise=renderChapter(target,fraction,fraction===1?{boundedEnd:true}:{});
 const request={book,from,target,token:state.renderToken,promise};
 folioBoundaryNavigation=request;
 const clear=()=>{if(folioBoundaryNavigation===request)folioBoundaryNavigation=null};
 promise.then(clear,clear);
 return promise;
}
function changePage(step){if(!state.book)return;folioHideSelectionBar();if(folioTurnContainerPreview(step))return;folioDrainIncrementalPageJob();if(folioPageIndexPending($('readerFrame').contentDocument))return;const p=state.paging;if(state.noteReturn&&((step<0&&p.page<=0)||(step>0&&p.page>=p.pages-1))){returnFromNote();return}
 if(step>0&&p.page>=p.pages-1){if(state.chapter<state.spine.length-1)void navigateBoundaryChapter(state.chapter+1,0);else notify('You have reached the end of the book');return}
 if(step<0&&p.page<=0){if(state.chapter>0)void navigateBoundaryChapter(state.chapter-1,1);return}
 folioSuspendNarrationFollow();folioNavigateVisiblePage(p.page+step);
}
// Floating selection bar: lets readers start Read Aloud from any selected
// passage, look up a selected English word, or copy text without interfering
// with single-click lookup or native links.
let folioSelTimer=0,folioSelContext=null,folioSelPointerDown=false;
function folioHideSelectionBar(){
 clearTimeout(folioSelTimer);folioSelTimer=0;folioSelContext=null;
 const bar=$('folioSelectionBar');if(!bar)return;
 bar.classList.remove('is-open');bar.hidden=true;bar.style.removeProperty('visibility');bar.style.removeProperty('left');bar.style.removeProperty('top');
}
function scheduleFolioSelectionBar(delay=160){
 clearTimeout(folioSelTimer);
 folioSelTimer=setTimeout(()=>{folioSelTimer=0;if(!folioSelPointerDown)folioUpdateSelectionBar();},delay);
}
function folioHandleSelectionPointerEnd(){
 if(!folioSelPointerDown)return;
 folioSelPointerDown=false;
 scheduleFolioSelectionBar(24);
}
function folioHandleSelectionKeyUp(event){
 if(folioSelPointerDown)return;
 if(event?.key==='Escape'){folioHideSelectionBar();return;}
 scheduleFolioSelectionBar(180);
}
function folioHandleSelectionChange(){
 // Never pop up or flash the bar while the user is actively dragging a selection.
 if(folioSelPointerDown)return;
 const doc=$('readerFrame')?.contentDocument;
 const sel=doc?.getSelection?.();
 if(!sel||sel.isCollapsed||!sel.rangeCount||!sel.toString().trim()){
  folioHideSelectionBar();
  return;
 }
 // Keyboard or touch-handle adjustments settle cleanly without flashing.
 scheduleFolioSelectionBar(180);
}
function folioUpdateSelectionBar(){
 const bar=$('folioSelectionBar');if(!bar)return;
 if(folioSelPointerDown||!state.book||state.drawer||folioVirtualTrial||$('readerView').hidden||!$('folioWordCard').hidden){folioHideSelectionBar();return;}
 const frame=$('readerFrame'),doc=frame?.contentDocument;
 const sel=doc?.getSelection?.();
 const text=sel&&!sel.isCollapsed&&sel.rangeCount?sel.toString().replace(/\s+/g,' ').trim():'';
 if(!text){folioHideSelectionBar();return;}
 const range=sel.getRangeAt(0);
 const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0);
 const rect=rects[0]||range.getBoundingClientRect();
 if(!rect||(!rect.width&&!rect.height)){folioHideSelectionBar();return;}
 const fRect=frame.getBoundingClientRect();
 // Keep bar anchored only when the selection is visible inside the viewport.
 if(rect.right<0||rect.left>fRect.width||rect.bottom<0||rect.top>fRect.height){folioHideSelectionBar();return;}
 const container=range.startContainer;
 const block=typeof clickedSpeechBlock==='function'?clickedSpeechBlock(container.nodeType===3?container.parentElement:container):null;
 const singleWord=/^[A-Za-z][A-Za-z'\u2019-]{0,48}$/.test(text)?text.replace(/\u2019/g,"'"):'';
 folioSelContext={text,singleWord,rect,block,node:container.nodeType===3?container:null,offset:container.nodeType===3?range.startOffset:0};
 $('folioSelRead').hidden=!block;
 $('folioSelDefine').hidden=!singleWord;
 const wasHidden=bar.hidden;
 if(wasHidden){bar.classList.remove('is-open');bar.style.visibility='hidden';bar.hidden=false;bar.style.left='0px';bar.style.top='0px';}
 const view=folioWordViewport(),edge=10,gap=10;
 const bw=bar.offsetWidth,bh=bar.offsetHeight;
 const anchorCenter=fRect.left+rect.left+rect.width/2;
 const anchorTop=fRect.top+rect.top,anchorBottom=fRect.top+rect.bottom;
 const x=clamp(anchorCenter-bw/2,view.left+edge,Math.max(view.left+edge,view.right-bw-edge));
 const above=anchorTop-gap-bh;
 const y=above>=view.top+edge?above:clamp(anchorBottom+gap,view.top+edge,Math.max(view.top+edge,view.bottom-bh-edge));
 const prevX=Number.parseFloat(bar.style.left),prevY=Number.parseFloat(bar.style.top);
 if(wasHidden||!Number.isFinite(prevX)||Math.abs(x-prevX)>0.5)bar.style.left=x+'px';
 if(wasHidden||!Number.isFinite(prevY)||Math.abs(y-prevY)>0.5)bar.style.top=y+'px';
 if(wasHidden){bar.style.visibility='';bar.classList.add('is-open');}
}
$('folioSelRead')?.addEventListener('click',()=>{
 const ctx=folioSelContext;if(!ctx?.block)return;
 folioHideSelectionBar();
 startSpeech(ctx.block,ctx.node?{node:ctx.node,offset:ctx.offset}:null);
});
$('folioSelDefine')?.addEventListener('click',()=>{
 const ctx=folioSelContext;if(!ctx?.singleWord)return;
 const doc=$('readerFrame').contentDocument;
 folioHideSelectionBar();
 try{doc?.getSelection?.()?.removeAllRanges?.();}catch{}
 showWordLookup(ctx.singleWord,ctx.rect,$('readerFrame'),{sourceEl:ctx.block,sourceNode:ctx.node,sourceOffset:ctx.offset});
});
$('folioSelCopy')?.addEventListener('click',async()=>{
 const text=folioSelContext?.text||'';
 const doc=$('readerFrame').contentDocument;
 folioHideSelectionBar();
 if(!text)return;
 try{await navigator.clipboard?.writeText?.(text);notify('Copied to clipboard');}
 catch{try{doc?.execCommand?.('copy');notify('Copied to clipboard');}catch{notify('Use Ctrl+C to copy');}}
 try{doc?.getSelection?.()?.removeAllRanges?.();}catch{}
});
document.addEventListener('pointerdown',event=>{
 if(!$('folioSelectionBar')?.hidden&&!$('folioSelectionBar').contains(event.target)&&!$('readerFrame').contains(event.target))folioHideSelectionBar();
});
window.addEventListener('pointerup',folioHandleSelectionPointerEnd,{passive:true});
window.addEventListener('pointercancel',folioHandleSelectionPointerEnd,{passive:true});
window.addEventListener('resize',()=>{folioHideSelectionBar();folioDiscardSuspendedReader?.();},{passive:true});
function updateStorageStats(){const sizes=state.library.reduce((n,r)=>n+(r.size||0),0),value=sizes>1024*1024?(sizes/1048576).toFixed(1)+' MB':(sizes/1024).toFixed(0)+' KB';$('storageStats').textContent=`${state.library.length} ${state.library.length===1?'book':'books'} · ${value} of EPUB files`}
