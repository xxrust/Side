import {understandingState,understandingFingerprint} from './project-understanding.js';
import {copy,strings} from './understanding-utils.js';
export function acceptanceConditions(p){return understandingState(p).current?.content.conditions||[];}
export function validateConditionIds(p,ids){
 strings(ids,'样本的适用条件');const known=new Set(acceptanceConditions(p).map(c=>c.id));for(const id of ids)if(!known.has(id))throw Error('样本引用不存在的适用条件，请先核对共同理解');return ids;
}
export function freezeConditions(p){const content=understandingState(p).current?.content;return content?{revision:understandingState(p).revision,items:copy(content.conditions),fingerprint:understandingFingerprint(content,content.conditions.map(c=>c.id))}:null;}
export function conditionCoverage(baseline,rows){
 return (baseline.conditions?.items||[]).map(condition=>{
  const samples=baseline.samples.filter(s=>s.conditionIds?.includes(condition.id)),ids=new Set(samples.map(s=>s.id)),observed=rows.filter(r=>ids.has(r.unitId)),labelled=observed.filter(r=>r.expected),completed=observed.filter(r=>r.completed),matched=labelled.filter(r=>r.matched);
  return {id:condition.id,name:condition.name,description:condition.description,required:condition.requiredForAcceptance,samples:samples.length,labelled:labelled.length,completed:completed.length,matched:matched.length,status:!samples.length?'NO_SAMPLES':labelled.length!==samples.length||completed.length!==samples.length?'INCOMPLETE':'OBSERVED',scope:'只表示这批样本涵盖此条件及其观察结果；不证明现场代表性或量产能力。'};
 });
}
// Wilson score interval, 95%. It describes uncertainty from the actual sample
// denominator; repeated runs do not add independent samples to this interval.
export function observedRateInterval(events,total){
 if(!Number.isSafeInteger(events)||!Number.isSafeInteger(total)||events<0||total<events||!total)return null;
 const z=1.959963984540054,p=events/total,z2=z*z,den=1+z2/total,center=(p+z2/(2*total))/den,half=z*Math.sqrt(p*(1-p)/total+z2/(4*total*total))/den;
 return {method:'Wilson',confidence:.95,events,total,estimate:p,lower:Math.max(0,center-half),upper:Math.min(1,center+half),scope:'依目前独立样本数估计的范围；不是规格上限，也不是现场保证。'};
}
