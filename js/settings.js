'use strict';
function toLibrary(){const trial=folioVirtualTrial;if(trial)folioTrialSave(trial);folioHideSelectionBar?.();folioCancelScheduledPagination();folioCancelChapterMount();folioCancelIncrementalPageJob();folioSetPageIndexPending($('readerFrame').contentDocument,false);folioCloseLibraryPicker();folioResetReadingHistory();folioCloseProgressNavigator();folioStopPointerNavigation(true);if(state.book)flushFolioAnchor();stopFolioHeldNavigation();cancelFolioWheelQueue();cancelFolioAnchorJob();folioCancelProgressiveWrap();folioCancelCodeFocusJob();closePageJump(false);state.loadToken++;folioRetireChapterRequest();folioCancelStaleZipJobs(state.zip);loading(false);cancelPendingChapterStage();cancelNeighborPreparation();folioBoundaryNavigation=null;resetFolioSearch();closeIllustration(false);closeTablePreview(false);hideNotePopup();$('noteBack').hidden=true;if(!$('folioWordCard').hidden)hideWordCard();if(state.book){saveProgress();flushFolioProgress();state.noteReturn=null;stopSpeech();state.renderToken++;folioCancelAssetSweep();const keepPrepared=folioStageHotReader();if(state.zip&&!keepPrepared){for(const url of state.urls.values())URL.revokeObjectURL(url)}state.urls.clear();folioAssetByteSizes.clear();folioAssetPins.clear();state.chapterCache.clear();state.noteDocCache.clear();folioClearNoteSources?.();folioDiscardSuspendedReader?.();state.preparePromises.clear();state.styleCache.clear();state.book=null;renderBookmarks();state.meta=null;state.zip=null;state.chapter=-1;state.readingAnchor=null;state.spine=[];state.manifest=new Map();state.svgResourcePaths.clear();state.toc=[];folioReleaseToc();folioFrameAssetRefs.delete($('readerFrame'));folioChapterMediaObservers.get($('readerFrame').contentDocument)?.abort();$('readerFrame').srcdoc='';state.paging={page:0,pages:1,columns:2,step:0,gap:0,restore:0};}closeDrawer();$('readerView').hidden=true;$('emptyView').hidden=false;$('app').classList.remove('reader-active','folio-focus-mode');$('topFocus')?.setAttribute('aria-pressed','false');$('topTitle').textContent='Folio';$('topTitle').removeAttribute('title');$('topSubtitle').textContent='Your library';$('topSubtitle').removeAttribute('title');$('ttsDock').hidden=true;setButtonState();renderLibrary();if(trial)folioTrialClose(trial);folioClearNativePlanExchanges();}
function folioEffectiveTheme(theme=state.settings.theme){
 return theme==='system'?(window.matchMedia?.('(prefers-color-scheme: dark)').matches?'dark':'light'):theme;
}
function setTheme(theme){
 folioCloseLibraryPicker();
 const effective=folioEffectiveTheme(theme);
 $('app').classList.remove('theme-sepia','theme-dark');document.body.classList.remove('theme-sepia','theme-dark');
 if(effective!=='light'){$('app').classList.add('theme-'+effective);document.body.classList.add('theme-'+effective);}
 document.documentElement.style.colorScheme=effective==='dark'?'dark':'light';
 document.querySelectorAll('[data-theme]').forEach(el=>{const selected=el.dataset.theme===theme;el.classList.toggle('selected',selected);el.setAttribute('aria-pressed',String(selected))});
 const col=getComputedStyle($('app')).getPropertyValue('--bg').trim() || '#f6f5f1';
 document.querySelector('meta[name="theme-color"]')?.setAttribute('content',col);
 // Note previews live outside the app to avoid being clipped by the reader.
 // Inherit the same live theme tokens rather than the root's Paper defaults.
 const palette=getComputedStyle($('app'));
 for(const id of ['folioWordCard','folioNotePopup','folioSelectionBar','folioShortcuts','toast','folioUpdateNotice']){
  const element=$(id);if(!element)continue;
  for(const key of ['--surface','--paper','--ink','--muted','--line','--line-subtle','--accent','--accent-light','--folio-stroke-strong','--folio-surface-hover','--folio-scroll-thumb','--folio-scroll-track','--folio-on-accent','--folio-modal-shadow','--folio-floating-shadow'])
   element.style.setProperty(key,palette.getPropertyValue(key));
  element.style.colorScheme=effective==='dark'?'dark':'light';
 }
}
let folioLookupFontGeneration=0;
function syncLookupFonts(){
 const en=EN_FONT_STACKS[state.settings.enFont]||EN_FONT_STACKS.Georgia;
 const zh=ZH_FONT_STACKS[state.settings.zhFont]||ZH_FONT_STACKS['Noto Serif SC'];
 const enStack=cssFontStack(en),zhStack=cssFontStack(zh);
 $('app').style.setProperty('--folio-lookup-en-font',enStack);
 $('app').style.setProperty('--folio-lookup-zh-font',zhStack);
 document.documentElement.style.setProperty('--folio-lookup-en-font',enStack);
 document.documentElement.style.setProperty('--folio-lookup-zh-font',zhStack);
 let faces=document.getElementById('folioLookupFontFaces');
 if(!faces){faces=document.createElement('style');faces.id='folioLookupFontFaces';document.head.append(faces)}
 const embeddedFace=BUNDLED_EN_FONT_RULES[state.settings.enFont]||'';
 const faceKey=state.settings.enFont+'|'+state.settings.zhFont;
 if(faces.dataset.font!==faceKey){faces.textContent=embeddedFace+'\n'+folioChineseLocalFace(state.settings.zhFont);faces.dataset.font=faceKey}
 const chosen=state.settings.zhFont,spec=FOLIO_CHINESE_WEB_FONTS[chosen];
 const generation=++folioLookupFontGeneration;
 const old=document.getElementById('folioLookupRemoteFont');
 const alreadyReady=old?.dataset.folioFont===chosen&&old.dataset.folioReady==='1';
 $('app').classList.toggle('folio-online-source-han',Boolean(alreadyReady&&spec?.regularFace));
 if(old&&old.dataset.folioFont!==chosen)old.remove();
 void folioHasInstalledChineseFont(chosen).then(async local=>{
  if(generation!==folioLookupFontGeneration||chosen!==state.settings.zhFont)return;
  if(!spec){document.getElementById('folioLookupRemoteFont')?.remove();return}
  // Opening settings or the shelf must not request CJK files.
  if($('folioWordCard').hidden||!$('wordDetail').querySelector('.word-zh-block'))return;
  if(local){document.getElementById('folioLookupRemoteFont')?.remove();$('app').classList.remove('folio-online-source-han');return}
  let remote=document.getElementById('folioLookupRemoteFont');
  if(!remote){
   if(!spec.href)return;
   if(Date.now()<(FOLIO_REMOTE_RETRY_UNTIL.get(spec.href)||0))return;
   remote=document.createElement('link');remote.rel='stylesheet';remote.href=spec.href;
   remote.id='folioLookupRemoteFont';remote.dataset.folioFont=chosen;
   document.head.append(remote);
  }
  if(remote.dataset.folioReady==='1')return;
  try{
   // CSS registered in the parent document; the matching face is verified via
   // FontFaceSet, rather than by the generic fallback's apparent appearance.
   if(remote.tagName==='LINK'&&!remote.sheet)await Promise.race([
    new Promise((resolve,reject)=>{remote.addEventListener('load',resolve,{once:true});remote.addEventListener('error',()=>reject(Error('Font CSS unavailable')),{once:true})}),
    new Promise((_,reject)=>setTimeout(()=>reject(Error('Font CSS timed out')),5500))
   ]);
   const loaded=await Promise.race([
    document.fonts.load('normal 14px '+JSON.stringify(spec.webFamily),'中文字体'),
    new Promise((_,reject)=>setTimeout(()=>reject(Error('Font data timed out')),5500))
   ]);
   if(generation!==folioLookupFontGeneration||chosen!==state.settings.zhFont)return;
   const valid=loaded.some(f=>f.status==='loaded'&&f.family.replace(/^['"]|['"]$/g,'')===spec.webFamily);
   if(!valid)throw Error('Chinese webfont unavailable');
   remote.dataset.folioReady='1';
   if(spec.regularFace)$('app').classList.add('folio-online-source-han');
  }catch{
   if(generation!==folioLookupFontGeneration)return;
   FOLIO_REMOTE_RETRY_UNTIL.set(spec.href,Date.now()+90000);
   $('app').classList.remove('folio-online-source-han');
   document.getElementById('folioLookupRemoteFont')?.remove();
  }
 });
}
function folioNormalizeChineseFont(value){
 // Preserve legacy Source Han font choices as the matching unified Serif/Sans choice.
 if(value==='Noto Serif CJK SC'||value==='Source Han Serif SC'||value==='Source Han Serif CN')return 'Noto Serif SC';
 if(value==='Noto Sans CJK SC'||value==='Source Han Sans SC'||value==='Source Han Sans CN')return 'Noto Sans SC';
 // A missing/stale value must not override DEFAULTS with undefined and leave the picker blank.
 return Array.from(document.getElementById('zhFont')?.options||[]).some(o=>o.value===value) ? value : 'Noto Serif SC';
}
function bindSetting(id,key,convert=val=>val,render=false){const el=$(id);el.addEventListener('input',()=>{const value=convert(el.type==='checkbox'?el.checked:el.value);if(Object.is(state.settings[key],value))return;state.settings[key]=value;safeSave(STORAGE.settings,state.settings);syncSettingsLabels();if(key==='theme')setTheme(state.settings.theme);if(key==='enFont'||key==='zhFont')syncLookupFonts();if(key==='zhFont')folioUpdateChineseFontStatus();if(render)updateReaderTheme()})}
// Keep the committed typography in state until a native range adjustment
// finishes. Other pagination, font and media callbacks must not observe an
// uncommitted value while the iframe still has the previous geometry.
const FOLIO_APPEARANCE_RANGES=['fontSize','lineHeight','paragraphSpace','pageWidth'];
function folioSyncAppearanceRangeLabel(id){
 const el=$(id),value=Number(el.value);
 if(!Number.isFinite(value))return;
 $(id+'Val').textContent=id==='lineHeight'?value.toFixed(2).replace(/0$/,''):
  id==='paragraphSpace'?value.toFixed(1)+' em':value+' px';
}
function folioBindAppearanceRange(id){
 const el=$(id);let editing=false;
 const commit=()=>{
  editing=false;
  const value=Number(el.value);
  if(!Number.isFinite(value)||value<Number(el.min)||value>Number(el.max)){
   el.value=state.settings[id];folioSyncAppearanceRangeLabel(id);return;
  }
  folioSyncAppearanceRangeLabel(id);
  if(Object.is(state.settings[id],value))return;
  state.settings[id]=value;safeSave(STORAGE.settings,state.settings);
  updateReaderTheme();
 };
 // Input is a lightweight preview of the value. Native change fires on
 // pointer release and keyboard adjustment. Blur/cancel are fallbacks for
 // interrupted gestures; commit is idempotent if change already fired.
 el.addEventListener('input',()=>{editing=true;folioSyncAppearanceRangeLabel(id)});
 el.addEventListener('change',commit);
 const finishInterrupted=()=>{if(editing)commit()};
 el.addEventListener('blur',finishInterrupted);
 el.addEventListener('pointercancel',finishInterrupted);
}
// Speech rate is committed once per gesture. A live utterance keeps its
// original rate: the new preference applies to the next utterance.
let folioRateEditing=false;
function folioSyncRateLabel(value=state.settings.rate){
 $('rateValue').textContent=Number(value).toFixed(2).replace(/0+$/,'').replace(/\.$/,'')+'×';
}
function folioBindSpeechRate(){
 const el=$('quickRate');
 const commit=()=>{
  folioRateEditing=false;
  const value=Number(el.value);
  if(!Number.isFinite(value)||value<Number(el.min)||value>Number(el.max)){
   el.value=state.settings.rate;folioSyncRateLabel();return;
  }
  folioSyncRateLabel(value);
  if(Object.is(value,state.settings.rate))return;
  state.settings.rate=value;safeSave(STORAGE.settings,state.settings);
 };
 el.addEventListener('input',()=>{folioRateEditing=true;folioSyncRateLabel(Number(el.value))});
 el.addEventListener('change',commit);
 const finish=()=>{if(folioRateEditing)commit()};
 el.addEventListener('blur',finish);el.addEventListener('pointercancel',finish);
}
function initSettings(){
 // Recover from valid JSON of the wrong shape, obsolete enum values, and
 // corrupted numeric preferences using the same validation as backup restore.
 const saved={...(folioObject(safeParse(STORAGE.settings,{}))||{})};
 if(saved.layoutVersion!==2&&Number.isFinite(saved.pageWidth))saved.pageWidth=clamp(Math.round(saved.pageWidth*1.65/20)*20,700,2200);
 const validated=validatedReadingBackup({format:FOLIO_READING_BACKUP,version:1,settings:saved,
  progress:safeParse(STORAGE.progress,{}),bookmarks:safeParse(STORAGE.bookmarks,{})});
 state.settings={...DEFAULTS,...validated.settings,layoutVersion:2};
 state.progress=validated.progress;state.bookmarks=validated.bookmarks;
 safeSave(STORAGE.settings,state.settings);setTheme(state.settings.theme);syncLookupFonts();
 for(const id of ['enFont','zhFont','forceBookFonts','qualityWrap','fontSize','lineHeight','paragraphSpace','pageWidth','zhVoice','enVoice','quickRate','quickVoice','autoAdvance','autoScroll','speechFocus','dictBrowserAudio']){if(id==='quickRate')$('quickRate').value=state.settings.rate;else if(id==='quickVoice')$('quickVoice').value=state.settings.quickVoice;else {const field=state.settings[id];$(id).type==='checkbox'?$(id).checked=!!field:$(id).value=field}}
 for(const btn of document.querySelectorAll('[data-theme]'))btn.addEventListener('click',()=>{if(state.settings.theme===btn.dataset.theme)return;state.settings.theme=btn.dataset.theme;safeSave(STORAGE.settings,state.settings);setTheme(state.settings.theme);updateReaderTone()});
 $('forceBookFonts').addEventListener('change',()=>{state.settings.forceBookFonts=$('forceBookFonts').checked;safeSave(STORAGE.settings,state.settings);if(state.book){flushFolioAnchor();const location=folioSerializeReadingLocation(state.readingAnchor);renderChapter(state.chapter,pageFraction(),{location});}});
 $('qualityWrap').addEventListener('change',()=>{
  if(folioChapterMountJob?.emphasisPrefix||folioChapterMountJob?.sectionPrefix||folioChapterMountJob?.standardQuality)folioCompleteChapterMount(true);
  if(state.tts.mode!=='stopped')stopSpeech(); // Existing TTS ranges belong to the previous text nodes.
  // A pending long-chapter fast layout must never survive switching the
  // engine OFF: restore both native justification and normal wrapping first.
  if(!$('qualityWrap').checked){
   // Capture before removing temporary justification or restoring KP nodes.
   if(state.book)folioCapturePaginationAnchor($('readerFrame').contentDocument);
   folioClearNativePlanExchanges();
   folioCancelProgressiveWrap();
   folioFinishLongProseLayout($('readerFrame').contentDocument);
  }
  state.settings.qualityWrap=$('qualityWrap').checked;
  safeSave(STORAGE.settings,state.settings);
  // Switching typesetters must preserve the current reading location.
  if(state.book)updateReaderTheme(true);
 });
 // The trial is a session preference, not a permanent compositor policy for
 // an already open chapter. Opting out also cancels a fully mounted job.
 $('folioVirtualOptIn').addEventListener('change',()=>{
  if($('folioVirtualOptIn').checked||!state.book)return;
  const doc=$('readerFrame').contentDocument;
  if(!folioAtomicContainerQuality.has(doc))return;
  if(state.tts.mode!=='stopped')stopSpeech();
  folioAtomicContainerQuality.delete(doc);
  if(folioChapterMountJob?.doc===doc){folioCompleteChapterMount(true);return;}
  folioCapturePaginationAnchor(doc);
  folioCancelProgressiveWrap();window.FolioKnuthPlass?.invalidate?.(doc);
  invalidateFolioPageLayout(doc);folioCancelScheduledPagination();
  paginateChapter(pageFraction(),state.renderToken);
 });
 bindSetting('zhFont','zhFont',val=>val,true);$('enFont').addEventListener('input',async()=>{const val=$('enFont').value;state.settings.enFont=val;safeSave(STORAGE.settings,state.settings);await folioEnsureBundledFont(val);syncLookupFonts();if(state.book)updateReaderTheme()});void folioEnsureBundledFont(state.settings.enFont);
 for(const id of FOLIO_APPEARANCE_RANGES)folioBindAppearanceRange(id);
 for(const id of ['zhVoice','enVoice','quickVoice','speechFocus'])bindSetting(id,id);$('quickVoice').addEventListener('change',()=>{$('quickVoice').title=$('quickVoice').selectedOptions[0]?.textContent||'Reading voice'});$('speechFocus').addEventListener('change',()=>{folioClearSpeechPaint();});
 for(const id of ['autoAdvance','autoScroll','dictBrowserAudio'])bindSetting(id,id);
 folioBindSpeechRate();
 syncSettingsLabels();}
function syncSettingsLabels(){for(const id of FOLIO_APPEARANCE_RANGES)folioSyncAppearanceRangeLabel(id);folioSyncRateLabel(folioRateEditing?Number($('quickRate').value):state.settings.rate)}
