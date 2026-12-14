'use strict';
function bindEvents(){
 const systemScheme=window.matchMedia?.('(prefers-color-scheme: dark)');
 const onSystemSchemeChange=()=>{if(state.settings.theme==='system'){setTheme('system');updateReaderTone()}};
 if(systemScheme?.addEventListener)systemScheme.addEventListener('change',onSystemSchemeChange);
 else systemScheme?.addListener?.(onSystemSchemeChange);
 // Delegation avoids binding fresh handlers on every filtered page.
 $('shelfList').addEventListener('click',event=>{const el=event.target.closest('[data-open]');if(el&&$('shelfList').contains(el))openBook(el.dataset.open)});
 $('bookCards').addEventListener('click',event=>{
  const el=event.target.closest('button');if(!el||!$('bookCards').contains(el))return;
  const d=el.dataset;
  if(d.open!==undefined)openBook(d.open);
  else if(d.bookRemove!==undefined)removeBookById(d.bookRemove);
  else if(d.bookExport!==undefined)exportFolioBook(d.bookExport);
  else if(d.bookFavorite!==undefined)folioToggleFavorite(d.bookFavorite);
  else if(d.bookShelves!==undefined)folioOpenCollectionDialog(d.bookShelves);
 });
 folioBindCommittedFilter($('libraryFilter'),filterLibraryBooks);
 $('libraryCollection').addEventListener('change',filterLibraryBooks);
 $('libraryManageCollections').addEventListener('click',()=>folioOpenCollectionDialog());
 $('folioCollectionClose').addEventListener('click',folioCloseCollectionDialog);
 $('folioCollectionDialog').addEventListener('click',event=>{if(event.target===$('folioCollectionDialog'))folioCloseCollectionDialog()});
 $('folioCollectionDialog').addEventListener('close',()=>{if(folioCanRestoreFocus(folioCollectionReturnFocus))folioCollectionReturnFocus.focus({preventScroll:true});else folioRestoreLibraryFocus(folioCollectionFocusSnapshot);folioCollectionReturnFocus=null;folioCollectionFocusSnapshot=null;folioCollectionBook=null});
 $('folioCollectionForm').addEventListener('submit',event=>{event.preventDefault();if(folioNewCollection($('folioCollectionName').value,folioCollectionBook))$('folioCollectionName').value=''});
 $('folioLibraryPrev').addEventListener('click',()=>{folioLibraryPage=Math.max(0,folioLibraryPage-1);folioRenderLibraryPage();if($('folioLibraryPrev').disabled)(folioCanRestoreFocus($('folioLibraryNext'))?$('folioLibraryNext'):$('libraryFilter')).focus({preventScroll:true});$('libraryFilterWrap').scrollIntoView({block:'nearest'})});
 $('folioLibraryNext').addEventListener('click',()=>{folioLibraryPage++;folioRenderLibraryPage();if($('folioLibraryNext').disabled)(folioCanRestoreFocus($('folioLibraryPrev'))?$('folioLibraryPrev'):$('libraryFilter')).focus({preventScroll:true});$('libraryFilterWrap').scrollIntoView({block:'nearest'})});
 for(const id of ['libraryResetFilters','libraryClearActive'])$(id).addEventListener('click',()=>{$('libraryFilter').value='';$('libraryStatus').value='all';$('libraryCollection').value='all';state.settings.libraryStatus='all';safeSave(STORAGE.settings,state.settings);filterLibraryBooks();$('libraryFilter').focus({preventScroll:true})});
 $('folioHistoryBack').addEventListener('click',()=>folioTravelReadingHistory(-1).catch(e=>notify(e.message)));
 $('folioHistoryForward').addEventListener('click',()=>folioTravelReadingHistory(1).catch(e=>notify(e.message)));
 folioBindCommittedFilter($('folioTocFilter'),()=>renderTOC());
 $('folioTocClear').addEventListener('click',()=>{$('folioTocFilter').value='';renderTOC(true);$('folioTocFilter').focus({preventScroll:true})});
 for(const [id,delta] of [['folioTocPrevious',-1],['folioTocNext',1]])$(id).addEventListener('click',()=>{
  folioTocPage+=delta;renderTOC();
  if($(id).disabled)$(delta<0?'folioTocNext':'folioTocPrevious').focus({preventScroll:true});
 });
 $('folioTocFilter').addEventListener('keydown',event=>{
 if(folioFilterComposing(event))return;
  if(event.key==='ArrowDown'){
   const first=$('tocList').querySelector('.toc-item');if(first){event.preventDefault();folioFocusScrollItem(first.closest('.drawer-body'),first)}
  }else if(event.key==='Escape'&&event.target.value){event.preventDefault();event.stopPropagation();event.target.value='';renderTOC(true)}
 });
 $('progressText').addEventListener('click',folioOpenProgressNavigator);
 $('folioProgressClose').addEventListener('click',()=>folioCloseProgressNavigator(true));
 $('folioProgressRange').addEventListener('input',folioProgressPreview);
 $('folioProgressRange').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();event.stopPropagation();if(!$('folioProgressGo').disabled)folioGoToOverallPercent().catch(e=>notify(e.message));}});
 $('folioProgressGo').addEventListener('click',()=>folioGoToOverallPercent().catch(e=>notify(e.message)));
 document.addEventListener('pointerdown',event=>{if(!$('folioProgressNavigator').hidden&&!$('folioProgressNavigator').contains(event.target)&&!$('progressText').contains(event.target))folioCloseProgressNavigator()});
 $('librarySort').addEventListener('change',()=>{state.settings.librarySort=$('librarySort').value;safeSave(STORAGE.settings,state.settings);renderLibrary()});
 $('libraryStatus').addEventListener('change',()=>{state.settings.libraryStatus=$('libraryStatus').value;safeSave(STORAGE.settings,state.settings);filterLibraryBooks()});
 $('libraryView').addEventListener('change',()=>{state.settings.libraryView=$('libraryView').value==='list'?'list':'grid';safeSave(STORAGE.settings,state.settings);folioRenderLibraryPage()});
 $('openFolioShortcuts').addEventListener('click',showFolioShortcuts);
 $('folioShortcutsClose').addEventListener('click',hideFolioShortcuts);
 $('folioShortcuts').addEventListener('pointerdown',event=>{if(event.target===$('folioShortcuts'))hideFolioShortcuts()});
 document.addEventListener('keydown',folioGlobalShortcuts,{capture:true});const upload=()=>{$('fileInput').value='';$('fileInput').click()};for(const id of ['railOpen','railAdd','topImport','browse','libraryImportBtn'])$(id)?.addEventListener('click',upload);$('fileInput').addEventListener('change',e=>importFiles(e.target.files));$('demoBtn').addEventListener('click',()=>createDemo().catch(e=>notify(e.message)));
 $('topHome').addEventListener('click',()=>{toLibrary();setRail(false)});$('toggleRail').addEventListener('click',()=>setRail(!state.railOpen));$('closeRail').addEventListener('click',()=>setRail(false));$('homeBrand').addEventListener('click',()=>{toLibrary();setRail(false)});$('navLibrary').addEventListener('click',()=>{toLibrary();setRail(false)});
 const settingsBody=$('settingsDrawer').querySelector('.drawer-body'),settingsOverview=settingsBody.querySelector('.settings-overview');
 const quickLinks=[...document.querySelectorAll('[data-settings-target]')];
 const syncSettingsTab=()=>{
  const bodyTop=settingsBody.getBoundingClientRect().top+220;
  let active='settingsReading';
  for(const id of ['settingsReading','settingsSpeech','settingsStorage']){
   const sec=$(id);
   if(sec&&sec.getBoundingClientRect().top<=bodyTop)active=id;
  }
  quickLinks.forEach(b=>b.classList.toggle('is-active',b.dataset.settingsTarget===active));
 };
 settingsBody.addEventListener('scroll',syncSettingsTab,{passive:true});
 quickLinks.forEach(btn=>btn.addEventListener('click',()=>{
  quickLinks.forEach(b=>b.classList.toggle('is-active',b===btn));
  folioJumpToSettingsSection($(btn.dataset.settingsTarget),settingsBody,settingsOverview,window.matchMedia('(prefers-reduced-motion: reduce)').matches);
 }));
 // Typography steppers & reset
 document.querySelectorAll('[data-step-for]').forEach(btn=>btn.addEventListener('click',()=>{
  const id=btn.dataset.stepFor,dir=Number(btn.dataset.stepDir),input=$(id);
  if(!input)return;
  const step=Number(input.step)||1,min=Number(input.min),max=Number(input.max);
  const next=Math.round((Number(input.value)+dir*step)*1000)/1000;
  const clamped=Math.max(min,Math.min(max,next));
  if(clamped===Number(input.value))return;
  input.value=String(clamped);
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.dispatchEvent(new Event('change',{bubbles:true}));
 }));
 $('resetTypography')?.addEventListener('click',()=>{
  for(const id of FOLIO_APPEARANCE_RANGES){
   state.settings[id]=DEFAULTS[id];
   $(id).value=DEFAULTS[id];
   folioSyncAppearanceRangeLabel(id);
  }
  safeSave(STORAGE.settings,state.settings);
  if(state.book)updateReaderTheme();
  notify('Typography reset to defaults');
 });
 // Continue reading spotlight
 $('folioContinueBtn')?.addEventListener('click',e=>{
  const id=e.currentTarget.dataset.openId;if(id)void openBook(id);
 });
 // Segmented Grid / List view toggle
 const setLibView=mode=>{
  if(state.settings.libraryView===mode)return;
  $('libraryView').value=mode;
  $('libraryView').dispatchEvent(new Event('change',{bubbles:true}));
  $('libraryViewGrid')?.setAttribute('aria-pressed',String(mode==='grid'));
  $('libraryViewList')?.setAttribute('aria-pressed',String(mode==='list'));
 };
 $('libraryViewGrid')?.addEventListener('click',()=>setLibView('grid'));
 $('libraryViewList')?.addEventListener('click',()=>setLibView('list'));
 // Clickable TTS speed preset cycler
 const TTS_RATE_PRESETS=[0.8,1.0,1.25,1.5,1.75,2.0];
 $('rateValue')?.addEventListener('click',()=>{
  const cur=Number(state.settings.rate)||1;
  const next=TTS_RATE_PRESETS.find(r=>r>cur+0.02)||TTS_RATE_PRESETS[0];
  $('quickRate').value=String(next);
  state.settings.rate=next;safeSave(STORAGE.settings,state.settings);
  folioSyncRateLabel(next);
  notify(`Narration speed: ${next}×`);
 });
 // Focus / Zen reading mode
 const folioSetFocusMode=on=>{
  if(!state.book)on=false;
  const changed=$('app').classList.contains('folio-focus-mode')!==!!on;
  $('app').classList.toggle('folio-focus-mode',on);
  $('topFocus')?.setAttribute('aria-pressed',String(on));
  $('topFocus')?.classList.toggle('on',on);
  if(changed)folioDiscardSuspendedReader?.();
 };
 $('topFocus')?.addEventListener('click',()=>folioSetFocusMode(!$('app').classList.contains('folio-focus-mode')));
 $('folioFocusExit')?.addEventListener('click',()=>folioSetFocusMode(false));
 for(const id of ['topToc','navContents'])$(id).addEventListener('click',()=>{switchTocTab('toc');showDrawer('toc')});$('navBookmarks').addEventListener('click',()=>{switchTocTab('bookmarks');showDrawer('toc')});$('topBookmark').addEventListener('click',toggleBookmark);for(const id of ['topSettings','navSettings'])$(id).addEventListener('click',()=>showDrawer('settings'));
 for(const id of ['closeToc','closeSettings','scrim'])$(id).addEventListener('click',closeDrawer);$('tabChapters').addEventListener('click',()=>switchTocTab('toc'));$('tabBookmarks').addEventListener('click',()=>switchTocTab('bookmarks'));
 $('pageIndicator').addEventListener('click',openPageJump);
 $('pageJumpInput').addEventListener('keydown',event=>{
  if(event.key==='Enter'){event.preventDefault();event.stopPropagation();closePageJump(true);$('pageIndicator').focus({preventScroll:true})}
  else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closePageJump(false);$('pageIndicator').focus({preventScroll:true})}
  else event.stopPropagation();
 });
 $('pageJumpInput').addEventListener('blur',()=>closePageJump(false));
 $('prevPage').addEventListener('click',()=>changePage(-1));$('nextPage').addEventListener('click',()=>changePage(1));$('edgePrev').addEventListener('click',()=>changePage(-1));$('edgeNext').addEventListener('click',()=>changePage(1));$('readingShell').addEventListener('wheel',handleReaderWheel,{passive:false});$('topTTS').addEventListener('click',()=>{if($('ttsDock').hidden)startSpeech();else closeDock()});$('openDock').addEventListener('click',()=>{closeDrawer();showDock()});$('ttsPlay').addEventListener('click',toggleSpeech);$('ttsPrev').addEventListener('click',()=>folioSkipSpeechPassage(-1));$('ttsNext').addEventListener('click',()=>folioSkipSpeechPassage(1));$('ttsFollow').addEventListener('click',folioResumeNarrationFollow);$('ttsStop').addEventListener('click',folioStopNarrationIntent);$('ttsClose').addEventListener('click',closeDock);
 $('ttsPrefsToggle')?.addEventListener('click',()=>folioSetTTSPrefsOpen(!$('ttsDock').classList.contains('tts-prefs-open')));
 document.addEventListener('pointerdown',event=>{if($('ttsDock').classList.contains('tts-prefs-open')&&!$('ttsPrefsPanel')?.contains(event.target)&&!$('ttsPrefsToggle')?.contains(event.target))folioSetTTSPrefsOpen(false)});
 $('removeBook').addEventListener('click',removeCurrentBook);$('clearAll').addEventListener('click',clearAllData);$('clearReading').addEventListener('click',clearReadingData);
 $('exportReadingData').addEventListener('click',exportFolioReadingData);
 $('restoreReadingData').addEventListener('click',()=>{$('folioRestoreInput').value='';$('folioRestoreInput').click()});
 $('folioRestoreInput').addEventListener('change',event=>importFolioReadingData(event.target.files?.[0]).catch(e=>notify(e.message||'Could not import backup')));
 $('exportFullLibrary').addEventListener('click',()=>exportFolioFullLibrary().catch(e=>{console.error(e);notify(e.message||'Could not create library backup')}));
 $('restoreFullLibrary').addEventListener('click',()=>{$('folioLibraryRestoreInput').value='';$('folioLibraryRestoreInput').click()});
 $('folioLibraryRestoreInput').addEventListener('change',event=>importFolioFullLibrary(event.target.files?.[0]).catch(e=>{console.error(e);notify(e.message||'Could not restore library backup')}));
 $('persistLibrary').addEventListener('click',requestFolioPersistence);
 let dragCounter=0;const dropOverlay=$('folioDropOverlay');
 const showDrop=on=>{$('dropzone')?.classList.toggle('dragging',on);if(dropOverlay){dropOverlay.hidden=!on;requestAnimationFrame(()=>dropOverlay.classList.toggle('visible',on))}};
 window.addEventListener('dragenter',event=>{if(!event.dataTransfer?.types?.includes('Files'))return;event.preventDefault();dragCounter++;if(dragCounter===1)showDrop(true)});
 window.addEventListener('dragover',event=>{if(event.dataTransfer?.types?.includes('Files'))event.preventDefault()});
 window.addEventListener('dragleave',event=>{if(!event.dataTransfer?.types?.includes('Files'))return;event.preventDefault();dragCounter=Math.max(0,dragCounter-1);if(!dragCounter)showDrop(false)});
 window.addEventListener('drop',event=>{if(!event.dataTransfer?.files?.length)return;event.preventDefault();event.stopPropagation();dragCounter=0;showDrop(false);importFiles(event.dataTransfer.files)});
 document.addEventListener('keydown',event=>{
 if(event.defaultPrevented||folioFilterComposing(event)||$('folioCollectionDialog').open)return;
 if(event.key==='Escape'){
  if(!$('folioSelectionBar')?.hidden){event.preventDefault();folioHideSelectionBar();return}
  if($('ttsDock').classList.contains('tts-prefs-open')){event.preventDefault();folioSetTTSPrefsOpen(false);$('ttsPrefsToggle')?.focus({preventScroll:true});return}
  if(!$('folioProgressNavigator').hidden){event.preventDefault();folioCloseProgressNavigator(true);return}
  stopFolioHeldNavigation();cancelFolioWheelQueue();
  if(state.drawer){event.preventDefault();closeDrawer();return}
  if(!$('folioWordCard').hidden){event.preventDefault();hideWordCard();return}
  if(!$('folioNotePopup').hidden){event.preventDefault();folioDismissNotePreview($('folioNotePopup').contains(document.activeElement));return}
  if(state.railOpen){event.preventDefault();setRail(false);return}
  if($('app').classList.contains('folio-focus-mode')){event.preventDefault();$('app').classList.remove('folio-focus-mode');$('topFocus')?.setAttribute('aria-pressed','false');$('topFocus')?.classList.remove('on');return}
  return;
 }
 if(state.drawer){folioTrapDrawerFocus(event);return}
 if(!state.book||event.defaultPrevented||event.ctrlKey||event.altKey||event.metaKey)return;
 const el=event.target;
 if(el?.closest?.('input,select,textarea,button,[contenteditable="true"],[role="dialog"]'))return;
 if(handleFolioNavigationKeydown(event))return;
 if(event.key==='Home'){event.preventDefault();folioJumpToChapterEdge(false)}
 else if(event.key==='End'){event.preventDefault();folioJumpToChapterEdge(true)}
 else if(event.key.toLowerCase()==='b')toggleBookmark();
 else if(event.key.toLowerCase()==='g'){event.preventDefault();folioOpenProgressNavigator()}
 else if(event.key.toLowerCase()==='f'){event.preventDefault();$('topFocus')?.click()}
 else if(event.key.toLowerCase()==='t'){event.preventDefault();$('topTTS')?.click()}
 else if(event.key.toLowerCase()==='c'){event.preventDefault();switchTocTab('toc');showDrawer('toc')}
 else if(event.key.toLowerCase()==='s'){event.preventDefault();showDrawer('settings')}
 else if(event.key==='/'){event.preventDefault();showDrawer('search')}
 else if(event.key==='='||event.key==='+'){event.preventDefault();const n=Math.min(32,Number(state.settings.fontSize)+1);if(n!==state.settings.fontSize){state.settings.fontSize=n;$('fontSize').value=n;folioSyncAppearanceRangeLabel('fontSize');safeSave(STORAGE.settings,state.settings);updateReaderTheme();notify(`Text size: ${n} px`)}}
 else if(event.key==='-'||event.key==='_'){event.preventDefault();const n=Math.max(14,Number(state.settings.fontSize)-1);if(n!==state.settings.fontSize){state.settings.fontSize=n;$('fontSize').value=n;folioSyncAppearanceRangeLabel('fontSize');safeSave(STORAGE.settings,state.settings);updateReaderTheme();notify(`Text size: ${n} px`)}}
});
 document.addEventListener('keyup',handleFolioNavigationKeyup);
 // Focusing a form or popup immediately ends any ongoing repeat; never move
 // underlying pages while a user is editing text or selecting an option.
 document.addEventListener('focusin',event=>{
  if(event.target?.closest?.('input,textarea,select,[contenteditable="true"],[role="dialog"]')){
   stopFolioHeldNavigation();cancelFolioWheelQueue();
  }
 });
 window.addEventListener('blur',()=>{stopFolioHeldNavigation();cancelFolioWheelQueue()});
 const readingShell=$('readingShell'),observer=new ResizeObserver(folioReadingResizeHandler(readingShell));observer.observe(readingShell);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){stopFolioHeldNavigation();cancelFolioWheelQueue();folioPersistOnSuspend()}});window.addEventListener('pagehide',folioPersistOnSuspend);window.addEventListener('beforeunload',()=>{folioPersistOnSuspend();if(state.synth)state.synth.cancel()});
 if(state.synth){state.synth.addEventListener?.('voiceschanged',voicesAvailable);voicesAvailable();setTimeout(voicesAvailable,500);setTimeout(voicesAvailable,1600)}else $('ttsSubstatus').textContent='Speech is not supported in this browser';
 }
async function start(){$('folioVirtualOptIn').checked=false;$('folioDiskIndexOptIn').checked=false;initSettings();folioInitializeLibraryPickers();bindEvents();setButtonState();try{state.db=await openDB()}catch(e){console.warn('Book storage unavailable',e);notify('Browser storage is limited: imported books may not persist')}await refreshLibrary();checkFolioPersistence().catch(()=>{});const last=Object.entries(state.progress).sort((a,b)=>(b[1].updatedAt||0)-(a[1].updatedAt||0))[0];if(last&&getBookRecord(last[0])){ // Keep a restful library landing instead of auto-loading the last book.
 $('topSubtitle').textContent='Your library';}
 const warm=()=>{void folioEnsureTypesetter()};if(window.requestIdleCallback)requestIdleCallback(warm,{timeout:1500});else setTimeout(warm,400);}


start().catch(e=>{console.error(e);notify('Could not initialize the reader')});
