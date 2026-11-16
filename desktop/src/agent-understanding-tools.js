import {understandingContext,understandingState,understandingEntries,understandingKinds} from './project-understanding.js';
import {bindSchemeUnderstanding,auditSchemeUnderstanding} from './semantic-scheme.js';
import {understandingObservations,recordUnderstandingObservation} from './semantic-observations.js';

export const understandingToolNames=new Set(['get_project_understanding','propose_project_understanding','bind_scheme_understanding','get_understanding_observations','record_understanding_observation']);
export const understandingContentGuide={
 goal:'用常用語言說明要檢查什麼、什麼算完成；不要只寫算法名。',
 sources:[{id:'來源的穩定識別',kind:'human | document | agent',ref:'實際訊息、文件或提議的位置',text:'保留必要的原話；推測使用 agent，不能冒充人類原話。'}],
 commonEntry:{id:'穩定識別；修改含義沿用 ID',name:'短而好懂的名稱',description:'具體說明它是什麼、和本案有什麼關係；保留不知道的部分。',state:'known | assumed | unresolved',sourceIds:['真實來源識別']},
 lists:{objects:'commonEntry；部件可帶 parentId。可以沿用現有 workpiece／parts 的 ID。',relations:'commonEntry + subjectId + objectId + predicate（常用語言，例如「應在裡面」）。',quantities:'commonEntry + subjectIds + referenceIds + unit；可帶 relationId。boolean量使用 unit=boolean。',defects:'commonEntry + subjectIds + relationIds + quantityIds；描述工程含義，不用算法特徵替代。',conditions:'commonEntry + aboutIds + requiredForAcceptance:boolean；說明在哪些情況下適用。',questions:'commonEntry + aboutIds；保存仍待釐清的問題，不阻塞無關工作。'},
 policy:'提交完整內容，六個清單即使空白也要保留。人類閱讀的文件由同一份資料生成；不可另寫一份和結構內容不同的共識。只可提議，人類在面板核對後才形成新版本。'
};
export async function executeUnderstandingTool(agent,name,args){
 const p=agent.p;
 if(name==='get_project_understanding')return {...understandingContext(p),capabilities:understandingContentGuide,legacyObjects:p.targets?.map(t=>({id:t.id,name:t.name,description:t.description})),observationIndex:{total:understandingState(p).observations.length,read:'get_understanding_observations'},counts:Object.fromEntries(Object.keys(understandingKinds).map(k=>[k,understandingEntries(understandingState(p).current?.content).filter(e=>e.kind===k).length]))};
 if(name==='propose_project_understanding'){const result=p.proposeUnderstanding(JSON.parse(args.content_json),{expectedRevision:args.expected_revision,reason:args.reason});agent.ui.refresh();return {proposal:result,status:'PENDING_REVIEW',next:'共同理解面板已保存易讀提案；請人類核對含義，不把提案當已確認或已驗收。'};}
 if(name==='bind_scheme_understanding'){const candidate=bindSchemeUnderstanding(p,JSON.parse(args.scheme_json));return {scheme:candidate,audit:auditSchemeUnderstanding(p,candidate),saved:false};}
 if(name==='get_understanding_observations')return understandingObservations(p,{offset:args.offset,limit:args.limit,aboutId:args.about_id});
 if(name==='record_understanding_observation'){const result=recordUnderstandingObservation(p,JSON.parse(args.observation_json));agent.ui.refresh();return result;}
 throw Error('未知共同理解工具：'+name);
}
