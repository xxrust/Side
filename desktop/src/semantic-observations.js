import {schemeFingerprint} from './purpose-compiler.js';
import {understandingState,understandingEntries,understandingFingerprint,blankUnderstanding,referencedUnderstanding} from './project-understanding.js';
import {auditSchemeUnderstanding} from './semantic-scheme.js';
import {copy,changeToken,object,text} from './understanding-utils.js';
import {immutableJson} from './json-snapshot.js';

const assetTokens=new WeakMap();
function assetToken(asset){
 const sourceToken=changeToken(asset.source),cached=assetTokens.get(asset);
 if(cached&&cached.dataURL===asset.dataURL&&cached.sourceToken===sourceToken&&cached.width===asset.width&&cached.height===asset.height)return cached.token;
 const token=changeToken({source:asset.source,dataURL:asset.dataURL,width:asset.width,height:asset.height});assetTokens.set(asset,{dataURL:asset.dataURL,sourceToken,width:asset.width,height:asset.height,token});return token;
}

function imageIdentity(p,id){const image=p.imageRecord?.(id)||(p.data.images||[]).find(i=>i.id===id);if(!image)throw Error('觀察引用的原圖不存在');return {imageId:id,sha256:image.contentSha256||image.assetRef?.sha256||image.sha256};}
function sourceFor(p,input){
 const source=input.evidence;if(!object(source))throw Error('請引用真實標記或實算產物');
 if(source.kind==='annotation'){
  const board=p.data.visualInquiry?.boards?.find(b=>b.id===source.boardId),item=board?.items.find(i=>i.id===source.itemId),mark=item?.annotations?.find(a=>a.id===source.annotationId),asset=p.data.visualInquiry?.assets?.find(a=>a.id===item?.assetId);
  if(!mark||!asset)throw Error('觀察引用的標記或圖像不存在');
  return {kind:'annotation',boardId:board.id,itemId:item.id,annotationId:mark.id,assetId:asset.id,annotationRevision:mark.revision,annotation:copy(mark),source:copy(asset.source),assetFingerprint:assetToken(asset),scope:'人工或 Agent 的圖像標記，不是像素算法實測'};
 }
 if(source.kind!=='artifact')throw Error('觀察只能引用標記或已保存的實算產物');
 const run=p.data.algorithmRuns?.find(r=>r.runId===source.runId),artifact=run?.artifacts?.find(a=>a.id===source.artifactId);
 if(!run||!artifact||run.status!=='SUCCEEDED'||run.execution?.status==='FAULT')throw Error('此觀察沒有成功的實算產物；請先載入指定紀錄');
 if(run.isDraft||run.mode==='draft')throw Error('草稿可用於探索；建立正式對象觀察前，請在已綁定方案中重新執行');
 const basis=schemeFingerprint(p.purposeScheme),runBasis=run.sourceBinding?.schemeFingerprint||run.schemeFingerprint;
 if(runBasis!==basis)throw Error('此觀察來自其他方案版本，請保留歷史並重新執行目前方案');
 const images=(run.sourceBinding?.images||[]).map(binding=>{
  const actual=imageIdentity(p,binding.imageId),hash=binding.contentSha256||binding.imageSha256||binding.sha256;
  if(!actual.sha256||actual.sha256!==hash)throw Error('實算觀察的原圖內容已改變');return actual;
 });if(!images.length)throw Error('實算觀察缺少原圖來源');
 let geometry;
 if(source.layerId||source.objectId){const layer=run.structuredLayers?.layers?.find(l=>l.id===source.layerId)||run.structuredLayers?.find?.(l=>l.id===source.layerId),shape=layer?.objects?.find(o=>o.id===source.objectId);if(!shape)throw Error('指定的實算圖層物件不存在');geometry=copy(shape);}
 const meaning=p.purposeScheme?.operatorGraph?.nodes?.find(n=>n.id===run.schemeNodeId)?.expected_outputs?.find(o=>o.id===artifact.id)?.meaning;
 if(!meaning||!referencedUnderstanding(understandingState(p).current.content,meaning.aboutIds).some(e=>e.id===input.aboutId))throw Error('此產物未聲明觀察所指的對象或量測，請先修正方案中的含義');
 return {kind:'artifact',runId:run.runId,nodeId:run.schemeNodeId||null,workpieceId:run.workpieceUnit?.id||null,artifactId:artifact.id,artifactType:artifact.type,artifactFingerprint:changeToken({id:artifact.id,sha256:artifact.sha256||artifact.contentSha256||artifact.fileRef?.sha256,data:artifact.data,geometry}),schemeFingerprint:basis,images,layerId:source.layerId||null,objectId:source.objectId||null,...(geometry?{geometry}:{}),scope:'同一工件、同次實算的產物；其對象身份仍需核對'};
}
export function recordUnderstandingObservation(p,input){
 const state=understandingState(p),current=state.current;if(!current)throw Error('請先核對共同理解，再記錄對象觀察');
 const audit=auditSchemeUnderstanding(p,p.purposeScheme);if(input.evidence?.kind==='artifact'&&audit.status!=='BOUND')throw Error('正式實算觀察需要先把目前方案連到共同理解');
 const about=understandingEntries(current.content).find(e=>e.id===input.aboutId);if(!about)throw Error('觀察所指的對象、關係或量不存在');
 if(!['visible','estimated','ambiguous','not_observed','counterexample'].includes(input.kind))throw Error('請區分看得到、推估、有歧義、沒看到和反例');
 text(input.explanation,'這份證據說明什麼');text(input.limitations,'還不能確認什麼');
 const source=sourceFor(p,input);if(source.kind==='annotation'&&input.kind==='estimated'&&!input.limitations.trim())throw Error('推估需要說明限制');
 if(about.kind==='objects'&&source.kind==='artifact'&&source.artifactType!=='image'&&!source.geometry)throw Error('單一數字不能證明物體身份；請引用實算圖像或幾何物件');
 const record={id:crypto.randomUUID(),aboutId:input.aboutId,kind:input.kind,explanation:input.explanation,limitations:input.limitations,evidence:source,understandingRevision:state.revision,meaningFingerprint:understandingFingerprint(current.content,[input.aboutId]),actor:'agent',at:new Date().toISOString(),review:null};
 p.mutate('understanding_observation_recorded',()=>{p.data.understanding??=blankUnderstanding();p.data.understanding.changeRevision=(p.data.understanding.changeRevision||0)+1;p.data.understanding.observations.push(immutableJson(record));});return copy(record);
}
export function observationStatus(p,observation){
 const current=understandingState(p).current;if(!current)return 'STALE';
 try{if(understandingFingerprint(current.content,[observation.aboutId])!==observation.meaningFingerprint)return 'STALE';}catch{return 'STALE';}
 const source=observation.evidence;
 if(source.kind==='artifact'){
  if(source.schemeFingerprint!==schemeFingerprint(p.purposeScheme))return 'STALE';
  try{for(const expected of source.images)if(imageIdentity(p,expected.imageId).sha256!==expected.sha256)return 'STALE';}catch{return 'STALE';}
  // Archived runs may be unloaded; when present, the exact artifact and its
  // source must still match the human-reviewed observation.
  if(p.data.algorithmRuns?.some(r=>r.runId===source.runId))try{const actual=sourceFor(p,observation);if(actual.artifactFingerprint!==source.artifactFingerprint||changeToken(actual.images)!==changeToken(source.images))return 'STALE';}catch{return 'STALE';}
 }else{
  const board=p.data.visualInquiry?.boards?.find(b=>b.id===source.boardId),item=board?.items?.find(i=>i.id===source.itemId),mark=item?.annotations?.find(a=>a.id===source.annotationId),asset=p.data.visualInquiry?.assets?.find(a=>a.id===item?.assetId);
  if(!mark||!asset||mark.revision!==source.annotationRevision||assetToken(asset)!==source.assetFingerprint)return 'STALE';
 }
 return observation.review?.decision==='accepted'?'REVIEWED':observation.review?.decision==='rejected'?'REJECTED':'PENDING_REVIEW';
}
export function reviewUnderstandingObservation(p,id,{decision,reason}={}){
 const observation=understandingState(p).observations.find(o=>o.id===id);if(!observation)throw Error('觀察不存在');
 if(!['accepted','rejected'].includes(decision))throw Error('請選擇採用或退回');text(reason,'核對理由');
 if(observationStatus(p,observation)==='STALE')throw Error('原圖、標記、含義或方案已改變，請新增觀察後再核對');
 const review={id:crypto.randomUUID(),observationId:id,decision,reason,actor:'human',at:new Date().toISOString()};
 p.mutate('understanding_observation_reviewed',()=>{const s=p.data.understanding;s.changeRevision=(s.changeRevision||0)+1;s.observations=s.observations.map(o=>o.id===id?immutableJson({...o,review:copy(review)}):o);s.reviews.push(immutableJson(review));});return copy(review);
}
export function understandingObservations(p,{offset=0,limit=50,aboutId}={}){
 if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>200)throw Error('觀察分頁需要 offset≥0 和 limit 1–200');
 const all=understandingState(p).observations.filter(o=>!aboutId||o.aboutId===aboutId);
 return {total:all.length,offset,nextOffset:offset+limit<all.length?offset+limit:null,items:all.slice(offset,offset+limit).map(o=>({...copy(o),status:observationStatus(p,o)}))};
}
export const understandingObservationMethods={recordUnderstandingObservation(input){return recordUnderstandingObservation(this,input);},reviewUnderstandingObservation(id,input){return reviewUnderstandingObservation(this,id,input);},understandingObservations(options){return understandingObservations(this,options);}};
