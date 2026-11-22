import {understandingContext,understandingState,understandingEntries,understandingKinds} from './project-understanding.js';
import {bindSchemeUnderstanding,auditSchemeUnderstanding} from './semantic-scheme.js';
import {understandingObservations,recordUnderstandingObservation} from './semantic-observations.js';

export const understandingToolNames=new Set(['get_project_understanding','propose_project_understanding','bind_scheme_understanding','get_understanding_observations','record_understanding_observation']);
export const understandingContentGuide={
 goal:'用常用语言说明要检查什么、什么算完成；不要只写算法名。',
 sources:[{id:'来源的稳定识别',kind:'human | document | agent | sim_spec',ref:'实际消息、文件、仿真规范或提议的位置',text:'保留必要的原话；推测使用 agent，不能冒充人类原话。'}],
 commonEntry:{id:'稳定识别；修改含义沿用 ID',name:'短而好懂的名称',description:'具体说明它是什么、和本案有什么关系；保留不知道的部分。',state:'known | assumed | unresolved | refuted',definitionScope:'可选：core_ontology | domain_pack | project（不得写入工件或运行实例）',observability:'可选：{status: visible|estimated|ambiguous|not_observed, visualProxy?}',sourceIds:['真实来源识别']},
 lists:{objects:'commonEntry；部件可带 parentId。可以沿用现有 workpiece／parts 的 ID。',relations:'commonEntry + subjectId + objectId + predicate（常用语言，例如「应在里面」）；可选 qualifiers 对象。',quantities:'commonEntry + subjectIds + referenceIds + unit；可带 relationId。boolean量使用 unit=boolean。',defects:'commonEntry + subjectIds + relationIds + quantityIds；描述工程含义，不用算法特征替代。',conditions:'commonEntry + aboutIds + requiredForAcceptance:boolean；说明在哪些情况下适用。',questions:'commonEntry + aboutIds；保存仍待理清的问题，不阻塞无关工作。',nuisanceFactors:'可选：commonEntry + aboutIds；记录反光、色差、表面纹理等非缺陷外观干扰因子。'},
 policy:'提交完整内容，六个基础清单即使空白也要保留（nuisanceFactors 按需提供）。人类阅读的文件由同一份资料生成；不可另写一份和结构内容不同的共识。只可提议，人类在面板核对后才形成新版本。'
};
export async function executeUnderstandingTool(agent,name,args){
 const p=agent.p;
 if(name==='get_project_understanding')return {...understandingContext(p),capabilities:understandingContentGuide,legacyObjects:p.targets?.map(t=>({id:t.id,name:t.name,description:t.description})),observationIndex:{total:understandingState(p).observations.length,read:'get_understanding_observations'},counts:Object.fromEntries(Object.keys(understandingKinds).map(k=>[k,understandingEntries(understandingState(p).current?.content).filter(e=>e.kind===k).length]))};
 if(name==='propose_project_understanding'){const result=p.proposeUnderstanding(JSON.parse(args.content_json),{expectedRevision:args.expected_revision,reason:args.reason});agent.ui.refresh();return {proposal:result,status:'PENDING_REVIEW',next:'共同理解面板已保存易读提案；请人类核对含义，不把提案当已确认或已验收。'};}
 if(name==='bind_scheme_understanding'){const candidate=bindSchemeUnderstanding(p,JSON.parse(args.scheme_json));return {scheme:candidate,audit:auditSchemeUnderstanding(p,candidate),saved:false};}
 if(name==='get_understanding_observations')return understandingObservations(p,{offset:args.offset,limit:args.limit,aboutId:args.about_id});
 if(name==='record_understanding_observation'){const result=recordUnderstandingObservation(p,JSON.parse(args.observation_json));agent.ui.refresh();return result;}
 throw Error('未知共同理解工具：'+name);
}
