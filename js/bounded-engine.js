/* Research only: sequential native-column checkpoints, not production pagination.
 * Owns a dedicated test/measurement document; never run on an active reader.
 * No native full-chapter layout is required to generate the checkpoint chain.
 */
(function(root){
 'use strict';
 const equal=(a,b)=>a.length===b.length&&a.every((r,i)=>r.every((v,j)=>Math.abs(v-b[i][j])<=.25));
 const directPlainSource=blocks=>blocks.every(b=>typeof b==='string'&&/^[\t\n\r ]*<p(?: xmlns="http:\/\/www\.w3\.org\/1999\/xhtml")?>[\x20-\x3b\x3d-\x7e\t\n\r]*<\/p>$/.test(b));
 // Compact *diagnostic* witness for replay. Quantize canonical geometry
 // to 1/8 CSS pixel; two rolling 32-bit hashes plus rectangle count.
 // Collisions are possible: this is not a cryptographic proof, and a
 // false mismatch deliberately rejects the experimental replay.
 function witness(rows){let a=2166136261,b=0x9e3779b9;for(const r of rows)for(const x of r){const v=Math.round(x*8);a=Math.imul(a^(v|0),16777619);b=Math.imul((b+(v|0))^0x85ebca6b,0xc2b2ae35);}return [rows.length,a>>>0,b>>>0];}
 function matches(rows,w){const x=witness(rows);return !!w&&x.every((v,i)=>v===w[i]);}
 function measure(doc,el,origin,baseX,range=doc.createRange()){
  range.selectNodeContents(el);const rows=[];
  for(const r of range.getClientRects())if(r.width>0&&r.height>0)rows.push([r.left-origin.left+baseX,r.top-origin.top,r.width,r.height]);
  return rows;
 }
 // CSSOM string serialization can round large translations (e.g.
 // -218620.53125px -> -218621px). Capture the exact simple horizontal
 // translation through Typed OM when available; keep priority and retain
 // the original fallback for other transforms or unsupported browsers.
 function saveInlineTransform(el){
  const old=el.style.getPropertyValue('transform'),priority=el.style.getPropertyPriority('transform');
  let value=old;
  if(/^translate3d\([^,]+,\s*0px,\s*0px\)$/.test(old))try{
   const t=el.attributeStyleMap?.get('transform'),q=t?.[0];
   if(t.length===1&&q?.x?.unit==='px'&&Number.isFinite(q.x.value)&&q.y?.value===0&&q.z?.value===0)
    value='translate3d('+q.x.value+'px,0,0)';
  }catch{/* Preserve the existing CSSOM fallback. */}
  return ()=>{if(old)el.style.setProperty('transform',value,priority);else el.style.removeProperty('transform');};
 }
 // Research-only viewport-relative geometry: apply the same horizontal
 // translation used for reading BEFORE reading DOMRects. Subtract the small
 // untransformed origin, not a large reconstructed chapter coordinate.
 // Returns source-block and rectangle ordinals so equal-looking lines cannot
 // hide lost, duplicated or reassigned rectangles. Never call on active UI.
 function measurePage(doc,elements,step,localPage,firstBlock=0){
  if(!Number.isFinite(step)||step<=1||!Number.isSafeInteger(localPage)||localPage<0||!Number.isSafeInteger(firstBlock)||firstBlock<0||!Number.isSafeInteger(firstBlock+elements.length)||!Number.isFinite(localPage*step))throw Error('invalid page measurement');
  const body=doc.body;if(!body||elements.some(e=>!body.contains(e)))throw Error('detached page source');
  const restoreTransform=saveInlineTransform(body),priority=body.style.getPropertyPriority('transform'),range=doc.createRange();
  try{
   body.style.setProperty('transform','translate3d(0px,0,0)',priority);
   const origin=body.getBoundingClientRect();
   body.style.setProperty('transform','translate3d('+(-localPage*step)+'px,0,0)',priority);
   const rows=[];
   for(let i=0;i<elements.length;i++){
    range.selectNodeContents(elements[i]);let ordinal=0;
    for(const r of range.getClientRects())if(r.width>0&&r.height>0){
     const x=r.left-origin.left,y=r.top-origin.top;
     if(![x,y,r.width,r.height].every(Number.isFinite))throw Error('invalid page rectangle');
     if(x>=-1&&x<step-1)rows.push([firstBlock+i,ordinal,x,y,r.width,r.height]);
     ordinal++;
    }
   }
   return rows;
  }finally{range.detach?.();restoreTransform();}
 }
 function exactPage(a,b){return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((r,i)=>r.length===6&&b[i]?.length===6&&r.every((v,j)=>Number.isFinite(v)&&v===b[i][j]));}
 // Diagnostic only: a full chapter's float32 absolute edge coordinates
 // may lose precision before the viewport transform is applied. Test a
 // specific endpoint-rounding model, not an arbitrary epsilon. This does
 // NOT prove the true unrounded geometry or authorize production replay.
 function diagnosePageRounding(reference,local,step,globalPage,originX){
  if(!Array.isArray(reference)||!Array.isArray(local)||!Number.isFinite(step)||step<=1||!Number.isSafeInteger(globalPage)||globalPage<0||!Number.isFinite(originX)||!Number.isFinite(globalPage*step+originX))throw Error('invalid rounding diagnosis');
  const out={exact:0,explained:0,unexplained:0,shape:reference.length!==local.length};
  if(out.shape)return out;
  for(let i=0;i<reference.length;i++){
   const a=reference[i],b=local[i];
   if(!Array.isArray(a)||!Array.isArray(b)||a.length!==6||b.length!==6||!a.every(Number.isFinite)||!b.every(Number.isFinite)||a[0]!==b[0]||a[1]!==b[1]||a[4]<=0||b[4]<=0||a[5]<=0||b[5]<=0){out.shape=true;return out;}
   if(a.every((v,j)=>v===b[j])){out.exact++;continue;}
   const x=b[2]+originX+globalPage*step,l=Math.fround(x),r=Math.fround(x+b[4]);
   if(a[3]===b[3]&&a[5]===b[5]&&(a[2]===b[2]||a[2]===l-originX-globalPage*step)&&(a[4]===b[4]||a[4]===r-l))out.explained++;
   else out.unexplained++;
  }
  return out;
 }
 // Research-only single-chain container replay. This is intentionally not
 // an admission certificate: callers must separately prove plain source,
 // author CSS absence and font/geometry equivalence. The native container trial
 // applies its own restricted source admission before using it.
 function validateContainerPath(path){
  if(path===null)return null;
  if(!Array.isArray(path)||path.length<1||path.length>4||!path.every(t=>t==='section'||t==='div'))throw Error('invalid checkpoint container path');
  return Object.freeze([...path]);
 }
 function checkpointRoot(doc,path){let node=doc.body;for(const tag of path||[]){if(node.childElementCount!==1||node.firstElementChild.localName!==tag)return null;node=node.firstElementChild;}return node;}
 function mountElements(doc,elements,cp,containerPath=null){
  const path=validateContainerPath(containerPath),f=doc.createDocumentFragment();let parent=f;
  for(const tag of path||[]){const e=doc.createElement(tag);parent.append(e);parent=e;}
  for(let i=0;i<cp.column;i++){const e=doc.createElement('div');e.style.cssText='height:1px;break-after:column;margin:0;padding:0;border:0';parent.append(e)}
  if(cp.y>0){const e=doc.createElement('div');e.style.cssText='height:'+cp.y+'px;break-inside:avoid;margin:0;padding:0;border:0';parent.append(e)}
  parent.append(...elements);doc.body.replaceChildren(f);return elements;
 }
 // Probe the browser's actual column stride, independently of a nominal
 // CSS width calculation. Dedicated research document only: the source DOM
 // is temporarily replaced, then restored by node identity in finally.
 function calibrateColumnStep(doc,columns,containerPath=null){
  if(!Number.isSafeInteger(columns)||columns<1||columns>3)throw Error('invalid column calibration');
  const path=validateContainerPath(containerPath),body=doc.body;if(!body)throw Error('missing calibration body');
  const original=[...body.childNodes],restoreTransform=saveInlineTransform(body),priority=body.style.getPropertyPriority('transform');
  try{
   body.style.setProperty('transform','translate3d(0px,0,0)',priority);
   const n=columns*5+1,probes=Array.from({length:n},(_,i)=>{const e=doc.createElement('div');e.style.cssText='height:1px;margin:0;padding:0;border:0;break-inside:avoid;'+(i<n-1?'break-after:column':'');return e;});
   mountElements(doc,probes,{column:0,y:0},path);
   const rows=probes.map(e=>{const r=e.getClientRects();if(r.length!==1)throw Error('fragmented calibration probe');const q=r[0];return [q.left,q.top,q.width,q.height];});
   const [x,y,w,h]=rows[0],stride=rows[1][0]-x;
   if(!(stride>0)||!(w>0)||h!==1||rows.some((r,i)=>!r.every(Number.isFinite)||r[0]!==x+i*stride||r[1]!==y||r[2]!==w||r[3]!==h))throw Error('nonuniform native column geometry');
   return {stride,step:stride*columns,probes:n,firstX:x,columnWidth:w};
  }finally{body.replaceChildren(...original);restoreTransform();}
 }
 function mount(doc,blocks,cp,prepare,compose=null,containerPath=null){const t=doc.createElement('template');t.innerHTML=blocks.join('');const elements=[...t.content.children];if(elements.length!==blocks.length)throw Error('source block count mismatch');prepare(t.content);mountElements(doc,[...t.content.childNodes],cp,containerPath);if(compose)compose(doc,elements);return elements;}
 // Tune future batches only, never the committed pagination geometry. A
 // wall-clock timer includes cooperative yields, so use synchronous chunks.
 function nextMeasureCap(count,peak,min,max){
  if(!Number.isFinite(peak)||peak<0)return Math.max(min,Math.min(max,count));
  if(peak>30)return Math.max(min,Math.min(max,Math.floor(count*24/peak)));
  if(peak<18)return Math.min(max,Math.max(min,count+4));
  return Math.max(min,Math.min(max,count));
 }
 // Lossless, window-sized rectangle slabs. Integer encoding is used only
 // when *every* coordinate round-trips exactly at 1/64 CSS px; otherwise
 // retain all IEEE-754 doubles. No rounding tolerance is introduced.
 const rectangleIndexes=new WeakMap();
 function installRectangleIndex(index){
  const store={chunks:[],count:0,rectangles:0,bytes:0,intChunks:0,floatChunks:0};rectangleIndexes.set(index,store);
  Object.defineProperty(index,'rects',{enumerable:true,configurable:false,get:()=>{
   const out=[];for(const c of store.chunks)for(let i=0;i<c.offsets.length-1;i++){
    const rows=[];for(let j=c.offsets[i];j<c.offsets[i+1];j+=4)rows.push([c.data[j]/c.scale,c.data[j+1]/c.scale,c.data[j+2]/c.scale,c.data[j+3]/c.scale]);out.push(rows);
   }return out;
  }});
 }
 // The collector validates coordinates before publication. Keep the same
 // lossless slab format and append only after the complete seam is certified.
 function appendRectangleSlab(index,offsets,flat,integer){
  const store=rectangleIndexes.get(index);if(!store)throw Error('missing rectangle store');
  const scale=integer?64:1,data=integer?new Int32Array(flat.length):Float64Array.from(flat);
  if(integer)for(let j=0;j<flat.length;j++)data[j]=flat[j]*64;
  store.chunks.push({start:store.count,offsets,data,scale});store.count+=offsets.length-1;store.rectangles+=flat.length/4;store.bytes+=offsets.byteLength+data.byteLength;if(integer)store.intChunks++;else store.floatChunks++;
 }
 function rectangleIndexStats(index){const s=rectangleIndexes.get(index);return s?{blocks:s.count,rectangles:s.rectangles,bytes:s.bytes,intChunks:s.intChunks,floatChunks:s.floatChunks,chunks:s.chunks.length}:null;}
 function rectangleChunk(index,block){
  const s=rectangleIndexes.get(index);if(!s||!Number.isSafeInteger(block)||block<0||block>=s.count)return null;
  let lo=0,hi=s.chunks.length-1;while(lo<hi){const m=Math.ceil((lo+hi)/2);if(s.chunks[m].start<=block)lo=m;else hi=m-1;}
  return s.chunks[lo];
 }
 function exactRecordedRows(index,block,rows){
  const c=rectangleChunk(index,block);if(!c||!Array.isArray(rows))return false;
  const i=block-c.start;let j=c.offsets[i];if(c.offsets[i+1]-j!==rows.length*4)return false;
  for(const r of rows){if(!Array.isArray(r)||r.length!==4)return false;for(const v of r)if(!Number.isFinite(v)||v!==c.data[j++]/c.scale)return false;}return true;
 }
 // Replay only needs to certify live geometry, not retain another array of
 // every line rectangle. Compare the native rectangle list directly with
 // the lossless slab (when required), while computing the same range and
 // independent diagnostic witness. Preserve the order and coordinate math.
 function checkReplayBlock(index,block,element,origin,baseX,step,range,exact){
  const c=exact?rectangleChunk(index,block):null;
  if(exact&&!c)return 'exact container replay differs';
  let j=0,end=0;if(c){const i=block-c.start;j=c.offsets[i];end=c.offsets[i+1];}
  let count=0,first=Infinity,last=-1,a=2166136261,b=0x9e3779b9;
  range.selectNodeContents(element);
  for(const r of range.getClientRects()){
   const w=r.width,h=r.height;if(!(w>0&&h>0))continue;
   const x=r.left-origin.left+baseX,y=r.top-origin.top;
   if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(w)||!Number.isFinite(h))return 'invalid replay rectangle';
   if(c&&(j+4>end||x!==c.data[j++]/c.scale||y!==c.data[j++]/c.scale||w!==c.data[j++]/c.scale||h!==c.data[j++]/c.scale))return 'exact container replay differs';
   const page=Math.floor((x+1)/step);first=Math.min(first,page);last=Math.max(last,page);count++;
   // Unrolled to avoid constructing [x,y,w,h] solely for the witness.
   let v=Math.round(x*8)|0;a=Math.imul(a^v,16777619);b=Math.imul((b+v)^0x85ebca6b,0xc2b2ae35);
   v=Math.round(y*8)|0;a=Math.imul(a^v,16777619);b=Math.imul((b+v)^0x85ebca6b,0xc2b2ae35);
   v=Math.round(w*8)|0;a=Math.imul(a^v,16777619);b=Math.imul((b+v)^0x85ebca6b,0xc2b2ae35);
   v=Math.round(h*8)|0;a=Math.imul(a^v,16777619);b=Math.imul((b+v)^0x85ebca6b,0xc2b2ae35);
  }
  if(!count)return 'empty or detached replay block';
  if(c&&j!==end)return 'exact container replay differs';
  if(first!==rangeStart(index,block)||last!==rangeEnd(index,block))return 'replay page-range mismatch';
  const expected=witnessAt(index,block);
  if(!expected||count!==expected[0]||(a>>>0)!==expected[1]||(b>>>0)!==expected[2])return 'replay geometry witness mismatch';
  return null;
 }
 const compactIndexes=new WeakMap();
 function rangeCount(index){return compactIndexes.get(index)?.length/5||index.ranges.length;}
 function rangeStart(index,i){const words=compactIndexes.get(index);return words?words[i*5]:index.ranges[i]?.[0];}
 function rangeEnd(index,i){const words=compactIndexes.get(index);return words?words[i*5+1]:index.ranges[i]?.[1];}
 function witnessAt(index,i){const words=compactIndexes.get(index);return words?[words[i*5+2],words[i*5+3],words[i*5+4]]:index.witnesses[i];}
 function isCompact(index){return compactIndexes.has(index);}
 function installCompact(result,words){
  compactIndexes.set(result,words);
  Object.defineProperties(result,{
   ranges:{enumerable:true,configurable:false,get:()=>Array.from({length:words.length/5},(_,i)=>[words[i*5],words[i*5+1]])},
   witnesses:{enumerable:true,configurable:false,get:()=>Array.from({length:words.length/5},(_,i)=>[words[i*5+2],words[i*5+3],words[i*5+4]])}
  });
 }
 function create({doc,blocks,step,columns,prepare,compose=null,composeAsync=null,windowSize=40,overlap=8,maxMeasure=windowSize,measureChars=Infinity,adaptiveMeasure=false,captureRects=false,valid=()=>true,initialIndex=null,containerPath=null,containerQuality=false,reusePlainOverlap=false}){
  const path=validateContainerPath(containerPath);
  // Container quality uses exact rectangles and asynchronous composition.
  // Persistent seeds and direct-prose synchronous composition stay excluded.
  if(containerQuality&&!path||path&&(initialIndex||compose||(composeAsync&&!containerQuality)||containerQuality&&(!composeAsync||!captureRects)))throw Error('container checkpoint composition requires exact unseeded asynchronous mode');
  if(!Number.isInteger(windowSize)||!Number.isInteger(overlap)||overlap<2||windowSize<=overlap||!Number.isInteger(columns)||columns<1||!(step>0)||!blocks.length)throw Error('invalid geometry or window');
  if(!Number.isInteger(maxMeasure)||maxMeasure<windowSize||!(measureChars>0))throw Error('invalid measurement cap');
  const body=doc.body,stride=step/columns;
  const reuseOverlap=!!reusePlainOverlap&&!!path&&!compose&&(!composeAsync||containerQuality)&&blocks.every(b=>typeof b==="string"&&/^<p>[^<]*<\/p>$/.test(b));
  // Direct native plain paragraphs may also retain their seam nodes. This
  // is a private measurement optimization, not a continuity certificate.
  // Whitespace and the canonical XHTML namespace are preserved verbatim.
  const directPlain=!!reusePlainOverlap&&!path&&!compose&&!composeAsync&&directPlainSource(blocks);
  if(reuseOverlap||directPlain)blocks=Object.freeze(blocks.slice());
  if(compose&&composeAsync)throw Error('choose one composition mode');
  let start=0,cp={spread:0,column:0,y:0},pending=null,status='pending',inFlight=null,lastVerified=null,measureCap=adaptiveMeasure?windowSize:maxMeasure;
  const abort=new AbortController();
  const result={windows:[],rects:[],ranges:[],witnesses:[],checkpoints:[],maxBlocks:0,overlapComparisons:0,pages:0};
  let overlapNodesReused=0;
  if(path&&captureRects)installRectangleIndex(result);
  // A structurally consistent optional seed can restore a verified prefix.
  // Partial seeds retain the exact seam rectangles for the next overlap check.
  // The controller still verifies actual geometry on every new replay window.
  if(initialIndex&&!captureRects){try{
   const x=initialIndex,integer=Number.isSafeInteger;
   const words=x.packedWords,packed=words instanceof Uint32Array;
   const count=packed?words.length/5:x.ranges?.length,complete=count===blocks.length,resume=x.resume;
   const first=i=>packed?words[i*5]:x.ranges[i]?.[0],last=i=>packed?words[i*5+1]:x.ranges[i]?.[1];
   // Direct scalar validation for a complete packed seed. Partial seeds keep
   // the mutable appendable arrays and exact seam rectangles.
   let packedValid=packed&&complete&&!resume&&integer(count)&&count>0;
   if(packedValid)for(let i=0;i<count;i++)if(first(i)>last(i)||last(i)>=x.pages||!words[i*5+2]||(i&&(first(i)<first(i-1)||last(i)<last(i-1)))){packedValid=false;break;}
   const good=integer(count)&&count>0&&count<=blocks.length&&integer(x.pages)&&x.pages>0&&(packed?packedValid:x.witnesses?.length===count)&&x.checkpoints?.length===x.windows?.length&&x.checkpoints.length>0&&
    (packed||x.ranges.every((r,i)=>Array.isArray(r)&&r.length===2&&r.every(integer)&&r[0]>=0&&r[1]>=r[0]&&r[1]<x.pages&&(!i||r[0]>=x.ranges[i-1][0]&&r[1]>=x.ranges[i-1][1])))&&first(0)===0&&last(count-1)===x.pages-1&&
    (packed||x.witnesses.every(w=>Array.isArray(w)&&w.length===3&&w.every(integer)&&w[0]>0&&w.slice(1).every(v=>v>=0&&v<=0xffffffff)))&&
    x.checkpoints.every((c,i)=>c&&typeof c==='object'&&integer(c.start)&&c.start>=0&&c.start<count&&integer(c.spread)&&integer(c.column)&&c.column>=0&&c.column<columns&&c.spread>=0&&c.spread<=first(c.start)&&Number.isFinite(c.y)&&c.y>=0&&c.y<doc.defaultView.innerHeight&&(!i?c.start===0&&c.spread===0&&c.column===0&&c.y===0:(c.start===x.windows[i-1]?.start+x.windows[i-1]?.committed&&c.spread>=x.checkpoints[i-1].spread))&&x.windows[i]?.start===c.start&&integer(x.windows[i].committed)&&x.windows[i].committed>0&&integer(x.windows[i].end)&&x.windows[i].end<=blocks.length&&x.windows[i].end>=c.start+x.windows[i].committed)&&
    x.windows.at(-1).start+x.windows.at(-1).committed===count&&integer(x.maxBlocks)&&x.maxBlocks>0&&x.maxBlocks<=maxMeasure&&
    x.windows.every(w=>w.end-w.start<=maxMeasure&&w.committed===(w.end===blocks.length?w.end-w.start:w.end-w.start-overlap))&&
    (complete?!resume:resume&&resume.start===count&&x.windows.at(-1).end===count+overlap&&integer(resume.cp?.spread)&&resume.cp.spread>=0&&resume.cp.spread<=x.pages&&integer(resume.cp.column)&&resume.cp.column>=0&&resume.cp.column<columns&&Number.isFinite(resume.cp.y)&&resume.cp.y>=0&&resume.cp.y<doc.defaultView.innerHeight&&Array.isArray(resume.pending)&&resume.pending.length===overlap&&resume.pending.every(rows=>Array.isArray(rows)&&rows.length>0&&rows.every(row=>Array.isArray(row)&&row.length===4&&row.every(Number.isFinite)&&row[2]>0&&row[3]>0)));
   if(good){if(packed){const {packedWords,...meta}=x;Object.assign(result,meta);installCompact(result,packedWords);}else{
    Object.assign(result,x);
    // A resumed session owns its appendable arrays. The input snapshot may
    // still be retained by the cache or used to start a second session.
    if(!complete)for(const key of ['ranges','witnesses','checkpoints','windows','rects'])result[key]=Array.isArray(result[key])?result[key].slice():[];
   }start=count;if(complete)status='complete';else{cp={...resume.cp};pending=resume.pending;}}
  }catch{/* Invalid optional index: measure normally. */}}
  if(status!=='complete')body.style.transform='translate3d(0px,0,0)';
  function cancel(){lastVerified=null;if(status==='pending'){status='cancelled';pending=null;abort.abort();}return status;}
  function current(){if(status!=='pending')return false;if(!valid()||doc.body!==body){cancel();return false;}return true;}
  // Private certified plain measurement only. The quality caller must
  // restore the previous composition in prepare(), preserving original text
  // nodes. No composed line nodes or previously measured geometry are reused.
  // Preserve the actual overlap nodes AND their container; independently
  // measure every block and require exact seam agreement before committing.
  function mountOverlap(previous,end){
   if(!reuseOverlap||!previous||!pending||previous.end!==start+overlap||previous.verifiedEnd!==start)return null;
   const parent=checkpointRoot(doc,path),nodes=previous.elements.slice(-overlap);
   if(!parent||nodes.length!==overlap||parent.lastChild!==nodes.at(-1))return null;
   for(let q=parent;q!==body;q=q.parentNode){if(!q.parentNode||q.attributes.length||q.parentNode.childNodes.length!==1||q.parentNode.firstChild!==q)return null;}
   // Restore the old quality DOM before testing its exact original source.
   // prepare() already performs that restoration in the ordinary mount path.
   // No display document is involved, and all retained paragraphs will be
   // composed and validated again using the normal quality pipeline.
   const suffix=blocks.slice(start+overlap,end),template=doc.createElement('template');template.innerHTML=suffix.join('');
   const fresh=[...template.content.children];
   if(fresh.length!==suffix.length||template.content.childNodes.length!==fresh.length||fresh.some(e=>e.localName!=='p'||e.attributes.length||e.childNodes.length!==1||e.firstChild.nodeType!==3))return null;
   if(containerQuality){
    const discard=previous.elements.slice(0,-overlap);
    // Only the known outgoing blocks of the private measurement window may
    // bypass restoration. Structural failure still rebuilds from source.
    if(discard.some(e=>e.parentNode!==parent||e.ownerDocument!==doc))return null;
    prepare(template.content,discard);
   }
   for(let i=0;i<nodes.length;i++){
    const e=nodes[i],source=blocks[start+i];
    // restore() may leave an empty style attribute after removing its own
    // indentation property. Canonical source paragraphs have no attributes.
    if(containerQuality&&e.getAttribute('style')==='')e.removeAttribute('style');
    if(e.parentNode!==parent||e.ownerDocument!==doc||e.localName!=='p'||e.namespaceURI!=='http://www.w3.org/1999/xhtml'||e.attributes.length||e.childNodes.length!==1||e.firstChild.nodeType!==3||i&&nodes[i-1].nextSibling!==e)return null;
    if(source.includes('&')?e.outerHTML!==source:e.firstChild.nodeValue!==source.slice(3,-4))return null;
   }
   // Only the fresh source needs script-font preparation; the retained
   // paragraphs are pristine and already checked against immutable source.
   if(!containerQuality)prepare(template.content);
   if(template.content.childNodes.length!==fresh.length||fresh.some((e,i)=>e!==template.content.childNodes[i]))throw Error('overlap preparation replaced source');
   while(parent.firstChild!==nodes[0])parent.firstChild.remove();
   const spacers=doc.createDocumentFragment();
   for(let i=0;i<cp.column;i++){const e=doc.createElement('div');e.style.cssText='height:1px;break-after:column;margin:0;padding:0;border:0';spacers.append(e);}
   if(cp.y>0){const e=doc.createElement('div');e.style.cssText='height:'+cp.y+'px;break-inside:avoid;margin:0;padding:0;border:0';spacers.append(e);}
   parent.prepend(spacers);parent.append(template.content);
   overlapNodesReused+=nodes.length;return [...nodes,...fresh];
  }
  function mountDirectOverlap(previous,end){
   if(!directPlain||!previous||!pending||previous.end!==start+overlap||previous.verifiedEnd!==start)return null;
   const nodes=previous.elements.slice(-overlap);
   if(nodes.length!==overlap||body.lastChild!==nodes.at(-1))return null;
   // Validate every retained paragraph and its original leading separator.
   // No styles, mixed-script wrappers or externally edited nodes may pass.
   let seam=null;
   for(let i=0;i<nodes.length;i++){
    const e=nodes[i],source=blocks[start+i],prefix=source.match(/^[\t\n\r ]*/)[0];
    if(e.parentNode!==body||e.ownerDocument!==doc||e.namespaceURI!=='http://www.w3.org/1999/xhtml'||e.localName!=='p'||e.childNodes.length!==1||e.firstChild.nodeType!==3)return null;
    const namespaced=source.startsWith('<p xmlns=',prefix.length),open=namespaced?'<p xmlns="http://www.w3.org/1999/xhtml">':'<p>';
    if(e.attributes.length!==(namespaced?1:0)||(namespaced&&e.getAttribute('xmlns')!=='http://www.w3.org/1999/xhtml'))return null;
    // Avoid serializing a retained element merely to compare ordinary text.
    // Entity-bearing source still uses the exact serialized witness.
    const text=source.slice(prefix.length+open.length,-4);
    if(text.includes('&')||text.includes('>')?e.outerHTML!==source.slice(prefix.length):e.firstChild.nodeValue!==text)return null;
    const first=prefix?e.previousSibling:e;
    if(prefix&&(first?.nodeType!==3||first.nodeValue!==prefix))return null;
    if(i&&nodes[i-1].nextSibling!==first)return null;
    if(!i)seam=first;
   }
   const suffix=blocks.slice(start+overlap,end),template=doc.createElement('template');template.innerHTML=suffix.join('');
   const fresh=[...template.content.children],original=[...template.content.childNodes];
   if(fresh.length!==suffix.length)return null;
   prepare(template.content);
   if(original.length!==template.content.childNodes.length||original.some((e,i)=>e!==template.content.childNodes[i]))throw Error('direct overlap preparation replaced source');
   while(body.firstChild!==seam)body.firstChild.remove();
   const spacers=doc.createDocumentFragment();
   for(let i=0;i<cp.column;i++){const e=doc.createElement('div');e.style.cssText='height:1px;break-after:column;margin:0;padding:0;border:0';spacers.append(e);}
   if(cp.y>0){const e=doc.createElement('div');e.style.cssText='height:'+cp.y+'px;break-inside:avoid;margin:0;padding:0;border:0';spacers.append(e);}
   body.prepend(spacers);body.append(template.content);overlapNodesReused+=nodes.length;
   return [...nodes,...fresh];
  }
  function stage(){const previous=lastVerified;lastVerified=null;const t=performance.now();
   // Keep the first visible result small. Later windows may amortize the
   // fixed composition and overlap costs, subject to a source-size cap.
   let end=Math.min(start+windowSize,blocks.length),chars=0;
   if(start>0&&measureCap>windowSize){
    for(let i=start;i<end;i++)chars+=blocks[i].length;
    while(end<blocks.length&&end-start<measureCap&&chars+blocks[end].length<=measureChars)chars+=blocks[end++].length;
   }
   const last=end===blocks.length;
   const elements=mountOverlap(previous,end)||mountDirectOverlap(previous,end)||mount(doc,blocks.slice(start,end),cp,prepare,null,path),layoutRoot=checkpointRoot(doc,path);return {t,end,last,elements,layoutRoot,mountMs:performance.now()-t};
  }
  function* collectWindow({t,end,last,elements,layoutRoot,mountMs},composition=null,sliced=false){
    const finishStart=performance.now();
    if(!current())return {done:true,status};
    if(!layoutRoot||checkpointRoot(doc,path)!==layoutRoot||elements.some(e=>e.parentNode!==layoutRoot))throw Error('composition replaced source blocks');
    const origin=body.getBoundingClientRect(),range=doc.createRange();
    const commit=last?elements.length:elements.length-overlap,slab=!!path&&captureRects;
    const flat=slab?[]:null,offsets=slab?new Uint32Array(commit+1):null;
    let integer=true;
    const ranges=[],witnesses=[],retained=[],directRows=[];
    let comparisons=0,sliceStart=t,sliceBlocks=0,geometryYields=0;
    // Only the outgoing seam and explicit research captures need nested
    // row arrays. The committed slab and diagnostic witnesses are collected
    // directly from the native list, without publishing any partial index.
    try{for(let i=0;i<elements.length;i++){
     const old=pending?.[i],keep=i>=commit||captureRects&&!path,rows=keep?[]:null;
     let count=0,first=Infinity,lastPage=-1,a=2166136261,b=0x9e3779b9, mismatch=-1,changed=null;
     range.selectNodeContents(elements[i]);
     for(const r of range.getClientRects()){
      const w=r.width,h=r.height;if(!(w>0&&h>0))continue;
      const x=r.left-origin.left+cp.spread*step,y=r.top-origin.top;
      if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(w)||!Number.isFinite(h))throw Error('invalid exact rectangle');
      if(old&&mismatch<0&&count<old.length){const q=old[count];
       if(path?(q[0]!==x||q[1]!==y||q[2]!==w||q[3]!==h):!(Math.abs(q[0]-x)<=.25&&Math.abs(q[1]-y)<=.25&&Math.abs(q[2]-w)<=.25&&Math.abs(q[3]-h)<=.25)){mismatch=count;changed=[x,y,w,h];}
      }
      if(rows)rows.push([x,y,w,h]);
      if(i<commit){
       const page=Math.floor((x+1)/step);first=Math.min(first,page);lastPage=Math.max(lastPage,page);
       let v=Math.round(x*8)|0;a=Math.imul(a^v,16777619);b=Math.imul((b+v)^0x85ebca6b,0xc2b2ae35);
       v=Math.round(y*8)|0;a=Math.imul(a^v,16777619);b=Math.imul((b+v)^0x85ebca6b,0xc2b2ae35);
       v=Math.round(w*8)|0;a=Math.imul(a^v,16777619);b=Math.imul((b+v)^0x85ebca6b,0xc2b2ae35);
       v=Math.round(h*8)|0;a=Math.imul(a^v,16777619);b=Math.imul((b+v)^0x85ebca6b,0xc2b2ae35);
       if(slab){if(flat.length>0xffffffff-4)throw Error('rectangle slab too large');flat.push(x,y,w,h);
        if(integer){const qx=x*64,qy=y*64,qw=w*64,qh=h*64;
         integer=Number.isInteger(qx)&&qx>=-2147483648&&qx<=2147483647&&Number.isInteger(qy)&&qy>=-2147483648&&qy<=2147483647&&Number.isInteger(qw)&&qw>=-2147483648&&qw<=2147483647&&Number.isInteger(qh)&&qh>=-2147483648&&qh<=2147483647;}
       }
      }
      count++;
     }
     if(!count)throw Error('empty block geometry');
     if(old&&mismatch<0&&old.length>count){mismatch=count;changed=null;}
     if(old){comparisons++;
      if(old.length!==count||mismatch>=0){
       if(path){const j=mismatch>=0?mismatch:Math.min(old.length,count);result.rejection={reason:'exact container overlap differs',block:start+i,step,checkpoint:{...cp},oldCount:old.length,newCount:count,rectangle:j,previous:mismatch>=0?old[j]:null,current:mismatch>=0?changed:null};throw Error('overlap differs at '+(start+i)+' '+JSON.stringify(result.rejection));}
       throw Error('overlap differs at '+(start+i));
      }
     }
     if(i<commit){ranges.push([first,lastPage]);witnesses.push([count,a>>>0,b>>>0]);if(slab)offsets[i+1]=flat.length;if(captureRects&&!path)directRows.push(rows);}
     else retained.push(rows);
     // A private native measurement frame may yield between complete blocks.
     // The caller validates the environment before resuming; nothing enters
     // the public index until the entire window and its seam are certified.
     if(sliced&&i+1<elements.length&&(++sliceBlocks>=16||performance.now()-sliceStart>=6)){
      geometryYields++;yield origin;sliceStart=performance.now();sliceBlocks=0;
     }
    }}finally{range.detach?.();}
    let nextCP=null;
    if(!last){const next=elements[commit].getClientRects()[0];if(!next||next.width<=0||next.height<=0)throw Error('missing checkpoint');const col=Math.round((next.left-origin.left)/stride)+cp.spread*columns,y=next.top-origin.top;if(col<cp.spread*columns+cp.column||y<-.25||!Number.isFinite(y)||y>=origin.height)throw Error('invalid checkpoint height');nextCP={spread:Math.floor(col/columns),column:col%columns,y:Math.max(0,y)};}
    if(slab)appendRectangleSlab(result,offsets,flat,integer);
    result.overlapComparisons+=comparisons;
    for(let i=0;i<commit;i++){result.ranges.push(ranges[i]);result.witnesses.push(witnesses[i]);result.pages=Math.max(result.pages,ranges[i][1]+1);if(captureRects&&!path)result.rects.push(directRows[i]);}
    result.maxBlocks=Math.max(result.maxBlocks,elements.length);result.checkpoints.push({start,...cp});const finishMs=performance.now()-finishStart;
    const record={start,end,committed:commit,ms:performance.now()-t};
    if(sliced)record.geometryYields=geometryYields;
    if(adaptiveMeasure&&Number.isFinite(composition?.tailMs)&&Number.isFinite(composition?.peakMs)&&Number.isFinite(composition?.firstMs)){
     // The first synchronous composition chunk can follow mounting in the
     // same task; the final chunk can include geometry collection. No timer
     // wait contributes to the estimate. The base window is a soft floor.
     const peak=(composition.yields??composition.slices)===0?mountMs+composition.tailMs+finishMs:Math.max(mountMs+composition.firstMs,composition.peakMs,composition.tailMs+finishMs);
     record.peakMs=peak;record.phaseYields=composition.phaseYields||0;record.workerYields=composition.workerYields||0;record.workerAccepted=composition.workerAccepted||0;record.mountMs=mountMs;record.finishMs=finishMs;record.cap=measureCap;
     if(!last)measureCap=nextMeasureCap(elements.length,peak,windowSize,maxMeasure);
     record.nextCap=measureCap;
    }
    result.windows.push(record);
    lastVerified={start,end,verifiedEnd:start+commit,checkpoint:{...cp},elements};
    if(last){status='complete';pending=null;delete result.resume;return {done:true,status,record};}
    cp=nextCP;pending=retained;start+=commit;
    result.resume={start,cp:{...cp},pending};
    return {done:false,status,record};
  }
  function finish(work,composition=null){return collectWindow(work,composition).next().value;}
  async function finishSliced(work){
   // Only the native, direct-plain, private measurement document may use
   // this path. All author/quality/container composition stays synchronous
   // here. Watch DOM and font changes across the actual task boundaries.
   const view=doc.defaultView,fonts=doc.fonts;
   if(!view||!fonts||fonts.status!=='loaded'||!view.MutationObserver)return finish(work);
   // CSSOM changes are not observed by MutationObserver. Limit the exact
   // stylesheet witness to inspectable, non-imported sheets. An opaque or
   // oversized environment keeps the old synchronous measurement path.
   // Capture once, then compare in traversal order without allocating a
   // duplicate array or serializing the rest of a mismatched sheet. Keep
   // the previous exact rule/character bounds, including nested groups.
   const faceFields=['status','family','style','weight','stretch','unicodeRange','variant','featureSettings','variationSettings','display','ascentOverride','descentOverride','lineGapOverride','sizeAdjust'];
   const witness=(expected=null)=>{try{
    if(doc.adoptedStyleSheets?.length||doc.getAnimations?.().length||fonts.size>256)return null;
    const parts=expected||[];let at=0,chars=0,rules=0;
    const mismatch=()=>{throw Error('measurement environment witness differs');};
    const value=v=>{if(expected){if(at>=parts.length||parts[at]!==v)mismatch();}else parts.push(v);at++;};
    // Loaded FontFace additions/deletions and descriptor edits need not
    // dispatch loading events; compare the actual set and descriptors too.
    value(fonts.size);for(const face of fonts){value(face);for(const field of faceFields)value(face[field]);}
    const visit=list=>{for(const r of list){
     if(++rules>1024||r.type===3)throw Error('opaque measurement stylesheet');
     if(r.type===4)value(view.matchMedia(r.conditionText).matches);
     const children=r.cssRules;if(children)visit(children);
     const text=r.cssText;chars+=text.length;if(chars>131072)throw Error('measurement stylesheet too large');value(text);
    }};
    for(const sheet of doc.styleSheets){const media=sheet.media?.mediaText||'';value(sheet);value(sheet.disabled);value(media);value(!media||media==='all'||view.matchMedia(media).matches);visit(sheet.cssRules);}
    return at===parts.length?parts:null;
   }catch{return null;}};
   const styles=witness();if(!styles)return finish(work);
   const width=view.innerWidth,height=view.innerHeight,dpr=view.devicePixelRatio;
   let invalid=false;const changed=()=>{invalid=true;};
   const observer=new view.MutationObserver(changed);
   observer.observe(doc.documentElement,{subtree:true,childList:true,attributes:true,characterData:true});
   for(const event of ['loading','loadingdone','loadingerror'])fonts.addEventListener(event,changed);
   const iterator=collectWindow(work,null,true);
   try{
    let item=iterator.next();
    while(!item.done){
     const origin=item.value;
     // Cancellation must release the iterator, range and observers even
     // if a background scheduler delays the continuation indefinitely.
     // Race only the wait; the native yield itself need not be cancellable.
     const signal=abort.signal;
     let onAbort;
     try{
      const stopped=new Promise(resolve=>{onAbort=resolve;signal.addEventListener('abort',onAbort,{once:true});if(signal.aborted)resolve();});
      const pause=typeof root.scheduler?.yield==='function'?root.scheduler.yield():new Promise(resolve=>root.setTimeout(resolve,0));
      await Promise.race([pause,stopped]);
     }finally{signal.removeEventListener('abort',onAbort);}
     if(!current())return {done:true,status};
     if(invalid||observer.takeRecords().length||doc.defaultView!==view||view.innerWidth!==width||view.innerHeight!==height||view.devicePixelRatio!==dpr||fonts.status!=='loaded')throw Error('sliced measurement environment changed');
     if(!witness(styles))throw Error('sliced measurement stylesheet or font set changed');
     const r=body.getBoundingClientRect();
     if(r.x!==origin.x||r.y!==origin.y||r.width!==origin.width||r.height!==origin.height)throw Error('sliced measurement origin changed');
     item=iterator.next();
    }
    return item.value;
   }finally{iterator.return();observer.disconnect();for(const event of ['loading','loadingdone','loadingerror'])fonts.removeEventListener(event,changed);}
  }
  function reject(error){lastVerified=null;if(status==='pending'){status='rejected';pending=null;abort.abort();}throw error;}
  function next(){
   if(composeAsync||inFlight)throw Error('asynchronous composition requires nextAsync');
   if(!current())return {done:true,status};
   try{const work=stage();if(compose){const response=compose(doc,work.elements);if(response&&typeof response.then==='function')throw Error('use composeAsync for asynchronous composition');}return finish(work);}catch(error){return reject(error);}
  }
  // Only one mounted measurement window may exist per session. A yield must
  // never publish a stale index or allow a second caller to replace its DOM.
  function nextAsync({slice=false}={}){
   if(inFlight)return inFlight;
   if(!current())return Promise.resolve({done:true,status});
   const task=Promise.resolve().then(async()=>{
    if(!current())return {done:true,status};
    try{const work=stage();let composition=null;if(composeAsync)composition=await composeAsync(doc,work.elements,abort.signal);else if(compose)composition=await compose(doc,work.elements);
     if(!current())return {done:true,status};return slice&&directPlain?await finishSliced(work):finish(work,composition);
    }catch(error){if(status==='cancelled')return {done:true,status};return reject(error);}
   });
   inFlight=task.finally(()=>{inFlight=null;});return inFlight;
  }
  return {next,nextAsync,cancel,verifiedWindow(){
   const layoutRoot=checkpointRoot(doc,path);
   return lastVerified&&doc.body===body&&layoutRoot&&lastVerified.elements.every(e=>e.parentNode===layoutRoot)?lastVerified:null;
  },get overlapNodesReused(){return overlapNodesReused},get status(){return status},get result(){return result}};
 }
 function run(options){const session=create({...options,captureRects:true});while(!session.next().done){}if(session.status!=='complete')throw Error('checkpoint run did not complete');return session.result;}
 // Use the compact per-block page ranges, not retained glyph rectangles.
 // The complete chain must be verified externally before it is used for
 // reading; matching overlap does not prove arbitrary CSS is safe.
 function windowForPage(index,target,windowSize=40){
  if(!Number.isInteger(target)||target<0||target>=index.pages||!index.checkpoints.length||!rangeCount(index))throw Error('invalid page');
  const count=rangeCount(index);
  // First block whose last occupied page is >= target; ranges are in DOM order.
  let lo=0,hi=count;
  while(lo<hi){const mid=(lo+hi)>>1;if(rangeEnd(index,mid)<target)lo=mid+1;else hi=mid;}
  const first=lo;if(first>=count||rangeStart(index,first)>target)throw Error('unoccupied page');
  lo=first;hi=count;
  while(lo<hi){const mid=(lo+hi)>>1;if(rangeStart(index,mid)<=target)lo=mid+1;else hi=mid;}
  const last=lo-1;
  lo=0;hi=index.checkpoints.length;
  while(lo<hi){const mid=(lo+hi)>>1,c=index.checkpoints[mid];if(c.start<=first&&c.spread<=target)lo=mid+1;else hi=mid;}
  const cp=index.checkpoints[lo-1];
  if(!cp)throw Error('missing preceding checkpoint');
  return {checkpoint:cp,start:cp.start,end:Math.min(count,Math.max(cp.start+windowSize,last+2)),first,last,localPage:target-cp.spread};
 }
 // Dedicated hidden measurement/display document helper. Yield between
 // solver slices and at phase boundaries when the current task is expensive.
 // Each DOM commit and validation is still atomic; never publish an
 // intermediate window. Recheck cancellation after every task boundary.
 // Use the reader-owned native preview rule only on certified hidden prose.
 // It changes wrapping/alignment, not fonts, padding, or column measure.
 // Clear every temporary marker BEFORE actual validation or restoration.
 function fastNative(doc,elements){
  const attr='data-folio-native-fast-pending',rule=doc.getElementById('folio-native-fast-style');
  if(!rule||rule.textContent!=='body p['+attr+']:where(:not([data-folio-kp])){--folio-pending-native-align:start;text-wrap:wrap}')return ()=>{};
  const marked=[];
  for(const p of elements)if(p.localName==='p'&&!p.hasAttribute(attr)){p.setAttribute(attr,'');marked.push(p);}
  return ()=>{for(const p of marked)p.removeAttribute(attr);marked.length=0;};
 }
 async function composeQuality(doc,elements,available,{key,prepKey,budgetMs=8,signal,valid=()=>true,nativePreview=false,containerPath=null}={}){
  const start=performance.now(),kp=root.FolioKnuthPlass,body=doc.body,original=elements.map(e=>e.textContent),path=validateContainerPath(containerPath),parent=checkpointRoot(doc,path);
  if(!kp||(typeof available!=='function'&&!(available>0))||!key||!prepKey)throw Error('invalid quality composition');
  const check=()=>{if(signal?.aborted||!valid()||doc.body!==body||!parent||checkpointRoot(doc,path)!==parent||elements.some(e=>e.parentNode!==parent))throw Error('quality composition cancelled');};
  const before=kp.cacheStats(doc);let slices=0,maxSlice=0,started=false,chunkStart=start,firstMs=0,peakMs=0,yields=0,phaseYields=0,workerYields=0;
  // Count every task boundary, not just solver slices, for the adaptive
  // measurement controller. Waiting for the timer is excluded from cost.
  const pause=async(phase=false)=>{const elapsed=performance.now()-chunkStart;if(!yields)firstMs=elapsed;peakMs=Math.max(peakMs,elapsed);yields++;if(phase)phaseYields++;await new Promise(resolve=>setTimeout(resolve,0));chunkStart=performance.now();check();};
  const due=()=>performance.now()-chunkStart>=Math.max(8,budgetMs);
  let clearPreview=()=>{};
  try{
   check();if(nativePreview)clearPreview=fastNative(doc,elements);if(typeof available==='function')available=available();if(!(available>0))throw Error('invalid quality measure');started=true;kp.typeset(doc,available,{enabled:true,budgetMs:0,deferValidation:true,key,prepKey});
   if(kp.stats(doc).progressiveRemaining||kp.stats(doc).progressiveReady){let r;do{await pause();r=kp.refine(doc,{budgetMs});maxSlice=Math.max(maxSlice,r.elapsedMs||0);if(r.stale||++slices>10000)throw Error('quality refinement stale');
     if(!r.done&&r.optimizationInProgress&&!r.measurementInProgress&&kp.solvePendingInWorker){
      const work=kp.solvePendingInWorker(doc,signal);
      if(work){const elapsed=performance.now()-chunkStart;peakMs=Math.max(peakMs,elapsed);yields++;workerYields++;await work;chunkStart=performance.now();check();}
     }
    }while(!r.done);
    if(due())await pause(true);check();if(kp.commitRefinement(doc).stale)throw Error('quality commit stale');}
   if(due())await pause(true);check();clearPreview();kp.validate(doc);check();
   if(due())await pause(true);
   if(elements.some((e,i)=>e.textContent!==original[i]))throw Error('quality composition changed source');
   const after=kp.cacheStats(doc),tailMs=performance.now()-chunkStart;
   if(!yields)firstMs=tailMs;
   return {processed:elements.filter(e=>e.hasAttribute('data-folio-kp')).length,ms:performance.now()-start,slices,yields,phaseYields,workerYields,workerAccepted:kp.stats(doc)?.workerAccepted||0,maxSlice,firstMs,peakMs,tailMs,hits:Math.max(0,after.planHits-before.planHits),misses:Math.max(0,after.planMisses-before.planMisses)};
  }catch(e){clearPreview();if(started&&doc.body===body&&parent&&checkpointRoot(doc,path)===parent&&elements.every(el=>el.parentNode===parent))kp.restore(doc,null);throw e;}finally{clearPreview();}
 }
 root.FolioCheckpointResearch={create,run,equal,directPlainSource,measure,validateContainerPath,checkpointRoot,measurePage,exactPage,diagnosePageRounding,calibrateColumnStep,mount,windowForPage,witness,matches,composeQuality,mountElements,nextMeasureCap,fastNative,rangeCount,rangeStart,rangeEnd,witnessAt,isCompact,rectangleIndexStats,exactRecordedRows,checkReplayBlock,saveInlineTransform};
})(window);

/* Experimental virtual reading controller. Requires two dedicated documents with
 * identical, stable native column styles and a prevalidated plain-prose source.
 * Does not own Folio's persistent reading state or production navigation. */
(function(root){
'use strict';
function create({measureDoc,displayDoc,blocks,step,columns,prepare,valid=()=>true,notify=()=>{},schedule=fn=>setTimeout(fn,0),unschedule=id=>clearTimeout(id),windowSize=40,overlap=8,maxDisplay=96,maxMeasure=windowSize,measureChars=Infinity,adaptiveMeasure=false,sourceId=null,locationCodec=null,compose=null,composeAsync=null,standbyDoc=null,createStandby=null,activateInitial=null,composeDisplayAsync=null,activateDisplay=null,cloneMeasured=null,verifyMeasured=null,initialIndex=null,initialSession=null,createMeasure=null,containerPath=null,containerQuality=false,reusePlainOverlap=false,cooperativeNative=false}){
 const lazyMeasure=!measureDoc&&initialSession?.status==='complete'&&typeof createMeasure==='function'&&!!composeAsync;
 if(!displayDoc?.body||(!lazyMeasure&&(measureDoc===displayDoc||!measureDoc?.body)))throw Error('separate documents required');
 if(!Number.isInteger(maxDisplay)||maxDisplay<windowSize||maxMeasure>maxDisplay)throw Error('invalid display cap');
 if(sourceId!==null&&(typeof sourceId!=='string'||!sourceId||sourceId.length>512))throw Error('invalid source identity');
 blocks=Object.freeze(blocks.slice());
 let measureBody=measureDoc?.body;
 const api=root.FolioCheckpointResearch,path=api.validateContainerPath(containerPath);
 // Container native and quality paths use exact replay. Only explicitly
 // requested asynchronous quality may use independent hidden buffers; no seeds.
 if(containerQuality&&!path||path&&(compose||cloneMeasured||verifyMeasured||initialIndex||initialSession||createMeasure||(!containerQuality&&(composeAsync||standbyDoc||createStandby||composeDisplayAsync))||(containerQuality&&(!composeAsync||!composeDisplayAsync||!createStandby||!activateInitial||!activateDisplay))))throw Error('container navigation requires exact unseeded buffered composition');
 if(path&&(blocks.length>5000||blocks.some(b=>typeof b!=='string'||b.length>4096)))throw Error('container research source cap exceeded');
 const layoutRoot=d=>api.checkpointRoot(d,path);
 const exactRows=(rows,block)=>!path||api.exactRecordedRows(index,block,rows);
 const session=lazyMeasure?initialSession:api.create({doc:measureDoc,blocks,step,columns,prepare:(f,discard)=>prepare(measureDoc,f,discard),compose:composeAsync?null:compose,composeAsync,windowSize,overlap,maxMeasure,measureChars,adaptiveMeasure,valid,initialIndex,containerPath:path,captureRects:!!path,containerQuality,reusePlainOverlap});
 let lazyMeasureBuilds=0;
 async function ensureMeasure(){
  if(measureDoc)return measureDoc;
  if(!lazyMeasure||status!=='active')throw Error('measurement unavailable');
  const d=await createMeasure();
  if(status!=='active')return null;
  if(!d?.body||d===displayDoc||d===spare||d.defaultView?.innerWidth!==dimensions[0]||d.defaultView?.innerHeight!==dimensions[1]||d.fonts.status!=='loaded')throw Error('invalid lazy measurement document');
  measureDoc=d;measureBody=d.body;lazyMeasureBuilds++;return d;
 }
 let asyncStep=null;
 const index=session.result,restoredIndex=session.status==='complete',restoredWindows=index.windows.length,restoredBlocks=api.rangeCount(index);
 let body=displayDoc.body,spare=standbyDoc,preparedDisplay=null;
 const buffered=!!standbyDoc||typeof createStandby==='function',displayAbort=new AbortController();
 if(buffered&&(!composeAsync||!composeDisplayAsync||typeof activateDisplay!=='function'||(spare?(spare===measureDoc||spare===displayDoc||!spare.body):typeof activateInitial!=='function')))throw Error('invalid double buffer');
 const displayBodies=new Map([[displayDoc,body],...(spare?[[spare,spare.body]]:[])]);
 let lazyStandbyBuilds=0;
 async function ensureSpare(){
  if(spare)return spare;
  if(status!=='active'||suspended)return null;
  const d=await createStandby();
  if(status!=='active')return null;
  if(!d?.body||d===measureDoc||d===displayDoc||d.defaultView?.innerWidth!==dimensions[2]||d.defaultView?.innerHeight!==dimensions[3]||d.fonts.status!=='loaded')throw Error('invalid lazy display document');
  spare=d;displayBodies.set(d,d.body);lazyStandbyBuilds++;
  return suspended?null:spare;
 }
 let bufferBuilds=0,bufferSwaps=0,preloads=0,preloadHits=0,stalePreloads=0,preloadCancelled=0,anchorReuses=0,anchorMeasureReuses=0,anchorMounts=0,preloadJob=null,navDirection=1,preloadStamp=null;
 const dimensions=[(measureDoc||displayDoc).defaultView.innerWidth,(measureDoc||displayDoc).defaultView.innerHeight,displayDoc.defaultView.innerWidth,displayDoc.defaultView.innerHeight];
 if(dimensions[0]!==dimensions[2]||dimensions[1]!==dimensions[3])throw Error('measurement/display dimensions differ');
 let status='active',current=-1,wanted=0,timer=null,ticket=0,rendered=null,error=null,renderCount=0,peakDisplay=0,windowReuse=0,mountCount=0,pendingAnchor=null,resolvedAnchor=null,anchorSerial=0,anchorJob=null,anchorAsyncMounts=0,anchorCancelled=0,windowPromotions=0,promotedBlocks=0;
 let anchorReplay=null,anchorReplayHits=0;
 let suspended=false,scheduledUrgent=false,firstAnchorHits=0,anchorSearches=0,measuredReplayHits=0,measuredReplayBlocks=0,measuredReplayRejected=0,replayChecks=0,replayCheckedBlocks=0;
 const sourceText=new Map();
 const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});
 const ready=()=>session.status==='complete'?index.pages:Math.max(0,index.pages-1);
 function snapshot(){return {status,current,wanted,suspended,scheduledUrgent,restoredIndex,compactIndex:api.isCompact(index),restoredWindows,restoredBlocks,newMeasurementWindows:index.windows.length-restoredWindows,lazyMeasure,lazyMeasureBuilds,lazyStandbyBuilds,firstAnchorHits,anchorSearches,anchorReplayHits,measuredReplayHits,measuredReplayBlocks,measuredReplayRejected,replayChecks,replayCheckedBlocks,available:ready(),pages:session.status==='complete'?index.pages:null,measured:api.rangeCount(index),overlapNodesReused:session.overlapNodesReused||0,windows:index.windows.length,peakMeasure:index.maxBlocks,peakDisplay,renderCount,windowReuse,mountCount,windowPromotions,promotedBlocks,bufferBuilds,bufferSwaps,preloads,preloadHits,stalePreloads,preloadCancelled,navDirection,preloadStamp,anchorReuses,anchorMeasureReuses,anchorMounts,anchorAsyncMounts,anchorCancelled,bufferReady:preparedDisplay?{start:preparedDisplay.start,end:preparedDisplay.end,page:preparedDisplay.page}:null,error,anchor:rendered?{block:rendered.first}:null,pendingAnchor:pendingAnchor?{...pendingAnchor}:null,resolvedAnchor:resolvedAnchor?{...resolvedAnchor,anchor:{...resolvedAnchor.anchor}}:null};}
 function clearScheduled(){ticket++;if(timer!==null){unschedule(timer);timer=null;}scheduledUrgent=false;}
 function stopTimer(){anchorReplay=null;displayAbort.abort();preloadJob?.abort.abort();anchorJob?.abort.abort();preparedDisplay=null;clearScheduled();pendingAnchor=null;}
 function setSuspended(value){
  if(status!=='active'||suspended===!!value)return;
  suspended=!!value;
  if(suspended){clearScheduled();preloadJob?.abort.abort();preloadStamp=null;}else pump();
 }
 function cancel(){stopTimer();session.cancel();status='cancelled';notify(snapshot());}
 function reject(e){stopTimer();session.cancel();status='rejected';error=String(e?.message||e);notify(snapshot());}
 function isValid(){return valid()&&(!path||!rendered||layoutRoot(displayDoc)===rendered.layoutRoot&&rendered.elements.every(e=>e.parentNode===rendered.layoutRoot))&&displayDoc.body===body&&(!measureDoc?lazyMeasure:measureDoc.body===measureBody&&!!measureDoc.defaultView&&measureDoc.defaultView.innerWidth===dimensions[0]&&measureDoc.defaultView.innerHeight===dimensions[1]&&measureDoc.fonts.status==='loaded')&&!!displayDoc.defaultView&&displayDoc.defaultView.innerWidth===dimensions[2]&&displayDoc.defaultView.innerHeight===dimensions[3]&&displayDoc.fonts.status==='loaded'&&(!spare||spare.body===displayBodies.get(spare)&&spare.defaultView?.innerWidth===dimensions[2]&&spare.defaultView?.innerHeight===dimensions[3]&&spare.fonts.status==='loaded');}
 function verifyReplay(elements,start,first,end,checkpoint,d=displayDoc){
  replayChecks++;replayCheckedBlocks+=end-first;
  const root=path?layoutRoot(d):null;
  if(path&&!root)throw Error('missing replay container');
  const origin=d.body.getBoundingClientRect(),range=d.createRange(),parent=path?layoutRoot(d):null;
  try{for(let block=first;block<end;block++){
   const el=elements[block-start];
   if(!el||path&&(!parent||el.parentNode!==parent))throw Error('empty or detached replay block');
   const error=api.checkReplayBlock(index,block,el,origin,checkpoint.spread*step,step,range,!!path);
   if(error)throw Error(error+' at '+block);
  }}finally{range.detach?.();}
 }
 function fits(w,plan,page){return !!w&&plan.first>=w.start&&plan.last<w.end&&page>=w.checkpoint.spread;}
 function reuse(page,plan){
  if(rendered&&current===page)return true;
  if(fits(rendered,plan,page)){
   if(plan.last>=rendered.verifiedEnd){
    const verifiedEnd=Math.min(rendered.end,api.rangeCount(index));
    if(plan.last>=verifiedEnd)throw Error('unverified replay page');
    verifyReplay(rendered.elements,rendered.start,rendered.verifiedEnd,verifiedEnd,rendered.checkpoint);
    promotedBlocks+=verifiedEnd-rendered.verifiedEnd;rendered.verifiedEnd=verifiedEnd;windowPromotions++;
   }
   body.style.transform=`translate3d(${-(page-rendered.checkpoint.spread)*step}px,0,0)`;
   rendered.first=plan.first;current=page;renderCount++;windowReuse++;return true;
  }
  return false;
 }
 function render(page){
  const plan=api.windowForPage(index,page,windowSize);
  // Keep some following source even when the index is incomplete. The ready
  // frontier ensures no uncommitted block intersects the displayed page.
  const end=Math.min(blocks.length,Math.max(plan.end,plan.last+overlap+1));
  if(end-plan.start>maxDisplay)throw Error('display window exceeds bounded cap');
  if(reuse(page,plan))return;
  const previous=displayDoc.createDocumentFragment(),restoreTransform=api.saveInlineTransform(body);
  while(body.firstChild)previous.append(body.firstChild);
  try{
  body.style.transform='translate3d(0px,0,0)';
  const els=api.mount(displayDoc,blocks.slice(plan.start,end),plan.checkpoint,f=>prepare(displayDoc,f),compose,path);
  // Compare every fully indexed block using the shared geometry validator.
  // These witnesses are rejection guards, not collision-free proofs.
  verifyReplay(els,plan.start,plan.start,Math.min(end,api.rangeCount(index)),plan.checkpoint);
  body.style.transform=`translate3d(${-plan.localPage*step}px,0,0)`;
  rendered={...plan,elements:els,end,layoutRoot:layoutRoot(displayDoc),verifiedEnd:Math.min(end,api.rangeCount(index))};current=page;renderCount++;mountCount++;peakDisplay=Math.max(peakDisplay,els.length);
  }catch(e){body.replaceChildren(previous);restoreTransform();throw e;}
 }
 // Build only in the hidden document. Never expose partially composed DOM.
 async function prepareDisplay(page,plan,preload){
  const end=Math.min(blocks.length,Math.max(plan.end,plan.last+overlap+1));
  if(end-plan.start>maxDisplay)throw Error('display window exceeds bounded cap');
  preparedDisplay=null;
  const initial=!rendered&&!spare;
  const d=initial?displayDoc:(spare||await ensureSpare());
  if(!d||status!=='active'||suspended||pendingAnchor||(preload?current!==wanted:wanted!==page))return null;
  if(!isValid())throw Error('buffer layout changed');
  d.body.replaceChildren();d.body.style.transform='translate3d(0px,0,0)';
  // Reuse a verified, still-mounted measurement window only with the very
  // same checkpoint and fully certified source range. A clone is never
  // published before an independent display-document geometry check.
  const w=cloneMeasured&&session.verifiedWindow();
  if(w&&w.start===plan.start&&end<=w.verifiedEnd&&w.checkpoint.spread===plan.checkpoint.spread&&w.checkpoint.column===plan.checkpoint.column&&w.checkpoint.y===plan.checkpoint.y){
   let els=null;
   try{
    const nodes=cloneMeasured(d,w.elements.slice(0,end-plan.start));
    if(nodes){
     els=nodes.filter(e=>e.nodeType===1);
     api.mountElements(d,nodes,plan.checkpoint);
     if(els.length!==end-plan.start||els.some((e,i)=>e.parentNode!==d.body||e.textContent!==w.elements[i].textContent))throw Error('measured replay changed source');
     verifyReplay(els,plan.start,plan.start,end,plan.checkpoint,d);
     if(verifyMeasured&&!verifyMeasured(d,els,w.elements.slice(0,end-plan.start)))throw Error('measured replay ink or line validation failed');
    }
   }catch(e){measuredReplayRejected++;els=null;d.body.replaceChildren();}
   if(els){
    measuredReplayHits++;measuredReplayBlocks+=els.length;bufferBuilds++;mountCount++;peakDisplay=Math.max(peakDisplay,els.length);if(preload)preloads++;
    return preparedDisplay={...plan,elements:els,end,verifiedEnd:end,page,preload};
   }
  }
  const els=api.mount(d,blocks.slice(plan.start,end),plan.checkpoint,f=>prepare(d,f),null,path);
  // Speculative work has a separate cancellation signal. Foreground work
  // and session shutdown must not share a permanently aborted controller.
  const job=preload?{abort:new AbortController(),plan,end,page}:null;
  if(job)preloadJob=job;
  try{await composeDisplayAsync(d,els,job?job.abort.signal:displayAbort.signal);}
  catch(e){if(job?.abort.signal.aborted&&status==='active'){preloadCancelled++;return null;}throw e;}
  finally{if(preloadJob===job)preloadJob=null;}
  if(status!=='active')return null;
  if(job?.abort.signal.aborted){preloadCancelled++;return null;}
  if(!isValid()||d!==(initial?displayDoc:spare)||!layoutRoot(d)||els.some(e=>e.parentNode!==layoutRoot(d)))throw Error('stale buffered replay');
  const verifiedEnd=Math.min(end,api.rangeCount(index));
  // Speculation must be certified before becoming reusable. A foreground
  // build is checked at activation instead: no unverified buffer is published.
  if(preload)verifyReplay(els,plan.start,plan.start,verifiedEnd,plan.checkpoint,d);
  bufferBuilds++;mountCount++;peakDisplay=Math.max(peakDisplay,els.length);if(preload)preloads++;
  const candidate={...plan,elements:els,end,layoutRoot:layoutRoot(d),verifiedEnd:preload?verifiedEnd:plan.start,page,preload};
  if(preload)preparedDisplay=candidate;
  return candidate;
 }
 async function renderBuffered(page){
  const plan=api.windowForPage(index,page,windowSize);
  if(reuse(page,plan))return;
  const hit=fits(preparedDisplay,plan,page);
  const initial=!rendered&&!spare,anchor=anchorReplay;anchorReplay=null;
  const end=Math.min(blocks.length,Math.max(plan.end,plan.last+overlap+1));
  let candidate=null,anchorCertified=false;
  if(initial&&anchor?.page===page&&fits(anchor,plan,page)&&anchor.end>=end&&isValid()&&!suspended&&!pendingAnchor&&wanted===page&&anchor.elements.every(e=>e.parentNode===layoutRoot(displayDoc))){
   try{
    // The anchor was resolved in this very hidden display document. Certify
    // the whole candidate once, before activation, without cloning nodes.
    verifyReplay(anchor.elements,anchor.start,anchor.start,anchor.end,anchor.checkpoint,displayDoc);
    candidate=anchor;anchorCertified=true;
   }catch{/* Rebuild the normal display window if the wider replay differs. */}
  }
  if(!candidate)candidate=hit?preparedDisplay:await prepareDisplay(page,plan,false);
  if(status!=='active'||!candidate)return;
  if(!isValid())throw Error('buffer layout changed');
  if(suspended||pendingAnchor||wanted!==page){stalePreloads++;return;}
  const target=initial?displayDoc:spare;
  if(!layoutRoot(target)||candidate.elements.some(e=>e.parentNode!==layoutRoot(target)))throw Error('buffer nodes detached');
  const verifiedEnd=Math.min(candidate.end,api.rangeCount(index));
  if(!anchorCertified)verifyReplay(candidate.elements,candidate.start,candidate.start,verifiedEnd,candidate.checkpoint,target);
  else{anchorReplayHits++;bufferBuilds++;mountCount++;peakDisplay=Math.max(peakDisplay,candidate.elements.length);}
  target.body.style.transform=`translate3d(${-(page-candidate.checkpoint.spread)*step}px,0,0)`;
  const previousDoc=displayDoc,previousWindow=rendered;
  if(initial)activateInitial(displayDoc);
  else{activateDisplay(spare,previousDoc);displayDoc=spare;spare=previousDoc;body=displayDoc.body;}
  rendered={...candidate,first:plan.first,verifiedEnd};current=page;renderCount++;bufferSwaps++;
  if(hit&&candidate.preload)preloadHits++;
  preparedDisplay=previousWindow?{...previousWindow,page:-1,preload:false}:null;
 }
 async function preloadNext(){
  if(!buffered||!rendered||pendingAnchor||current!==wanted||!isValid())return;
  preloadStamp=current+':'+navDirection;
  for(let distance=1;distance<=2;distance++){
   const page=current+distance*navDirection;if(page<0||page>=ready())break;
   const plan=api.windowForPage(index,page,windowSize);
   if(fits(rendered,plan,page))continue;
   if(!fits(preparedDisplay,plan,page)){await prepareDisplay(page,plan,true);return true;}return false;
  }
 }
 // Source coordinates are independent of text-node splitting by font wrappers.
 // Offsets are UTF-16 offsets, restricted to Unicode grapheme boundaries.
 function textFor(block){
  if(sourceText.has(block))return sourceText.get(block);
  const t=displayDoc.createElement('template');t.innerHTML=blocks[block];
  if(t.content.children.length!==1)throw Error('invalid source block');
  const text=t.content.firstElementChild.textContent;
  // Keep this small: cache only the few source blocks touched by anchors.
  if(sourceText.size>=16)sourceText.delete(sourceText.keys().next().value);
  sourceText.set(block,text);return text;
 }
 function checkedAnchor(a){
  if(!a||(a.sourceId??null)!==sourceId||!Number.isSafeInteger(a.block)||a.block<0||a.block>=blocks.length||!Number.isSafeInteger(a.offset)||a.offset<0)return null;
  const text=textFor(a.block);if(a.offset>text.length||!text.length)return null;
  if(a.offset!==text.length&&segmenter.segment(text).containing(a.offset)?.index!==a.offset)return null;
  return {block:a.block,offset:a.offset,sourceId};
 }
 function point(el,offset){
  const d=el.ownerDocument,w=d.createTreeWalker(el,4);let n,last=null;
  while(n=w.nextNode()){if(!n.length)continue;last=n;if(offset<n.length)return {node:n,offset};offset-=n.length;}
  return last&&offset===0?{node:last,offset:last.length}:null;
 }
 function sourcePoint(node,offset){
  if(!rendered||!node?.isConnected||node.ownerDocument!==displayDoc)return null;
  const i=rendered.elements.findIndex(e=>e===node||e.contains(node));if(i<0)return null;
  const el=rendered.elements[i],block=rendered.start+i;
  if(el.textContent!==textFor(block))return null;
  try{const range=displayDoc.createRange();range.selectNodeContents(el);range.setEnd(node,offset);return checkedAnchor({block,offset:range.toString().length,sourceId});}catch{return null;}
 }
 function anchorAtPoint(x,y){
  if(status!=='active'||!isValid()||!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>=dimensions[2]||y>=dimensions[3])return null;
  const r=displayDoc.caretRangeFromPoint?.(x,y);return r?sourcePoint(r.startContainer,r.startOffset):null;
 }
 // Resolve the word against the verified source, not a single generated
 // Knuth–Plass span (a hyphenated word can cross several text nodes).
 function wordAtPoint(x,y,match){
  const a=anchorAtPoint(x,y);if(!a||!rendered||a.block>=rendered.verifiedEnd||typeof match!=='function')return null;
  const el=rendered.elements[a.block-rendered.start],text=textFor(a.block);
  if(!el?.isConnected||el.textContent!==text)return null;
  return match(text,a.offset,(start,end)=>{
   const l=point(el,start),r=point(el,end);if(!l||!r)return null;
   const range=displayDoc.createRange();range.setStart(l.node,l.offset);range.setEnd(r.node,r.offset);return range;
  },x,y);
 }
 function captureSelection(){
  if(status!=='active'||!isValid())return null;
  const sel=displayDoc.getSelection();if(!sel?.rangeCount)return null;
  const start=sourcePoint(sel.anchorNode,sel.anchorOffset),end=sourcePoint(sel.focusNode,sel.focusOffset);
  return start&&end?{start,end,text:sel.getRangeAt(0).toString()}:null;
 }
 function restoreSelection(saved){
  if(status!=='active'||!isValid()||!rendered||typeof saved?.text!=='string')return false;
  const a=checkedAnchor(saved.start),b=checkedAnchor(saved.end);if(!a||!b)return false;
  const e=rendered.elements[a.block-rendered.start],f=rendered.elements[b.block-rendered.start];
  if(!e?.isConnected||!f?.isConnected||e.textContent!==textFor(a.block)||f.textContent!==textFor(b.block))return false;
  const x=point(e,a.offset),y=point(f,b.offset);if(!x||!y)return false;
  const sel=displayDoc.getSelection();
  // Verify the text witness without altering the active selection first.
  const range=displayDoc.createRange();const forward=a.block<b.block||a.block===b.block&&a.offset<=b.offset;
  const l=forward?x:y,r=forward?y:x;range.setStart(l.node,l.offset);range.setEnd(r.node,r.offset);
  if(range.toString()!==saved.text)return false;
  sel.setBaseAndExtent(x.node,x.offset,y.node,y.offset);return true;
 }
 function visibleSourceRange(location,end){
  if(status!=='active'||!isValid()||!rendered||!locationCodec||pendingAnchor||current!==wanted)return null;
  const a=locationCodec.validate(location),text=a&&textFor(a.block);
  if(!a||!text||!locationCodec.matches(a,text)||end<=a.o||end>text.length||a.block>=rendered.verifiedEnd)return null;
  const el=rendered.elements[a.block-rendered.start];if(!el?.isConnected||el.textContent!==text)return null;
  const x=point(el,a.o),y=point(el,end),g=segmenter.segment(text).containing(a.o),z=point(el,g.index+g.segment.length);
  if(!x||!y||!z)return null;
  const first=displayDoc.createRange();first.setStart(x.node,x.offset);first.setEnd(z.node,z.offset);
  const origin=body.getBoundingClientRect(),base=rendered.checkpoint.spread*step;
  const rect=[...first.getClientRects()].find(q=>q.width>0&&q.height>0&&Math.floor((q.left-origin.left+base+1)/step)===current);
  if(!rect)return null;
  const range=displayDoc.createRange();range.setStart(x.node,x.offset);range.setEnd(y.node,y.offset);
  return range.toString()===text.slice(a.o,end)?{range,el,rect}:null;
 }
 function clearSourceHighlight(){for(const d of [displayDoc,spare])d?.defaultView?.CSS?.highlights?.delete('folio-search-hit');}
 function highlightSource(location,end,witness){
  if(status!=='active'||!isValid()||!rendered||!locationCodec)return false;
  const a=locationCodec.validate(location),text=a&&textFor(a.block);
  if(!a||!text||!locationCodec.matches(a,text)||!Number.isSafeInteger(end)||end<=a.o||end>text.length||text.slice(a.o,end)!==witness)return false;
  const el=rendered.elements[a.block-rendered.start];if(!el?.isConnected||el.textContent!==text)return false;
  const x=point(el,a.o),y=point(el,end),win=displayDoc.defaultView;if(!x||!y||!win?.CSS?.highlights||typeof win.Highlight!=='function')return false;
  const r=displayDoc.createRange();r.setStart(x.node,x.offset);r.setEnd(y.node,y.offset);if(r.toString()!==witness)return false;
  clearSourceHighlight();win.CSS.highlights.set('folio-search-hit',new win.Highlight(r));return true;
 }
 function anchorSource(a){
  let cp,d=measureDoc,el;
  // A certified display block already has the correct source coordinate and
  // geometry. Read its ranges in place, without altering selection or DOM.
  for(const [w,doc] of [[rendered,displayDoc],[preparedDisplay,spare]]){
   if(w&&doc&&a.block>=w.start&&a.block<w.verifiedEnd){
    const node=w.elements[a.block-w.start];
    if(node?.parentNode===layoutRoot(doc)){cp=w.checkpoint;d=doc;el=node;anchorReuses++;break;}
   }
  }
  // Historical resume usually discovers the target inside the window just
  // measured. Reuse it before doing a synchronous quality replay.
  if(!el){const w=session.verifiedWindow();if(w&&a.block>=w.start&&a.block<w.verifiedEnd){
    cp=w.checkpoint;el=w.elements[a.block-w.start];anchorMeasureReuses++;
  }}
  return {cp,d,el};
 }
 function mountAnchor(a,allowReplay=true){
   let lo=0,hi=index.checkpoints.length;while(lo<hi){const mid=(lo+hi)>>1;if(index.checkpoints[mid].start<=a.block)lo=mid+1;else hi=mid;}
   let cp=index.checkpoints[lo-1];
   if(!cp)throw Error('missing anchor checkpoint');
   let end=Math.min(blocks.length,Math.max(cp.start+windowSize,a.block+1)),replay=null;
   // For a complete restored index, choose the checkpoint preceding the
   // first possible destination page, not necessarily the latest checkpoint
   // before the anchor block. One certified window may span several later
   // checkpoints. The actual painted grapheme and every replayed block are
   // still independently checked before display; keep the existing cap.
   if(allowReplay&&restoredIndex&&composeDisplayAsync&&buffered&&!rendered&&!spare){
    const first=api.rangeStart(index,a.block),last=api.rangeEnd(index,a.block);
    const lo=api.windowForPage(index,first,windowSize),hi=api.windowForPage(index,last,windowSize);
    const replayEnd=Math.min(blocks.length,Math.max(lo.end,hi.end,lo.last+overlap+1,hi.last+overlap+1));
    if(lo.start<=a.block&&a.block<replayEnd&&replayEnd-lo.start<=maxDisplay){cp=lo.checkpoint;end=replayEnd;replay={checkpoint:cp,start:cp.start,end,verifiedEnd:end};}
   }
   if(end-cp.start>maxDisplay)throw Error('anchor window exceeds bounded cap');
   const d=replay?displayDoc:measureDoc;
   if(!d)return null;
   if(replay){d.body.replaceChildren();d.body.style.transform='translate3d(0px,0,0)';}
   const elements=api.mount(d,blocks.slice(cp.start,end),cp,f=>prepare(d,f),null,path);
   anchorMounts++;return {cp,d,el:elements[a.block-cp.start],elements,replay};
 }
 function finishAnchor(a,{cp,d,el}){
  if(pendingAnchor!==a||status!=='active')return;
  if(!isValid()||el.parentNode!==layoutRoot(d))throw Error('stale anchor replay');
  const text=textFor(a.block);
  if(el.textContent!==text)throw Error('anchor source text changed');
  const origin=d.body.getBoundingClientRect(),segments=segmenter.segment(text);
  const anchorRows=api.measure(d,el,origin,cp.spread*step);
  if(!exactRows(anchorRows,a.block)||!api.matches(anchorRows,api.witnessAt(index,a.block)))throw Error('anchor geometry witness mismatch');
  let off=a.offset===text.length?segments.containing(text.length-1).index:a.offset;
  // Collapsed whitespace may have no painted rectangle; seek forward inside
  // this block, or back to the nearest painted grapheme at its end.
  function pageAt(i){const g=segments.containing(i),x=point(el,g.index),y=point(el,g.index+g.segment.length);if(!x||!y)return null;
   const r=d.createRange();r.setStart(x.node,x.offset);r.setEnd(y.node,y.offset);
   const rect=[...r.getClientRects()].find(q=>q.width>0&&q.height>0);return rect?Math.floor((rect.left-origin.left+cp.spread*step+1)/step):null;}
  let page=pageAt(off);if(page===null){for(const g of segments){if(g.index>off&&(page=pageAt(g.index))!==null)break;}
   if(page===null){for(const g of segments){if(g.index>=off)break;const v=pageAt(g.index);if(v!==null)page=v;}}}
  if(page===null||page<api.rangeStart(index,a.block)||page>api.rangeEnd(index,a.block))throw Error('anchor page-range mismatch');
  if(page!==wanted)navDirection=page>wanted?1:-1;wanted=page;pendingAnchor=null;resolvedAnchor={anchor:a,page,serial:++anchorSerial};
 }
 function resolveAnchor(){
  if(!pendingAnchor||api.rangeStart(index,pendingAnchor.block)===undefined)return;
  const a=pendingAnchor;let source=anchorSource(a);
  if(!source.el){source=mountAnchor(a);if(compose)compose(source.d,source.elements);}
  finishAnchor(a,source);
 }
 async function resolveAnchorAsync(){
  if(!pendingAnchor||api.rangeStart(index,pendingAnchor.block)===undefined)return;
  const a=pendingAnchor;let source=anchorSource(a);
  if(!source.el){
   const job={abort:new AbortController()};anchorJob=job;anchorAsyncMounts++;
   const mount=async allow=>{
    let candidate=mountAnchor(a,allow);
    if(!candidate){await ensureMeasure();if(job.abort.signal.aborted||status!=='active'||pendingAnchor!==a)return null;candidate=mountAnchor(a,allow);}
    return candidate;
   };
   try{
    source=await mount(true);if(!source||job.abort.signal.aborted||status!=='active'||pendingAnchor!==a){if(job.abort.signal.aborted&&status==='active')anchorCancelled++;return;}
    try{await (source.replay?composeDisplayAsync:composeAsync)(source.d,source.elements,job.abort.signal);if(source.replay)finishAnchor(a,source);}
    catch(e){
     if(!source.replay||job.abort.signal.aborted||status!=='active'||pendingAnchor!==a||!isValid())throw e;
     source=await mount(false);if(!source||job.abort.signal.aborted||status!=='active'||pendingAnchor!==a){if(job.abort.signal.aborted&&status==='active')anchorCancelled++;return;}await composeAsync(source.d,source.elements,job.abort.signal);
    }
   }
   catch(e){if(job.abort.signal.aborted&&status==='active'){anchorCancelled++;return;}throw e;}
   finally{if(anchorJob===job)anchorJob=null;}
   if(job.abort.signal.aborted){anchorCancelled++;return;}
  }
  if(!source.replay)finishAnchor(a,source);
  if(source.replay&&resolvedAnchor?.anchor===a&&status==='active')anchorReplay={...source.replay,page:resolvedAnchor.page,elements:source.elements};
 }
 function showWanted(){
  resolveAnchor();if(pendingAnchor)return;
  if(wanted<ready())render(wanted);
  else if(session.status==='complete'){wanted=Math.min(wanted,index.pages-1);render(wanted);}
 }
 async function showBuffered(){
  if(suspended)return;
  await resolveAnchorAsync();if(suspended||pendingAnchor)return;
  if(session.status==='complete')wanted=Math.min(wanted,index.pages-1);
  if(wanted<ready())await renderBuffered(wanted);
  if(status==='active')notify(snapshot());
 }
 function stepOnce(){
  if(status!=='active'||suspended)return snapshot();
  try{
   if(!isValid()){cancel();return snapshot();}
   showWanted();
   if(!suspended&&session.status==='pending'){
    session.next();
    if(session.status==='cancelled'){cancel();return snapshot();}
    showWanted();
   }
   notify(snapshot());return snapshot();
  }catch(e){reject(e);return snapshot();}
 }
 // Serialize anchor probes and measurement-window composition. While a
 // quality window is yielding, navigation only updates the desired target.
 function stepQuality(){
  if(asyncStep)return asyncStep;
  if(status!=='active'||suspended)return Promise.resolve(snapshot());
  const task=Promise.resolve().then(async()=>{
   if(status!=='active'||suspended)return snapshot();
   try{
    if(!isValid()){cancel();return snapshot();}
    if(buffered)await showBuffered();else showWanted();
    if(status!=='active')return snapshot();
    if(!suspended&&session.status==='pending'){
     if(cooperativeNative&&!composeAsync){
      if(current<0||current!==wanted||pendingAnchor)session.next();else await session.nextAsync({slice:true});
     }else await session.nextAsync();
     if(status!=='active')return snapshot();
     if(!isValid()||session.status==='cancelled'){cancel();return snapshot();}
     if(!suspended){if(buffered)await showBuffered();else showWanted();}
    }
    if(status!=='active')return snapshot();
    notify(snapshot());const preloaded=buffered&&!suspended&&await preloadNext();if(status==='active'&&preloaded)notify(snapshot());return snapshot();
   }catch(e){if(status==='active')reject(e);return snapshot();}
  });
  asyncStep=task.finally(()=>{asyncStep=null;});return asyncStep;
 }
 function pump(){
  if(status!=='active'||suspended||asyncStep)return;
  const urgent=current<0||current!==wanted||!!pendingAnchor;
  if(timer!==null){if(!urgent||scheduledUrgent)return;clearScheduled();}
  // A local turn after the index is complete still needs one opportunity
  // to prepare the next window. Stamp each settled page/direction to avoid
  // spinning a background timer at rest.
  if(session.status==='complete'&&current===wanted&&!pendingAnchor&&(!buffered||preloadStamp===current+':'+navDirection))return;
  const generation=++ticket;scheduledUrgent=urgent;
  try{timer=schedule(()=>{if(generation!==ticket||status!=='active'||suspended)return;timer=null;scheduledUrgent=false;if(composeAsync||cooperativeNative)stepQuality().then(pump);else{stepOnce();pump();}},urgent);}
  catch(e){reject(e);}
 }
 function cancelSpeculation(page=null){
  const job=preloadJob;if(!job||job.abort.signal.aborted)return;
  if(page!==null&&page<ready()){
   const plan=api.windowForPage(index,page,windowSize);
   if(fits(rendered,plan,page)){
    // A local forward turn can keep useful imminent speculation alive.
    if((job.page-page)*navDirection>0&&Math.abs(job.page-page)<=2)return;
   }else if(plan.first>=job.plan.start&&plan.last<job.end&&page>=job.plan.checkpoint.spread)return;
  }
  job.abort.abort();
 }
 function requestPage(page){if(status!=='active')return false;if(!Number.isSafeInteger(page)||page<0)return false;
  anchorJob?.abort.abort();pendingAnchor=null;resolvedAnchor=null;const next=session.status==='complete'?Math.min(page,index.pages-1):page;
  if(next!==wanted)navDirection=next>wanted?1:-1;wanted=next;
  try{if(!isValid()){cancel();return false;}cancelSpeculation(wanted);
   if(!suspended&&wanted<ready()){
    // A certified local turn touches only the visible document and can be
    // committed immediately even while hidden composition is yielding.
    if(buffered&&rendered){const plan=api.windowForPage(index,wanted,windowSize);if(fits(rendered,plan,wanted))reuse(wanted,plan);}
    else if(!buffered&&(!asyncStep||cooperativeNative))render(wanted);
   }
   notify(snapshot());pump();return true;}catch(e){reject(e);return false;}}
 function turn(delta){if(!Number.isSafeInteger(delta))return false;return requestPage(Math.max(0,wanted+delta));}
 function restoreBlock(block){if(!Number.isSafeInteger(block)||block<0||block>=blocks.length||api.rangeStart(index,block)===undefined)return false;return requestPage(api.rangeStart(index,block));}
 function requestAnchor(anchor){
  if(status!=='active')return false;
  try{if(!isValid()){cancel();return false;}const a=checkedAnchor(anchor);if(!a)return false;
   anchorJob?.abort.abort();resolvedAnchor=null;pendingAnchor=a;cancelSpeculation();if(!suspended&&!buffered&&!asyncStep)showWanted();notify(snapshot());pump();return true;
  }catch(e){reject(e);return false;}
 }

 // The application supplies the same codec used by its normal reading
 // progress/backup implementation. The caller must also confirm book/spine
 // identity before importing a portable position. No virtual DOM path leaks
 // into the persisted format (the first body nodes can be spacers).
 function exportReadingLocation(anchor){
  if(status!=='active'||!locationCodec||!isValid())return null;
  const a=checkedAnchor(anchor);return a?locationCodec.encode(a.block,textFor(a.block),a.offset):null;
 }
 // Capture a source position on the actually committed page, not the
 // requested page. For a cross-page paragraph, locate a painted grapheme
 // using prefix geometry. Only strict LTR prose is eligible for this engine.
 function visibleReadingLocation(){
  if(status!=='active'||!isValid()||!rendered||!locationCodec)return null;
  const block=rendered.first,el=rendered.elements[block-rendered.start],text=textFor(block);
  if(!el?.isConnected||el.textContent!==text)return null;
  const origin=body.getBoundingClientRect(),base=rendered.checkpoint.spread*step;
  const segments=segmenter.segment(text),first=point(el,0);if(!first)return null;
  // A block that begins on this page normally needs only one grapheme
  // probe. Keep the existing binary prefix search for spanning paragraphs,
  // collapsed leading whitespace and unusual painted geometry.
  if(api.rangeStart(index,block)===current){
   const g=segments.containing(0),last=g&&point(el,g.index+g.segment.length);
   if(last){const r=displayDoc.createRange();r.setStart(first.node,first.offset);r.setEnd(last.node,last.offset);
    if([...r.getClientRects()].some(q=>q.width>0&&q.height>0&&Math.floor((q.left-origin.left+base+1)/step)===current)){
     firstAnchorHits++;return locationCodec.encode(block,text,0);
    }
   }
  }
  anchorSearches++;
  function reaches(end){const p=point(el,end);if(!p)return false;const r=displayDoc.createRange();r.setStart(first.node,first.offset);r.setEnd(p.node,p.offset);return [...r.getClientRects()].some(q=>q.width>0&&q.height>0&&Math.floor((q.left-origin.left+base+1)/step)>=current);}
  // Search UTF-16 offsets but always snap to grapheme boundaries. This
  // avoids enumerating and retaining every grapheme in a long paragraph.
  let lo=0,hi=text.length;
  while(lo<hi){const mid=lo+Math.floor((hi-lo)/2),g=segments.containing(mid);if(!g)return null;const end=g.index+g.segment.length;if(reaches(end))hi=g.index;else lo=end;}
  if(lo>=text.length)return null;
  const g=segments.containing(lo);if(!g||g.index!==lo)return null;
  const x=point(el,lo),y=point(el,lo+g.segment.length);if(!x||!y)return null;
  const r=displayDoc.createRange();r.setStart(x.node,x.offset);r.setEnd(y.node,y.offset);
  if(![...r.getClientRects()].some(q=>q.width>0&&q.height>0&&Math.floor((q.left-origin.left+base+1)/step)===current))return null;
  return locationCodec.encode(block,text,lo);
 }
 function requestReadingLocation(location,identity){
  if(status!=='active'||!locationCodec||sourceId===null||identity!==sourceId)return false;
  const loc=locationCodec.validate(location?.v===3?location:location?.source);
  if(!loc||loc.block>=blocks.length||!locationCodec.matches(loc,textFor(loc.block)))return false;
  return requestAnchor({sourceId,block:loc.block,offset:loc.o});
 }
 return {start:pump,setSuspended,step:composeAsync||cooperativeNative?stepQuality:stepOnce,requestPage,turn,restoreBlock,requestAnchor,anchorAtPoint,wordAtPoint,captureSelection,restoreSelection,clearSourceHighlight,highlightSource,visibleSourceRange,exportReadingLocation,requestReadingLocation,visibleReadingLocation,cancel,snapshot,index};
}
root.FolioVirtualReaderResearch={create};
})(window);

/* Research adapter. Connects a virtual controller to a host-provided native
 * reader. Owns the last committed portable location, never virtual DOM paths.
 * Host must retain its book/spine identity and atomically commit native UI.
 * Do not activate on arbitrary EPUBs. */
(function(root){'use strict';
function create({options,identity,valid=()=>true,restoreNative,notify=()=>{}}){
 if(typeof restoreNative!=='function'||!identity||options.sourceId!==identity||!options.locationCodec)throw Error('adapter requires source identity and codec');
 let controller,mode='virtual',last=null,lastPage=-1,epoch=0,error=null,fallback=null,disposed=false,initial=null,lastAnchorSerial=0;
 function snapshot(){return {mode,last,lastPage,error,virtual:controller?.snapshot()??null};}
 function publish(){notify(snapshot());}
 function recover(reason){
  if(mode!=='virtual'||disposed)return fallback;
  mode='switching';error=String(reason||'layout invalidated');const generation=++epoch;
  const saved=last?{...last}:null;
  fallback=Promise.resolve().then(async()=>{
   if(disposed||generation!==epoch)return false;
   if(!valid()){mode='abandoned';publish();return false;}
   const ok=await restoreNative({identity,location:saved,page:lastPage,reason:error,isCurrent:()=>!disposed&&generation===epoch&&valid()});
   if(disposed||generation!==epoch)return false;
   if(!valid()){mode='abandoned';publish();return false;}
   mode=ok===true?'native':'failed';publish();return ok===true;
  }).catch(e=>{if(!disposed&&generation===epoch){mode='failed';error=String(e?.message||e);publish();}return false;});
  controller.cancel();publish();return fallback;
 }
 function observed(s){
  if(mode!=='virtual'||disposed)return;
  if(s.status!=='active'){recover(s.error||s.status);return;}
  // Only capture a location for a page actually published by the controller.
  const target=s.resolvedAnchor,anchored=target&&target.serial!==lastAnchorSerial&&s.current===target.page&&s.current===s.wanted&&!s.pendingAnchor;
  if(s.current>=0&&(s.current!==lastPage||anchored)){
   const loc=anchored?controller.exportReadingLocation(target.anchor):controller.visibleReadingLocation();
   initial=null;if(!loc){recover('committed page has no portable location');return;}
   if(anchored)lastAnchorSerial=target.serial;
   last=Object.freeze({...loc});lastPage=s.current;
  }
  publish();
 }
 controller=root.FolioVirtualReaderResearch.create({...options,valid:()=>valid()&&(options.valid?.()??true),notify:observed});
 return {start:()=>controller.start(),startAt(location){
  if(mode!=='virtual'||lastPage>=0||initial)return false;
  initial=options.locationCodec.validate(location?.v===3?location:location?.source);
  if(!initial||!controller.requestReadingLocation(initial,identity)){initial=null;recover('saved virtual location unavailable');return false;}
  return true;
 },requestPage:p=>mode==='virtual'&&controller.requestPage(p),turn:n=>mode==='virtual'&&controller.turn(n),requestLocation:l=>mode==='virtual'&&controller.requestReadingLocation(l,identity),switchToNative:()=>recover('explicit native switch'),settled:()=>fallback??Promise.resolve(false),snapshot,dispose(){if(disposed)return;disposed=true;epoch++;mode='disposed';controller.cancel();publish();},controller};
}
root.FolioVirtualAdapterResearch={create};
})(window);

