// The runtime accepts both spellings for compatibility. They are aliases, not
// two independent assets. Persist identical encoded bytes once without changing
// the live object or omitting the only copy of an image, file or document.
export function serializeProject(value,space){
 return JSON.stringify(value,function(key,item){
  if(key==='displayPreview'&&item?.schema==='agentcv-display-preview-1')return undefined;
  if(['nativeFactRef','nativeFactFields'].includes(key)&&this.schema==='agentcv-algorithm-run-1')return undefined;
  if(key==='dataUrl'&&typeof item==='string'&&item.startsWith('data:')&&this.dataURL===item)return undefined;
  return item;
 },space);
}

const MAX_EVENTS_PERSISTED=150;
const MAX_CURRENT_EXECUTIONS=3;
const MAX_FALLBACK_RUNS=6;

function collectStrings(value,keys,out){
 if(!value||typeof value!=='object')return;
 if(Array.isArray(value)){for(const item of value)collectStrings(item,keys,out);return;}
 for(const [k,v] of Object.entries(value)){
  if(typeof v==='string'&&keys.has(k))out.add(v);
  else if(v&&typeof v==='object')collectStrings(v,keys,out);
 }
}

// Prune unreferenced historical execution bloat before writing to disk while
// keeping every execution and run needed by the current scheme, acceptance
// baselines, releases, engineering experience, visual boards and observations.
export function compactProjectForSave(data,{currentSchemeFingerprint=null}={}){
 if(!data||typeof data!=='object')return data;
 const out={...data};
 if(Array.isArray(out.events)&&out.events.length>MAX_EVENTS_PERSISTED){
  out.events=out.events.slice(-MAX_EVENTS_PERSISTED);
 }
 if(Array.isArray(out.datasetExecutions)&&out.datasetExecutions.length>MAX_CURRENT_EXECUTIONS){
  const pinnedExecIds=new Set();
  const execKeys=new Set(['executionId','baselineExecutionId','beforeId','afterId','datasetExecutionId']);
  collectStrings(out.releaseWorkspace,execKeys,pinnedExecIds);
  collectStrings(out.acceptanceWorkspace,execKeys,pinnedExecIds);
  collectStrings(out.engineeringExperience,execKeys,pinnedExecIds);
  const baselineIds=new Set((out.acceptanceWorkspace?.baselines||[]).map(b=>b?.id).filter(Boolean));
  const latestByBaseline=new Map();
  const latestSingleBySource=new Map();
  const latestWholeBySource=new Map();
  const currentIds=[];
  for(const ex of out.datasetExecutions){
   if(!ex||typeof ex!=='object')continue;
   if(ex.baselineId&&baselineIds.has(ex.baselineId))latestByBaseline.set(ex.baselineId,ex.id);
   if(!currentSchemeFingerprint||ex.schemeFingerprint===currentSchemeFingerprint){
    currentIds.push(ex.id);
    const src=ex.sourceId||'__default__';
    const count=Array.isArray(ex.units)?ex.units.length:(ex.processed||0);
    if(count<=1)latestSingleBySource.set(src,ex.id);
    else latestWholeBySource.set(src,ex.id);
   }
  }
  for(const id of latestByBaseline.values())pinnedExecIds.add(id);
  for(const id of latestSingleBySource.values())pinnedExecIds.add(id);
  for(const id of latestWholeBySource.values())pinnedExecIds.add(id);
  for(const id of currentIds.slice(-MAX_CURRENT_EXECUTIONS))pinnedExecIds.add(id);
  if(!pinnedExecIds.size&&out.datasetExecutions.length){
   pinnedExecIds.add(out.datasetExecutions.at(-1)?.id);
  }
  out.datasetExecutions=out.datasetExecutions.filter(ex=>ex&&pinnedExecIds.has(ex.id));
 }
 if(Array.isArray(out.algorithmRuns)&&out.algorithmRuns.length>MAX_FALLBACK_RUNS){
  const pinnedRuns=new Set();
  const runKeys=new Set(['runId','algorithmRunId']);
  collectStrings(out.datasetExecutions,runKeys,pinnedRuns);
  for(const ex of out.datasetExecutions||[]){
   for(const u of ex?.units||[])for(const id of u?.runIds||[])if(typeof id==='string')pinnedRuns.add(id);
  }
  collectStrings(out.visualInquiry,runKeys,pinnedRuns);
  collectStrings(out.understanding?.observations,runKeys,pinnedRuns);
  collectStrings(out.algorithmPresentations,runKeys,pinnedRuns);
  collectStrings(out.releaseWorkspace,runKeys,pinnedRuns);
  if(out.activeAlgorithmPresentationId){
   const active=(out.algorithmPresentations||[]).find(p=>p?.id===out.activeAlgorithmPresentationId);
   collectStrings(active,runKeys,pinnedRuns);
  }
  if(!pinnedRuns.size){
   for(const run of out.algorithmRuns.slice(-MAX_FALLBACK_RUNS)){
    if(run?.runId)pinnedRuns.add(run.runId);
   }
  }
  out.algorithmRuns=out.algorithmRuns.filter(r=>r&&pinnedRuns.has(r.runId));
 }
 return out;
}
