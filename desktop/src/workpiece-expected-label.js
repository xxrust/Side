// Human ground truth is data separate from the algorithm's output. Resolve it
// before dispatch and never infer a category from the detected result or filename.
const clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
const qualityFor={OK:'good',NG:'bad',UNKNOWN:'undetermined'};
function readImage(project,id){return project.imageRecord?.(id)||(project.data||project).images?.find(i=>i.id===id);}
function sourceMeaningLabels(image){
 const fields=image?.sourceMeaning?.fields||{};
 if(typeof fields.category==='string'&&fields.category.trim())return [fields.category.trim()];
 return [...new Set((Array.isArray(fields.defectLabels)?fields.defectLabels:[]).filter(label=>typeof label==='string'&&label.trim()).map(label=>label.trim()))];
}
function sourceMeaningOrigin(image,labels){
 const meaning=image?.sourceMeaning||{};
 return {kind:'image-source-meaning',imageId:image?.id,label:labels.join('、'),labels,taskId:meaning.taskId||null,relativePath:meaning.relativePath||null,actor:meaning.actor||null,stored:clone(meaning)};
}
// A saved human answer remains an answer when the scheme cannot classify it.
// Read execution snapshots only; newer image edits must not rewrite old runs.
export function recordedHumanAnswerState(record){
 const regression=typeof record.regression==='object'&&record.regression?record.regression:{status:record.regression},expected=record.expectedClassification?.categoryIds||regression.expected||[],origin=record.expectedLabelSource||regression.labelSource,stored=origin?.stored;
 const fields=stored?.fields||{},sourceMarked=origin?.kind==='image-source-meaning'&&origin.actor==='human'&&!!(origin.label?.trim()||origin.labels?.length||fields.category?.trim()||fields.defectLabels?.length||fields.quality);
 const imageMarked=origin?.kind==='image-expected'&&!!stored&&(!stored.source||stored.source==='human')&&(!stored.provenance||stored.provenance.type==='human'&&stored.provenance.status==='confirmed')&&!!(stored.status||stored.categoryIds?.length);
 const labelled=expected.length>0||regression.status==='UNMAPPED'||sourceMarked||imageMarked;
 return {labelled,mapped:labelled&&expected.length===1,status:!labelled?'UNLABELLED':expected.length===1?'MAPPED':'UNMAPPED'};
}
function resolveImage(project,image,scheme){
 const value=image?.expected,spec=scheme?.classificationSpec,categories=spec?.categories||[];
 const unavailable=reason=>({expected:null,reason,origin:{kind:'image-expected',imageId:image?.id,stored:clone(value)}});
 if(!value||!value.status&&!value.categoryIds?.length){
  const labels=sourceMeaningLabels(image),meaning=image?.sourceMeaning,quality=qualityFor[meaning?.fields?.quality];
  if(meaning?.actor==='human'&&(labels.length||quality)){
   const matches=labels.length?labels.map(label=>categories.filter(category=>category.id===label||category.label===label)):[categories.filter(category=>category.quality===quality)];
   const categoryIds=new Set(matches.flat().map(category=>category.id)),origin=sourceMeaningOrigin(image,labels.length?labels:[meaning.fields.quality]);
   if(matches.every(group=>group.length===1)&&categoryIds.size===1){
    const category=matches[0][0];
    return {expected:{categoryIds:[category.id],provenance:{type:'human',status:'confirmed',ref:`source-meaning:${meaning.taskId||image.id}:${meaning.relativePath||origin.label}`,basis:'human-confirmed-source-meaning'}},origin:{...origin,categoryId:category.id,categoryQuality:category.quality},reason:null};
   }
   return {expected:null,reason:'EXPECTED_SOURCE_LABEL_UNMAPPED',origin:{...origin,availableCategories:categories.map(category=>({id:category.id,label:category.label}))}};
  }
  return unavailable('NO_IMAGE_EXPECTED_LABEL');
 }
 if(value.source&&value.source!=='human'||value.provenance&&(value.provenance.type!=='human'||value.provenance.status!=='confirmed'))return unavailable('EXPECTED_SOURCE_UNCONFIRMED');
 if(value.needsReview)return unavailable('EXPECTED_LABEL_NEEDS_REVIEW');
 const imageHash=image.contentSha256||image.sha256;if(value.imageSha256&&value.imageSha256!==imageHash)return unavailable('EXPECTED_IMAGE_CONTENT_CHANGED');
 let category,legacy=false;
 if(Array.isArray(value.categoryIds)){
  if(value.categoryIds.length!==1)return unavailable('EXPECTED_FINAL_CATEGORY_NOT_UNIQUE');
  category=categories.find(c=>c.id===value.categoryIds[0]);
  if(!category && value.datasetLabel) {
   const matches=categories.filter(c => c.label===value.datasetLabel || c.title===value.datasetLabel);
   if(matches.length===1)category=matches[0];
  }
  if(!category){
   const labels=sourceMeaningLabels(image),meaning=image?.sourceMeaning;
   if(!value.datasetLabel&&meaning?.actor==='human'&&labels.length){
    const matches=labels.map(label=>categories.filter(c=>c.id===label||c.label===label)),ids=new Set(matches.flat().map(c=>c.id));
    if(matches.every(g=>g.length===1)&&ids.size===1)category=matches[0][0];
   }
   if(!category)return unavailable('EXPECTED_CATEGORY_UNDEFINED');
  }
  if(value.categoryQuality&&value.categoryQuality!==category.quality)return unavailable('EXPECTED_CATEGORY_QUALITY_CHANGED');
  if(value.provenance?.type!=='human'||value.provenance?.status!=='confirmed'||!value.provenance?.ref?.trim())return unavailable('EXPECTED_SOURCE_UNCONFIRMED');
 }else{
  const quality=qualityFor[value.status];if(!quality)return unavailable('EXPECTED_LEGACY_STATUS_UNSUPPORTED');
  const matches=categories.filter(c=>c.quality===quality);if(matches.length!==1)return unavailable(matches.length?'EXPECTED_QUALITY_CATEGORY_AMBIGUOUS':'EXPECTED_QUALITY_CATEGORY_UNDEFINED');
  category=matches[0];legacy=true;
 }
 return {expected:{categoryIds:[category.id],provenance:legacy&&!value.provenance?{type:'human',status:'confirmed',ref:`image:${image.id}:expected.status=${value.status}`,basis:'legacy-saved-overall-image-label',...(value.reason?{note:value.reason}:{})}:clone(value.provenance)},origin:{kind:'image-expected',imageId:image.id,imageSha256:imageHash,legacyStatus:legacy?value.status:null,categoryId:category.id,categoryQuality:category.quality,schemeId:scheme?.id,classificationSpecId:spec?.id,stored:clone(value)},reason:null};
}
export function resolveWorkpieceExpected(project,unit,scheme=(project.data||project).purposeScheme){
 if(Object.hasOwn(unit,'expected'))return {expected:clone(unit.expected),origin:{kind:'explicit-workpiece-expected',unitId:unit.id},reason:unit.expected?null:'EXPLICITLY_UNLABELLED'};
 const ids=unit.imageIds||Object.values(unit.views||{});if(ids.length!==1)return {expected:null,reason:'MULTIVIEW_REQUIRES_WORKPIECE_EXPECTED',origin:{kind:'multi-view',imageIds:clone(ids)}};
 const image=readImage(project,ids[0]);if(!image)return {expected:null,reason:'EXPECTED_IMAGE_UNAVAILABLE',origin:{kind:'image-expected',imageId:ids[0]}};
 return resolveImage(project,image,scheme);
}
export function evaluationAnswer(resolution, allowedIds) {
 const stored=resolution.origin?.stored;
 if(resolution.reason!=='EXPECTED_CATEGORY_UNDEFINED' || !stored?.datasetLabel ||
    stored.provenance?.type!=='human' || stored.provenance.status!=='confirmed' || !stored.provenance.ref ||
    stored.categoryIds?.length!==1 || !allowedIds.has(stored.categoryIds[0])) return null;
 return {expected:{categoryIds:[...stored.categoryIds],provenance:clone(stored.provenance)},origin:resolution.origin,reason:null};
}
export function humanAnnotatedCategoryIssues(project,scheme,{sampleEvaluation=false}={}){
 if(scheme?.execution?.unit!=='workpiece')return [];
 const data=project?.data||project||{},images=Array.isArray(data.images)?data.images:[];
 if(!images.length)return [];
 const references=new Set(Object.values(scheme?.execution?.referenceInputs||{}));
 const sources=(data.visualInquiry?.boards||[]).flatMap(b=>b.projectSpaces?.sources||[]);
 const scopedIds=sources.length?new Set(sources.flatMap(s=>s.imageIds||[])):null;
 const categories=Array.isArray(scheme?.classificationSpec?.categories)?scheme.classificationSpec.categories:[];
 const evaluationIds=new Set(sampleEvaluation?(data.sampleCategories||[]).map(c=>c.id):[]);
 const missing=new Map(),record=label=>{const key=String(label||'').trim();if(key)missing.set(key,(missing.get(key)||0)+1);};
 for(const image of images){
  if(!image||references.has(image.id)||(scopedIds&&!scopedIds.has(image.id)))continue;
  const resolved=resolveImage(project,image,scheme);
  if(resolved.expected || (sampleEvaluation && evaluationAnswer(resolved,evaluationIds)))continue;
  if(resolved.reason==='EXPECTED_SOURCE_LABEL_UNMAPPED'){
   const labels=sourceMeaningLabels(image),quality=image?.sourceMeaning?.fields?.quality;
   let added=false;
   for(const label of labels)if(!categories.some(c=>c&&(c.id===label||c.label===label))){record(label);added=true;}
   if(!added&&labels.length>1)record(labels.join('＋'));
   else if(!added&&quality)record(({OK:'良品(OK)',NG:'不良品(NG)',UNKNOWN:'UNKNOWN'})[quality]||quality);
  }else if(resolved.reason==='EXPECTED_CATEGORY_UNDEFINED'){
   if(image.expected?.datasetLabel){record(image.expected.datasetLabel);continue;}
   const labels=image?.sourceMeaning?.actor==='human'?sourceMeaningLabels(image):[];
   if(labels.length)for(const label of labels)record(label);
   else for(const id of image?.expected?.categoryIds||[])record(id);
  }else if(resolved.reason==='EXPECTED_QUALITY_CATEGORY_UNDEFINED'){
   record(({OK:'良品(OK)',NG:'不良品(NG)',UNKNOWN:'UNKNOWN'})[image?.expected?.status]||image?.expected?.status);
  }
 }
 if(!missing.size)return [];
 const summary=[...missing.entries()].map(([label,count])=>`${label}（${count} 张）`).join('、');
 return [{
  code:'HUMAN_CATEGORY_EXIT_MISSING',
  path:'classificationSpec.categories',
  missingCategories:[...missing.entries()].map(([label,count])=>({label,count})),
  message:`人工标注的分类「${summary}」在方案分类出口（classificationSpec.categories）中缺失；本框架不允许缺少人工标注分类结果的方案通过。`,
  hint:'请在 classificationSpec.categories 宣告对应的分类出口（id 或 label 与人工标注一致）并建立分类规则；若某检测节点在测试时暂不启用，请保留该分类出口并将节点设为 disabled:true（测试时变灰屏蔽），不得省略人工标注的分类结果。'
 }];
}
export const workpieceExpectedMethods={
 resolveImageExpectedClassification(imageId){return resolveWorkpieceExpected(this,{id:imageId,imageIds:[imageId]});},
 setImageExpectedClassification(imageId,input){const value=buildImageExpectedClassification(this,imageId,input),image=readImage(this,imageId);this.change('image_overall_label_edited',()=>{image.expected=value;},{recipe:false});return clone(value);}
};

export function buildImageExpectedClassification(project,imageId,input){
  const image=readImage(project,imageId);if(!image)throw Error('图片不存在');
  if(input===null||input?.status===''&&!input.categoryId){return {};}
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('请指定人工已知分类');
  if(input.source&&input.source!=='human')throw Error('Agent 推定不能当作人工已知答案');
  const scheme=(project.data||project).purposeScheme,spec=scheme?.classificationSpec,categories=spec?.categories||[];
  if(!spec&&!input.categoryId&&qualityFor[input.status]){const at=new Date().toISOString(),value={status:input.status,reason:String(input.reason||''),source:'human',at,imageSha256:image.contentSha256||image.sha256,provenance:{type:'human',status:'confirmed',ref:`image:${image.id}:expected:${at}`,basis:'human-overall-quality-before-classification'}};return clone(value);}
  let category;
  if(input.categoryId)category=categories.find(c=>c.id===input.categoryId);
  else{const matches=categories.filter(c=>c.quality===qualityFor[input.status]);if(matches.length>1)throw Error('此品质包含多个类别，请明确选择已知分类／分档');category=matches[0];}
  if(!category)throw Error('分类不存在，请先建立分类规格或重新选择类别');
  const at=new Date().toISOString(),value={categoryIds:[category.id],status:Object.keys(qualityFor).find(k=>qualityFor[k]===category.quality),reason:String(input.reason||''),source:'human',at,schemeId:scheme.id,classificationSpecId:spec.id,categoryQuality:category.quality,imageSha256:image.contentSha256||image.sha256,provenance:{type:'human',status:'confirmed',ref:`image:${image.id}:expected:${at}`}};
  return clone(value);
 }
