// Capture membership and category names once per run. Historical answers always
// come from the unit record, even after the user edits the current image.
export function sampleRunInventory(project,ids) {
  const eligible=new Set(ids), refs=new Set(Object.values(project.purposeScheme?.execution?.referenceInputs||{}));
  for(const id of refs)eligible.delete(id);
  const sources=(project.data.visualInquiry?.boards||[]).flatMap(b=>b.projectSpaces?.sources||[])
    .map(s=>({id:s.id,title:s.title,imageIds:s.imageIds.filter(id=>eligible.has(id))})).filter(s=>s.imageIds.length);
  const exits=new Set((project.purposeScheme?.classificationSpec?.categories||[]).map(c=>String(c.label||c.title||c.id).normalize('NFC')));
  return {ids:[...eligible],sources,categories:(project.data.sampleCategories||[]).filter(c=>!exits.has(c.name.normalize('NFC'))).map(c=>({...c}))};
}

const asList = v=> Array.isArray(v)?v:typeof v==='string'?[v]:[];
export function confusionModel(project,run,sourceId='') {
  const units=run?.units||[], spec=run?.schemeSnapshot?.classificationSpec;
  const historyIds = run ? [...new Set([...units.flatMap(u=>u.imageIds||[u.imageId]),...(run.sourceInventory?.unattemptedImageIds||[])].filter(Boolean))] : project.data.images.map(i=>i.id);
  const snapshot=run?.sampleInventory;
  const sources=snapshot?.sources || sampleRunInventory(project,historyIds).sources;
  const selected=sourceId?sources.find(s=>s.id===sourceId):null;
  const members=selected?new Set(selected.imageIds):null;
  const names=new Map((spec?.categories || (!run || !run.schemeFingerprint ? project.purposeScheme?.classificationSpec?.categories : []) || []).map(c=>[c.id,c.label||c.title||c.id]));
  for(const c of snapshot?.categories || (!run ? project.data.sampleCategories : []) || [])if(!names.has(c.id))names.set(c.id,c.name);
  const rows=[],counts={labelled:0,unlabelled:0,fault:0,unavailable:0,notRun:0},processed=new Set();
  let multi=['multi-label','multilabel'].includes(spec?.aggregation?.mode || spec?.mode);
  for(const u of units) {
    const ids=u.imageIds||[u.imageId];
    if(members && !ids.some(id=>members.has(id)))continue;
    if(typeof u.finalExit==='string'&&u.finalExit==='CANCELLED' || (u.execution?.status||u.execution)==='CANCELLED')continue;
    for(const id of ids)processed.add(id);
    const reg=u.regression, status=reg?.status||reg;
    const saved=u.expectedClassification ?? (typeof u.expected==='object'?u.expected:null);
    const truth=asList(saved?.categoryIds || reg?.expected);
    const origin=u.expectedLabelSource || reg?.labelSource;
    const human=truth.length>0 || Boolean(origin?.stored?.datasetLabel || origin?.actor==='human'&&origin.label ||
      origin?.stored?.source==='human' && (origin.stored.status||origin.stored.categoryIds?.length));
    if(human)counts.labelled++;else counts.unlabelled++;
    const pred=asList(u.result?.categoryIds||u.categoryIds||u.result?.categoryId||u.categoryId);
    if((u.execution?.status||u.execution)==='FAULT'||u.finalExit==='FAULT'){counts.fault++;continue;}
    if(!truth.length||!pred.length||u.result?.valid===false||['NOT_EVALUATED','UNMAPPED','UNLABELLED'].includes(status)){
      if(human)counts.unavailable++;continue;
    }
    multi ||= truth.length>1||pred.length>1;
    for(const id of [...truth,...pred])if(!names.has(id))names.set(id,id);
    rows.push({unitId:u.unitId,imageId:ids.find(id=>!members||members.has(id)),truth,pred});
  }
  const target=selected?.imageIds||snapshot?.ids||historyIds;
  counts.notRun=target.filter(id=>!processed.has(id)).length;
  if(run&&!members && Number.isFinite(run.total))counts.notRun=Math.max(0,run.total-counts.labelled-counts.unlabelled);
  const cells=new Map();
  const put=(a,b,row)=>{const key=JSON.stringify([a,b]);if(!cells.has(key))cells.set(key,[]);cells.get(key).push(row);};
  for(const row of rows) {
    if(multi)for(const id of names.keys())put(id,row.truth.includes(id)?row.pred.includes(id)?'TP':'FN':row.pred.includes(id)?'FP':'TN',row);
    else put(row.truth[0],row.pred[0],row);
  }
  return {sources,names,counts,multi,cells,rows,legacySources:Boolean(run&&!snapshot)};
}
