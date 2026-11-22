import {classificationDecisionModel} from './classification-flow-contract.js';
// One normal-result classification contract. Execution faults bypass categories.
const object=v=>v&&typeof v==='object'&&!Array.isArray(v),text=v=>typeof v==='string'&&v.trim(),finite=v=>typeof v==='number'&&Number.isFinite(v);
const type=m=>m.type||'number',domain=m=>type(m)==='boolean'?[false,true]:m.values;
const accepts=(m,v)=>type(m)==='number'?finite(v):type(m)==='boolean'?typeof v==='boolean':domain(m)?.includes(v);
function references(rule){return rule?.all||rule?.any?(rule.all||rule.any).flatMap(references):rule?.not?references(rule.not):[rule?.metric];}
function validRule(rule,metrics){
 if(!object(rule))return false;const keys=Object.keys(rule);
 if(keys.length===1&&['all','any'].includes(keys[0]))return Array.isArray(rule[keys[0]])&&rule[keys[0]].length>0&&rule[keys[0]].every(r=>validRule(r,metrics));
 if(keys.length===1&&keys[0]==='not')return validRule(rule.not,metrics);
 const m=metrics.get(rule.metric);if(!m||keys.length!==2)return false;
 if(Object.hasOwn(rule,'equals'))return accepts(m,rule.equals);
 if(Object.hasOwn(rule,'in'))return Array.isArray(rule.in)&&rule.in.length>0&&rule.in.every(v=>accepts(m,v));
 const v=rule.interval;return type(m)==='number'&&object(v)&&finite(v.min)&&finite(v.max)&&v.min<=v.max&&typeof v.includeMin==='boolean'&&typeof v.includeMax==='boolean'&&(v.min<v.max||v.includeMin&&v.includeMax);
}
function evaluate(rule,observations){
 if(rule.all||rule.any){const checks=(rule.all||rule.any).map(r=>evaluate(r,observations)).filter(v=>v!=='DISABLED');if(!checks.length)return 'DISABLED';return rule.all?(checks.includes(false)?false:checks.includes(null)?null:true):(checks.includes(true)?true:checks.includes(null)?null:false);}
 if(rule.not){const v=evaluate(rule.not,observations);return v==='DISABLED'?'DISABLED':v===null?null:!v;}
 const o=observations.get(rule.metric);if(o?.disabled)return 'DISABLED';if(!o?.valid)return null;const value=o.value;
 if(Object.hasOwn(rule,'equals'))return value===rule.equals;
 if(rule.in)return rule.in.includes(value);
 const v=rule.interval;return(value>v.min||v.includeMin&&value===v.min)&&(value<v.max||v.includeMax&&value===v.max);
}
export function compileClassificationSpec(spec){
 const errors=[],questions=[],overlaps=[];
 const issue=(code,path,question)=>{errors.push({code,path,message:question,hint:'向规格来源核对并保存答案／推定授权后重新编译。'});questions.push({id:`${code}:${path}`,code,path,question});};
 if(!object(spec)){issue('CLASSIFICATION_SPEC_REQUIRED','classificationSpec','需要定义本案的分类与判定规格。');return {ok:false,errors,questions};}
 if(spec.schema!=='agentcv-classification-spec-1'||!text(spec.id))issue('CLASSIFICATION_ID_REQUIRED','classificationSpec.id','规格的schema及稳定ID是什么？');
 if(!Array.isArray(spec.provenance)||!spec.provenance.length)issue('CLASSIFICATION_SOURCE_REQUIRED','classificationSpec.provenance','分类与门槛来自哪个人类要求、文件或已授权推定？');
 else for(const [i,p]of spec.provenance.entries())if(!['human','document','agent-inference'].includes(p?.type)||!text(p.ref)||!['confirmed','inferred'].includes(p.status)||p.type==='agent-inference'&&(p.status!=='inferred'||!text(p.authorization)))issue('CLASSIFICATION_SOURCE_INVALID',`classificationSpec.provenance.${i}`,'推定必须保留inferred状态及明确授权，不得冒充独立人工真值。');
 const cats=Array.isArray(spec.categories)?spec.categories:[],ids=new Set(cats.map(c=>c?.id));
 if(!cats.length||ids.size!==cats.length||cats.some(c=>!text(c?.id)||!text(c?.label)||!['good','bad','undetermined'].includes(c?.quality)))issue('CLASSIFICATION_CATEGORIES_INVALID','classificationSpec.categories','有哪些分类／分档？每一类的品质属性是good、bad还是undetermined？');
 const metrics=Array.isArray(spec.metrics)?spec.metrics:[],mids=new Map(metrics.filter(object).map(m=>[m.id,m]));
 if(!metrics.length||mids.size!==metrics.length||metrics.some(m=>!text(m?.id)||!['number','boolean','enum'].includes(type(m||{}))||type(m||{})==='number'&&(!text(m.unit)||!finite(m.range?.min)||!finite(m.range?.max)||m.range.min>=m.range.max)||type(m||{})==='enum'&&(!Array.isArray(m.values)||!m.values.length||new Set(m.values).size!==m.values.length||m.values.some(v=>typeof v!=='string'))))issue('CLASSIFICATION_METRICS_INVALID','classificationSpec.metrics','量需宣告number（单位与有限范围）、boolean，或enum（有限字符串values）。');
 const rules=Array.isArray(spec.rules)?spec.rules:[],rids=new Set(rules.map(r=>r?.id));
 if(!rules.length||rids.size!==rules.length)issue('CLASSIFICATION_RULES_REQUIRED','classificationSpec.rules','正常有效量测如何对应各个分类？');
 const intervals=new Map();let complex=false;
 for(const [i,r]of rules.entries()){
  const p=`classificationSpec.rules.${i}`;
  if(!text(r?.id)||!ids.has(r?.categoryId)||r?.defectLabels!==undefined&&(!Array.isArray(r.defectLabels)||r.defectLabels.some(label=>!text(label)))||!validRule(r?.when,mids)){issue('CLASSIFICATION_RULE_INVALID',p,'条件支持typed equals／in／number interval与all／any／not；区间须明确两端归属。');continue;}
  if(r.when.interval){const v=r.when.interval,m=mids.get(r.when.metric);if(v.min<m.range.min||v.max>m.range.max)issue('CLASSIFICATION_RULE_OUTSIDE_RANGE',p,'此规则超出已声明的量测有效范围。');if(!intervals.has(m.id))intervals.set(m.id,[]);intervals.get(m.id).push({rule:r,...v});}
  if(r.when.all||r.when.any||r.when.not)complex=true;
 }
 if(!['priority','multilabel'].includes(spec.conflicts?.mode))issue('CLASSIFICATION_CONFLICT_POLICY_REQUIRED','classificationSpec.conflicts','多个条件同时命中时，采优先级还是多标签？');
 if(spec.conflicts?.mode==='priority'&&(!Array.isArray(spec.conflicts.priority)||spec.conflicts.priority.length!==rules.length||new Set(spec.conflicts.priority).size!==rules.length||spec.conflicts.priority.some(id=>!rids.has(id))))issue('CLASSIFICATION_PRIORITY_INCOMPLETE','classificationSpec.conflicts.priority','请明确排列所有规则的优先级。');
 if(!['exhaustive','fallback'].includes(spec.coverage?.policy)||spec.coverage?.policy==='fallback'&&!ids.has(spec.coverage.fallbackCategoryId))issue('CLASSIFICATION_COVERAGE_REQUIRED','classificationSpec.coverage','未命中规则的正常结果如何分类？要完整区间覆盖还是明确fallback类？');
 if(complex&&spec.coverage?.policy==='exhaustive')issue('CLASSIFICATION_COMPLEX_COVERAGE_REQUIRES_FALLBACK','classificationSpec.coverage','联合／否定条件需要明确fallback；本编译器不宣称已证明所有组合覆盖。');
 for(const [metric,list]of intervals){
  list.sort((a,b)=>a.min-b.min||a.max-b.max);const m=mids.get(metric);
  for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length&&list[j].min<=list[i].max;j++)if(list[j].min<list[i].max||list[i].includeMax&&list[j].includeMin)overlaps.push({metric,ruleIds:[list[i].rule.id,list[j].rule.id],resolution:spec.conflicts?.mode});
  if(spec.coverage?.policy==='exhaustive'&&!complex){let end=m.range.min,included=false;for(const v of list){if(v.min>end||v.min===end&&!included&&!v.includeMin)issue('CLASSIFICATION_RANGE_GAP',`classificationSpec.rules.${v.rule.id}`,`${metric} 在 ${end} 到 ${v.min} 有未覆盖值／端点。`);if(v.max>end){end=v.max;included=v.includeMax;}else if(v.max===end)included||=v.includeMax;}if(end<m.range.max||end===m.range.max&&!included)issue('CLASSIFICATION_RANGE_GAP',`classificationSpec.metrics.${metric}`,`${metric} 的有效上限 ${m.range.max} 尚未覆盖。`);}
 }
 for(const m of metrics.filter(object)){
  const related=rules.filter(r=>references(r?.when).includes(m.id));
  if(!related.length)issue('CLASSIFICATION_METRIC_UNBOUND',`classificationSpec.metrics.${m.id}`,'此量未连到任何分类规则。');
  if(spec.coverage?.policy==='exhaustive'&&!complex){if(type(m)==='number'&&!intervals.has(m.id))issue('CLASSIFICATION_RANGE_GAP',`classificationSpec.metrics.${m.id}`,'number完整覆盖需要区间；离散比较请指定fallback。');else if(type(m)!=='number'&&Array.isArray(domain(m)))for(const value of domain(m))if(!related.some(r=>validRule(r.when,mids)&&evaluate(r.when,new Map([[m.id,{valid:true,value}]]))===true))issue('CLASSIFICATION_DOMAIN_GAP',`classificationSpec.metrics.${m.id}`,`离散值 ${JSON.stringify(value)} 没有任何分类规则。`);}
 }
 for(const status of ['NOT_FOUND','MISSING','SKIPPED'])if(!ids.has(spec.missing?.[status]))issue('CLASSIFICATION_MISSING_MAPPING',`classificationSpec.missing.${status}`,`${status} 应映射到哪个已定义分类？不会自动新增UNKNOWN或填零。`);
 const routed=new Set(rules.map(rule=>rule.categoryId));for(const status of ['NOT_FOUND','MISSING','SKIPPED'])if(ids.has(spec.missing?.[status]))routed.add(spec.missing[status]);if(ids.has(spec.coverage?.fallbackCategoryId))routed.add(spec.coverage.fallbackCategoryId);for(const category of cats)if(!routed.has(category.id))issue('CLASSIFICATION_CATEGORY_NO_EXIT',`classificationSpec.categories.${category.id}`,'此分类没有任何规则、缺失映射或fallback出口；不能宣告一个执行时无法到达的分类。');
 if(!['all-good','priority'].includes(spec.aggregation?.mode))issue('CLASSIFICATION_AGGREGATION_REQUIRED','classificationSpec.aggregation','最终出口必须互斥：使用priority并排列全部分类；multilabel只能作缺陷标签，不可作最终分类。');
 if(spec.aggregation?.mode==='all-good'&&(metrics.length!==1||spec.conflicts?.mode!=='priority'))issue('CLASSIFICATION_FINAL_CATEGORY_AMBIGUOUS','classificationSpec.aggregation','旧all-good只在单量且规则priority可证唯一时相容；本案多命中必须指定最终category priority，不会暗选。');
 if(spec.aggregation?.mode==='priority'&&(!Array.isArray(spec.aggregation.priority)||spec.aggregation.priority.length!==cats.length||new Set(spec.aggregation.priority).size!==cats.length||spec.aggregation.priority.some(id=>!ids.has(id))))issue('CLASSIFICATION_AGGREGATION_PRIORITY','classificationSpec.aggregation.priority','请排列所有分类的汇总优先级。');
 if(spec.fault?.exit!=='FAULT')issue('CLASSIFICATION_FAULT_EXIT_REQUIRED','classificationSpec.fault','执行故障必须走独立FAULT出口，不能归为产品NG。');
 return {ok:errors.length===0,errors,questions,overlaps,schema:spec.schema,...(errors.length?{}:{decisionModel:classificationDecisionModel(spec)})};
}
export function classifyWorkpiece(spec,observations,{faults=[]}={}){
 if(faults.length)return {valid:false,status:'FAULT',categoryId:null,categoryIds:[],defectLabels:[],quality:null,faults};
 const input=new Map((observations||[]).map(o=>[o.metric,o])),values=new Map(),missing=[],decisions=[];
 for(const metric of spec.metrics){const o=input.get(metric.id);if(o?.status==='DISABLED'){values.set(metric.id,{value:null,valid:false,disabled:true});decisions.push({metric:metric.id,value:null,status:'DISABLED',categoryIds:[]});continue;}let reason=!o?'MISSING':['UNKNOWN','NOT_FOUND','MISSING','SKIPPED'].includes(o.status)?o.status:o.valid===false?'NOT_FOUND':!accepts(metric,o.value)?'MISSING':type(metric)==='number'&&(o.value<metric.range.min||o.value>metric.range.max)?'MISSING':null;const missingCategory=reason?(spec.missing?.[reason]??spec.missing?.MISSING):undefined;values.set(metric.id,{value:reason?null:o.value,valid:!reason});if(reason&&missingCategory!==undefined)missing.push(missingCategory);decisions.push({metric:metric.id,value:reason?null:o.value,status:reason||'MEASURED',categoryIds:reason&&missingCategory!==undefined?[missingCategory]:[]});}
 const allMatched=spec.rules.filter(r=>evaluate(r.when,values)===true),defectLabels=[...new Set(allMatched.flatMap(r=>r.defectLabels|| (spec.categories.find(c=>c.id===r.categoryId)?.quality==='bad'?[r.categoryId]:[])))];
 let matched=[...allMatched];
 if(spec.conflicts.mode==='priority'){matched.sort((a,b)=>spec.conflicts.priority.indexOf(a.id)-spec.conflicts.priority.indexOf(b.id));matched=matched.slice(0,1);}
 let categoryIds=[...new Set([...missing,...matched.map(r=>r.categoryId)])];if(!categoryIds.length&&spec.coverage.policy==='fallback')categoryIds=[spec.coverage.fallbackCategoryId];if(!categoryIds.length&&decisions.some(d=>d.status==='DISABLED')){const fb=spec.missing?.SKIPPED??spec.coverage?.fallbackCategoryId??spec.missing?.MISSING;if(fb)categoryIds=[fb];}
 if(spec.aggregation.mode==='priority'){categoryIds.sort((a,b)=>spec.aggregation.priority.indexOf(a)-spec.aggregation.priority.indexOf(b));categoryIds=categoryIds.slice(0,1);}
 else if(spec.aggregation.mode==='all-good'){const bad=categoryIds.filter(id=>spec.categories.find(c=>c.id===id).quality==='bad'),unknown=categoryIds.filter(id=>spec.categories.find(c=>c.id===id).quality==='undetermined');categoryIds=bad.length?bad:unknown.length?unknown:categoryIds;}
 if(categoryIds.length!==1)return {valid:false,status:'CLASSIFICATION_CONTRACT_ERROR',categoryId:null,categoryIds:[],defectLabels,quality:null,reason:'FINAL_CATEGORY_NOT_UNIQUE',candidates:categoryIds,decisions};
 const qualities=categoryIds.map(id=>spec.categories.find(c=>c.id===id).quality);
 return {valid:true,status:'CLASSIFIED',categoryId:categoryIds[0],categoryIds,defectLabels,quality:qualities.includes('bad')?'bad':qualities.includes('undetermined')?'undetermined':qualities.length?'good':null,ruleIds:matched.map(r=>r.id),matchedRuleIds:allMatched.map(r=>r.id),decisions};
}
