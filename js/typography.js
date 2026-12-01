'use strict';
// Font stacks are deliberate: each menu selection has a family-specific fallback chain.
// Remote CJK web fonts are loaded only for one of the three open-source choices.
const EN_FONT_STACKS={
 'Georgia':['Georgia','Cambria','Times New Roman'],
 'Bookerly':['Bookerly','Literata','Palatino Linotype','Georgia'],
 'Palatino Linotype':['Palatino Linotype','Palatino','Book Antiqua','URW Palladio L','Georgia'],
 'Charter':['Charter','XCharter','Bitstream Charter','Georgia'],
 'Baskerville':['Baskerville','Baskerville Old Face','Libre Baskerville','Iowan Old Style','Georgia'],
 'Baskerville Old Face':['Baskerville Old Face','Baskerville','Iowan Old Style','Georgia'],
 'Sitka Text':['Sitka Text','Sitka','Cambria','Georgia'],
 'Sitka Display':['Sitka Display','Sitka Text','Sitka','Cambria','Georgia'],
 'Garamond':['Garamond','Adobe Garamond Pro','EB Garamond','Cormorant Garamond','Georgia'],
 'EB Garamond':['Folio Local EB Garamond','Folio Built-in EB Garamond','EB Garamond','Garamond','Adobe Garamond Pro','Georgia'],
 'Libertinus Serif':['Folio Local Libertinus Serif','Folio Built-in Libertinus','Libertinus Serif','Linux Libertine O','Georgia','Times New Roman'],
 'Cambria':['Cambria','Constantia','Georgia'],
 'Constantia':['Constantia','Cambria','Georgia'],
 'Times New Roman':['Times New Roman','Liberation Serif','Georgia'],
 'Arial':['Arial','Helvetica Neue','Liberation Sans','sans-serif'],
 'Segoe UI':['Segoe UI','Inter','Arial','sans-serif']
};
// OFL-1.1 licensed bundled font fallbacks (fonts and license notices in the ZIP).
// Large OFL-licensed embedded font resources are intentionally stored in
// non-executing HTML data islands.  The library home does not need either
// typeface: this removes ~1.45 MB of inert base64 literals from JS parsing.
// Keep both font families self-contained for offline PWA and standalone HTML.
const BUNDLED_EN_FONT_RULES=Object.create(null);
const FOLIO_BUNDLED_FONT_URLS={
 'Libertinus Serif':'./assets/font-libertinus.css',
 'EB Garamond':'./assets/font-ebgaramond.css'
};
const folioBundledFontPromises=new Map();
function folioEnsureBundledFont(fontName){
 const url=FOLIO_BUNDLED_FONT_URLS[fontName];
 if(!url||BUNDLED_EN_FONT_RULES[fontName])return Promise.resolve(BUNDLED_EN_FONT_RULES[fontName]||'');
 if(folioBundledFontPromises.has(fontName))return folioBundledFontPromises.get(fontName);
 const p=fetch(url).then(r=>{
  if(!r.ok)throw new Error('Font asset unavailable');
  return r.text();
 }).then(css=>{BUNDLED_EN_FONT_RULES[fontName]=css;return css}).catch(err=>{
  folioBundledFontPromises.delete(fontName);
  console.warn('Bundled font load skipped:',fontName,err);
  return '';
 });
 folioBundledFontPromises.set(fontName,p);
 return p;
}
// Chinese fonts: installed Source Han / Noto CJK first; official Noto SC Google Fonts fallback.
// Installed faces remain fallbacks when offline; WenKai retains local-first.
const FOLIO_CHINESE_WEB_FONTS={
 // Google Fonts uses the SC family names for Noto CJK Simplified Chinese.
 // Request exact Regular and Bold faces and let Google CSS deliver small,
 // unicode-range-gated WOFF2 subsets rather than a whole CJK font binary.
 'Noto Serif SC':{
  localFamily:'Folio Local Noto Serif SC',
  localNames:['Noto Serif CJK SC','NotoSerifCJKsc-Regular','Source Han Serif SC','SourceHanSerifSC-Regular','Source Han Serif CN','SourceHanSerifCN-Regular','Noto Serif SC'],
  localBoldNames:['Noto Serif CJK SC Bold','NotoSerifCJKsc-Bold','Source Han Serif SC Bold','SourceHanSerifSC-Bold','Source Han Serif CN Bold','SourceHanSerifCN-Bold'],
  webFamily:'Noto Serif SC',
  href:'https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;700&display=swap',
  regularFace:'Regular',
  fallback:['Noto Serif CJK SC','Source Han Serif SC','Songti SC','SimSun','serif']
 },
 'Noto Sans SC':{
  localFamily:'Folio Local Noto Sans SC',
  localNames:['Noto Sans CJK SC','NotoSansCJKsc-Regular','Source Han Sans SC','SourceHanSansSC-Regular','Source Han Sans CN','SourceHanSansCN-Regular','Noto Sans SC'],
  localBoldNames:['Noto Sans CJK SC Bold','NotoSansCJKsc-Bold','Source Han Sans SC Bold','SourceHanSansSC-Bold','Source Han Sans CN Bold','SourceHanSansCN-Bold'],
  webFamily:'Noto Sans SC',
  href:'https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;700&display=swap',
  regularFace:'Regular',
  fallback:['Noto Sans CJK SC','Source Han Sans SC','Microsoft YaHei','sans-serif']
 },
 'LXGW WenKai':{
  localFamily:'Folio Local WenKai',
  localNames:['LXGW WenKai','LXGW WenKai GB'],
  webFamily:'LXGW WenKai',
  href:'https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/lxgwwenkai-regular.css',
  fallback:['KaiTi','STKaiti','serif']
 }
};
/* Installed Source Han / Noto CJK first; official Google Fonts CSS2 otherwise. */
// Request the actual webfont bytes (not merely a CSS family name). In a
// sandboxed EPUB iframe, fetch from the PWA's parent document and install the
// verified face into the target document's FontFaceSet after local font detection.
// Only local installed faces and the official Google Fonts web stylesheet are used.
const FOLIO_REMOTE_RETRY_UNTIL=new Map();
async function folioInstallLocalSourceHanFace(doc,spec,weight='normal',current=()=>true){
 const names=weight==='bold'?(spec.localBoldNames||[]):spec.localNames;
 if(!names?.length||!doc?.defaultView?.FontFace)throw Error('No installed Chinese face');
 // Local FontFace is a real availability check. FontFaceSet.check() alone can
 // succeed with a fallback; loading explicit local() names cannot.
 const face=new doc.defaultView.FontFace(spec.webFamily,names.map(n=>'local('+JSON.stringify(n)+')').join(','),{style:'normal',weight});
 await face.load();if(!current())throw Error('Cancelled');doc.fonts.add(face);return face;
}
function folioHasChineseBoldText(doc){
 const elements=doc.body?.querySelectorAll('strong,b,h1,h2,h3,h4,h5,h6,dt,th')||[];
 for(let i=0;i<Math.min(elements.length,120);i++)if(/[㐀-鿿]/.test(elements[i].textContent||''))return true;
 return false;
}
function folioChineseLocalFace(font){
 const spec=FOLIO_CHINESE_WEB_FONTS[font];if(!spec)return '';
 const source=names=>names.map(name=>'local('+JSON.stringify(name)+')').join(',');
 const family=JSON.stringify(spec.localFamily);
 let css='@font-face{font-family:'+family+';src:'+source(spec.localNames)+';font-weight:normal;font-style:normal;font-display:swap}';
 // A distinct Bold face avoids browsers simulating weight on a static Regular.
 if(spec.localBoldNames?.length)css+='@font-face{font-family:'+family+';src:'+source(spec.localBoldNames)+';font-weight:bold;font-style:normal;font-display:swap}';
 return css;
}
// Probe local availability before loading any stylesheet. Unlike document.fonts.check(),
// FontFace.load() with local() rejects when the requested face is absent.
const FOLIO_LOCAL_CHINESE_PROBES=new Map();
function folioHasInstalledChineseFont(font){
 const spec=FOLIO_CHINESE_WEB_FONTS[font];
 if(!spec)return Promise.resolve(false);
 if(!FOLIO_LOCAL_CHINESE_PROBES.has(font)){
  const test=Promise.resolve().then(async()=>{
   if(typeof FontFace!=='function')return false;
   const src=spec.localNames.map(name=>'local('+JSON.stringify(name)+')').join(',');
   try{await new FontFace('Folio Installed Font Probe',src,{weight:'normal',style:'normal'}).load();return true}
   catch{return false}
  });
  FOLIO_LOCAL_CHINESE_PROBES.set(font,test);
 }
 return FOLIO_LOCAL_CHINESE_PROBES.get(font);
}
function folioOnlineChineseReaderRules(font){
 if(!FOLIO_CHINESE_WEB_FONTS[font]?.regularFace)return '';
 // Only after the chosen Chinese Regular web font successfully loads.
 // Named Regular and Bold faces come from static files or Google CSS2.
 // Do not impose an optical weight or override publisher emphasis.
 return `html.folio-online-source-han:not(.folio-english-chapter) body{
   font-weight:normal!important;
   font-variation-settings:normal!important;
 }
 html.folio-online-source-han:not(.folio-english-chapter) body :is(b,strong){
   font-weight:bold!important;
   font-variation-settings:normal!important;
 }
 html.folio-online-source-han:not(.folio-english-chapter) body :is(h1,h2,h3,h4,h5,h6){
   font-weight:bold!important;
   font-variation-settings:normal!important;
 }
 html.folio-online-source-han:not(.folio-english-chapter) body span.folio-latin{
   font-variation-settings:normal!important;
 }`;
}

const ZH_FONT_STACKS={
 ...Object.fromEntries(Object.entries(FOLIO_CHINESE_WEB_FONTS).map(([name,spec])=>[name,[spec.localFamily,spec.webFamily,...spec.fallback]])),
 'Microsoft YaHei':['Microsoft YaHei','Microsoft YaHei UI','DengXian','PingFang SC','Noto Sans CJK SC','sans-serif'],
 'Microsoft YaHei UI':['Microsoft YaHei UI','Microsoft YaHei','DengXian','sans-serif'],
 'DengXian':['DengXian','Microsoft YaHei','Noto Sans CJK SC','sans-serif'],
 'SimHei':['SimHei','Microsoft YaHei','Noto Sans CJK SC','sans-serif'],
 'SimSun':['SimSun','NSimSun','Songti SC','Noto Serif CJK SC','serif'],
 'NSimSun':['NSimSun','SimSun','Songti SC','serif'],
 'KaiTi':['KaiTi','STKaiti','Kaiti SC','LXGW WenKai','SimSun','serif'],
 'FangSong':['FangSong','STFangsong','FangSong_GB2312','SimSun','serif'],
 'Microsoft JhengHei':['Microsoft JhengHei','Microsoft YaHei','PingFang TC','sans-serif'],
 'PingFang SC':['PingFang SC','Microsoft YaHei','Noto Sans CJK SC','sans-serif'],
 'Songti SC':['Songti SC','STSong','SimSun','Noto Serif CJK SC','serif'],
 'STKaiti':['STKaiti','Kaiti SC','KaiTi','serif']
};
const FOLIO_REMOTE_ZH_CSS=Object.fromEntries(Object.entries(FOLIO_CHINESE_WEB_FONTS).map(([name,spec])=>[name,spec.href]));
function cssFontStack(list){return list.map(f=>['serif','sans-serif','monospace'].includes(f)?f:'"'+String(f).replace(/["\\;]/g,'')+'"').join(', ')}
function readerCSS(){const s=state.settings,tone=folioEffectiveTheme(),night=tone==='dark',warm=tone==='sepia';const bg=night?'#242b29':warm?'#f1e7d4':'#fbfaf7',ink=night?'#dbe4de':warm?'#4a3827':'#303832',secondary=night?'#a8b5aa':warm?'#766148':'#627168',link=night?'#a6cbb8':warm?'#906f47':'#547969',mark=night?'#425b4d':warm?'#e1d4ab':'#e3f0e5';
 const enStack=cssFontStack(EN_FONT_STACKS[s.enFont]||EN_FONT_STACKS.Georgia);
 const zhStack=cssFontStack(ZH_FONT_STACKS[s.zhFont]||ZH_FONT_STACKS['Noto Serif SC']);
 const enFontImports={
  'EB Garamond':'@import url("https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400..800;1,400..800&display=swap");',
  'Libertinus Serif':'@import url("https://fonts.googleapis.com/css2?family=Libertinus+Serif:ital,wght@0,400;0,600;0,700;1,400;1,600;1,700&display=swap");'
 };
 const webFontRule=BUNDLED_EN_FONT_RULES[s.enFont]?'':enFontImports[s.enFont]||'';
 // The local-only aliases prevent a CDN face from superseding an installed font.
 // Once absent, the second family in the stack supplies the web font before any
 // unrelated system substitute such as Windows Garamond.
 const localEnglishAlias=s.enFont==='EB Garamond'?`@font-face{font-family:"Folio Local EB Garamond";src:local("EB Garamond"),local("EBGaramond-Regular");font-weight:400 800;font-style:normal}@font-face{font-family:"Folio Local EB Garamond";src:local("EB Garamond Italic"),local("EBGaramond-Italic");font-weight:400 800;font-style:italic}`:
  s.enFont==='Libertinus Serif'?`@font-face{font-family:"Folio Local Libertinus Serif";src:local("Libertinus Serif"),local("LibertinusSerif-Regular");font-weight:400 700;font-style:normal}@font-face{font-family:"Folio Local Libertinus Serif";src:local("Libertinus Serif Italic"),local("LibertinusSerif-Italic");font-weight:400 700;font-style:italic}`:'';
 const localChineseFace=folioChineseLocalFace(s.zhFont);
 return `
 ${webFontRule}
 ${localEnglishAlias}
 ${BUNDLED_EN_FONT_RULES[s.enFont]||''}
 ${localChineseFace}
 :root{--folio-side:clamp(76px,5.5vw,112px);--folio-top:clamp(26px,4vh,48px);--folio-bottom:var(--folio-top);--folio-gap:clamp(32px,5vw,82px);--folio-max:${s.pageWidth}px;}
 html{height:100%!important;width:100%!important;touch-action:pan-y!important;overflow:hidden!important;overscroll-behavior:none;scroll-behavior:auto!important;background:${bg}!important;color-scheme:${night?'dark':'light'};}
 /* Uniform scrollbar dimensions across Paper, Warm, and Night. */
 html{scrollbar-width:auto;scrollbar-color:${night?'#829e8d':warm?'#947657':'#648779'} ${night?'#252c29':warm?'#f0e4d2':'#fbfaf7'}}
 @supports selector(::-webkit-scrollbar){
  html ::-webkit-scrollbar{width:10px;height:10px}
  html ::-webkit-scrollbar-track{background:${night?'#252c29':warm?'#f0e4d2':'#fbfaf7'};border-radius:999px}
  html ::-webkit-scrollbar-thumb{background:${night?'#829e8d':warm?'#947657':'#648779'};border:2px solid ${night?'#252c29':warm?'#f0e4d2':'#fbfaf7'};border-radius:999px}
 }
 html::before,html::after{display:none!important;content:none!important;}
 *,*::before,*::after{box-sizing:border-box}
 body{position:absolute!important;top:var(--folio-top)!important;left:max(var(--folio-side),calc((100% - var(--folio-max))/2))!important;
  width:min(calc(100% - var(--folio-side)*2),var(--folio-max))!important;max-width:none!important;
  height:calc(100% - var(--folio-top) - var(--folio-bottom))!important;
  margin:0!important;padding:0!important;touch-action:pan-y!important;overflow:visible!important;transform:translate3d(0,0,0);
  column-count:var(--folio-columns,2)!important;column-gap:var(--folio-gap)!important;column-fill:auto!important;
  background:${bg}!important;color:${ink}!important;font-family:${zhStack}!important;font-size:${s.fontSize}px!important;
  line-height:${s.lineHeight}!important;font-weight:normal!important;overflow-wrap:anywhere;word-break:normal;hyphens:auto;
 }
 /* The selected Chinese font is the reading default, not an override of EPUB font semantics. */
 body :is(p,div,span,li,blockquote,h1,h2,h3,h4,h5,h6,a,em,strong,small,dt,dd,figcaption){line-height:inherit!important;color:inherit;}
 /* Folio's generated script spans change the family, not the surrounding
    emphasis or baseline. Generic publisher span rules must not shrink or
    raise these synthetic nodes a second time (including inside sup/sub). */
 body span.folio-latin{font-family:${enStack}!important;letter-spacing:normal;
   font-size:inherit!important;font-style:inherit!important;font-weight:inherit!important;
   vertical-align:baseline!important;}
 ${folioOnlineChineseReaderRules(s.zhFont)}
 html.folio-english-chapter body{font-family:${enStack}!important;}
 html.folio-force-fonts body font{font-family:inherit!important;}
 body .folio-speaking{outline:none!important;outline-offset:0!important}
 body .folio-speech-origin{outline:none!important}


 body :is(p,li,dd){font-size:1em!important;line-height:${s.lineHeight}!important;margin-block:0 ${s.paragraphSpace}em!important;break-inside:auto!important;}
 /* Quotations can retain their publisher-defined vertical rhythm. */
 body blockquote{font-size:1em!important;line-height:${s.lineHeight}!important;break-inside:auto!important;}
 /* Contain publisher hanging indents and list markers inside column boundaries. */
 body :is(ol,ul){padding-inline-start:max(2.05em,32px)!important;margin-inline:0!important;}
 body li{padding-inline-start:.14em!important;max-width:100%;}
 body :is(p,li,div,blockquote){min-width:0;}
 body :is(p,li,blockquote){overflow-wrap:break-word;}
 body :is(h1,h2,h3,h4,h5,h6){overflow-wrap:anywhere;}
 body :is(p,li,blockquote)[style*="text-indent: -"],body :is(p,li,blockquote)[style*="text-indent:-"]{text-indent:0!important;}
 body :is(ol,ul)[style*="margin-left: -"],body :is(ol,ul)[style*="margin-left:-"]{margin-left:0!important;}

 body :is(h1,h2,h3,h4,h5,h6){text-indent:0!important;padding-inline:0!important;line-height:1.32!important;margin-block:1.25em .7em!important;font-weight:650!important;break-after:avoid;break-inside:avoid;${night?`color:${ink}!important;`:''}}
 body h1{font-size:1.65em!important}body h2{font-size:1.35em!important}body h3{font-size:1.18em!important}
 /* Prevent a short chapter heading from ending in a single orphan word. */
 body :where(h1,h2,h3){text-wrap:balance;}
 /* Browser line breaking remains the safe fallback for complex EPUB markup.
    The optional KP engine wraps *eligible* prose into optimized line boxes; it
    never runs inside ruby, math, illustrations, footnotes or fixed-layout books. */
 ${s.qualityWrap?`body :is(p,li,dd,blockquote,figcaption){text-wrap:pretty;line-break:strict;hyphens:auto;text-autospace:normal;}
 body :is(p,li,dd,blockquote,figcaption):not(.poem):not(.verse):not(.code):not(.source-code):not(.math):not(.displaymath):not(.equation){text-align:var(--folio-pending-native-align,justify)!important;text-align-last:start!important;}
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp]{text-indent:0!important;text-align:start!important;text-wrap:wrap!important;hyphens:none!important;}
 /* Synthetic KP text boxes are not publisher emphasis. Match the font
    measured on their original parent, including nested punctuation wrappers.
    Keep the algorithm's explicit inline spacing and optical offsets intact. */
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp] :is(span.folio-kp-line,span.folio-kp-cjk-track,span.folio-kp-punct-start,span.folio-kp-optical-end){
   font-family:inherit!important;font-size:inherit!important;font-style:inherit!important;font-weight:inherit!important;
   font-stretch:inherit!important;font-variant:inherit!important;font-kerning:inherit!important;
   font-feature-settings:inherit!important;font-variation-settings:inherit!important;line-height:inherit!important;vertical-align:baseline!important;}
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp] :is(span.folio-kp-line,span.folio-kp-punct-start,span.folio-kp-optical-end){letter-spacing:inherit!important;word-spacing:inherit!important;}
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp] span.folio-kp-cjk-track{word-spacing:inherit!important;}
 /* Generated boxes contribute only solver-owned advances, not publisher
    span padding, borders, margins or positioning. Inline important values
    for indent, glue and optical offsets still take precedence. */
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp] :is(span.folio-kp-line,span.folio-kp-cjk-track,span.folio-kp-punct-start,span.folio-kp-optical-end,span.folio-kp-ideograph-glue,span.folio-kp-punct-kern){
   box-sizing:border-box!important;margin:0!important;padding:0!important;border:0!important;
   float:none!important;clear:none!important;position:static!important;inset:auto!important;transform:none!important;}
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp] :is(span.folio-kp-cjk-track,span.folio-kp-punct-start,span.folio-kp-optical-end){display:inline!important;overflow:visible!important;}
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp] :is(span.folio-kp-ideograph-glue,span.folio-kp-punct-kern){min-height:0!important;max-height:0!important;vertical-align:baseline!important;}
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp]>span.folio-kp-line{display:block!important;inline-size:100%!important;min-inline-size:0!important;max-inline-size:none!important;block-size:auto!important;min-block-size:0!important;max-block-size:none!important;white-space:nowrap!important;text-spacing-trim:space-all!important;
   overflow-wrap:normal!important;word-break:normal!important;text-align:start!important;text-align-last:start!important;line-break:strict!important;}
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp]>span.folio-kp-line .folio-kp-ideograph-glue{display:inline-block!important;vertical-align:baseline!important;height:0!important;min-width:0!important;max-width:none!important;line-height:0!important;overflow:hidden!important;pointer-events:none!important;font-size:0!important;}
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp]>.folio-kp-line :is(code,kbd,samp,math,ruby,a[data-folio-word-ref]){word-spacing:normal!important;letter-spacing:normal!important;}
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp] .folio-kp-punct-kern{display:inline-block!important;width:0!important;min-width:0!important;max-width:none!important;height:0!important;line-height:0!important;font-size:0!important;pointer-events:none!important;overflow:hidden!important;}\n body :is(p,li,dd,blockquote,figcaption)[data-folio-kp] .folio-kp-optical-end{white-space:inherit!important;}
 /* The solver adds a standalone hyphen advance in the final source run's
    font. Isolate the generated glyph from contextual shaping and line glue;
    it is not a DOM text node and does not alter source/TTS offsets. */
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp]>span.folio-kp-hyphenated::after{
   content:'‐'!important;display:inline-block!important;vertical-align:baseline!important;
   font:var(--folio-kp-hyphen-font,inherit)!important;line-height:inherit!important;
   font-kerning:var(--folio-kp-hyphen-kerning,auto)!important;font-variant-ligatures:none!important;
   font-feature-settings:normal!important;font-variation-settings:normal!important;font-size-adjust:none!important;font-optical-sizing:auto!important;
   letter-spacing:0!important;word-spacing:0!important;text-indent:0!important;text-transform:none!important;text-rendering:auto!important;
   box-sizing:content-box!important;width:auto!important;min-width:0!important;max-width:none!important;
   height:auto!important;min-height:0!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;
   position:static!important;inset:auto!important;float:none!important;transform:none!important;overflow:visible!important;}
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp]>span.folio-kp-line:first-child{break-after:avoid;}
 body :is(p,li,dd,blockquote,figcaption)[data-folio-kp]>span.folio-kp-line:nth-last-child(2){break-after:avoid;}`:''}
 /* Two-line minima at regular paragraph/quote column breaks, without imposing
    multi-line grouping on figure captions, lists, or the footnote area. */
 body :where(p,blockquote){orphans:2;widows:2;}
 /* Strict simplified-Chinese line-breaking keeps opening/closing punctuation
    on the appropriate side of a line. Do not alter English chapters. */
 html:lang(zh) body{line-break:strict;}
 body img:not(a img){cursor:zoom-in}
 /* A reserved illustration is not an error or an empty page. Keep the
    lightweight placeholder neutral until the real Blob URL is ready. */
 body img[data-folio-deferred-image]{background:color-mix(in srgb,${ink} 5%,${bg});border-radius:.2em;}
 body :is(img,svg,video){max-width:100%!important;max-height:calc(100vh - var(--folio-top) - var(--folio-bottom) - 55px)!important;object-fit:contain;height:auto;break-inside:avoid;}
 body table{max-width:100%!important;overflow-wrap:normal;white-space:normal;}
 /* A long code line scrolls inside its column; it never wraps or grows
    the multicolumn spread. The compatibility stylesheet supplies the
    bounded scrollport and protects against publisher overflow:hidden. */
 body pre{max-width:100%!important;max-inline-size:100%!important;
   min-inline-size:0!important;white-space:pre!important;
   overflow-wrap:normal!important;word-break:normal!important;
   overflow-x:auto!important;overflow-y:auto!important;}

 /* Figure sizing is determined per chapter/column width by fitReaderFigures().
    A short caption stays beside its image; a long caption may fragment instead
    of pushing a giant unbreakable figure into an empty page. The fallback remains
    conservative before the first pagination measurement. */
 body figure:has(img,svg){break-inside:avoid!important;max-width:100%!important;min-width:0;margin-inline:0!important;}
 body figure:has(img,svg) :is(img,svg){max-height:var(--folio-figure-image-limit,calc(100vh - var(--folio-top) - var(--folio-bottom) - 8.5em))!important;}
 body figure[data-folio-flow-figure]{break-inside:auto!important;}
 body figure[data-folio-flow-figure] :is(img,svg){max-height:calc(100vh - var(--folio-top) - var(--folio-bottom) - 2em)!important;}
 body figcaption{overflow-wrap:anywhere;line-height:1.45!important;margin-block:.55em .2em!important;break-inside:auto!important;}
 body :is(div,section,figure,pre,table){max-width:100%;}
 body table{width:auto;max-width:100%;}
 /* Wide comparison tables can otherwise overflow into the neighbouring column.
    Only oversized tables receive fixed layout (from the JS measurement pass). */
 body table[data-folio-fitted-table]{table-layout:fixed!important;width:100%!important;max-width:100%!important;min-width:0!important;white-space:normal!important}
 body table[data-folio-fitted-table] :is(th,td){min-width:0!important;overflow-wrap:anywhere!important;word-break:break-word!important;white-space:normal!important}
 body .folio-expand-table-button{display:block;clear:both;margin:.35em 0 1em auto!important;padding:.3em .65em!important;border:1px solid ${link}66!important;border-radius:.4em!important;background:transparent!important;color:${link}!important;font:600 .69em/1.3 ui-sans-serif,system-ui,sans-serif!important;cursor:zoom-in!important;break-inside:avoid;max-width:max-content}
 body .folio-expand-table-button:hover{background:color-mix(in srgb,${link} 9%,transparent)!important}
 /* MathML must keep operator/token spacing and mtext inside the equation.
    Never propagate prose overflow-wrap:anywhere into display math. */
 body math[display="block"]{max-width:100%!important;overflow-wrap:normal!important;word-break:normal!important;}
 body math mtext{white-space:nowrap!important;overflow-wrap:normal!important;word-break:normal!important;}
 body :is(.math-display,.equation,.displaymath,.katex-display){max-width:100%!important;overflow-wrap:normal!important;word-break:normal!important;}
 body :is(td,th){overflow-wrap:anywhere;word-break:break-word;}
 body :is(table,blockquote){break-inside:auto!important;}
 body pre{break-inside:avoid-column!important;}
 body table{border-collapse:collapse}body :is(pre,code,kbd,samp){font-family:ui-monospace,Consolas,monospace!important;font-size:.88em;white-space:pre-wrap;overflow-wrap:anywhere}
 /* A publisher can paint a pale code/quotation box while Folio uses Night's
    pale body ink. Repair only blocks flagged as incompatible with the active
    theme; leave well-contrasted publisher artwork and colors alone. */
 body :is(pre,blockquote)[data-folio-tone-surface]{
   background-color:${night?'#303b35':warm?'#eae0cc':'#f0f1ed'}!important;
   border-color:${night?'#526559':warm?'#c8bba4':'#c6d1c9'}!important;
   color:${ink}!important;
 }
 body pre[data-folio-tone-surface] :is(code,kbd,samp,span){color:inherit!important;}
 body a{color:${link}!important;text-decoration-color:${link};}
 body :is(small,aside,figcaption){color:${secondary}}body *::selection{background:${mark}!important}
 /* Speech tracking is paint-only: no span wrapping, no font metric changes. */
 ::highlight(folio-search-matches){background:color-mix(in srgb,${link} 15%,transparent);color:inherit;}
 ::highlight(folio-search-hit){background:color-mix(in srgb,${link} 39%,transparent);text-decoration:underline;text-decoration-color:${link};text-underline-offset:.11em;color:inherit;}
 ::highlight(folio-spoken-line){background:color-mix(in srgb,${link} 9%,transparent);color:inherit;}
 ::highlight(folio-spoken-word){background:color-mix(in srgb,${link} 32%,transparent);text-decoration:underline;text-decoration-color:${link};text-underline-offset:.13em;color:inherit;}
 body .folio-speaking{background:transparent!important;border-radius:0!important;box-shadow:none!important;outline:none!important;}
 body hr{border:0;border-top:1px solid ${secondary}66;margin:1.5em 0}body :is(sub,sup){line-height:0!important}body [hidden]{display:none!important}
 body [data-folio-popup-note="true"]{display:none!important}
 /* Optical spacing for footnote marks in Chinese and English prose.
    Based on CLReq's no-break annotation principle; spacing is em-relative. */
 body :is(sup,sub):has(> a[data-folio-note-ref]){
   font-size:.76em!important;line-height:0!important;vertical-align:super!important;
   white-space:nowrap!important;letter-spacing:0!important;
 }
 /* Footnotes are references, not badges. Use superscript placement and one
    well-contrasted accent color, with optical spacing for adjacent scripts. */
 body a[data-folio-note-ref]:not([data-folio-word-ref]){
   --folio-note-before:.095em; --folio-note-after:.035em;
   display:inline!important;position:relative!important;white-space:nowrap!important;
   color:${link}!important;cursor:pointer;text-decoration:none!important;
   font-weight:610!important;line-height:1!important;letter-spacing:0!important;
   border:0!important;border-radius:0!important;padding:0!important;
   margin-inline-start:var(--folio-note-before)!important;
   margin-inline-end:var(--folio-note-after)!important;
   background:transparent!important;box-shadow:none!important;
   text-decoration-thickness:.055em!important;
   text-underline-offset:.16em!important;
 }
 body a.folio-note-cjk[data-folio-note-ref]:not([data-folio-word-ref]){--folio-note-before:.18em;--folio-note-after:.06em}
 body a.folio-note-latin[data-folio-note-ref]:not([data-folio-word-ref]){--folio-note-before:.09em;--folio-note-after:.03em}
 /* For publishers placing a note link directly in a paragraph, raise the
    annotation without changing the baseline or height of the whole line. */
 /* Several Texinfo-derived EPUBs style a[href]>sup with negative margins,
    large transparent padding and an additional top offset. Reset the actual
    nested superscript, not merely its enclosing note anchor. */
 body a[data-folio-note-ref]:not([data-folio-word-ref])>sup{position:static!important;top:auto!important;
    margin:0!important;padding:0!important;vertical-align:super!important;
    font-size:.76em!important;line-height:0!important;letter-spacing:0!important;
    transform:none!important;display:inline!important;white-space:nowrap!important;}
 body a[data-folio-note-ref]:not([data-folio-word-ref]):not(sup a):not(sub a):not(:has(> sup)){font-size:.76em!important;top:-.37em!important}
 body a[data-folio-note-ref]:not([data-folio-word-ref])::before{content:'\\2060';font-size:0!important}
 body a[data-folio-note-ref]:not([data-folio-word-ref]):hover{
   background:transparent!important;text-decoration:underline!important;
   text-decoration-color:${link}!important;
 }
 /* Inline word-gloss / Word Wise links stay on the reading baseline and inherit
    prose typography while remaining clearly interactive for hover & click lookup. */
 body a[data-folio-word-ref]{
   display:inline!important;position:static!important;top:auto!important;
   vertical-align:baseline!important;
   font-family:inherit!important;font-size:inherit!important;
   font-weight:inherit!important;font-style:inherit!important;
   line-height:inherit!important;color:inherit!important;
   text-decoration:none!important;cursor:pointer!important;
   margin:0!important;padding:0!important;background:transparent!important;
   border:0!important;border-bottom:1px dotted color-mix(in srgb,${link} 52%,transparent)!important;
 }
 body a[data-folio-word-ref]:hover{
   border-bottom-style:solid!important;
   border-bottom-color:${link}!important;
 }
 body a[data-folio-note-ref]:focus-visible{
   background:transparent!important;text-decoration:underline!important;
   outline:1px solid ${link}!important;outline-offset:3px;
 }
 /* Theme-aware ruby gloss contrast & vertical breathing room for Word Wise / furigana. */
 body :is(p,li,dd,blockquote):has(ruby rt){line-height:max(${s.lineHeight},2.05)!important;}
 body ruby{ruby-position:over;ruby-align:center;vertical-align:baseline!important;}
 body ruby rt{font-family:${zhStack}!important;color:${secondary}!important;line-height:1.15!important;user-select:none;-webkit-user-select:none;}
 body .folio-jump-target{
   background:color-mix(in srgb,${link} 16%,transparent)!important;
   border-radius:6px;
   box-shadow:0 0 0 3px color-mix(in srgb,${link} 16%,transparent);
   transition:background-color .9s ease,box-shadow .9s ease;
 }

  /* Folio semantic typography: visual defaults, not publisher overrides.
     The :where() selectors deliberately have low specificity. EPUB rules
     using semantic classes (e.g. .epigraph or blockquote.quotation) win even
     though Folio's stylesheet is appended after the publisher stylesheet.
     Avoid decorative quotation/epigraph rules that become repeated stripes
     across pages when a long block fragments in multicolumn layout. */
  body{--folio-special-rule:color-mix(in srgb,${link} 32%,transparent);
       --folio-special-faint:color-mix(in srgb,${ink} 3.4%,transparent);
       --folio-special-panel:color-mix(in srgb,${ink} 4.5%,transparent);}
  body [data-folio-special]{max-width:100%!important;min-width:0;overflow-wrap:break-word;}
  body [data-folio-keep="true"]{display:inline-block!important;width:100%;vertical-align:top;break-inside:avoid!important;}
  body :where([data-folio-special="quote"]:not([data-folio-author-accent])){
    margin-block:1.05em 1.15em; padding-block:.12em .14em;
    padding-inline:.95em .7em;break-inside:auto;
    /* A conventional inset quotation, no imposed line or background. */
  }
  body :where([data-folio-special="pullquote"]:not([data-folio-author-accent])){
    margin-block:1.3em;padding:.5em 1.05em;
    text-align:center;border-block:1px solid var(--folio-special-rule);
    font-size:1.04em;break-inside:auto;
  }
  body :where([data-folio-special="epigraph"]:not([data-folio-author-accent])){
    margin-block:1.2em 1.35em;padding:.27em .75em;
    /* Epigraphs should not carry a vertical ornament. */
    font-size:.94em;break-inside:auto;
  }
  body :where([data-folio-special="poetry"]){
    margin-block:1.05em 1.18em;padding-inline:.75em .25em;
    max-width:100%;break-inside:auto;
  }
  body :where([data-folio-special="stanza"]){
    margin-block:.65em .85em;padding:0;
    text-indent:0;break-inside:auto;
  }
  body :where([data-folio-verse-line="true"]){
    text-indent:0;margin-block:0;white-space:pre-wrap;
    overflow-wrap:break-word;
  }
  body :where([data-folio-special="sidebar"]:not([data-folio-author-accent])){
    margin-block:1.05em 1.2em;padding:.7em .94em;
    border:1px solid var(--folio-special-rule);border-radius:.42em;
    background:var(--folio-special-panel);break-inside:auto;
    box-decoration-break:clone;-webkit-box-decoration-break:clone;
  }
  body :where([data-folio-special="letter"]:not([data-folio-author-accent])){
    margin-block:1.05em 1.2em;padding-inline:1em .55em;
    break-inside:auto;
  }
  body :where([data-folio-special="letter"] > p){margin-block:0 .44em;}
  body :where([data-folio-special="letter"] > p:first-child){margin-block-end:.68em;}
  body :where([data-folio-special="letter"] > p:last-child){margin-block-start:.55em;}
  body :where([data-folio-special="attribution"]){
    display:block;text-align:end;font-size:.91em;margin-block:.32em .55em;
  }
  body :where([data-folio-special="preformatted"]:not([data-folio-author-accent])){
    margin-block:1em 1.15em;padding:.72em .84em;
    border:1px solid var(--folio-special-rule);border-radius:.32em;
    background:var(--folio-special-faint);font-size:.88em;
    line-height:1.55;white-space:pre;
    tab-size:4;hyphens:none;overflow-wrap:normal;break-inside:avoid-column;
  }
  body [data-folio-special="definitions"]{margin-block:.75em 1em!important;}
  body [data-folio-special="definitions"] dt{font-weight:650;margin-block:.62em .12em;}
  body [data-folio-special="definitions"] dd{margin-inline-start:1em;}
  body [data-folio-special] > :first-child{margin-block-start:0!important;}
  body [data-folio-special] > :last-child{margin-block-end:0!important;}
  

 /* A one-column page still needs a physical gap to the next CSS column.
    Zero gap exposes slivers of the NEXT page in the 6px optical punctuation
    gutter. This gap lies outside the reading measure: neither font nor line
    breaks change, while current-page hanging commas remain visible. */
 @media(max-width:920px){:root{--folio-gap:12px;--folio-side:clamp(40px,7vw,64px)}body{column-count:1!important;}}
 @media(max-height:450px){:root{--folio-top:14px;--folio-bottom:14px}}
 `}
const readerStyleMemo={key:'',parts:null};
function readerStyleParts(){
 const s=state.settings,key=JSON.stringify([s.theme,s.enFont,s.zhFont,s.forceBookFonts,s.qualityWrap,s.fontSize,s.lineHeight,s.paragraphSpace,s.pageWidth,folioEffectiveTheme()]);
 if(readerStyleMemo.key===key&&readerStyleMemo.parts)return readerStyleMemo.parts;
 const css=readerCSS(),cut=css.indexOf(' :root{--folio-side:');
 readerStyleMemo.key=key;
 return readerStyleMemo.parts=cut<0?{fonts:'',layout:css}:{fonts:css.slice(0,cut),layout:css.slice(cut)};
}
const compactFontRules=new Map(),bundledFontURLs=new Map(),compactFontCanonicalCSS=new Map();
function compactReaderFontRules(css){
 const key=state.settings.enFont+'|'+state.settings.zhFont;
 if(compactFontRules.has(key))return compactFontRules.get(key);
 // Decode each bundled font once. The reusable Blob URLs shrink the iframe
 // style from megabytes to just a few kilobytes and preserve normal CSS painting.
 // Remote CJK styles are attached after the first page is painted.
 const withoutBlockingImports=css.replace(/@import\s+url\((?:"[^"]*"|'[^']*'|[^)]*)\)\s*;/g,'');
 const compact=withoutBlockingImports.replace(/data:font\/woff2;base64,([A-Za-z0-9+/=]+)/g,(_,encoded)=>{
  if(!bundledFontURLs.has(encoded)){
   const binary=atob(encoded),bytes=new Uint8Array(binary.length);
   for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
   bundledFontURLs.set(encoded,URL.createObjectURL(new Blob([bytes],{type:'font/woff2'})));
  }
  return bundledFontURLs.get(encoded);
 });
 // Persist only a release-local identity of the built-in font slots, not the
 // random object URLs. The original compact CSS must match byte for byte;
 // unknown/publisher Blob URLs are never normalized. The disk context also
 // includes the exact Folio version, settings, font faces and glyph metrics.
 if(compact.includes('blob:')){
  let slot=0;
  const canonical=withoutBlockingImports.replace(/data:font\/woff2;base64,([A-Za-z0-9+/=]+)/g,()=>`folio-bundled-font-slot:${slot++}`);
  compactFontCanonicalCSS.set(compact,canonical);
 }
 compactFontRules.set(key,compact);
 return compact;
}
function folioUpdateChineseFontStatus(){
 const status=$('folioChineseFontStatus');if(!status)return;
 const chosen=state.settings.zhFont,spec=FOLIO_CHINESE_WEB_FONTS[chosen];
 if(!spec){status.textContent='';return;}
 if(!navigator.onLine)status.textContent='Offline · local font';
 else status.textContent='';
}

// A marker identifies a specific request, not just its selected font. In
// particular, A -> B -> A must not revive the first A's completion or timeout.
async function loadRemoteReaderFonts(doc,token){
 const font=state.settings.zhFont,spec=FOLIO_CHINESE_WEB_FONTS[font];
 const root=doc?.documentElement,book=state.book,load=state.loadToken;
 const live=()=>token===state.renderToken&&book===state.book&&load===state.loadToken&&font===state.settings.zhFont&&root?.isConnected;
 if(!live())return false;
 const useFont=Boolean(spec&&folioChineseTextSample(doc));
 const old=doc.getElementById('folioRemoteFonts');
 const markReady=enabled=>{
  if(!live())return;
  const active=doc===$('readerFrame').contentDocument;
  const had=root.classList.contains('folio-online-source-han');
  const desired=Boolean(enabled&&spec?.regularFace);
  root.classList.toggle('folio-online-source-han',desired);
  if(active){
   folioUpdateChineseFontStatus();
   if(had!==desired){window.FolioKnuthPlass?.invalidate(doc);folioMediaReflowScheduler(doc,token)()}
  }
 };
 if(useFont&&old?.dataset.folioFont===font){
  if(old.dataset.folioReady==='1'){markReady(true);return true}
  if(old.__folioPromise&&old.__folioToken===token&&old.__folioLoad===load&&old.__folioBook===book)return old.__folioPromise;
 }
 if(old?.__folioCancel)old.__folioCancel();else old?.remove();
 markReady(false);
 if(!useFont)return false;
 // Start with an inert marker; the CDN is consulted only after local probing.
 let remote=doc.createElement('style');
 let settled=false,installedFace=null,cancelCSS=null,timer,resolveRequest;
 const request=new Promise(resolve=>{resolveRequest=resolve});
 const owns=()=>doc.getElementById('folioRemoteFonts')===remote&&remote.isConnected;
 const current=()=>!settled&&live()&&owns();
 const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);resolveRequest(value)};
 const cancel=()=>{
  finish(false);cancelCSS?.();cancelCSS=null;
  if(installedFace){doc.fonts.delete(installedFace);installedFace=null}
  remote.remove();
 };
 const configure=(el,provider)=>{
  el.id='folioRemoteFonts';el.dataset.folioFont=font;
  el.dataset.folioReady='loading';el.dataset.folioProvider=provider;
  el.__folioPromise=request;el.__folioCancel=cancel;el.__folioToken=token;
  el.__folioLoad=load;el.__folioBook=book;
 };
 const fail=()=>{
  // Cancellation is not a network failure and must not poison future attempts.
  const valid=current();
  if(valid&&remote.tagName==='LINK')FOLIO_REMOTE_RETRY_UNTIL.set(spec.href,Date.now()+90000);
  cancel();if(valid)markReady(false);
 };
 configure(remote,'checking');doc.head.append(remote);if(doc===$('readerFrame').contentDocument)folioUpdateChineseFontStatus();
 timer=setTimeout(fail,8500);
 const activate=async()=>{
  try{
   if(!current()){cancel();return}
   let result=null;
   try{
    const face=await folioInstallLocalSourceHanFace(doc,spec,'normal',current);
    installedFace=face;result={face,provider:'installed'};
   }catch{}
   if(!current()){cancel();return}
   if(!result){
    if(Date.now()<(FOLIO_REMOTE_RETRY_UNTIL.get(spec.href)||0))throw Error('Font stylesheet recently unavailable');
    if(!spec.href?.startsWith('https://fonts.googleapis.com/')&&
       !(font==='LXGW WenKai'&&spec.href.startsWith('https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@')))throw Error('Unsupported remote stylesheet');
    const link=doc.createElement('link');link.rel='stylesheet';link.href=spec.href;
    configure(link,font==='LXGW WenKai'?'web':'google');
    const cssLoaded=new Promise((ok,fail)=>{
     const cleanup=()=>{link.removeEventListener('load',loaded);link.removeEventListener('error',failed);cancelCSS=null};
     const loaded=()=>{cleanup();ok()};
     const failed=()=>{cleanup();fail(Error('Stylesheet unavailable or cancelled'))};
     cancelCSS=failed;
     link.addEventListener('load',loaded,{once:true});link.addEventListener('error',failed,{once:true});
    });
    remote.replaceWith(link);remote=link;
    await cssLoaded;
    if(!current()){cancel();return}
    const sample=folioChineseTextSample(doc)||'中文';
    const faces=await doc.fonts.load('normal 18px '+JSON.stringify(spec.webFamily),sample);
    if(!current()){cancel();return}
    const face=faces.find(f=>f.status==='loaded'&&f.family.replace(/^[\'\"]|[\'\"]$/g,'')===spec.webFamily);
    if(!face)throw Error('Google Fonts face unavailable');
    result={face,provider:font==='LXGW WenKai'?'web':'google'};
   }
   if(!current()){cancel();return}
   remote.dataset.folioReady='1';remote.dataset.folioProvider=result.provider;
   if(result.provider==='google')FOLIO_REMOTE_RETRY_UNTIL.delete(spec.href);
   markReady(true);finish(true);
  }catch{fail()}
 };
 queueMicrotask(activate);
 return request;
}

// Repair genuinely conflicting publisher code/quote surfaces, without a
// blanket background override. Attribute assignment is batched so the browser
// computes style only after the old repair flag has been removed. Re-run after
// theme changes, since the same author's CSS may be safe in Paper but unsafe
// in Night. The scan is bounded for very long technical EPUB chapters.
function repairReaderBlockContrast(doc,blocks=null){
 if(!doc?.body)return;
 if(!blocks){
  const nodes=doc.body.querySelectorAll('pre,blockquote');blocks=[];
  for(let i=0;i<Math.min(nodes.length,320);i++)blocks.push(nodes[i]);
 }
 if(!blocks.length)return;
 for(const el of blocks)if(el.hasAttribute('data-folio-tone-surface'))el.removeAttribute('data-folio-tone-surface');
 const win=doc.defaultView,night=folioEffectiveTheme()==='dark';
 const parse=color=>{
  const value=String(color);
  if(/^color\(srgb\s/i.test(value)){
   const parts=value.slice(value.indexOf(' ')+1,-1).split(/[\s,\/]+/).filter(Boolean).map(Number);
   if(parts.length<3||parts.slice(0,3).some(x=>!Number.isFinite(x)))return null;
   return [parts[0]*255,parts[1]*255,parts[2]*255,parts.length>=4?parts[3]:1];
  }
  const m=value.match(/^rgba?\(([^)]+)\)$/i);if(!m)return null;
  const a=m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
  if(a.length<3||a.slice(0,3).some(x=>!Number.isFinite(x)))return null;
  return [a[0],a[1],a[2],a.length>=4?a[3]:1];
 };
 const luminance=v=>{
  const c=v.slice(0,3).map(x=>{x=Math.min(255,Math.max(0,x))/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});
  return .2126*c[0]+.7152*c[1]+.0722*c[2];
 };
 const fixes=[];
 for(const el of blocks){
  const st=win.getComputedStyle(el),background=parse(st.backgroundColor),foreground=parse(st.color);
  if(!background||!foreground||background[3]<.80)continue;
  const a=luminance(background),b=luminance(foreground);
  const contrast=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  if(contrast<4.2||(night&&a>.57))fixes.push(el);
 }
 for(const el of fixes)el.setAttribute('data-folio-tone-surface','');
}

// v95.27: Theme changes only affect paint tokens. Recompute the iframe's
// color rules and block contrast without invalidating the chapter's column
// geometry or rerunning the Knuth-Plass optimizer. Font/spacing changes
// continue to use updateReaderTheme() and its full safety checks.
function updateReaderTone(){
 if(!state.book)return;
 folioDiscardSuspendedReader?.();
 const doc=$('readerFrame').contentDocument;
 if(!doc)return;
 if(folioIsFixedPage(doc)){
  const tone=folioEffectiveTheme();
  doc.documentElement.style.background=tone==='dark'?'#242b29':tone==='sepia'?'#f1e7d4':'#fbfaf7';
  return;
 }
 const style=doc.getElementById('folioReaderStyle');
 if(!style){updateReaderTheme();return}
 const layout=readerStyleParts().layout;
 if(style.textContent!==layout)style.textContent=layout;
 repairReaderBlockContrast(doc);
}
function updateReaderTheme(immediate=false){if(!state.book)return;folioDiscardSuspendedReader?.();const doc=$('readerFrame').contentDocument;if(!doc)return;
 if(folioIsFixedPage(doc)){
  const tone=folioEffectiveTheme();
  const paper=tone==='dark'?'#242b29':tone==='sepia'?'#f1e7d4':'#fbfaf7';
  doc.documentElement.style.background=paper;
  return; // authored fixed pages do not consume prose typography settings
 }folioCapturePaginationAnchor(doc);if(window.FolioKnuthPlass&&!state.settings.qualityWrap){
  const previous=state.readingAnchor,restored=window.FolioKnuthPlass.restore(doc,previous);
  // restore() remaps UTF-16 offsets but does not carry the reader's page
  // witness. Preserve it so pagination never samples a displaced old spread.
  state.readingAnchor=restored?.node?.isConnected&&restored.doc===doc?{...restored,folioPage:state.paging.page,folioChapter:state.chapter}:null;
 }invalidateFolioPageLayout(doc);const oldFrac=pageFraction(),token=state.renderToken;const styles=readerStyleParts(),fontStyle=doc.getElementById('folioFontStyle'),style=doc.getElementById('folioReaderStyle');const fonts=compactReaderFontRules(styles.fonts);if(fontStyle&&fontStyle.textContent!==fonts)fontStyle.textContent=fonts;if(style&&style.textContent!==styles.layout)style.textContent=styles.layout;folioSetColumnPlan(doc,$('readerFrame').clientWidth);repairReaderBlockContrast(doc);void loadRemoteReaderFonts(doc,token);schedulePagination(oldFrac,token,immediate?0:65);if(doc.fonts?.status==='loading')doc.fonts.ready.then(()=>{if(token===state.renderToken&&doc===$('readerFrame').contentDocument){invalidateFolioPageLayout(doc);schedulePagination(pageFraction(),token)}}).catch(()=>{})}
// EPUB 2/3 notes: standard noteref, ARIA doc-noteref and common superscript links.
const notePreview={request:0,timer:0,closeTimer:0,closeToken:0,link:null,pending:null};
function isSemanticNote(el){return /(?:^|\s)(?:footnote|endnote|glossdef)(?:\s|$)/i.test(folioEpubType(el))||/^(?:doc-footnote|doc-endnote|doc-glossdef)$/i.test(el?.getAttribute?.('role')||'')}
function isNoteReference(a){
 if(!a||!a.hasAttribute('data-book-href'))return false;
 const role=a.getAttribute('role')||'',typ=folioEpubType(a),klass=String(a.className||'');
 if(/\b(?:ww-back|backlink|back-ref|doc-backlink)\b/i.test(klass+' '+role+' '+typ)||/^[↩↵←↑⤴⤶⮐]+[\uFE0E\uFE0F]*$/.test(a.textContent.trim()))return false;
 if(/(?:^|\s)(?:noteref|glossref)(?:\s|$)/i.test(typ)||/\b(?:doc-noteref|doc-glossref)\b/i.test(role)||/\b(?:footnote|noteref|note-ref|endnote-ref|ww-ref|glossref)\b|(?:^|\s)footnote[_-]link(?:\s|$)/i.test(klass))return true;
 const href=a.getAttribute('data-book-href')||'';if(!href.includes('#'))return false;
 const hash=href.split('#').slice(1).join('#');
 if(/^(?:fn|footnote|foot|note|endnote|en|ww|gloss)[-_:]?\d+/i.test(hash)||/(?:fn|footnote|endnote|glossary)/i.test(href))return true;
 return Boolean((a.closest('sup')||a.querySelector(':scope > sup'))&&/^(?:\[?\d{1,3}\]?|[*†‡])$/.test(a.textContent.trim()));
}
// Extract base readable text of an anchor, ignoring ruby glosses (<rt>/<rp>).
function folioLinkBaseText(a){
 if(!a)return '';
 const doc=a.ownerDocument;
 if(!a.querySelector('rt,rp,script,style'))return a.textContent.replace(/\s+/g,' ').trim();
 const walker=doc.createTreeWalker(a,NodeFilter.SHOW_TEXT,{
  acceptNode(n){return n.parentElement?.closest('rt,rp,script,style')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT;}
 });
 let out='',n;while((n=walker.nextNode()))out+=n.nodeValue||'';
 return out.replace(/\s+/g,' ').trim();
}
// Distinguish inline word-gloss / Word Wise links (actual prose words) from
// compact superscript footnote markers (1, [2], *, †).
function isInlineWordReference(a){
 if(!a||a.closest('sup,sub')||a.querySelector(':scope > sup,:scope > sub'))return false;
 const base=folioLinkBaseText(a).replace(/\u2019/g,"'");
 if(!/^[A-Za-z][A-Za-z'-]{1,48}$/.test(base))return false;
 if(a.querySelector('ruby'))return true;
 const role=a.getAttribute('role')||'',typ=folioEpubType(a),klass=String(a.className||'');
 if(/(?:^|\s)glossref(?:\s|$)/i.test(typ)||/\bdoc-glossref\b/i.test(role)||/\b(?:ww-ref|glossref)\b/i.test(klass))return true;
 return !/^(?:fn|n|note|ref|fig|eq|ch|sec|pp?)$/i.test(base);
}
// Inspect the last visible base character in reverse DOM order. Do not
// concatenate a preceding section, inspect comments, or split surrogate pairs.
function folioNoteLastCharacter(root){
 if(!root)return '';
 let node=root;
 while(node){
  const type=node.nodeType;
  if(type===3||type===4){
   const text=node.nodeValue||'';
   for(let i=text.length;i>0;){
    let start=i-1;
    const tail=text.charCodeAt(start);
    if(tail>=0xdc00&&tail<=0xdfff&&start>0){const lead=text.charCodeAt(start-1);if(lead>=0xd800&&lead<=0xdbff)start--;}
    const char=text.slice(start,i);i=start;
    if(!/[\s\u200b\u2060\p{Mark}]/u.test(char))return char;
   }
  }else if(type===1||type===11){
   const excluded=type===1&&(/^(?:script|style|template|noscript)$/i.test(node.localName||'')||node.hasAttribute('hidden'));
   if(!excluded&&node.lastChild){node=node.lastChild;continue;}
  }
  while(node!==root&&!node.previousSibling)node=node.parentNode;
  if(!node||node===root)break;
  node=node.previousSibling;
 }
 return '';
}
function folioNoteUsesCJKSpacing(char){
 return /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u.test(char);
}
function initNoteReferences(doc,path){
 const externalNotePaths=new Set();
 for(const a of doc.querySelectorAll('a[data-book-href]')){
  if(!isNoteReference(a))continue;
  const target=splitRef(path,a.getAttribute('data-book-href'));
  if(target.external||!target.hash||!zipFile(state.zip,target.path))continue;
  if(target.path!==path&&externalNotePaths.size<3)externalNotePaths.add(target.path);
  const wordRef=isInlineWordReference(a);
  a.setAttribute('data-folio-note-ref',wordRef?'word':'note');a.removeAttribute('aria-haspopup');
  if(wordRef){
   a.setAttribute('data-folio-word-ref','');
   a.classList.remove('folio-note-cjk','folio-note-latin');
   a.removeAttribute('title');
   continue;
  }
  a.removeAttribute('data-folio-word-ref');
  // Use the closest preceding visible character rather than the chapter's
  // declared language. Mixed Chinese/English paragraphs need local spacing.
  let el=a.closest('sup,sub')||a,prevText='';
  while(el && el!==doc.body && !prevText){
   let prev=el.previousSibling;
   while(prev && !prevText){
    prevText=folioNoteLastCharacter(prev);
    if(!prevText)prev=prev.previousSibling;
   }
   el=el.parentNode;
  }
  const cjk=folioNoteUsesCJKSpacing(prevText);
  a.classList.toggle('folio-note-cjk',cjk);
  a.classList.toggle('folio-note-latin',!cjk);
  a.removeAttribute('title'); // Avoid a second delayed native tooltip beside the quick preview.
 }
 if(externalNotePaths.size)folioPrewarmExternalNoteSources(externalNotePaths);
}
function cancelPendingNotePreview(){
 clearTimeout(notePreview.timer);notePreview.timer=0;notePreview.request++;notePreview.pending=null;
}
function cancelNoteHoverClose(){clearTimeout(notePreview.closeTimer);notePreview.closeTimer=0;notePreview.closeToken++;}
function closeNoteHoverSoon(anchor=notePreview.link){
 cancelNoteHoverClose();const token=notePreview.closeToken,origin=anchor;
 notePreview.closeTimer=setTimeout(()=>{
  if(token!==notePreview.closeToken)return;
  notePreview.closeTimer=0;
  // A delayed leave from the previous anchor must not dismiss a newer preview.
  if(notePreview.pending||notePreview.link!==origin||$('folioNotePopup').contains(document.activeElement))return;
  hideNotePopup();
 },120);
}
function hideNotePopup(){
 cancelPendingNotePreview();cancelNoteHoverClose();
 notePreview.link=null;
 folioClearNotePopupContent();
}
function folioClearNotePopupContent(){
 const p=$('folioNotePopup');p.classList.remove('is-open');p.hidden=true;
 p.style.removeProperty('visibility');p.style.removeProperty('left');p.style.removeProperty('top');p.style.removeProperty('max-width');p.style.removeProperty('--folio-note-visible-height');
 const text=$('folioNoteText');if(text.hasChildNodes())text.replaceChildren();
}
const FOLIO_NOTE_CACHE_MAX_BYTES=(FOLIO_LOW_MEMORY?1:4)*1024*1024;
const FOLIO_NOTE_CACHE_MAX_ITEM=FOLIO_NOTE_CACHE_MAX_BYTES/2;
const FOLIO_NOTE_SOURCE_MAX_CHARS=(FOLIO_LOW_MEMORY?3:6)*1024*1024;
const folioNoteCacheCosts=new WeakMap(),folioNoteDocumentJobs=new WeakMap();
const folioNoteSourceCache=new Map(),folioNoteSourceJobs=new WeakMap();
function folioClearNoteSources(){folioNoteSourceCache.clear();}
function folioRememberNoteSource(path,src){
 if(typeof src!=='string'||src.length>FOLIO_NOTE_SOURCE_MAX_CHARS)return;
 folioNoteSourceCache.delete(path);folioNoteSourceCache.set(path,src);
 let total=0;for(const v of folioNoteSourceCache.values())total+=v.length;
 while(folioNoteSourceCache.size>6||total>FOLIO_NOTE_SOURCE_MAX_CHARS){
  const oldest=folioNoteSourceCache.keys().next().value;
  total-=(folioNoteSourceCache.get(oldest)?.length||0);folioNoteSourceCache.delete(oldest);
 }
}
async function folioLoadNoteSource(path,priority='foreground'){
 const cached=folioNoteSourceCache.get(path);
 if(typeof cached==='string'){folioNoteSourceCache.delete(path);folioNoteSourceCache.set(path,cached);return cached;}
 const sourceZip=state.zip,sourceToken=state.loadToken;
 if(!sourceZip)return null;
 const file=zipFile(sourceZip,path);if(!file)return null;
 let jobs=folioNoteSourceJobs.get(sourceZip);
 if(!jobs||jobs.token!==sourceToken){jobs={token:sourceToken,pending:new Map()};folioNoteSourceJobs.set(sourceZip,jobs);}
 if(jobs.pending.has(path))return jobs.pending.get(path);
 const pending=folioWithZipSlot(sourceZip,()=>file.async('string'),priority,'notesrc:'+path,()=>folioZipSessionCurrent(sourceZip,sourceToken)).then(src=>{
  if(!folioZipSessionCurrent(sourceZip,sourceToken)||typeof src!=='string')return null;
  folioRememberNoteSource(path,src);
  return src;
 }).finally(()=>{if(jobs.pending.get(path)===pending)jobs.pending.delete(path);});
 jobs.pending.set(path,pending);return pending;
}
function folioPrewarmExternalNoteSources(paths){
 const sourceZip=state.zip,sourceToken=state.loadToken;
 if(!sourceZip||!paths?.size)return;
 const list=[...paths].filter(p=>!folioNoteSourceCache.has(p)&&!state.noteDocCache.has(p));
 if(!list.length)return;
 const run=()=>{
  if(!folioZipSessionCurrent(sourceZip,sourceToken))return;
  for(const p of list)void folioLoadNoteSource(p,'background').catch(()=>{});
 };
 if(typeof requestIdleCallback==='function')requestIdleCallback(run,{timeout:250});
 else setTimeout(run,60);
}
// Fast substring locator for an element's opening tag by id/name in raw XHTML.
function folioFindIdPos(src,hash){
 if(!src||!hash)return -1;
 const needles=['id="'+hash+'"',"id='"+hash+"'",'name="'+hash+'"',"name='"+hash+"'"];
 for(const needle of needles){
  let from=0;
  while(true){
   const idx=src.indexOf(needle,from);
   if(idx<0)break;
   from=idx+needle.length;
   const prev=idx>0?src.charCodeAt(idx-1):0;
   if(prev!==32&&prev!==9&&prev!==10&&prev!==13)continue;
   const open=src.lastIndexOf('<',idx);
   const prevClose=src.lastIndexOf('>',idx);
   if(open>=0&&open>prevClose)return open;
  }
 }
 return -1;
}
function folioExtractBalancedTag(src,openPos,maxLen=65536){
 if(openPos<0||src.charCodeAt(openPos)!==60)return null;
 const headEnd=src.indexOf('>',openPos);
 if(headEnd<0||headEnd-openPos>4096)return null;
 const m=src.slice(openPos+1,Math.min(headEnd,openPos+40)).match(/^([a-zA-Z][\w:-]*)/);
 if(!m)return null;
 const tag=m[1].toLowerCase();
 if(src.charCodeAt(headEnd-1)===47)return src.slice(openPos,headEnd+1);
 const limit=Math.min(src.length,openPos+maxLen);
 const rx=new RegExp('<(\\/?)'+tag.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=[\\s/>])','gi');
 rx.lastIndex=headEnd+1;
 let depth=1,match;
 while((match=rx.exec(src))){
  if(match.index>=limit)return null;
  const closePos=src.indexOf('>',match.index);
  if(closePos<0||closePos>=limit)return null;
  if(match[1]==='/'){
   depth--;
   if(depth===0)return src.slice(openPos,closePos+1);
  }else if(src.charCodeAt(closePos-1)!==47){
   depth++;
  }
  rx.lastIndex=closePos+1;
 }
 return null;
}
// Extract and sanitize just the single target note element from a multi-MB XHTML
// glossary without parsing the entire document.
function folioExtractNoteElementFromSource(src,hash){
 const pos=folioFindIdPos(src,hash);
 if(pos<0)return null;
 const m=src.slice(pos+1,pos+32).match(/^([a-zA-Z][\w:-]*)/);
 if(!m)return null;
 const tag=m[1].toLowerCase();
 let extractPos=pos;
 if(tag==='a'||tag==='span'){
  const backStart=Math.max(0,pos-4096);
  const before=src.slice(backStart,pos);
  const blockMatches=[...before.matchAll(/<(li|aside|p|dd|div|section|blockquote)(?=[\s>])/gi)];
  for(let i=blockMatches.length-1;i>=0;i--){
   const candPos=backStart+blockMatches[i].index;
   const balanced=folioExtractBalancedTag(src,candPos,65536);
   if(balanced&&candPos+balanced.length>pos){extractPos=candPos;break;}
  }
 }
 const snippet=folioExtractBalancedTag(src,extractPos,65536);
 if(!snippet)return null;
 const mini=new DOMParser().parseFromString('<!doctype html><html><body>'+snippet+'</body></html>','text/html');
 sanitize(mini);
 const target=mini.getElementById(hash)||mini.getElementsByName(hash)[0]||mini.body.firstElementChild;
 return findNoteBody(target);
}
// Slice a large non-linear glossary/notes XHTML document down to just the
// enclosing chapter list (<ol>/<ul>/<dl>/<section>) containing `hash`, keeping
// the original <head> stylesheet links and outer wrapper class intact.
function folioExtractGlossarySectionHTML(src,hash){
 if(!src||!hash||src.length<120000)return null;
 const pos=folioFindIdPos(src,hash);
 if(pos<0)return null;
 const searchBack=Math.max(0,pos-260000);
 const rx=/<(ol|ul|dl|section)(?=[\s>])/gi;
 rx.lastIndex=searchBack;
 const starts=[];
 let m;
 while((m=rx.exec(src))&&m.index<=pos)starts.push(m.index);
 let containerStart=-1,containerHTML='';
 for(let i=starts.length-1;i>=0;i--){
  const s=starts[i];
  const balanced=folioExtractBalancedTag(src,s,260000);
  if(balanced&&s+balanced.length>pos){
   containerStart=s;containerHTML=balanced;break;
  }
 }
 if(containerStart<0||!containerHTML)return null;
 // Include an immediately preceding chapter heading (<h2>/<h3>) if present.
 const preWinStart=Math.max(0,containerStart-600);
 const preSlice=src.slice(preWinStart,containerStart);
 let headingHTML='';
 const hMatches=[...preSlice.matchAll(/<h[23]\b[^>]*>[\s\S]*?<\/h[23]>/gi)];
 if(hMatches.length){
  const lastH=hMatches[hMatches.length-1];
  if(!/<\/(?:ol|ul|dl|section)>/i.test(preSlice.slice(lastH.index+lastH[0].length)))headingHTML=lastH[0];
 }
 // Preserve original <head> (for book.css links) and outer wrapper class if any.
 const headMatch=src.slice(0,Math.min(src.length,8192)).match(/<head\b[^>]*>[\s\S]*?<\/head>/i);
 const htmlOpenMatch=src.slice(0,Math.min(src.length,1024)).match(/<html\b[^>]*>/i);
 const bodySlice=src.slice(0,Math.min(containerStart,4096));
 const secOpenMatch=bodySlice.match(/<section\b[^>]*>/i);
 const headHTML=headMatch?headMatch[0]:'<head><meta charset="utf-8"/></head>';
 const htmlOpen=htmlOpenMatch?htmlOpenMatch[0]:'<html>';
 const inner=headingHTML+containerHTML;
 const wrapped=secOpenMatch?`<main>${secOpenMatch[0]}${inner}</section></main>`:`<main>${inner}</main>`;
 return {html:`<!DOCTYPE html>${htmlOpen}${headHTML}<body>${wrapped}</body></html>`,sliceKey:containerStart};
}
const folioJumpFlashTimers=new WeakMap();
function folioFlashJumpTarget(node){
 const doc=node?.ownerDocument;if(!doc||!node?.classList)return;
 const prev=folioJumpFlashTimers.get(doc);
 if(prev){clearTimeout(prev.timer);prev.node?.classList?.remove('folio-jump-target');}
 node.classList.add('folio-jump-target');
 const timer=setTimeout(()=>{node.classList?.remove('folio-jump-target');if(folioJumpFlashTimers.get(doc)?.timer===timer)folioJumpFlashTimers.delete(doc);},1500);
 folioJumpFlashTimers.set(doc,{node,timer});
}
function folioRememberNoteDocument(path,doc,bytes){
 // Source length is a budget proxy, not a measured DOM heap size.
 // Very large note files remain usable via folioNoteSourceCache without retaining a huge DOM.
 if(bytes>FOLIO_NOTE_CACHE_MAX_ITEM)return;
 folioNoteCacheCosts.set(doc,bytes);state.noteDocCache.delete(path);state.noteDocCache.set(path,doc);
 let total=0;for(const value of state.noteDocCache.values())total+=folioNoteCacheCosts.get(value)||0;
 while(state.noteDocCache.size>12||total>FOLIO_NOTE_CACHE_MAX_BYTES){
  const oldest=state.noteDocCache.keys().next().value;
  total-=folioNoteCacheCosts.get(state.noteDocCache.get(oldest))||0;state.noteDocCache.delete(oldest);
 }
}
async function findNoteDocument(path){
 if(path===state.spine[state.chapter]?.path)return $('readerFrame').contentDocument;
 const cached=state.noteDocCache.get(path);
 if(cached){state.noteDocCache.delete(path);state.noteDocCache.set(path,cached);return cached;}
 const sourceZip=state.zip,sourceToken=state.loadToken;
 if(!sourceZip)return null;
 const file=zipFile(sourceZip,path);if(!file)return null;
 let jobs=folioNoteDocumentJobs.get(sourceZip);
 if(!jobs||jobs.token!==sourceToken){jobs={token:sourceToken,pending:new Map()};folioNoteDocumentJobs.set(sourceZip,jobs);}
 if(jobs.pending.has(path))return jobs.pending.get(path);
 const pending=folioLoadNoteSource(path,'foreground').then(src=>{
  if(!folioZipSessionCurrent(sourceZip,sourceToken)||typeof src!=='string')return null;
  let doc=new DOMParser().parseFromString(src,'application/xhtml+xml');
  if(doc.querySelector('parsererror'))doc=new DOMParser().parseFromString(src,'text/html');
  sanitize(doc);folioRememberNoteDocument(path,doc,src.length*2);return doc;
 }).finally(()=>{if(jobs.pending.get(path)===pending)jobs.pending.delete(path)});
 jobs.pending.set(path,pending);return pending;
}
function folioResolveNoteSync(path,hash){
 if(!path||!hash)return null;
 if(path===state.spine[state.chapter]?.path){
  const doc=$('readerFrame').contentDocument;
  const target=doc?.getElementById(hash)||doc?.getElementsByName(hash)?.[0];
  const note=findNoteBody(target);
  return note?{note,isSameDoc:true}:null;
 }
 const cachedDoc=state.noteDocCache.get(path);
 if(cachedDoc){
  const target=cachedDoc.getElementById(hash)||cachedDoc.getElementsByName(hash)?.[0];
  const note=findNoteBody(target);
  return note?{note,isSameDoc:false}:null;
 }
 const raw=folioNoteSourceCache.get(path);
 if(typeof raw==='string'){
  const note=folioExtractNoteElementFromSource(raw,hash);
  return note?{note,isSameDoc:false}:null;
 }
 return null;
}
async function folioResolveNoteAsync(path,hash){
 const sync=folioResolveNoteSync(path,hash);
 if(sync)return sync;
 const raw=await folioLoadNoteSource(path,'foreground');
 if(typeof raw==='string'){
  const fast=folioExtractNoteElementFromSource(raw,hash);
  if(fast)return {note:fast,isSameDoc:false};
 }
 const doc=await findNoteDocument(path);
 if(!doc)return null;
 const target=doc.getElementById(hash)||doc.getElementsByName(hash)?.[0];
 const note=findNoteBody(target);
 return note?{note,isSameDoc:doc===$('readerFrame').contentDocument}:null;
}
function findNoteBody(target){
 if(!target)return null;
 let cur=target;
 for(let i=0;cur&&i<5;i++,cur=cur.parentElement){if(isSemanticNote(cur))return cur}
 if(target.matches('a')&&!target.textContent.trim())return target.parentElement;
 if(target.matches('p,li,aside,blockquote,section,div'))return target;
 return target.closest('p,li,aside,blockquote,section,div')||target;
}
const FOLIO_NOTE_MEDIA_LIMIT=8,FOLIO_NOTE_MEDIA_BYTES=8*1024*1024;
function buildNoteContent(source,mediaContext=null){
 const output=document.createDocumentFragment();let length=0,nodes=0,truncated=false;
 const maxText=14000,maxNodes=3000,maxDepth=48,mathBudget={nodes:0,textRemaining:maxText,truncated:false};
 const tagMap={P:'p',DIV:'div',SECTION:'div',ASIDE:'div',EM:'em',I:'i',B:'b',STRONG:'strong',SUP:'sup',SUB:'sub',BR:'br',UL:'ul',OL:'ol',LI:'li',BLOCKQUOTE:'blockquote',SMALL:'small',CODE:'code',KBD:'kbd',SAMP:'samp',SPAN:'span',RUBY:'ruby',RT:'rt',RP:'rp',Q:'q',CITE:'cite',H1:'h1',H2:'h2',H3:'h3',H4:'h4',H5:'h5',H6:'h6',DL:'dl',DT:'dt',DD:'dd',TABLE:'table',CAPTION:'caption',THEAD:'thead',TBODY:'tbody',TFOOT:'tfoot',TR:'tr',TD:'td',TH:'th',FIGURE:'figure',FIGCAPTION:'figcaption'};
 function append(node,parent,depth=0){
  if(depth>maxDepth||nodes>=maxNodes||length>=maxText){truncated=true;return;}
  nodes++;
  if(node.nodeType===3){const str=node.nodeValue||'',part=str.slice(0,maxText-length);length+=part.length;if(part.length<str.length)truncated=true;parent.append(document.createTextNode(part));return}
  if(node.nodeType!==1)return;
  // Preserve native MathML in technical footnotes using the same restricted
  // MathML builder as the expanded table. No executable nodes or URLs survive.
  if(node.namespaceURI==='http://www.w3.org/1998/Math/MathML'){
   mathBudget.textRemaining=maxText-length;
   const math=folioCopySafeMath(node,0,mathBudget);
   if(math){const size=math.textContent.length;if(length+size<=maxText){length+=size;parent.append(math)}else truncated=true;}
   if(mathBudget.truncated)truncated=true;
   return;
  }
  const name=node.localName?.toUpperCase()||node.nodeName.toUpperCase();
  if(/^(SCRIPT|STYLE|SVG|BUTTON|AUDIO|VIDEO|IFRAME|OBJECT|FORM|INPUT)$/i.test(name))return;
  if(node.matches?.('[hidden],[aria-hidden="true"]')||/\b(?:backlink|back-ref)\b/i.test(node.getAttribute?.('class')||''))return;
  // Already resolved images can be reused; unresolved archive raster images
  // are queued separately, without forwarding publisher URLs to the app.
  if(name==='IMG'){
   const src=node.currentSrc||node.getAttribute('src')||'';
   let alt=(node.getAttribute('alt')||'').slice(0,250);
   // Only the archive's raster resources may be resolved here. Never forward
   // a raw publisher URL, SVG or srcset into the app's top-level document.
   const raw=node.getAttribute('src')||'';
   const ref=mediaContext&&raw&&!/^(?:blob:|data:)/i.test(raw)?splitRef(mediaContext.path,raw):null;
   if(ref&&!ref.external&&/\.(?:png|jpe?g|gif|webp|avif|bmp)$/i.test(ref.path)){
    if((mediaContext.seen||0)>=FOLIO_NOTE_MEDIA_LIMIT){truncated=true;return;}
    mediaContext.seen=(mediaContext.seen||0)+1;
    if(alt.length>maxText-length){alt=alt.slice(0,maxText-length);truncated=true;}length+=alt.length;
    const entry=zipFile(mediaContext.zip,ref.path),size=entry?._data?.uncompressedSize;
    const key=entry?.name||ref.path,already=mediaContext.keys.has(key);
    if(mediaContext.jobs.length<FOLIO_NOTE_MEDIA_LIMIT&&Number.isSafeInteger(size)&&size>0&&(already||mediaContext.bytes+size<=FOLIO_NOTE_MEDIA_BYTES)){
     if(!already){mediaContext.keys.add(key);mediaContext.bytes+=size;}
     const slot=document.createElement('span');slot.className='folio-note-media';slot.setAttribute('aria-busy','true');
     const status=document.createElement('span');status.className='folio-note-media-status';status.setAttribute('role','status');status.textContent=alt?'Loading illustration: '+alt:'Loading illustration…';slot.append(status);
     const img=document.createElement('img');img.alt=alt;img.decoding='async';img.hidden=true;slot.append(img);parent.append(slot);
     mediaContext.jobs.push({key,slot,status,img,alt});return;
    }
    const hint=document.createElement('span');hint.className='folio-note-media-status';hint.textContent=alt?'Illustration unavailable in preview: '+alt:'Illustration unavailable in preview. Open the full note.';parent.append(hint);return;
   }
   if(/^(?:blob:|data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,)/i.test(src)){
    const img=document.createElement('img');img.src=src;img.alt=alt;img.decoding='async';img.loading='lazy';parent.append(img);
   }else if(alt){const part=alt.slice(0,maxText-length);length+=part.length;if(part.length<alt.length)truncated=true;parent.append(document.createTextNode(part));}
   return;
  }
  // Keep meaningful link labels as inert text; omit only known return markers.
  if(name==='A'&&(/(?:^|\s)(?:backlink|doc-backlink)(?:\s|$)/i.test(folioEpubType(node)+' '+(node.getAttribute('role')||''))||/^[↩↵←↑⤴⤶⮐]+[\uFE0E\uFE0F]*$/.test(node.textContent.trim())))return;
  const tag=tagMap[name]||'span',el=document.createElement(tag);parent.append(el);
  if(tag==='td'||tag==='th'){
   for(const attr of ['colspan','rowspan']){const v=Number(node.getAttribute(attr));if(Number.isInteger(v)&&v>=1&&v<=20)el.setAttribute(attr,String(v))}
   if(tag==='th'&&/^(row|col|rowgroup|colgroup)$/.test(node.getAttribute('scope')||''))el.setAttribute('scope',node.getAttribute('scope'));
  }
  for(const ch of node.childNodes){if(nodes>=maxNodes||length>=maxText){truncated=true;break;}append(ch,el,depth+1)}
 }
 // Preserve inline emphasis and paragraph breaks; strip all EPUB event handlers/URLs.
 for(const n of source.childNodes){if(nodes>=maxNodes||length>=maxText){truncated=true;break;}append(n,output);}
 const container=document.createElement('div');container.append(output);
 if(truncated){const hint=document.createElement('p');hint.className='folio-note-truncated';hint.textContent='Preview shortened. Open the note in the book to read the full text.';container.append(hint);}
 return container;
}
// Internal layout is not navigation. Retain only a live, visible reference.
// Use a visible fragment rather than the bounding box of a wrapped note link.
function folioNoteVisibleRect(anchor,doc,frameRect,view){
 if(!anchor?.isConnected||anchor.ownerDocument!==doc||!doc?.defaultView)return null;
 const inner=doc.defaultView;
 const left=Math.max(frameRect.left,view.left),top=Math.max(frameRect.top,view.top);
 const right=Math.min(frameRect.left+inner.innerWidth,frameRect.right,view.right),bottom=Math.min(frameRect.top+inner.innerHeight,frameRect.bottom,view.bottom);
 if(right<=left||bottom<=top)return null;
 try{
  for(const r of anchor.getClientRects()){
   if(!(r.width>0&&r.height>0)||![r.left,r.right,r.top,r.bottom].every(Number.isFinite))continue;
   const x=Math.max(left,frameRect.left+r.left),y=Math.max(top,frameRect.top+r.top);
   const endX=Math.min(right,frameRect.left+r.right),endY=Math.min(bottom,frameRect.top+r.bottom);
   if(endX>x&&endY>y)return {left:x,top:y,right:endX,bottom:endY};
  }
 }catch{/* Stale iframe geometry is not evidence that the note is visible. */}
 return null;
}
function folioNoteAnchorVisible(anchor,doc){
 return !!folioNoteVisibleRect(anchor,doc,$('readerFrame').getBoundingClientRect(),folioWordViewport());
}
function folioReconcileNotePreview(doc){
 if(notePreview.pending&&!folioNoteAnchorVisible(notePreview.pending,doc))cancelPendingNotePreview();
 if(!$('folioNotePopup').hidden&&!positionNotePopup(notePreview.link)){
  notePreview.link=null;folioClearNotePopupContent();cancelNoteHoverClose();
 }
}
function positionNotePopup(anchor){
 const frame=$('readerFrame'),view=folioWordViewport(),p=$('folioNotePopup');
 const rect=folioNoteVisibleRect(anchor,frame.contentDocument,frame.getBoundingClientRect(),view);
 if(!rect)return false;
 const gap=11,pad=Math.min(12,Math.max(0,(Math.min(view.width,view.height)-1)/2));
 p.style.maxWidth=Math.max(1,view.width-2*pad)+'px';
 p.style.setProperty('--folio-note-visible-height',Math.max(1,view.height-2*pad)+'px');
 p.style.left='0px';p.style.top='0px';
 const {left:x,top:yTop,bottom:yBottom,right:xEnd}=rect,w=p.offsetWidth,h=p.offsetHeight;
 const clampX=v=>clamp(v,view.left+pad,Math.max(view.left+pad,view.right-w-pad));
 const clampY=v=>clamp(v,view.top+pad,Math.max(view.top+pad,view.bottom-h-pad));
 let left=clampX(x-w/3),top;
 if(yBottom+gap+h<=view.bottom-pad)top=yBottom+gap;
 else if(yTop-gap-h>=view.top+pad)top=yTop-gap-h;
 else if(view.width>=740&&xEnd+gap+w<=view.right-pad){left=xEnd+gap;top=clampY((yTop+yBottom-h)/2)}
 else if(view.width>=740&&x-gap-w>=view.left+pad){left=x-gap-w;top=clampY((yTop+yBottom-h)/2)}
 else top=clampY(view.bottom-yBottom>yTop-view.top?yBottom+gap:yTop-gap-h);
 p.style.left=clampX(left)+'px';p.style.top=clampY(top)+'px';return true;
}
// Attach only to the same mounted popup. Asset requests are shared with the
// chapter cache, but stale preview callbacks must never mutate a newer note.
async function folioLoadNoteMedia(context,anchor,book){
 const current=job=>book===state.book&&folioZipSessionCurrent(context.zip,context.loadToken)&&notePreview.link===anchor&&!$('folioNotePopup').hidden&&job.slot.isConnected;
 await folioRunResourceJobs((function*(){for(const job of context.jobs)yield async()=>{
  if(!current(job))return;
  const {slot,status,img,alt}=job;
  const reposition=()=>{if(current(job))positionNotePopup(anchor);};
  const fail=()=>{if(!current(job))return;img.hidden=true;img.removeAttribute('src');slot.setAttribute('aria-busy','false');status.hidden=false;status.textContent=alt?'Could not load illustration: '+alt:'Could not load illustration. Open the full note.';reposition();};
  try{
   const url=await assetURL(job.key,context.zip);
   if(!current(job))return;
   if(!url){fail();return;}
   // src is installed immediately, so the existing popup asset sweep sees it.
   img.addEventListener('load',()=>{if(!current(job))return;img.hidden=false;status.hidden=true;slot.setAttribute('aria-busy','false');reposition();},{once:true});
   img.addEventListener('error',fail,{once:true});img.src=url;
  }catch{fail();}
 };})(),()=>context.jobs.some(current),2);
}
function folioBuildResolvedNoteFragment(resolved,ref){
 const mediaContext={path:resolved.isSameDoc?ref.path:(zipFile(state.zip,ref.path)?.name||ref.path),zip:state.zip,loadToken:state.loadToken,jobs:[],keys:new Set(),bytes:0};
 const content=buildNoteContent(resolved.note,mediaContext);
 if(!content.textContent.trim()&&!content.querySelector('img,math'))return null;
 return {content,mediaContext,note:resolved.note};
}
function folioResolveWordLinkNoteSync(a){
 if(!state.book||!a?.isConnected)return null;
 const path=state.spine[state.chapter]?.path;
 const ref=splitRef(path,a.getAttribute('data-book-href'));
 if(ref.external||!ref.hash)return null;
 const resolved=folioResolveNoteSync(ref.path,ref.hash);
 if(!resolved)return null;
 const built=folioBuildResolvedNoteFragment(resolved,ref);
 return built?{content:built.content,ref,anchor:a}:null;
}
async function folioResolveWordLinkNote(a){
 const sync=folioResolveWordLinkNoteSync(a);
 if(sync)return sync;
 if(!state.book||!a?.isConnected)return null;
 const path=state.spine[state.chapter]?.path;
 const ref=splitRef(path,a.getAttribute('data-book-href'));
 if(ref.external||!ref.hash)return null;
 const resolved=await folioResolveNoteAsync(ref.path,ref.hash);
 if(!resolved)return null;
 const built=folioBuildResolvedNoteFragment(resolved,ref);
 return built?{content:built.content,ref,anchor:a}:null;
}
function folioOpenWordLookupFromAnchor(a){
 const base=folioLinkBaseText(a).replace(/\u2019/g,"'");
 if(!/^[A-Za-z][A-Za-z'-]{0,63}$/.test(base))return false;
 const rb=a.querySelector('rb')||a;
 const rect=rb.getBoundingClientRect();
 if(!rect||(!rect.width&&!rect.height))return false;
 hideNotePopup();
 const speechEl=typeof clickedSpeechBlock==='function'?clickedSpeechBlock(a):null;
 const firstText=docFirstBaseTextNode(a);
 showWordLookup(base,rect,$('readerFrame'),{
  bookNoteAnchor:a,
  sourceEl:speechEl,
  sourceNode:firstText,
  sourceOffset:0
 });
 return true;
}
function docFirstBaseTextNode(el){
 const doc=el?.ownerDocument;if(!doc)return null;
 const w=doc.createTreeWalker(el,NodeFilter.SHOW_TEXT,{
  acceptNode(n){return n.parentElement?.closest('rt,rp,script,style')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT;}
 });
 return w.nextNode();
}
async function openNotePreview(a){
 if(!state.book||!a?.isConnected||a.ownerDocument!==$('readerFrame').contentDocument){
  if(notePreview.pending===a)cancelPendingNotePreview();return false;
 }
 const token=++notePreview.request,book=state.book,path=state.spine[state.chapter]?.path;
 notePreview.pending=a;
 try{
  const ref=splitRef(path,a.getAttribute('data-book-href'));
  if(ref.external||!ref.hash)return false;
  const resolved=folioResolveNoteSync(ref.path,ref.hash)||await folioResolveNoteAsync(ref.path,ref.hash);
  if(token!==notePreview.request||book!==state.book||!resolved||!folioNoteAnchorVisible(a,$('readerFrame').contentDocument))return false;
  const built=folioBuildResolvedNoteFragment(resolved,ref);
  if(!built)return false;
  const {content,mediaContext,note}=built;
  if(!$('folioWordCard').hidden)return false;
  const wordRef=a.hasAttribute('data-folio-word-ref');
  const label=wordRef?'Word note':(/endnote/i.test(folioEpubType(note))?'Endnote':'Footnote');
  const marker=(wordRef?folioLinkBaseText(a):a.textContent.trim()).replace(/[\[\]]/g,'').slice(0,24);
  $('folioNoteLabel').textContent=label+(marker?' · '+marker:'');
  const host=$('folioNoteText');host.replaceChildren(...content.childNodes);
  if(wordRef){
   const bar=document.createElement('div');bar.className='folio-note-word-actions';
   const btn=document.createElement('button');btn.type='button';btn.className='folio-note-word-btn';
   btn.textContent='Pronunciation & full dictionary';
   btn.addEventListener('click',()=>folioOpenWordLookupFromAnchor(a));
   bar.append(btn);host.append(bar);
  }
  const popup=$('folioNotePopup'),wasHidden=popup.hidden;
  if(wasHidden){popup.classList.remove('is-open');popup.style.visibility='hidden';popup.hidden=false;}
  popup.scrollTop=0;notePreview.link=a;
  if(!positionNotePopup(a)){notePreview.link=null;folioClearNotePopupContent();return false;}
  if(wasHidden){popup.style.visibility='';popup.classList.add('is-open');}
  if(mediaContext.jobs.length)void folioLoadNoteMedia(mediaContext,a,book).catch(err=>console.warn('Cannot load note illustrations',err));
  return true;
 }catch(err){console.warn('Cannot preview EPUB note',err);return false}
 finally{if(token===notePreview.request){
  notePreview.pending=null;
  // A failed new preview must not leave the previous note on screen.
  if(notePreview.link&&notePreview.link!==a){notePreview.link=null;folioClearNotePopupContent();cancelNoteHoverClose();}
 }}
}
// Standard footnotes jump on click; inline word-gloss links open the unified
// dictionary & pronunciation card (with the book's own gloss embedded).
function handleNoteClick(event){
 const a=event.target.closest?.('a[data-folio-note-ref]');
 if(!a)return;
 if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
 if(a.ownerDocument?.getSelection()?.toString().trim())return;
 event.preventDefault();event.stopImmediatePropagation();
 if(a.hasAttribute('data-folio-word-ref')&&folioOpenWordLookupFromAnchor(a))return;
 const path=state.spine[state.chapter]?.path;
 const ref=splitRef(path,a.getAttribute('data-book-href'));
 hideNotePopup();
 if(!ref.external&&ref.hash)navigateToNoteLocation(ref.path,ref.hash,a);
}
function scheduleNotePreview(a,delay){
 cancelNoteHoverClose();
 if(!$('folioWordCard').hidden)return;
 if(a===notePreview.link&&!$('folioNotePopup').hidden){cancelPendingNotePreview();return;}
 if(a===notePreview.pending)return;
 cancelPendingNotePreview();notePreview.pending=a;
 notePreview.timer=setTimeout(()=>{notePreview.timer=0;void openNotePreview(a)},delay);
}
function handleNotePointerOver(event){
 const a=event.target.closest?.('a[data-folio-note-ref]');
 if(!a||event.pointerType==='touch'||!$('folioWordCard').hidden)return;
 scheduleNotePreview(a,75);
}
function handleNotePointerOut(event){
 const a=event.target.closest?.('a[data-folio-note-ref]');if(!a)return;
 if(a.contains(event.relatedTarget)||a===a.ownerDocument.activeElement)return;
 if(notePreview.pending===a){
  cancelPendingNotePreview();
  if(notePreview.link&&notePreview.link!==a){hideNotePopup();return;}
 }
 if(!notePreview.pending)closeNoteHoverSoon(a);
}
function handleNoteFocusIn(event){
 const a=event.target.closest?.('a[data-folio-note-ref]');if(!a)return;
 scheduleNotePreview(a,120);
}
function handleNoteFocusOut(event){
 const a=event.target.closest?.('a[data-folio-note-ref]');if(!a)return;
 if(notePreview.pending===a){
  cancelPendingNotePreview();
  if(notePreview.link&&notePreview.link!==a){hideNotePopup();return;}
 }
 if(!notePreview.pending)closeNoteHoverSoon(a);
}
// Restore focus first, then cancel its synchronous focus-in preview timer.
function folioDismissNotePreview(restoreFocus=false){
 const origin=notePreview.link;
 if(restoreFocus&&origin?.ownerDocument===$('readerFrame').contentDocument)folioRestorePreviewFocus(origin);
 hideNotePopup();
}
$('folioNoteClose').addEventListener('click',()=>folioDismissNotePreview(true));
$('folioNotePopup').addEventListener('pointerenter',cancelNoteHoverClose);
$('folioNotePopup').addEventListener('pointerleave',()=>closeNoteHoverSoon(notePreview.link));
document.addEventListener('pointerdown',event=>{
 if($('folioNotePopup').hidden||event.target.closest('#folioNotePopup'))return;
 if(event.target.closest('#readerFrame'))return;
 hideNotePopup();
},true);
// The global Escape handler owns dismissal priority. A second listener
// previously hid the note before that handler could consume the key.
$('folioNotePopup').addEventListener('focusin',cancelNoteHoverClose);
$('folioNotePopup').addEventListener('focusout',event=>{
 if(!$('folioNotePopup').contains(event.relatedTarget))closeNoteHoverSoon(notePreview.link);
});
function folioUpdateNoteViewport(){
 if(notePreview.pending||!$('folioNotePopup').hidden)folioReconcileNotePreview($('readerFrame').contentDocument);
}
window.addEventListener('resize',folioUpdateNoteViewport,{passive:true});
window.visualViewport?.addEventListener('resize',folioUpdateNoteViewport,{passive:true});
window.visualViewport?.addEventListener('scroll',folioUpdateNoteViewport,{passive:true});
$('folioNotePopup').addEventListener('load',event=>{
 if(event.target.localName==='img'&&!$('folioNotePopup').hidden)folioUpdateNoteViewport();
},true);
// Prepares neighbors between page turns, bounded and cancellable by book identity.
// Pending timer/idle work is also cancelled when changing books or closing one.
const chapterPrefetch={timer:0,handle:0,version:0};
function cancelNeighborPreparation(){
 folioStopNativeTextWarmScan();
 chapterPrefetch.version++;
 clearTimeout(chapterPrefetch.timer);
 if(chapterPrefetch.handle&&'cancelIdleCallback' in window)cancelIdleCallback(chapterPrefetch.handle);
 chapterPrefetch.timer=0;chapterPrefetch.handle=0;
}
function scheduleNeighborPreparation(index){
 cancelNeighborPreparation();
 const zip=state.zip,load=state.loadToken,generation=chapterPrefetch.version;
 const tasks=(FOLIO_LOW_MEMORY?[index+1]:[index+1,index-1,index+2])
  .filter(n=>n>=0&&n<state.spine.length);
 const begin=async()=>{
  for(const next of tasks){
   // An awaited neighbor may finish after the reader enters the background.
   // Keep its result/adoption path, but do not start another speculative read.
   if(document.visibilityState==='hidden'||zip!==state.zip||load!==state.loadToken||generation!==chapterPrefetch.version)return;
   const path=state.spine[next].path;
   const size=zipFile(zip,path)?._data?.uncompressedSize||0;
   if(size>FOLIO_CHAPTER_PREFETCH_MAX_BYTES||
      folioChapterCacheBytes()>FOLIO_CHAPTER_CACHE_MAX_BYTES*.85)continue;
   if(state.chapterCache.has(path)||state.preparePromises.has(path))continue;
   const context={generation,adoptedToken:null};
   const pending=renderContent(path,null,false,context);
   folioNeighborContexts.set(pending,context);
   state.preparePromises.set(path,pending);
   try{await pending}catch(e){console.debug('Chapter prefetch skipped:',e)}
   finally{if(state.preparePromises.get(path)===pending)state.preparePromises.delete(path)}
  }
 };
 // Never delay the visible page to prepare chapters not yet requested.
 chapterPrefetch.timer=setTimeout(()=>{
  if(zip!==state.zip||load!==state.loadToken||generation!==chapterPrefetch.version)return;
  chapterPrefetch.timer=0;
  if(document.visibilityState==='hidden')return;
  if(typeof requestIdleCallback==='function')chapterPrefetch.handle=requestIdleCallback(()=>{
   if(zip!==state.zip||load!==state.loadToken||generation!==chapterPrefetch.version)return;
   chapterPrefetch.handle=0;void begin();
  },{timeout:1100});
  else void begin();
 },175);
}
// Chapter transitions are double-buffered: loading srcdoc on the visible iframe
// briefly exposes a blank/default-layout document before pagination finishes.
// Keep the current page on screen while a second, invisible iframe loads.
let pendingChapterStage=null;
function cancelPendingChapterStage(){
 if(folioChapterMountJob?.doc===pendingChapterStage?.frame?.contentDocument)folioCancelChapterMount();
 const pending=pendingChapterStage;
 if(pending){pendingChapterStage=null;pending.cancel()}
}
function prepareChapterStage(packet){
 cancelPendingChapterStage();
 const html=typeof packet==='string'?packet:packet.html;
 const preStage=typeof packet==='string'?null:packet.preStage;
 const frame=document.createElement('iframe');
 frame.className='reader-frame folio-staging-frame';
 frame.style.contentVisibility='hidden';
 frame.setAttribute('sandbox','allow-same-origin');
 frame.setAttribute('aria-hidden','true');
 frame.title='Preparing EPUB chapter';
 $('readerFrame').after(frame);
 return new Promise((resolve,reject)=>{
  let settled=false,timer=0;
  const finish=error=>{
   if(settled)return;
   settled=true;clearTimeout(timer);frame.onload=null;frame.onerror=null;
   if(error)reject(error);else resolve(frame);
  };
  pendingChapterStage={frame,preStage,cancel:()=>{frame.remove();finish(new Error('Chapter preparation cancelled'))}};
  // An iframe starts with an empty about:blank document. Its load event
  // must not resolve this request before the requested srcdoc is present.
  const stagedReady=()=>{
   const doc=frame.contentDocument;
   return !!(doc?.URL==='about:srcdoc'&&doc.body&&doc.readyState!=='loading');
  };
  frame.onload=()=>{if(stagedReady())finish()};
  frame.onerror=()=>finish(new Error('Unable to prepare the next chapter'));
  // A very slow stylesheet should not leave navigation pending forever.
  // Never reveal an iframe while its document is still being parsed, or
  // mistake its initial blank document for the requested chapter.
  timer=setTimeout(()=>{
   if(stagedReady())finish();
   else finish(new Error('The next chapter did not finish loading'));
  },3500);
  frame.srcdoc=html;
 });
}
// Suspended live-frame stack: when jumping into a temporary detached glossary
// or footnote section, keep the active chapter's already-paginated, Knuth-Plass-
// typeset iframe parked in DOM so returning (< Back to text or ↩) is instant
// without re-parsing, re-typesetting, or re-paginating.
let folioSuspendedReader=null;
function folioDiscardSuspendedReader(){
 if(!folioSuspendedReader)return;
 const old=folioSuspendedReader;folioSuspendedReader=null;
 try{folioChapterMediaObservers.get(old.frame.contentDocument)?.abort();}catch{}
 try{old.frame.remove();}catch{}
}
function folioResumeSuspendedReader(targetChapter,targetHash=''){
 const s=folioSuspendedReader;
 if(!s)return false;
 const active=$('readerFrame');
 const valid=Boolean(
  active&&s.frame?.isConnected&&s.frame.contentDocument?.body&&
  s.book===state.book&&s.loadToken===state.loadToken&&s.chapter===targetChapter&&
  s.styleKey===readerStyleMemo.key&&
  Math.abs(s.width-active.clientWidth)<=1&&Math.abs(s.height-active.clientHeight)<=1
 );
 folioSuspendedReader=null;
 if(!valid){
  try{folioChapterMediaObservers.get(s.frame.contentDocument)?.abort();}catch{}
  try{s.frame.remove();}catch{}
  return false;
 }
 folioCancelScheduledPagination();
 cancelPendingChapterStage();
 folioHideSelectionBar?.();
 hideNotePopup();
 if(!$('folioWordCard').hidden)hideWordCard();
 const token=++state.renderToken;
 try{folioChapterMediaObservers.get(active.contentDocument)?.abort();}catch{}
 active.remove();
 s.frame.id='readerFrame';
 s.frame.title='EPUB chapter';
 s.frame.inert=false;
 s.frame.removeAttribute('aria-hidden');
 s.frame.classList.remove('folio-suspended-frame');
 state.chapter=s.chapter;
 state.paging={...s.paging};
 state.readingAnchor=s.readingAnchor;
 $('chapterInfo').textContent=`Chapter ${state.chapter+1} / ${state.spine.length}`;
 const doc=s.frame.contentDocument;
 setReadMode(!$('ttsDock').hidden);
 folioObserveChapterMedia(doc,token);
 if(targetHash){
  const node=doc.getElementById(targetHash)||doc.getElementsByName(targetHash)?.[0];
  if(node){goToElement(node);folioFlashJumpTarget?.(node);}
 }else{
  updateProgressUI(pageFraction(),overallProgress(state.chapter,pageFraction()));
 }
 renderTOC();setButtonState();saveProgress();
 return true;
}
function commitChapterStage(frame,suspendPrior=false){
 if(pendingChapterStage?.frame!==frame)return false;
 if(!$('folioWordCard').hidden)hideWordCard();
 folioCancelScheduledPagination();
 const prior=$('readerFrame');
 const canSuspend=Boolean(suspendPrior&&!folioSuspendedReader&&prior&&state.book&&state.chapter>=0&&!state.spine[state.chapter]?.folioDetached&&!folioChapterMountJob);
 if(!canSuspend){
  if(!suspendPrior)folioDiscardSuspendedReader();
  folioChapterMediaObservers.get(prior.contentDocument)?.abort();
  folioSetPageIndexPending(prior.contentDocument,false);
 }
 // A held key may originate in the old iframe. Transfer keyboard focus to the
 // new frame only for that active reading interaction, never for a mouse turn.
 const restoreKeyFocus=!!folioHeldNav.key&&document.activeElement===prior;
 prior.removeAttribute('id');
 frame.id='readerFrame';
 frame.title='EPUB chapter';
 frame.removeAttribute('aria-hidden');
 frame.classList.remove('folio-staging-frame');
 frame.style.removeProperty('content-visibility');
 pendingChapterStage=null;
 if(canSuspend){
  prior.inert=true;
  prior.setAttribute('aria-hidden','true');
  prior.classList.add('folio-suspended-frame');
  folioSuspendedReader={
   frame:prior,book:state.book,loadToken:state.loadToken,
   chapter:state.chapter,paging:{...state.paging},readingAnchor:state.readingAnchor,
   styleKey:readerStyleMemo.key,width:frame.clientWidth,height:frame.clientHeight
  };
 }else{
  prior.remove();
 }
 if(restoreKeyFocus)frame.focus({preventScroll:true});
 // The web font often finishes in the hidden staging iframe. Refresh the
 // visible status after it becomes the active reader frame.
 queueMicrotask(folioUpdateChineseFontStatus);
 return true;
}
// One font-readiness deadline per staged chapter, rather than two sequential
// timeouts. The font loader may continue after the deadline; its loadingdone
// handler will recalculate pagination while retaining the reading anchor.
// Warm only a couple of illustrations near the beginning of the chapter.
// This runs on the invisible staged iframe while font readiness is pending:
// decoding never becomes a mandatory dependency of chapter navigation.
// A DOM-order cap avoids decoding distant/huge illustrations in long books.
// Choose the same column topology as paginateChapter *before* the first
// expensive getComputedStyle call on the hidden staging iframe. On large
// displays, the default two columns caused an unnecessary full multicolumn
// layout before the real three-column measurement. This is only a hint;
// paginateChapter still measures authoritative widths and may override it.
// A tightly guarded fast path for uninterrupted, plain-prose chapters.
// A physically continuous multicolumn text flow cannot contain an empty
// interior spread unless a publisher break/complex block interferes. The
// expensive glyph-by-glyph occupied-spread scan remains mandatory otherwise.
const folioContiguousProseChapters=new WeakMap();
const folioDeferredNativeJustification=new WeakMap();
// v95.45: Only genuinely unstyled, direct-child prose can be temporarily
// shortened for its FIRST paint. Publisher breaks, floats, inline styling,
// semantic anchors, notes, spans and mixed layouts never enter this path.
// Test the WHOLE source tree: the previous 800-paragraph compositor ceiling
// must not disqualify exactly the very-long chapters which need this most.
const folioProseSourceInfo=new WeakMap();
// A portable source-coordinate certificate is not a native-layout shortcut.
// Extended styled prose must remain restorable when the trial resets to off.
const folioExtendedSourceInfo=new WeakMap();
// Trial-only native preview followed by a single full-chapter quality transaction.
const folioAtomicContainerQuality=new WeakSet();
function folioSourceCoordinateInfo(doc){const info=folioProseSourceInfo.get(doc)||folioExtendedSourceInfo.get(doc);return info?.hasAnchorIds?null:info;}
// Coordinate certificates do NOT certify fragmentation or font policy.
// A bounded tree descriptor records prose leaves in document order without
// flattening author containers. A tree witness prevents interpreting a saved
// branching coordinate against a different chapter shape or plain-prose path.
const folioCoordinateTreeBindings=new WeakMap();
const folioCoordinateTags={p:'p',h1:'1',h2:'2',h3:'3',h4:'4',h5:'5',h6:'6'};
function folioCoordinateVisibleElement(el){return el.namespaceURI==='http://www.w3.org/1999/xhtml'&&
 !el.hasAttribute('hidden')&&el.getAttribute('aria-hidden')!=='true'&&!el.hasAttribute('data-folio-popup-note');}
// Strict live-preview validation shares the coordinate walk. The source
// and general restoration grammars remain independent of this extra check.
function folioLivePreviewElementAllowed(el){
 return el.localName==='span'?el.className==='folio-latin'&&el.attributes.length===1&&!el.childElementCount:folioTrialPlainAttrs(el);
}
function folioWalkCoordinateTree(body,bind=false,preview=false,strictLive=false,expectedPrefix=null,bindingOnly=false){
 if(!body)return null;
 // A live-prefix caller already has an authoritative source witness.
 // Reject invalid counts before walking and compare each leaf in order.
 if(expectedPrefix&&(!Number.isSafeInteger(expectedPrefix.count)||expectedPrefix.count<0||
    expectedPrefix.count>expectedPrefix.lengths?.length||expectedPrefix.count>expectedPrefix.hashes?.length||
    !expectedPrefix.lengths||!expectedPrefix.hashes))return null;
 // A valid coordinate tree must have at least one direct container. The
 // grammar only descends through section/div, never through prose leaves.
 // Reject flat chapters before hashing thousands of ineligible leaves.
 let hasContainer=false;
 for(let el=body.firstElementChild;el;el=el.nextElementSibling){
  if(el.localName==='section'||el.localName==='div'){hasContainer=true;break;}
 }
 if(!hasContainer)return null;
 // Live bindings consume only nodes and the verified tree proof. The
 // source already owns the ordered lengths/hashes; do not duplicate them
 // or calculate source-only wrapper metadata during a binding walk.
 const compact=!!(bindingOnly&&bind&&!preview&&expectedPrefix);
 const shape=[],lengths=compact?null:[],hashes=compact?null:[],nodes=[];
 const parents=bind&&(!compact||!strictLive)?[]:null;
 let leafCount=0,wrappers=0,hash=2166136261,chars=0;
 let previewOK=preview&&folioTrialPlainAttrs(body),previewHan='',previewHanCrossesLeaf=false,previewTopCount=0,previewASCII=true;
 const previewCounts=[],cap=FOLIO_LOW_MEMORY?64:96;
 const topCut=depth=>{if(previewOK&&depth===0){previewTopCount++;if(leafCount<=cap)previewCounts.push(leafCount);}};
 const mix=n=>{hash=Math.imul(hash^(n>>>0),16777619)>>>0;};
 function visit(root,depth){
  if(!root.childElementCount)return false;
  if(parents)parents.push(root);
  // As in the flat certificate, validate separators during the same walk.
  for(let el=root.firstChild;el;el=el.nextSibling){
   if(el.nodeType!==Node.ELEMENT_NODE){
    if(el.nodeType!==Node.TEXT_NODE||/[^\t\n\r ]/u.test(el.nodeValue||''))return false;
    continue;
   }
   if(!folioCoordinateVisibleElement(el)||(strictLive&&!folioLivePreviewElementAllowed(el)))return false;
   const tag=el.localName;
   if(previewOK&&!folioTrialPlainAttrs(el))previewOK=false;
   if(tag==='section'||tag==='div'){
    if(depth>=4||++wrappers>4096)return false;
    const code=tag==='section'?'s':'d';shape.push(code);mix(code.charCodeAt(0));
    if(!visit(el,depth+1))return false;
    shape.push(')');mix(41);topCut(depth);continue;
   }
   const code=Object.hasOwn(folioCoordinateTags,tag)?folioCoordinateTags[tag]:null;
   if(!code||leafCount>=100000||(expectedPrefix&&leafCount>=expectedPrefix.count))return false;
   if(el.childElementCount)for(const node of el.querySelectorAll('*')){
    if(!folioCoordinateVisibleElement(node)||!['em','strong','i','b','span'].includes(node.localName)||(strictLive&&!folioLivePreviewElementAllowed(node)))return false;
   }
   const first=el.firstChild;
   const text=first?.nodeType===Node.TEXT_NODE&&first===el.lastChild?first.nodeValue:el.textContent;
   if(!text.trim()||text.length>8192||(expectedPrefix&&text.length!==expectedPrefix.lengths[leafCount]))return false;
   if(previewOK){
    // Reject structural/length failures before scanning the repertoire.
    // Before the first Han sample, printable ASCII is already sufficient
    // for the preview grammar and cannot supply a Han sample. After a
    // sample is found, the existing single broad validation is enough.
    previewOK=el.childNodes.length===1&&first.nodeType===Node.TEXT_NODE&&text.length<=2200&&(tag!=='p'||text.length>=45);
    if(previewOK){
     const leafASCII=!previewHan&&/^[\x20-\x7e\t\r\n]*$/.test(text);
     previewOK=leafASCII||/^[\x20-\x7e\t\r\n\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff\u2013-\u2014\u2018-\u2019\u201c-\u201d\u2026\u3000-\u3003\u3008-\u3011\u3014-\u301f\u3400-\u9fff\uff01\uff08\uff09\uff0c\uff0e\uff1a\uff1b\uff1f]+$/.test(text);
     if(previewOK&&!previewHan&&!leafASCII){
      previewASCII=false;
      const m=folioHanSampleMatch(text);
      if(m){previewHan=m[0];previewHanCrossesLeaf=folioHanSampleCount(m[0])<12&&m.index+m[0].length===text.length;}
     }
    }
    chars+=text.length;
   }
   const leafHash=folioSourceTextHash(text);
   if(expectedPrefix&&leafHash!==expectedPrefix.hashes[leafCount])return false;
   shape.push(code);
   if(!compact){lengths.push(text.length);hashes.push(leafHash);}
   mix(code.charCodeAt(0));mix(text.length);mix(leafHash);
   leafCount++;
   if(bind)nodes.push(el);topCut(depth);
  }
  return true;
 }
 if(!visit(body,0)||!wrappers||(expectedPrefix&&leafCount!==expectedPrefix.count))return null;
 if(compact)return {shape:shape.join(''),hash,nodes,parents};
 const path=[];let root=body;
 while(root.childElementCount===1&&['section','div'].includes(root.firstElementChild.localName)){
  root=root.firstElementChild;path.push(root.localName);
 }
 const single=path.length===wrappers;
 // Single-chain chapters can retain their existing ancestors in the prefix;
 // their deepest wrapper contains only certified leaves. Tail units then
 // belong to that same wrapper, not to body. Never synthesize wrapper copies.
 const previewInner=single&&previewOK&&path.length>0;
 if(previewInner){
  previewCounts.length=0;previewTopCount=root.childElementCount;
  for(let n=1;n<=Math.min(cap,previewTopCount);n++)previewCounts.push(n);
 }
 const previewCertified=previewOK&&chars>=75000&&lengths.length>=480&&previewCounts.some(n=>n>=24);
 return {shape:shape.join(''),lengths,hashes,hash,nodes,parents,path:single?path:null,
  nativePreviewCounts:previewCertified?previewCounts:null,previewTopCount,previewInner:previewCertified&&previewInner,
  previewHan:previewCertified?(previewHanCrossesLeaf?folioFirstHanSample(body):previewHan):'',previewASCII:previewCertified&&previewASCII};
}
function folioInspectContainerCoordinates(body,preview=false){
 const d=folioWalkCoordinateTree(body,false,preview);if(!d)return null;
 // Standard quality staging is deliberately narrower than native container
 // staging: one attribute-free wrapper chain, plain P leaves, and a
 // full-source dense primer proof. The native preview grammar already
 // excludes bidi controls, unsupported scripts and rich inline content.
 // Han and mixed prose also have a full-source sample before fonts load.
 // Plain path has no heading or sibling wrapper boundaries; no append-only certificate.
 let standardQualityPrefix=!!(d.nativePreviewCounts&&d.previewInner&&/^[ds]+p+\)+$/.test(d.shape)&&
  d.lengths.every(n=>n>=50&&n<=2100)&&d.lengths.slice(0,FOLIO_INITIAL_PROSE_LIMIT).reduce((a,b)=>a+b,0)>=16000&&
  (d.previewHan||d.previewASCII));
 // Reuse the flat source grammar on the deepest wrapper, but never
 // export its flat continuity or append certificates. The rich path is
 // Attribute-free ancestors, dense primer and no publisher CSS.
 // Han rich sources use the full chapter sample, but not the detached
 // plain-tail marker/measurement optimization.
 let standardRich=null;
 if(preview&&!standardQualityPrefix&&d.path?.length&&folioTrialPlainAttrs(body)){
  let root=body,valid=true;
  for(const tag of d.path){
   root=root.firstElementChild;
   if(root?.localName!==tag||root.attributes.length){valid=false;break;}
  }
  if(valid&&root.childElementCount===d.lengths.length){
   const alphabet={};
   const r=folioInspectPreparedProse(root,'',false,alphabet);
   const ascii=!!r&&alphabet.asciiText;
   // Full-width letters/digits may be normalized by script wrapping and
   // would invalidate the exact source-coordinate witness.
   const han=!!r?.hanSample&&alphabet.mixedText&&!alphabet.fullWidthLatin;
   if(r&&(r.hasHeading||r.hasAnchorIds||r.richInline)&&(ascii||han)&&
      !root.querySelector('[class]')&&
      (r.richInline?r.standardEmphasisPrefix:r.hasAnchorIds?(r.anchorQualitySafe||r.anchorHanPrefixSafe):true)&&
      r.lengths.every((n,i)=>(r.hasHeading&&i===0)||(n>=50&&n<=2100))){
    // Dense primer is guaranteed for plain leaves by the length bound;
    // rich leaves use the existing full-source dense proof.
    standardRich=r;standardQualityPrefix=true;
   }
  }
 }
 const richCounts=standardRich?Object.freeze(Array.from({length:Math.min(FOLIO_LOW_MEMORY?64:96,d.lengths.length)},(_,i)=>i+1)):null;
 return Object.freeze({blocks:d.lengths.length,lengths:Object.freeze(d.lengths),hashes:Object.freeze(d.hashes),coordinateShape:d.shape,
  coordinateHash:d.hash,coordinateTree:d.hash,...(standardQualityPrefix?{standardQualityPrefix:true}:{}),...(d.nativePreviewCounts?{nativePreviewCounts:Object.freeze(d.nativePreviewCounts),previewTopCount:d.previewTopCount,previewInner:d.previewInner,previewHan:d.previewHan}:{}),...(standardRich?{standardRichPrefix:true,standardPreviewCounts:richCounts,standardHeading:standardRich.hasHeading,standardAnchorIds:!!standardRich.hasAnchorIds,previewInner:true,previewTopCount:d.lengths.length,previewHan:standardRich.hanSample||''}:{}),...(d.path?{containerPath:Object.freeze(d.path)}:{})});
}
function folioCoordinateInvalidate(record){
 record.invalid=true;
 // A failed observation setup or read must not leave a partially installed
 // observer retaining the document. Clear both independently before fallback.
 try{record.observer?.disconnect();}catch{}
 try{record.visibilityObserver?.disconnect();}catch{}
 record.nodes=[];record.ordinals=new WeakMap();record.normalizedHashes?.clear();
}
function folioCoordinateMutations(record,records){
 // Only container child lists, their separator text nodes, and visibility
 // attributes are observed. Generated inline spans never enqueue child-list
 // or character-data records for this coordinate binding.
 if(records.length)folioCoordinateInvalidate(record);
}
function folioCoordinateTreeBinding(doc,info){
 if(!doc?.body||!info?.coordinateShape)return null;
 let record=folioCoordinateTreeBindings.get(doc);
 if(record?.info===info){
  if(record.body!==doc.body)folioCoordinateInvalidate(record);
  try{
   if(!record.invalid)folioCoordinateMutations(record,record.observer.takeRecords());
   if(!record.invalid)folioCoordinateMutations(record,record.visibilityObserver.takeRecords());
  }catch{folioCoordinateInvalidate(record);}
  return record.invalid?null:record;
 }
 if(record)folioCoordinateInvalidate(record);
 // The complete source uses the same ordered leaf witness as a live prefix,
 // but keeps the general restoration grammar and the exact whole-tree proof.
 // Reject changed text during the walk, not after hashing every paragraph.
 const live=folioWalkCoordinateTree(doc.body,true,false,false,{count:info.blocks,lengths:info.lengths,hashes:info.hashes},true);
 if(!live||live.shape!==info.coordinateShape||live.hash!==info.coordinateHash)return null;
 const ordinals=new WeakMap();live.nodes.forEach((el,i)=>ordinals.set(el,i));
 record={info,body:doc.body,nodes:live.nodes,ordinals,normalizedHashes:new Map(),invalid:false};
 try{
  record.observer=new MutationObserver(records=>folioCoordinateMutations(record,records));
  for(const parent of live.parents){
   record.observer.observe(parent,{childList:true});
   for(const node of parent.childNodes)if(node.nodeType===Node.TEXT_NODE)record.observer.observe(node,{characterData:true});
  }
  record.visibilityObserver=new MutationObserver(records=>folioCoordinateMutations(record,records));
  record.visibilityObserver.observe(record.body,{subtree:true,attributes:true,
   attributeFilter:['hidden','aria-hidden','data-folio-popup-note']});
 }catch{folioCoordinateInvalidate(record);return null;}
 folioCoordinateTreeBindings.set(doc,record);return record;
}
function folioCoordinateRoot(doc,info){return doc?.body||null;}
function folioCoordinateBlockTag(el,info){return info.coordinateShape?/^p$|^h[1-6]$/.test(el.localName):['p','h1'].includes(el.localName);}
// Repeated saves on large chapters no longer scan the entire live collection.
// A weak map never retains detached blocks; check the current ordinal before
// using it. Changes after the requested slot need not rebuild the index.
const folioCoordinateOrdinals=new WeakMap();
function folioCoordinateOrdinal(root,el){
 const children=root.children,count=root.childElementCount;
 if(count<256)return Array.prototype.indexOf.call(children,el);
 const record=folioCoordinateOrdinals.get(root),index=record?.map.get(el);
 if(index!==undefined&&children[index]===el)return index;
 // A first-page location rarely needs a complete chapter index.
 for(let i=0;i<32;i++)if(children[i]===el)return i;
 // Extend only a bounded suffix. Old entries are still merely hints,
 // so even growth caused by an insertion before the tail is safe.
 if(record&&count>record.count&&count-record.count<=1024){
  for(let j=record.count;j<count;j++){const child=children[j];if(child)record.map.set(child,j);}
  record.count=count;
  const added=record.map.get(el);
  if(added!==undefined&&children[added]===el)return added;
 }
 const map=new WeakMap();let i=0;for(const child of children)map.set(child,i++);
 folioCoordinateOrdinals.set(root,{map,count:i});return map.get(el)??-1;
}
const folioChapterMountStats={staged:0,completed:0,forced:0,cancelled:0,skipped:0};
let folioChapterMountJob=null;
function folioInspectPlainProse(doc){
 if(folioProseSourceInfo.has(doc))return folioProseSourceInfo.get(doc);
 const body=doc?.body,children=body?.children;
 if(!children||body.childElementCount<480||folioIsFixedPage(doc))return null;
 const safeAttrs=el=>folioTrialPlainAttrs(el);
 if(!safeAttrs(body)||doc.documentElement.hasAttribute('style')||
    doc.documentElement.hasAttribute('dir'))return null;
 // Don't enter if the EPUB provides *any* CSS rule: the rule might create
 // breaks or affect a detached node's size. Folio's own styles are exempt.
 for(const sheet of doc.styleSheets){
  if(sheet.ownerNode?.id?.startsWith('folio'))continue;
  try{if(sheet.cssRules?.length)return null}catch{return null}
 }
 let paragraphs=0,characters=0,hanSample='',firstHanIndex=-1,hanAtBoundary=false;
 let i=-1;
 for(let el=body.firstChild;el;el=el.nextSibling){
  if(el.nodeType!==Node.ELEMENT_NODE){
   if(el.nodeType!==Node.TEXT_NODE||/[^\t\n\r ]/u.test(el.nodeValue||''))return null;
   continue;
  }
  i++;
  if(el.tagName==='H1'&&i===0&&safeAttrs(el)&&el.childNodes.length===1&&
     el.firstChild?.nodeType===Node.TEXT_NODE){
   const match=folioHanSampleMatch(el.firstChild.nodeValue||'');
   if(match){hanSample=match[0];firstHanIndex=i;hanAtBoundary=folioHanSampleCount(hanSample)<12&&match.index+hanSample.length===el.firstChild.nodeValue.length;}
   continue;
  }
  if(el.tagName!=='P'||!safeAttrs(el)||el.childNodes.length!==1||
     el.firstChild.nodeType!==Node.TEXT_NODE)return null;
  const value=el.firstChild.nodeValue||'';
  if(value.length<45||value.length>2200||/[\u0590-\u08ff\u202a-\u202e]/u.test(value))return null;
  paragraphs++;characters+=value.length;
  // Read this from the COMPLETE source before the tail is detached. Otherwise
  // folioChineseTextSample caches an English-only preview as if it represented
  // the whole chapter; Chinese text introduced later would never be wrapped.
  if(!hanSample){const match=folioHanSampleMatch(value);if(match){hanSample=match[0];firstHanIndex=i;hanAtBoundary=folioHanSampleCount(hanSample)<12&&match.index+hanSample.length===value.length;}}
 }
 if(paragraphs<480||characters<75000)return null;
 const info={blocks:children.length,paragraphs,characters,firstHanIndex};
 folioProseSourceInfo.set(doc,info);
 folioChapterHanSamples.set(body,hanAtBoundary?folioFirstHanSample(body):hanSample);
 // The last-glyph fast path can be used even with KP disabled: there are
 // no publisher-controlled breaks and the DOM remains a continuous flow.
 folioContiguousProseChapters.set(doc,{blocks:info.blocks});
 return info;
}
// Pause detached parsing without discarding already materialized nodes.
// A generation ticket also fences callbacks already queued by the browser.
function folioCancelChapterMountCallbacks(job){
 job.mountTicket=null;job.tailTicket=null;
 if(job.raf1)cancelAnimationFrame(job.raf1);
 if(job.raf2)cancelAnimationFrame(job.raf2);
 job.raf1=job.raf2=0;
 if(job.idle!==null){
  if(job.usesIdle&&typeof cancelIdleCallback==='function')cancelIdleCallback(job.idle);
  else clearTimeout(job.idle);
 }
 job.idle=null;job.usesIdle=false;
}
function folioCancelChapterMount(){
 const job=folioChapterMountJob;
 if(!job)return;
 folioDropContainerPreviewBinding(job);
 folioChapterMountJob=null;
 folioCancelChapterMountCallbacks(job);
 // A cancelled chapter was already superseded or closed. Do not reattach
 // its detached nodes to a stale/removed iframe or resurrect a book.
 folioChapterMountStats.cancelled++;
}
// Choose enough source glyphs for a couple of complete physical spreads.
// The 96-block maximum avoids bringing the entire enormous chapter into the
// first layout. A short paragraph counts much less than a long one; narrow
// screens avoid unnecessary overfetch. Actual browser coverage is checked
// after pagination and extended *before* the iframe becomes readable.
function folioProsePreviewCount(doc,info,frameWidth,frameHeight,deferQuality=false){
 // The Knuth–Plass first-spread solver is sensitive to too-short source
 // prefixes: it can spend a long time probing incomplete native columns and
 // disturb its final progressive cache. Retain the proven v95.45 budget until
 // an independently verified incremental KP solver is available.
 if(state.settings.qualityWrap&&!deferQuality)return FOLIO_LOW_MEMORY?64:96;
 const plan=folioColumnPlan(frameWidth),columns=plan?.columns||1;
 const font=Math.max(12,Number(state.settings.fontSize)||19);
 const lineHeight=Math.max(1.1,Number(state.settings.lineHeight)||1.6);
 const gap=frameWidth<=920?12:Math.min(82,Math.max(32,frameWidth*.05));
 const side=frameWidth<=920?Math.min(64,Math.max(40,frameWidth*.07)):
  Math.min(112,Math.max(76,frameWidth*.055));
 const width=Math.max(220,Math.min(frameWidth-2*side,plan?.maxWidth||frameWidth));
 const columnWidth=Math.max(150,(width-(columns-1)*gap)/columns);
 const lines=Math.max(15,Math.ceil((frameHeight-54)/(font*lineHeight)));
 const capacity=Math.ceil(lines*columnWidth/(font*.50)*columns*2.5);
 const cap=FOLIO_LOW_MEMORY?64:96,min=Math.min(cap,columns===1?24:columns===2?32:48);
 let characters=0,keep=0;
 const lengths=info?.lengths;
 if(lengths){
  for(const size of lengths){
   if(keep>=cap)break;
   keep++;characters+=size;
   if(keep>=min&&characters>=capacity)break;
  }
 }else for(const block of doc.body.children){
  if(keep>=cap)break;
  keep++;characters+=block.textContent?.length||0;
  if(keep>=min&&characters>=capacity)break;
 }
 return Math.min(cap,Math.max(min,keep));
}
function folioStageChapterMount(doc,token,fraction,opts={},inspected=undefined){
 const container=pendingChapterStage?.preStage;
 if(container?.container&&doc===pendingChapterStage.frame.contentDocument){
  const target=folioContainerPreviewRoot(doc.body,container.info.previewInner?container.info.containerPath:null);
  if(!target)throw Error('Certified container prefix structure changed');
  folioChapterMountJob={doc,target,fragment:null,tailHTML:container.tailHTML,token,info:container.info,keep:container.keep,container:true,atomicQuality:!!container.atomicQuality,standardQuality:!!container.standardQuality,standardFontKey:container.standardQuality?folioRichAppendFontKey():null,tailBase:container.tailBase,tailBoundaries:container.tailBoundaries,tailBoundaryIndex:0,extensions:0,raf1:0,raf2:0,idle:null,usesIdle:false};
  folioChapterMountStats.staged++;return true;
 }
 // Reuse the pre-primer inspection, including an explicit negative result.
 // The synchronous primer only adds Folio-owned styles and attributes; it
 // cannot turn rejected source into eligible plain prose.
 if(container?.sectionPrefix&&doc===pendingChapterStage.frame.contentDocument){
  if(doc.body.childElementCount!==container.keep)throw Error('Certified rich prefix structure changed');
  folioChapterMountJob={doc,fragment:null,tailHTML:container.tailHTML,token,info:container.info,keep:container.keep,sectionPrefix:true,qualityAtStage:true,sectionFontKey:folioRichAppendFontKey(),extensions:0,raf1:0,raf2:0,idle:null,usesIdle:false};
  if(container.info.densePrimer&&container.info.mixedScript){
   // Record only the certified, original single-text-node paragraphs.
   // applyScriptFonts may insert Latin spans; restore() retains them.
   const plain=new Map();
   for(const p of doc.body.children){
    const n=p.firstChild;
    if(p.localName==='p'&&n?.nodeType===3&&n===p.lastChild&&n.length>=50&&n.length<=2100)plain.set(p,n.length);
   }
   folioChapterMountJob.sectionOriginalPlain=plain;
  }
  folioChapterMountStats.staged++;return true;
 }
 const info=inspected===undefined?folioInspectPlainProse(doc):inspected;
 if(!info||Math.abs(Number(fraction)||0)>1e-8||opts.hash||opts.location||
    opts.searchMatch||Number.isInteger(opts.noteOriginIndex)||state.noteReturn||
    doc!==pendingChapterStage?.frame?.contentDocument){
  folioChapterMountStats.skipped++;return false;
 }
 const body=doc.body,early=pendingChapterStage?.preStage;
 const keep=early?.keep??folioProsePreviewCount(doc,info,
  pendingChapterStage.frame.clientWidth,pendingChapterStage.frame.clientHeight);
 // The source-proven chapter-wide Han sample is already fixed. Native
 // wrapping may stage even when the first Han glyph is in the tail.
 // Preserve the quality solver's conservative rule for late-Han chapters.
 if(!early&&state.settings.qualityWrap&&info.firstHanIndex>=keep){folioChapterMountStats.skipped++;return false}
 // Keep a substantial text margin past the first physical spread, so
 // a trailing partial fragment cannot pull visible text across the cut.
 if(info.blocks<=keep*3)return false;
 if(early){
  folioChapterMountJob={doc,fragment:null,tailHTML:early.tailHTML,token,info,keep,emphasisPrefix:!!early.emphasisPrefix,richFontKey:early.emphasisPrefix?folioRichAppendFontKey():null,publisherAppendStyle:early.publisherCSS?folioPublisherAppendStyle(doc,early.publisherCSS):null,qualityAtStage:early.qualityAtStage,extensions:0,
   raf1:0,raf2:0,idle:null,usesIdle:false};
  folioChapterMountStats.staged++;
  return true;
 }
 const cursor=body.children[keep];
 if(!cursor)return false;
 const fragment=doc.createDocumentFragment(),range=doc.createRange();
 range.setStartBefore(cursor);range.setEndAfter(body.lastChild);
 fragment.appendChild(range.extractContents());range.detach?.();
 if(!fragment.childNodes.length)return false;
 folioChapterMountJob={doc,fragment,token,info,keep,extensions:0,
  raf1:0,raf2:0,idle:null,usesIdle:false};
 folioChapterMountStats.staged++;
 return true;
}
// An extremely wide screen with many very short paragraphs can defeat any
// simple character-capacity estimate. Verify at the browser's real measured
// column stride rather than allowing a partially filled first page to paint.
// We only check if the currently mounted first part reaches physical page 2.
// For normal chapters this costs no additional layout because pagination has
// already flushed geometry; unusual cases extend a geometric series of nodes.

// v95.48: The v95.47 first-paint path avoids building the full iframe DOM,
// but a single template.innerHTML on its enormous serialized tail still creates
// one blocking main-thread parse. Only the *source-proven simple P text* tail
// reaches this code. Parse bounded HTML chunks into a detached DocumentFragment
// during idle slices, then attach once and run the exact native paginator.
// Never append a partial chunk to the live multicolumn body: that would cause
// repeated full reflows and disturb the first-spread layout.
const FOLIO_TAIL_PARSE_CHUNK_CHARS=FOLIO_LOW_MEMORY?24*1024:48*1024;
// A ~160KiB tail took only a few milliseconds to parse in Chromium. Avoid
// adding idle round trips unless the tail is long enough to create visible
// main-thread stalls. Low-memory devices use smaller slices and threshold.
const FOLIO_TAIL_PARSE_MIN_CHARS=FOLIO_LOW_MEMORY?192*1024:384*1024;
const folioTailParseStats={jobs:0,chunks:0,completed:0,forcedChunks:0,maxChunkMs:0,totalChunkMs:0,coverageChunks:0,coverageBlocks:0,fontPreparedChunks:0,fontPrepareMs:0,interactionDeferrals:0,standardFontPreparedChunks:0,standardFontDetachedCommits:0,standardFontFallbacks:0};
// Both single-chain standard certificates exclude authored font styles and
// full-width Latin normalization. Rich tails additionally remember the original
// plain paragraph eligibility before any font wrappers are added.
function folioStandardTailFontCurrent(job){
 const d=job.doc;
 if(!job.standardQuality||!job.info?.standardQualityPrefix||!job.info.previewHan||
    job.standardFontKey!==folioRichAppendFontKey()||!state.settings.qualityWrap||
    d.documentElement.dataset.folioNoPublisherFonts!=='1'||d.body.style.fontFamily||
    !folioOnlyReaderStyleRules(d)||job.target!==folioContainerPreviewRoot(d.body,job.info.containerPath))return false;
 for(let el=job.target;el&&el!==d.body;el=el.parentElement)if(!folioTrialPlainAttrs(el))return false;
 return true;
}
function folioPrepareStandardTailFonts(job,batch){
 if(job.standardFontRejected||!folioStandardTailFontCurrent(job)){
  job.standardFontRejected=true;return false;
 }
 const clock=performance.now();
 if(job.info.standardRichPrefix){
  // Preserve the original dense-primer predicate, not the wrapped DOM.
  // Only the first 800 paragraph ordinals can receive a native marker.
  const plain=job.standardRichPlain||(job.standardRichPlain=new WeakMap());
  let ordinal=job.standardRichOrdinal??(job.keep-(job.info.standardHeading?1:0));
  for(const p of batch.children){
   if(p.localName!=='p')continue;
   if(ordinal++>=FOLIO_INITIAL_PROSE_LIMIT)break;
   const n=p.firstChild;
   plain.set(p,n?.nodeType===Node.TEXT_NODE&&n===p.lastChild?n.length:0);
  }
  job.standardRichOrdinal=ordinal;
 }
 applyScriptFonts(job.doc,batch);
 job.standardFontPrepared=true;
 folioTailParseStats.standardFontPreparedChunks++;
 folioTailParseStats.fontPreparedChunks++;
 folioTailParseStats.fontPrepareMs+=performance.now()-clock;
 return true;
}
function folioRollbackStandardTailFonts(job){
 if(!job.standardFontPrepared)return;
 // Only Folio-created spans exist in the certified private tail. The Han
 // repertoire excludes full-width Latin, so unwrapping is lossless.
 const parents=new Set();
 for(const span of job.fragment.querySelectorAll('span.folio-latin')){
  parents.add(span.parentNode);span.replaceWith(...span.childNodes);
 }
 for(const parent of parents)parent.normalize();
 job.standardFontPrepared=false;
 folioTailParseStats.standardFontFallbacks++;
}
// A section prefix is source-certified, flat and publisher-CSS-free. Prepare
// its mixed-script tail while detached, but recheck the policy at attachment.
// A rejected batch never licenses the remaining tail or the final commit.
function folioSectionTailFontCurrent(job){
 const d=job.doc;
 return !!(job.sectionPrefix&&job.info.mixedScript&&state.settings.qualityWrap&&
  job.sectionFontKey===folioRichAppendFontKey()&&
  d.documentElement.dataset.folioNoPublisherFonts==='1'&&!d.body.style.fontFamily&&
  folioOnlyReaderStyleRules(d));
}
function folioPrepareSectionTailFonts(job,batch){
 if(job.sectionFontRejected||!folioSectionTailFontCurrent(job)){
  job.sectionFontRejected=true;return false;
 }
 const clock=performance.now();
 if(job.info.densePrimer){
  const plain=job.sectionOriginalPlain;
  for(const p of batch.children){
   const n=p.firstChild;
   if(p.localName==='p'&&n?.nodeType===3&&n===p.lastChild&&n.length>=50&&n.length<=2100)plain.set(p,n.length);
  }
 }
 applyScriptFonts(job.doc,batch);
 job.sectionFontPrepared=true;
 folioTailParseStats.fontPreparedChunks++;
 folioTailParseStats.fontPrepareMs+=performance.now()-clock;
 return true;
}
function folioRollbackSectionTailFonts(job){
 if(!job.sectionFontPrepared)return;
 // Only generated wrappers exist in this private, ASCII/Han-certified tail.
 // No fullwidth normalization occurs, so unwrapping preserves source text.
 const parents=new Set();
 for(const span of job.fragment.querySelectorAll('span.folio-latin')){
  parents.add(span.parentNode);span.replaceWith(...span.childNodes);
 }
 for(const parent of parents)parent.normalize();
 job.sectionFontPrepared=false;
}
// A detached batch is reusable only under the font policy that prepared it.
function folioTailFontsCurrent(job){
 return job.tailFontPolicy===!!state.settings.forceBookFonts&&job.doc.documentElement.dataset.folioNoPublisherFonts==='1';
}
function folioParseTailChunk(job,paragraphLimit=0){
 if(typeof job.tailHTML!=='string')return false;
 const clock=performance.now();
 const html=job.tailHTML,start=job.tailCursor||0;
 if(start>=html.length){job.tailHTML=null;job.tailTemplate=null;return false}
 // Splitting at a closing paragraph is safe only because source validation
 // established direct-child text-only paragraphs without publisher markup.
 // The cached body.innerHTML has escaped text, including any literal '</p>'.
 let end;
 if(job.container){
  // Certified complete sibling units, never split a wrapper or text node.
  const boundaries=job.tailBoundaries;let i=job.tailBoundaryIndex||0;
  // User navigation is already synchronous. Coalesce only the remaining
  // certified complete units; do not reparse or rewrap prepared batches.
  if(job.forcedDrain){end=html.length;job.tailBoundaryIndex=boundaries.length;}
  else{
   while(i<boundaries.length&&boundaries[i]-job.tailBase<=start)i++;
   end=i<boundaries.length?boundaries[i]-job.tailBase:html.length;
   job.tailBoundaryIndex=i+1;
  }
 }else if(job.forcedDrain&&paragraphLimit===0){
  // Synchronous navigation does not benefit from more idle slices.
  // Preserve already parsed nodes; parse remaining certified source once.
  end=html.length;
 }else if(paragraphLimit>0){
  end=start;
  for(let i=0;i<paragraphLimit;i++){
   const boundary=html.indexOf('</p>',end);
   if(boundary<0){end=html.length;break}
   end=boundary+4;
  }
 }else{
  const limit=Math.min(html.length,start+FOLIO_TAIL_PARSE_CHUNK_CHARS);
  const boundary=html.indexOf('</p>',limit);
  end=boundary<0?html.length:boundary+4;
 }
 // Each chunk transfers every parsed node out of template.content. Reuse
 // the now-empty parser within this job, never across documents or books.
 const template=job.tailTemplate||(job.tailTemplate=job.doc.createElement('template'));
 template.innerHTML=html.slice(start,end);
 if(!job.fragment)job.fragment=job.doc.createDocumentFragment();
 // Certified plain container and standard prose fragments have no author
 // font overrides. Prepare mixed-script text in detached parse batches so
 // final attachment does not have to scan every remaining text node again.
 // Retain the authoritative font routine and policy witness.
 const prepareFonts=(job.container&&(!state.settings.qualityWrap||job.atomicQuality)||
  !job.container&&folioProseSourceInfo.has(job.doc)&&!job.info?.boundedOnly)&&
  job.doc.documentElement.dataset.folioNoPublisherFonts==='1'&&!!folioChineseTextSample(job.doc);
 if(job.standardQuality&&job.info.previewHan){
  const batch=job.doc.createDocumentFragment();batch.appendChild(template.content);
  folioPrepareStandardTailFonts(job,batch);job.fragment.appendChild(batch);
 }else if(job.sectionPrefix&&job.info.mixedScript){
  const batch=job.doc.createDocumentFragment();batch.appendChild(template.content);
  folioPrepareSectionTailFonts(job,batch);job.fragment.appendChild(batch);
 }else if(prepareFonts){
  const batch=job.doc.createDocumentFragment();batch.appendChild(template.content);
  const fontStart=performance.now();applyScriptFonts(job.doc,batch);
  folioTailParseStats.fontPrepareMs+=performance.now()-fontStart;
  folioTailParseStats.fontPreparedChunks++;
  job.fragment.appendChild(batch);
  // Only skip the final pass if *every* parsed chunk used the same policy.
  if(!start)job.tailFontPolicy=!!state.settings.forceBookFonts;
  else if(job.tailFontPolicy!==!!state.settings.forceBookFonts)job.tailFontPolicy=null;
 }else{
  job.fragment.appendChild(template.content);job.tailFontPolicy=null;
 }
 job.tailCursor=end;
 folioTailParseStats.chunks++;
 const elapsed=performance.now()-clock;
 folioTailParseStats.totalChunkMs+=elapsed;
 folioTailParseStats.maxChunkMs=Math.max(elapsed,folioTailParseStats.maxChunkMs);
 if(end>=html.length){
  job.tailHTML=null;
  job.tailTemplate=null;
  job.tailCursor=0;
  // The KP native-fast attribute must be applied to exactly the same first
  // 800 eligible paragraphs as the former monolithic-tail parser. Apply it
  // only once, on detached nodes, before the final live DOM attachment.
  folioMarkChapterTailNative(job);
  folioTailParseStats.completed++;
 }
 return true;
}
// Match the original dense primer's first-800 paragraph ordinal window.
// A rich paragraph must not acquire the plain-native optimization just
// because it was in a detached fragment. Source is certified before
// font wrapping; mark original plain nodes before language mapping.
function folioMarkEmphasisPrefixNative(doc,root,firstOrdinal=0,wrappedPlain=false,originalPlain=null){
 const deferred=folioDeferredNativeJustification.get(doc)||[];
 let ordinal=firstOrdinal;
 for(const p of root.children){
  if(p.localName!=='p')continue;
  if(ordinal++>=FOLIO_INITIAL_PROSE_LIMIT)break;
  const n=p.firstChild;
  const recorded=originalPlain?.has(p);
  const length=recorded?originalPlain.get(p):wrappedPlain?p.textContent.length:n?.length;
  if(p.hasAttribute('class')||(!recorded&&!wrappedPlain&&(n?.nodeType!==Node.TEXT_NODE||n!==p.lastChild))||length<50||length>2100)continue;
  p.setAttribute(FOLIO_PENDING_NATIVE_ATTR,'');deferred.push(p);
 }
 if(deferred.length){folioPendingNativeStyle(doc);folioDeferredNativeJustification.set(doc,deferred);}
}
function folioMarkChapterTailNative(job){
 if(!state.settings.qualityWrap||job.atomicQuality||job.sectionPrefix)return;
 if(job.standardQuality){
  folioMarkEmphasisPrefixNative(job.doc,job.fragment,job.keep-(job.info.standardHeading?1:0),!!job.standardFontPrepared&&!job.info.standardRichPrefix,job.standardRichPlain);return;
 }
 if(job.emphasisPrefix){
  if(!job.info.noNativePrimer)folioMarkEmphasisPrefixNative(job.doc,job.fragment,job.keep-(job.info.hasHeading?1:0));return;
 }
 const deferred=folioDeferredNativeJustification.get(job.doc)||[];
 let left=Math.max(0,FOLIO_INITIAL_PROSE_LIMIT-deferred.length);
 for(const child of job.fragment.children){
  if(!left)break;
  if(child.localName!=='p')continue;
  child.setAttribute(FOLIO_PENDING_NATIVE_ATTR,'');deferred.push(child);left--;
 }
 folioDeferredNativeJustification.set(job.doc,deferred);
}
function folioMaterializeChapterTail(job){
 // Small tails and immediate forced navigation keep the one-shot path.
 // Once parsing has begun, preserve the already parsed fragment.
 if(typeof job.tailHTML==='string'&&!job.tailCursor&&!job.fragment&&
    (job.forcedDrain||job.singleParse)){
  const template=job.doc.createElement('template');
  template.innerHTML=job.tailHTML;
  job.fragment=template.content;
  job.tailHTML=null;
  folioMarkChapterTailNative(job);
  return job.fragment;
 }
 // Synchronous drain is reserved for user navigation, emergency coverage,
 // and no-idle fallbacks. It must include any fragments parsed by prior idle
 // callbacks, without duplicating or losing a paragraph.
 if(typeof job.tailHTML==='string'){
  while(folioParseTailChunk(job))folioTailParseStats.forcedChunks++;
 }
 return job.fragment;
}

function folioEnsureChapterPreviewCoverage(doc,token){
 const job=folioChapterMountJob;
 if(!job||job.doc!==doc||job.token!==token||
    !(job.fragment?.firstChild||job.tailHTML))return;
 const sufficient=()=>{
  const body=doc.body,step=state.paging.step;
  if(!(step>0))return false;
  // An idle occupied-page scan publishes only [0] until verified. Its
  // provisional logical count must NOT be mistaken for a short text flow;
  // otherwise a long prefix gets appended again (and can synchronously
  // trigger Knuth–Plass over an entire chapter). The raw Chromium multicolumn
  // scroll extent was already flushed inside paginateChapter, so reading it
  // again does not reflow the tree.
  const gap=parseFloat(doc.defaultView.getComputedStyle(body).columnGap)||0;
  const physicalSpreads=Math.ceil((Math.max(body.clientWidth,body.scrollWidth)+gap-1)/step);
  return physicalSpreads>=3;
 };
 if(job.container){
  // Do not extend a container preview using paragraph-based chunk parsing.
  // The tail must be attached intact, including every original wrapper.
  if((state.settings.qualityWrap&&!job.standardQuality&&(!job.atomicQuality||!$('folioVirtualOptIn').checked))||!sufficient())folioCompleteChapterMount(true);
  return;
 }
 if(job.sectionPrefix&&!sufficient()){folioCompleteChapterMount(true);return;}
 if(state.settings.qualityWrap){
  // Keep exactly the verified v95.45 KP first-spread policy. In particular,
  // don't synchronously finish a long chapter just because its idle occupancy
  // scan has not yet published an exact page index.
  return;
 }
 for(let pass=0;pass<4&&!sufficient()&&(job.fragment?.firstChild||job.tailHTML);pass++){
  const count=Math.min(192,Math.max(32,job.keep));
  // Grow by a bounded number of paragraphs, not by parsing the entire
  // remainder just to expose a handful of missing columns. Consume any
  // previously parsed fragment first; count elements, not whitespace.
  const available=job.fragment?.childElementCount||0;
  if(available<count&&typeof job.tailHTML==='string'){
   folioParseTailChunk(job,count-available);
   folioTailParseStats.coverageChunks++;
  }
  const extra=doc.createDocumentFragment();let moved=0;
  while(job.fragment?.firstChild&&(moved<count||job.fragment.firstChild.nodeType!==Node.ELEMENT_NODE)){
   const node=job.fragment.firstChild;
   if(node.nodeType===Node.ELEMENT_NODE)moved++;
   extra.appendChild(node);
  }
  if(!moved)break;
  folioTailParseStats.coverageBlocks+=moved;
  // A chunk may already have received the exact current script-font policy
  // during detached parsing. Use the same witness as the final tail commit
  // and container growth; do not walk and classify its text a second time.
  if(!folioTailFontsCurrent(job))applyScriptFonts(doc,extra);
  doc.body.appendChild(extra);
  job.keep+=moved;job.extensions++;
  window.FolioKnuthPlass?.invalidate?.(doc);
  folioCancelProgressiveWrap();
  invalidateFolioPageLayout(doc);
  paginateChapter(0,token);
 }
 // If even a very sparse preview has not reached page 2, restore it all;
 // correctness and consistent first paint take priority over acceleration.
 if(!sufficient())folioCompleteChapterMount(true);
}
function folioCompleteChapterMount(forced=false,requireExact=false){
 const job=folioChapterMountJob;
 if(!job)return false;
 folioCancelChapterMountCallbacks(job);
 let appendWidth=job.token===state.renderToken?(job.standardQuality?folioCaptureNestedAppendWidth(job):folioCaptureAppendWidth(job)):null;
 folioDropContainerPreviewBinding(job);
 folioChapterMountJob=null;
 if(job.token!==state.renderToken||job.doc!==$('readerFrame').contentDocument||!state.book){
  folioChapterMountStats.cancelled++;return false;
 }
 // Source-preparsed tails are materialized only NOW, after the first paint;
 // v95.47's fallback continues to move the exact original iframe nodes.
 // Both paths compute authoritative physical pages only after completion.
 // Resolve any queued caret probe while only the visible prefix is mounted.
 // The anchor is subsequently remapped by the existing KP paginator.
 folioCapturePaginationAnchor(job.doc);
 const previewPosition=folioPreviewReadingPosition(job.doc);
 folioPreviewReadingPositions.delete(job.doc);
 job.forcedDrain=forced;
 // A composed Han prefix may contain optical glyph wrappers which are not
 // part of the coordinate grammar. Restore the exact original paragraph
 // nodes (and anchor) before binding the completed source tree. We already
 // discard the solver on this route; never bind against generated ink.
 if((job.sectionPrefix||job.standardQuality&&(job.info.previewHan||job.info.standardRichPrefix))&&window.FolioKnuthPlass){
  folioCancelProgressiveWrap();
  state.readingAnchor=window.FolioKnuthPlass.restore(job.doc,state.readingAnchor);
 }
 folioMaterializeChapterTail(job);
 // Restore ORIGINAL node identities, order and Unicode, not reconstructed
 // HTML. The exact page map is computed only after the final DOM exists.
 // Prepare only the previously detached tail. Wrapping text while detached
 // avoids a second whole-body TreeWalker and any layout invalidation for the
 // first spread. First-spread nodes keep their original identity and metrics.
 // Standard single-chain quality tails can use the same detached font
 // preparation as native tails, but only with a live source/style witness.
 // Forced one-shot tails have not passed through the batch preparation.
 let standardDetached=false;
 if(job.standardQuality&&job.info.previewHan){
  if(!job.standardFontRejected&&folioStandardTailFontCurrent(job)){
   if(!job.standardFontPrepared)folioPrepareStandardTailFonts(job,job.fragment);
   standardDetached=!!job.standardFontPrepared;
  }
  if(!standardDetached)folioRollbackStandardTailFonts(job);
 }
 const sectionDetached=!!(job.sectionFontPrepared&&!job.sectionFontRejected&&folioSectionTailFontCurrent(job));
 if(!sectionDetached)folioRollbackSectionTailFonts(job);
 if(sectionDetached){
  // Refresh only the already-mounted prefix. The private tail has received
  // the identical font policy in idle batches; avoid a whole-body font walk.
  applyScriptFonts(job.doc);
  job.doc.body.appendChild(job.fragment);
  if(job.info.densePrimer){
   folioFinishLongProseLayout(job.doc);
   folioMarkEmphasisPrefixNative(job.doc,job.doc.body,0,false,job.sectionOriginalPlain);
  }
 }else if(standardDetached){
  (job.target||job.doc.body).appendChild(job.fragment);
  folioTailParseStats.standardFontDetachedCommits++;
 }else if(state.settings.qualityWrap&&!job.atomicQuality&&!folioProseSourceInfo.has(job.doc)){
  // Complex publisher content requires connected ancestor styles.
  // Source-certified plain prose has no authored styles or inline elements;
  // its already prepared prefix must not be scanned or mutated again.
  (job.target||job.doc.body).appendChild(job.fragment);
  if(job.sectionPrefix&&job.info.densePrimer){
   // Preview markers may already have been removed after its own solve.
   // Reapply the authoritative full-chapter primer to restored source nodes.
   folioFinishLongProseLayout(job.doc);
   if(job.sectionOriginalPlain){
    // The full-source certificate already proved the dense threshold and
    // exact leaf grammar. Use the original prefix eligibility, while the
    // unprepared tail is still in source form. Do not grant continuity.
    if(state.settings.qualityWrap)folioMarkEmphasisPrefixNative(job.doc,job.doc.body,0,false,job.sectionOriginalPlain);
   }else folioPrimeLongProseLayout(job.doc);
  }
  applyScriptFonts(job.doc);
 }else{
  // Native wrapping and source-certified quality wrapping can both prepare
  // the detached remainder. The chapter-wide Han sample was established
  // before staging; certified source has no publisher font overrides.
  if(!folioTailFontsCurrent(job))applyScriptFonts(job.doc,job.fragment);
  (job.target||job.doc.body).appendChild(job.fragment);
 }
 if(job.container){
  const binding=folioCoordinateTreeBinding(job.doc,job.info);
  if(binding)folioExtendedSourceInfo.set(job.doc,job.info);
  if(appendWidth?.nested){
   if(standardDetached&&folioNestedAppendSource(job,binding)&&job.doc.fonts?.status==='loaded'){
    const retained=window.FolioKnuthPlass?.retainRestoredMeasurements?.(job.doc,binding.nodes.slice(0,job.keep));
    if(Number.isInteger(retained)){folioNestedAppendStats.committed++;folioNestedAppendStats.measurements+=retained;}
    else{folioNestedAppendStats.rejected++;appendWidth=null;}
   }else{folioNestedAppendStats.rejected++;appendWidth=null;}
  }
  if(!binding||!$('folioVirtualOptIn').checked)folioAtomicContainerQuality.delete(job.doc);
 }
 folioCancelProgressiveWrap();
 // Only source-certified append-only prose may preserve verified prefix lines.
 // The engine rejects mismatched layout or font state; complex glyphs
 // are restored and revalidated, not blindly retained.
 if(job.emphasisPrefix){
  folioProseSourceInfo.delete(job.doc);folioExtendedSourceInfo.set(job.doc,job.info);
 }
 if(job.sectionPrefix&&job.doc.body.childElementCount===job.info.blocks&&folioOnlyReaderStyleRules(job.doc))folioSectionWindowSource.add(job.doc);
 // During automatic completion, distant certified rich leaves can use the
 // same temporary native-wrap policy as plain prose. Never change the
 // visible prefix, an explicit navigation target, or the final native style.
 if(job.sectionPrefix&&job.info.firstHanIndex>=0&&!forced&&!previewPosition&&
    !job.sectionMeasureContext&&!job.sectionFontRejected&&job.sectionFontKey===folioRichAppendFontKey()&&
    state.settings.qualityWrap&&folioSectionWindowSource.has(job.doc)&&folioOnlyReaderStyleRules(job.doc)){
  const deferred=folioDeferredNativeJustification.get(job.doc)||[];
  let ordinal=0,index=0;
  for(const p of job.doc.body.children){
   const inPrefix=index++<job.keep;
   if(p.localName!=='p')continue;
   if(ordinal++>=FOLIO_INITIAL_PROSE_LIMIT)break;
   if(inPrefix||p.hasAttribute(FOLIO_PENDING_NATIVE_ATTR))continue;
   p.setAttribute(FOLIO_PENDING_NATIVE_ATTR,'');deferred.push(p);
  }
  if(deferred.length){folioPendingNativeStyle(job.doc);folioDeferredNativeJustification.set(job.doc,deferred);}
 }
 const sourceInfo=folioProseSourceInfo.get(job.doc);
 const anchoredAppend=!!(job.info?.hasAnchorIds&&(job.info.anchorQualitySafe||job.info.anchorHanPrefixSafe)&&job.qualityAtStage&&
  sourceInfo===job.info&&!job.container&&!job.atomicQuality&&folioOnlyReaderStyleRules(job.doc));
 const appendOnly=!!(state.settings.qualityWrap&&((sourceInfo&&!job.info?.boundedOnly&&(!job.info?.hasAnchorIds||anchoredAppend))||appendWidth?.rich));
 const sectionMeasurements=job.sectionPrefix?folioRetainSectionMeasurements(job):null;
 if(!appendOnly&&!appendWidth?.nested&&!(Number.isInteger(sectionMeasurements)&&sectionMeasurements>0))window.FolioKnuthPlass?.invalidate?.(job.doc);
 invalidateFolioPageLayout(job.doc);
 folioChapterMountStats.completed++;
 if(forced)folioChapterMountStats.forced++;
 paginateChapter(0,job.token,requireExact,false,appendOnly,null,appendWidth);
 // The provisional source witness is now backed by the complete tree and
 // the real page denominator. Save the verified fraction and current anchor.
 if(previewPosition&&folioVerifiedPageRecord(job.doc)){
  if(state.readingAnchor?.node?.isConnected&&state.readingAnchor.doc===job.doc){
   state.readingAnchor.folioPage=state.paging.page;state.readingAnchor.folioChapter=state.chapter;
  }
  saveProgress();
 }
 return true;
}
function folioScheduleChapterMount(token){
 if(folioVirtualTrial&&!folioVirtualTrial.restoring)return;
 const job=folioChapterMountJob;
 if(!job||job.token!==token||document.visibilityState==='hidden'||job.raf1||job.raf2||job.idle!==null)return;
 const generation=Symbol();job.mountTicket=generation;
 // Chromium gets to PAINT the bounded first spread before we append the
 // rest. One rAF alone runs before paint; two rAFs put a paint in between.
 const current=()=>folioChapterMountJob===job&&job.mountTicket===generation&&token===state.renderToken&&
  $('readerFrame').contentDocument===job.doc;
 const valid=()=>current()&&document.visibilityState!=='hidden';
 job.raf1=requestAnimationFrame(()=>{
  if(!current())return;job.raf1=0;if(!valid())return;
  job.raf2=requestAnimationFrame(()=>{
   if(!current())return;job.raf2=0;if(!valid())return;
   // Process the source-preparsed tail in bounded, detached DOM batches.
   // A regular (already detached) fragment still commits in one idle turn.
   // At most 3 x 48 KiB (24 KiB on low-memory hosts) per idle slice. A click or
   // navigation can still force a synchronous, correct full completion.
   if(!job.container&&!(job.sectionPrefix&&job.info.mixedScript&&typeof job.tailHTML==='string')&&(typeof job.tailHTML!=='string'||job.tailHTML.length<FOLIO_TAIL_PARSE_MIN_CHARS)){
    // Small tails get the legacy one-shot parse; the extra idle callbacks
    // cost more than a few milliseconds of detached HTML parsing here.
    job.singleParse=true;
    const scheduleSmall=()=>{
     if(!valid()||job.idle!==null)return;
     const ticket=Symbol();job.tailTicket=ticket;
     job.usesIdle=typeof requestIdleCallback==='function';
     const finish=()=>{
      if(!valid()||job.tailTicket!==ticket)return;
      job.idle=null;job.tailTicket=null;
      if(folioBackgroundLayoutBusy(job.doc)||folioPageTurnQuietDelay(job.doc)>0){
       folioTailParseStats.interactionDeferrals++;job.usesIdle=false;
       const waitTicket=Symbol();job.tailTicket=waitTicket;
       job.idle=setTimeout(()=>{
        if(!valid()||job.tailTicket!==waitTicket)return;
        job.idle=null;job.tailTicket=null;scheduleSmall();
       },160);return;
      }
      folioCompleteChapterMount(false);
     };
     job.idle=job.usesIdle?requestIdleCallback(finish,{timeout:750}):setTimeout(finish,24);
    };
    scheduleSmall();
    return;
   }
   const schedule=()=>{
    if(!valid()||job.idle!==null)return;
    job.usesIdle=typeof requestIdleCallback==='function';
    const ticket=Symbol();job.tailTicket=ticket;
    const work=deadline=>{
     if(!valid()||job.tailTicket!==ticket)return;
     job.tailTicket=null;job.idle=null;
     if(deadline?.timeRemaining&&deadline.timeRemaining()<1&&!deadline.didTimeout){schedule();return;}
     const quiet=folioPageTurnQuietDelay(job.doc);
     if(quiet>0){
      folioTailParseStats.interactionDeferrals++;job.usesIdle=false;
      const waitTicket=Symbol();job.tailTicket=waitTicket;
      job.idle=setTimeout(()=>{
       if(!valid()||job.tailTicket!==waitTicket)return;
       job.idle=null;job.tailTicket=null;schedule();
      },Math.ceil(quiet));return;
     }
     const start=performance.now();let chunks=0;
     // Only pre-grow a real guard boundary after an actual adjacent turn,
     // using already parsed complete units. Timeout callbacks never start
     // another synchronous geometry pass merely to speculate on reading.
     if(job.container&&!document.hidden&&deadline&&!deadline.didTimeout&&
        deadline.timeRemaining?.()>=8&&Number.isFinite(job.lastPreviewTurn)&&
        start-job.lastPreviewTurn<FOLIO_CONTAINER_QUIET_MS&&
        job.fragment?.firstElementChild&&folioCanGrowContainerPreview(1)&&!folioBackgroundLayoutBusy(job.doc)){
      if(!folioGrowContainerPreview()){
       folioContainerIdleStats.rejected++;folioCompleteChapterMount(false);return;
      }
      folioContainerIdleStats.prefetched++;
      // Do not combine a layout pass with more detached parsing in one slice.
      schedule();return;
     }
     while(typeof job.tailHTML==='string'&&chunks<3){
      folioParseTailChunk(job);chunks++;
      if(performance.now()-start>=7 || (chunks>0&&deadline?.timeRemaining?.()<1))break;
     }
     if(typeof job.tailHTML==='string'){schedule();return}
     const interactionBusy=folioBackgroundLayoutBusy(job.doc);
     if(interactionBusy)folioTailParseStats.interactionDeferrals++;
     const delay=Math.max(folioContainerCommitDelay(job),interactionBusy?160:0);
     if(delay>0){
      // Keep exactly one cancellable task. Forced navigation and chapter
      // cancellation already cancel this timer using the usesIdle flag.
      if(job.container)folioContainerIdleStats.delayed++;job.usesIdle=false;
      const waitTicket=Symbol();job.tailTicket=waitTicket;
      job.idle=setTimeout(()=>{
       if(!valid()||job.tailTicket!==waitTicket)return;
       job.idle=null;job.tailTicket=null;schedule();
      },Math.ceil(delay));
      return;
     }
     folioCompleteChapterMount(false);
    };
    job.idle=job.usesIdle?requestIdleCallback(work,{timeout:140}):
     setTimeout(()=>work(null),24);
   };
   if(typeof job.tailHTML==='string'&&!job.tailParseCounted){job.tailParseCounted=true;folioTailParseStats.jobs++;}
   schedule();
  });
 });
}

// Hidden tabs should not spend idle turns parsing or attaching an unseen tail.
// Explicit navigation still calls folioCompleteChapterMount synchronously.
document.addEventListener('visibilitychange',()=>{
 const job=folioChapterMountJob;
 if(!job)return;
 if(document.visibilityState==='hidden')folioCancelChapterMountCallbacks(job);
 else folioScheduleChapterMount(job.token);
});

// A single, scoped style rule makes the native first-layout fast path cheap
// to apply and to undo. We deliberately mark only plain paragraphs that the
// Knuth-Plass composer could process; no global publisher CSS is weakened.
const FOLIO_INITIAL_PROSE_LIMIT=800;
const FOLIO_PENDING_NATIVE_ATTR='data-folio-native-fast-pending';
function folioPendingNativeStyle(doc){
 let sheet=doc.getElementById('folio-native-fast-style');
 if(sheet)return sheet;
 sheet=doc.createElement('style');sheet.id='folio-native-fast-style';
 // Do not propagate the temporary custom property through thousands of
 // explicit KP line boxes. The quality rule already owns their alignment.
 sheet.textContent='body p['+FOLIO_PENDING_NATIVE_ATTR+']:where(:not([data-folio-kp])){--folio-pending-native-align:start;text-wrap:wrap}';
 (doc.head||doc.documentElement).appendChild(sheet);
 return sheet;
}
// In Chromium, native Han-script justification over hundreds of multicolumn
// paragraphs can cause quadratic-looking first-layout work. Knuth–Plass has
// a fixed initial time budget and composes the remaining eligible paragraphs
// asynchronously; do not make the *uncomposed, distant* plain paragraphs
// expensive to paginate before the first page is readable.
// In qualifying long chapters, even the first plain paragraphs may use
// the lightweight native layout while the bounded synchronous KP compositor
// prepares the first visible spread. Complex structures (footnotes, math,
// publisher markup and bidi content) keep their original safe fallback.
// Narrow author CSS whitelist for sparse Han preview only, not a continuity certificate.
function folioSparsePreviewPublisherSafe(doc){
 const internal=new Set(['folioFontStyle','folioReaderStyle','folioCompatibilityStyle','folioInitialTopology','folio-native-fast-style']);
 // Bounded simple container selectors; no arbitrary descendants or generated nodes.
 const cls='[a-z_][a-z0-9_-]{0,47}';
 const container='(?:div|section|article)(?:\\.'+cls+')?';
 const leaf='(?:(?:p|h[1-6])(?:\\.'+cls+')?|\\.'+cls+')';
 const selector=new RegExp('^(?:(?:html|body)\\s+)?(?:'+container+'(?:(?:\\s*>\\s*|\\s+)'+leaf+')?|'+leaf+')$|^(?:html|body)$','i');
 const reserved=/\.(?:folio|math|katex|mjx)/i;
 const lengths=new Set(['margin-top','margin-bottom','margin-block-start','margin-block-end','text-indent']);
 let rules=0,properties=0;
 try{
  for(const node of doc.querySelectorAll('style,link[rel~="stylesheet"]')){
   if(!internal.has(node.id)&&(!node.sheet||node.localName!=='style'))return false;
  }
  for(const sheet of doc.styleSheets){
   if(internal.has(sheet.ownerNode?.id))continue;
   if(sheet.disabled||sheet.media?.mediaText&&!/^(all|screen)$/i.test(sheet.media.mediaText))return false;
   for(const rule of sheet.cssRules){
    if(++rules>64||rule.type!==CSSRule.STYLE_RULE||rule.cssRules?.length||!rule.selectorText.split(',').every(t=>selector.test(t.trim())&&!reserved.test(t.trim())))return false;
    for(const name of rule.style){
     if(++properties>128||rule.style.getPropertyPriority(name))return false;
     const value=rule.style.getPropertyValue(name).trim();
     if(lengths.has(name)){
      if(!/^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem|%))$/i.test(value))return false;
     }else if(name==='color'||name==='background-color'){
      if(!value||/\b(?:var|env|attr)\s*\(/i.test(value))return false;
     }else return false;
    }
   }
  }
 }catch{return false}
 return true;
}
// Strict sparse preview proof. No geometry reads and no temporary marks until
// every container, leaf, and publisher CSS rule has been validated.
function folioSparsePreviewCandidates(body,root,all){
 if(!body||!root||!all?.length||all.length>FOLIO_INITIAL_PROSE_LIMIT)return null;
  const safe=(el,allowClass=false)=>{
   if(el.namespaceURI!=='http://www.w3.org/1999/xhtml')return false;
   for(const a of el.attributes){
    if(a.name==='xmlns'||a.name.startsWith('xmlns:'))continue;
    if(!allowClass||a.name!=='class'||a.value.length>192||el.classList.length>4)return false;
    for(const c of el.classList)if(!/^[a-z_][a-z0-9_-]{0,47}$/i.test(c)||/^(folio|math|katex|mjx)/i.test(c))return false;
   }
   return true;
  };
  if(!safe(body)||root.hasAttribute('class'))return null;
  // Validate all nodes before marking any paragraph. This preview-only
  // proof never grants the continuous pagination certificate.
  let wrappers=0,leaves=0;
  const proseTree=(parent,depth)=>{
   if(!parent.childElementCount)return false;
   // Validate separators and element structure in a single sibling walk.
   for(let el=parent.firstChild;el;el=el.nextSibling){
    if(el.nodeType!==Node.ELEMENT_NODE){
     if(el.nodeType!==Node.TEXT_NODE||/[^\t\n\r ]/u.test(el.nodeValue||''))return false;
     continue;
    }
    if(!safe(el,true))return false;
    if(/^(p|h[1-6])$/.test(el.localName)){
     if(++leaves>FOLIO_INITIAL_PROSE_LIMIT+32||el.childNodes.length!==1||el.firstChild.nodeType!==Node.TEXT_NODE)return false;
    }else if(/^(div|section|article)$/.test(el.localName)){
     if(depth>=3||++wrappers>32||!proseTree(el,depth+1))return false;
    }else return false;
   }
   return true;
  };
  if(!proseTree(body,0))return null;
  const dense=[];let han=0;
  // Separate sparse scan: never admit classed paragraphs to the original
  // continuous-pagination certificate or the unrestricted dense path.
  for(let ordinal=0;ordinal<all.length;ordinal++){
   const p=all[ordinal],text=p.firstChild.data;
   if(text.length<400||text.length>2100||/\p{Script=Arabic}|\p{Script=Hebrew}|[\u0590-\u08ff\u202a-\u202e\u2028\u2029\u2066-\u2069]/u.test(text))continue;
   const count=(text.match(/\p{Script=Han}/gu)||[]).length;
   if(count>=400&&count>=text.length*.5){dense.push(p);han+=count;}
  }
  if(han<1600)return null;
 return dense;
}
function folioPrimeSparseNativeLayout(doc,all,noRootOverrides){
 if(!noRootOverrides)return 0;
 const dense=folioSparsePreviewCandidates(doc.body,doc.documentElement,all);
 if(!dense||!folioSparsePreviewPublisherSafe(doc))return 0;
 folioPendingNativeStyle(doc);
 for(const p of dense)p.setAttribute(FOLIO_PENDING_NATIVE_ATTR,'');
 const deferred=dense;
 folioDeferredNativeJustification.set(doc,deferred);
 return deferred.length;
}
function folioPrimeLongProseLayout(doc){
 if(!state.settings.qualityWrap||!doc?.body||folioIsFixedPage(doc))return 0;
 const all=doc.body.querySelectorAll('p');
 if(!all.length)return 0;
 if(all.length<80){
  let candidate=false;
  for(const p of all){const text=p.textContent;if(text.length>=400&&/[㐀-鿿]/u.test(text)){candidate=true;break;}}
  if(!candidate)return 0;
 }
 const noRootOverrides=!doc.body.hasAttribute('style')&&!doc.body.hasAttribute('class')&&
  !doc.body.hasAttribute('dir')&&!doc.documentElement.hasAttribute('style')&&
  !doc.documentElement.hasAttribute('dir');
 // Fewer than 80 paragraphs can never qualify for the dense path. Avoid
 // scanning all ancestor selectors and publisher sheets just to reject it.
 if(all.length<80)return folioPrimeSparseNativeLayout(doc,all,noRootOverrides);
 const simple=[];let chars=0;
 // Detect only genuinely unstyled, uninterrupted source XHTML before Folio
 // inserts language spans or Knuth-Plass line nodes.
 // The composer has a strict MAX_PARAGRAPHS=800 processing limit. Past that
 // boundary no paragraph can be composed during this chapter lifetime, so
 // scanning and checking its ancestor structure cannot help the initial
 // first-frame path. This also bounds work on encyclopedic XHTML chapters.
 const excluded='[dir="rtl"],[dir="auto"],aside,figure,figcaption,pre,code,blockquote,table,'+
  '[role="doc-footnote"],[hidden],[aria-hidden="true"],[data-folio-popup-note="true"]';
 // Attribute-free direct P children cannot match excluded themselves.
 // Their ancestor path is identical: certify it once for this synchronous scan.
 const directExcluded=!!doc.body.closest(excluded);
 for(let ordinal=0;ordinal<Math.min(all.length,FOLIO_INITIAL_PROSE_LIMIT);ordinal++){
  const p=all[ordinal];
  if(p.namespaceURI!=='http://www.w3.org/1999/xhtml'||p.childElementCount||p.hasAttribute('style')||p.hasAttribute('class')||
     p.hasAttribute('dir')||((p.parentElement===doc.body&&!p.attributes.length)?directExcluded:p.closest(excluded)))continue;
  const n=p.firstChild;
  if(!n||n.nodeType!==Node.TEXT_NODE||n!==p.lastChild||n.length<50||n.length>2100||
     /[\u0590-\u08ff\u202a-\u202e]/u.test(n.data))continue;
  simple.push(p);chars+=n.length;
 }
 // The paragraph-count threshold misses short chapters with several very
 // long Han paragraphs. Native pretty wrapping can dominate their staging
 // cost too. Only extend the existing preview lifecycle to narrowly styled direct
 // prose and only mark the expensive Han paragraphs, not unrelated text.
 // Do not certify a continuous page index on this new route.
 if(simple.length<80||chars<16000)return folioPrimeSparseNativeLayout(doc,all,noRootOverrides);
 // A continuous text chapter is eligible only when ALL its paragraphs are
 // plain source text, every body child is a direct text-only paragraph or
 // heading, and the EPUB supplied no potentially breaking CSS rules. Tables,
 // figures, lists, section wrappers, explicit breaks, hidden elements, footnotes,
 // inline publisher styling and bidi layouts never take this shortcut.
 if(simple.length===all.length&&noRootOverrides){
  // The eligible list is already in document order. Compare it directly
  // to the body children instead of allocating a second array and Set.
  let ordinal=0,continuous=true;
  for(const el of doc.body.children){
   if(el.localName==='p'){
    if(simple[ordinal++]!==el){continuous=false;break;}
   }else if(!/^h[1-6]$/.test(el.localName)||el.childElementCount||
    el.hasAttribute('style')||el.hasAttribute('class')||el.hasAttribute('dir')||el.hasAttribute('hidden')){
    continuous=false;break;
   }
  }
  // Publisher styles are relevant only after the structural proof succeeds.
  if(continuous&&ordinal===simple.length){
   let noPublisherRules=true;
   for(const sheet of doc.styleSheets){
    if(sheet.ownerNode?.id?.startsWith('folio'))continue;
    try{if(sheet.cssRules?.length){noPublisherRules=false;break;}}catch{noPublisherRules=false;break;}
   }
   if(noPublisherRules)folioContiguousProseChapters.set(doc,{blocks:doc.body.childElementCount});
  }
 }
 // Apply the native fast path uniformly to eligible plain-text prose,
 // including the first spread; its visible high-quality lines are composed
 // synchronously where feasible, before this staged iframe is shown. Any
 // remaining eligible blocks are composed in resumable idle slices.
 // One style insertion + one attribute write per qualified paragraph
 // replaces two individual inline style declarations and their later two
 // removals. The selector is tightly scoped and never matches footnotes,
 // complex blocks, author-styled paragraphs or disabled quality mode.
 folioPendingNativeStyle(doc);
 const deferred=simple;
 for(const p of deferred)p.setAttribute(FOLIO_PENDING_NATIVE_ATTR,'');
 folioDeferredNativeJustification.set(doc,deferred);
 return deferred.length;
}
// Restore native justification after the interrupted KP preparation has
// reached its final commit. Complex/ineligible paragraphs retain the exact
// old appearance; successfully composed paragraphs remain KP-justified.
// Removing the temporary custom property is batched with the final KP writes
// so Chromium does not incur an extra standalone multicolumn layout.
function folioFinishLongProseLayout(doc){
 const deferred=folioDeferredNativeJustification.get(doc);
 if(!deferred)return 0;
 folioDeferredNativeJustification.delete(doc);
 let restored=0;
 for(const p of deferred){
  if(p.isConnected)restored++;
  p.removeAttribute(FOLIO_PENDING_NATIVE_ATTR);
 }
 // Leave the scoped rule installed but inert. Removing a stylesheet from
 // a live document invalidates style matching across the entire chapter.
 // All marked paragraphs have been cleared; a future primer may reuse it.
 return restored;
}
function folioPrimeStagedColumns(doc,frameWidth){
 // Normally a no-op: the correct column CSS was already inside srcdoc before
 // Chromium parsed its body. Only a genuine viewport/settings change requires
 // updating it during staging. No getComputedStyle or geometry read here.
 folioSetColumnPlan(doc,frameWidth);
}
function folioWarmEarlyChapterImages(doc,token){
 if(document.visibilityState==='hidden'||token!==state.renderToken||!doc?.body||!doc.body.querySelector('img'))return 0;
 const walker=doc.createTreeWalker(doc.body,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
 let textChars=0,warmed=0,visited=0,node;
 // Hard-stop even for malformed EPUBs containing thousands of empty nodes.
 while((node=walker.nextNode())&&++visited<=1800&&textChars<2600&&warmed<2){
  if(node.nodeType===Node.TEXT_NODE){
   // Don't count CSS/script/hidden note text as material preceding an image.
   const parent=node.parentElement;
   if(parent&&!parent.closest('script,style,[hidden],[data-folio-popup-note="true"]'))
    textChars+=(node.nodeValue||'').trim().length;
   continue;
  }
  if(node.localName?.toLowerCase()!=='img'||!node.getAttribute('src'))continue;
  if(node.closest('[hidden],[data-folio-popup-note="true"]'))continue;
  if(node.complete&&!node.naturalWidth)continue; // Broken image.
  // Unknown intrinsic sizes cannot be charged safely. A reservation SVG
  // is not the final image and warming it achieves nothing.
  if(node.hasAttribute('data-folio-deferred-image')||typeof node.decode!=='function')continue;
  const release=folioAcquireWarmDecode(node.naturalWidth*node.naturalHeight);
  if(!release)continue;
  warmed++;
  try{void Promise.resolve(node.decode()).catch(()=>{}).finally(release);}catch{release();}
 }
 return warmed;
}
// Media and viewport changes share one bounded pagination queue. Keep the
// previous quiet-period budget (40 + 65 ms), without a separate timer that
// can resurrect cancelled work or schedule behind a newer urgent request.
const FOLIO_MEDIA_REFLOW_DELAY=105;
const folioMediaReflowSchedulers=new WeakMap();
function folioMediaReflowCovered(doc,token){
 const entry=folioMediaReflowSchedulers.get(doc),pending=folioPaginationPending;
 if(!entry||entry.token!==token||token!==state.renderToken||doc!==$('readerFrame').contentDocument||
    !state.book||$('readerView').hidden||!pending||pending!==entry.pending||pending.doc!==doc||pending.token!==token)return false;
 const record=folioPageIndex.get(doc);
 // Identity, not just revision: publishing a preview/verified page map may
 // leave its revision unchanged. Any new geometry consumer must be retired.
 return !!record&&record===entry.record&&['stale','uninitialized'].includes(record.phase)&&
   folioIncrementalPageJob?.doc!==doc&&folioProgressiveWrapJob?.doc!==doc&&
   folioCodeFocusJob?.doc!==doc&&folioTocTarget?.doc!==doc;
}
function folioMediaReflowScheduler(doc,token){
 const existing=folioMediaReflowSchedulers.get(doc);
 if(existing?.token===token)return existing.request;
 const entry={token,record:null,pending:null,request:null};
 const request=()=>{
  if(token!==state.renderToken||doc!==$('readerFrame').contentDocument||!state.book||$('readerView').hidden)return;
  // Invalidate immediately unless the exact same stale record is still
  // waiting for its queued pagination. A later mutation after publication
  // or after a new layout job begins always requires fresh invalidation.
  if(!folioMediaReflowCovered(doc,token))invalidateFolioPageLayout(doc);
  else folioScrollGeometryEpoch++; // A code scrollport may have been measured between events.
  entry.record=folioPageIndex.get(doc);
  schedulePagination(pageFraction(),token,FOLIO_MEDIA_REFLOW_DELAY);
  entry.pending=folioPaginationPending;
 };
 entry.request=request;folioMediaReflowSchedulers.set(doc,entry);
 return request;
}
// Rebind listeners when a failed transition leaves the previous frame alive.
// Abort the old listeners, including any queued font callback, before rebinding.
const folioChapterMediaObservers=new WeakMap();
function folioObserveChapterMedia(doc,token){
 const previous=folioChapterMediaObservers.get(doc);previous?.abort();
 const controller=new AbortController(),signal=controller.signal;
 folioChapterMediaObservers.set(doc,controller);
 const repaginate=folioMediaReflowScheduler(doc,token);
 for(const img of doc.images)if(!img.complete){
  // If a reserved image is replaced before its initial event, the dedicated
  // swap listener handles the final outcome rather than invalidating twice.
  const reserved=img.hasAttribute('data-folio-deferred-image');
  const settled=()=>{
   img.removeEventListener('load',settled);img.removeEventListener('error',settled);
   if(!reserved||img.hasAttribute('data-folio-deferred-image'))repaginate();
  };
  img.addEventListener('load',settled,{once:true,signal});
  img.addEventListener('error',settled,{once:true,signal});
 }
 // FontFaceSet.ready and loadingdone can describe the SAME font completion.
 // Coalesce them into one animation-frame invalidation: a single late web
 // font should never schedule two identical chapter reflows. Invalidate the
 // glyph metric caches in BOTH cases, not just loadingdone; ready can be the
 // only observed notification for some embedded EPUB font-face loads.
 let fontReflowFrame=0;
 const onChapterFontsLoading=()=>{
  if(signal.aborted||token!==state.renderToken||doc!==$('readerFrame').contentDocument)return;
  folioMarkAnchorGeometryUncertain(folioPageIndex.get(doc));
 };
 const onChapterFontsSettled=()=>{
  if(signal.aborted||token!==state.renderToken||doc!==$('readerFrame').contentDocument)return;
  onChapterFontsLoading();
  if(fontReflowFrame)return;
  fontReflowFrame=requestAnimationFrame(()=>{
   fontReflowFrame=0;
   if(signal.aborted||token!==state.renderToken||doc!==$('readerFrame').contentDocument)return;
   window.FolioKnuthPlass?.invalidate(doc);
   repaginate();
  });
 };
 if(doc.fonts?.status==='loading'){
  onChapterFontsLoading();doc.fonts.ready.then(onChapterFontsSettled).catch(()=>{});
 }
 // Fonts may begin loading after the initial pagination (e.g. Google CJK CSS).
 doc.fonts?.addEventListener?.('loading',onChapterFontsLoading,{signal});
 doc.fonts?.addEventListener?.('loadingdone',onChapterFontsSettled,{signal});
 doc.fonts?.addEventListener?.('loadingerror',onChapterFontsSettled,{signal});
}
function folioRecoverVisibleChapter(prior,request){
 const doc=prior.doc,token=request.token;
 const current=()=>request.book===state.book&&request.load===state.loadToken&&token===state.renderToken&&
  prior.chapter>=0&&prior.chapter===state.chapter&&doc===$('readerFrame').contentDocument&&!$('readerView').hidden;
 if(!doc?.body||!current())return false;
 folioObserveChapterMedia(doc,token);
 // Changes that happened during staging (including a completed font/image)
 // may have been ignored by the old generation. Force a fresh layout pass.
 invalidateFolioPageLayout(doc);
 schedulePagination(pageFraction(),token,0);
 // The loader reuses verified faces but immediately retires pending requests
 // belonging to the failed render generation.
 void Promise.resolve().then(()=>{
  if(!current())return;
  return loadRemoteReaderFonts(doc,token);
 }).catch(e=>console.debug('Font recovery skipped:',e));
 if(!state.noteReturn)scheduleNeighborPreparation(prior.chapter);
 folioEnsureAssetSweep();
 return true;
}
async function folioWaitForStagedFonts(doc,token){
 const zh=state.settings.zhFont;
 const mayNeedRemote=Boolean(FOLIO_CHINESE_WEB_FONTS[zh]&&folioChineseTextSample(doc));
 // English-only or locally ready chapters have no font work to await.
 // The asynchronous remote-font path still runs for Chinese selected fonts.
 if(!mayNeedRemote&&doc.fonts?.status!=='loading')return;
 const budget=mayNeedRemote?260:160;
 let timeout;
 const fontReady=Promise.resolve().then(()=>loadRemoteReaderFonts(doc,token)).then(async()=>{
  if(token!==state.renderToken||!doc.documentElement?.isConnected)return;
  if(doc.fonts?.status==='loading')await doc.fonts.ready.catch(()=>{});
 }).catch(()=>{});
 try{await Promise.race([fontReady,new Promise(resolve=>{timeout=setTimeout(resolve,budget)})])}
 finally{clearTimeout(timeout)}
}
// Track a request before its hidden iframe exists: ZIP extraction and font
// preparation can both yield while the previous chapter remains clickable.
let folioChapterRequest=null;
function folioSetChapterPending(value){
 const info=$('chapterInfo');info.classList.toggle('folio-chapter-pending',value);
 if(value)info.setAttribute('aria-busy','true');else info.removeAttribute('aria-busy');
}
function folioRetireChapterRequest(){
 folioChapterRequest=null;folioSetChapterPending(false);
}
function folioChapterRequestPending(){
 const r=folioChapterRequest;
 return !!r&&r.book===state.book&&r.load===state.loadToken&&r.token===state.renderToken;
}
