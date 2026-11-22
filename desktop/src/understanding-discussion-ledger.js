import {understandingState,understandingKinds,understandingEntries} from './project-understanding.js';
import {readCanvasConsultations} from './canvas-consultations.js';

const list=value=>Array.isArray(value)?value:[];
const topicLabelOf={
 goal:'检测目标',
 objects:'检测对象',
 relations:'空间／装配关系',
 quantities:'量测与门槛',
 defects:'缺陷与分类定义',
 conditions:'现场条件与节拍',
 questions:'待理清问题'
};

function collectImageCategoryCounts(images){
 const counts=new Map();
 for(const img of list(images)){
  const category=img?.sourceMeaning?.fields?.category
   ||(list(img?.expected?.categoryIds).length?img.expected.categoryIds.join('、'):null)
   ||img?.sourceMeaning?.fields?.quality
   ||img?.expected?.status;
  if(!category)continue;
  const key=String(category).trim();
  if(!key)continue;
  counts.set(key,(counts.get(key)||0)+1);
 }
 return [...counts.entries()];
}

function readTimingFact(data,scheme){
 const req=scheme?.execution?.timingRequirement||list(data?.datasetExecutions).at(-1)?.timingRequirement;
 if(!req||!Number.isFinite(req.maxUnitMs))return null;
 return {maxUnitMs:req.maxUnitMs,confirmed:req.provenance?.status==='confirmed'};
}

function readSafeConsultations(project){
 try{
  const result=readCanvasConsultations(project);
  return list(result?.cards).flatMap(c=>list(c.questions).map(q=>({...q,sourceName:c.sourceName})));
 }catch{
  return [];
 }
}

/**
 * Derive a read-only discussion ledger separating settled, in-progress/assumed, and undiscussed items.
 * Never mutates or forges human-confirmed understanding revisions.
 */
export function buildDiscussionLedger(project){
 const data=project?.data||project||{};
 const s=understandingState(project);
 const doc=s.pending?.content||s.current?.content||null;
 const docStatus=s.pending?'草案待核对':(s.current?`已核对第 ${s.revision} 版`:null);
 const scheme=project?.purposeScheme||data.purposeScheme||null;
 const pendingScheme=data.pendingPurposeScheme?.scheme||null;
 const pendingFp=data.pendingPurposeScheme?.compilation?.schemeFingerprint?.slice(0,12)||'';

 const undiscussed=[];
 const inDiscussion=[];
 const discussed=[];

 // 1. Goal
 if(doc?.goal?.trim()){
  const item={
   id:'topic-goal',
   kind:'goal',
   jumpKind:'all',
   topicLabel:topicLabelOf.goal,
   title:doc.goal.trim(),
   summary:s.pending&&!s.current?'已在草案整理检测目标，等你点「确认」定版。':`共识版本：${docStatus}`,
   origin:docStatus
  };
  if(s.current&&(!s.pending||s.current.content?.goal===doc.goal))discussed.push(item);
  else inDiscussion.push({...item,discussPrompt:'请和我确认这个检测的整体目标是否准确：'+doc.goal.trim()});
 }else if(scheme?.purposeCard?.title){
  inDiscussion.push({
   id:'topic-goal-card',
   kind:'goal',
   jumpKind:'all',
   topicLabel:topicLabelOf.goal,
   title:scheme.purposeCard.title,
   summary:scheme.purposeCard.summary||'方案卡已有目标说明，尚未定稿为共同理解。',
   origin:'来自方案卡片',
   discussPrompt:'请根据现有方案目标与图集内容，先和我确认一句话的整体检测目标。'
  });
 }else{
  undiscussed.push({
   id:'missing-goal',
   kind:'goal',
   jumpKind:'all',
   topicLabel:topicLabelOf.goal,
   title:'整体要检测什么、最终分成哪几类？',
   summary:'尚未用一句话定下这个项目的检测用途与判定终点。',
   discussPrompt:'请结合目前的图片与方案，先和我确认「这个项目整体要检查什么、合格与不良怎么分」。'
  });
 }

 // 2. Explicit understanding entries categorized by known / assumed / unresolved
 if(doc){
  for(const entry of understandingEntries(doc)){
   const topicLabel=topicLabelOf[entry.kind]||understandingKinds[entry.kind]||'讨论项目';
   if(entry.state==='known'){
    discussed.push({
     id:`entry-${entry.id}`,
     kind:entry.kind,
     jumpKind:entry.kind,
     topicLabel,
     title:entry.name,
     summary:entry.description,
     origin:s.current&&!s.pending?docStatus:'草案已标记已知（待确认）'
    });
   }else if(entry.state==='assumed'){
    inDiscussion.push({
     id:`entry-${entry.id}`,
     kind:entry.kind,
     jumpKind:entry.kind,
     topicLabel,
     title:entry.name,
     summary:entry.description,
     origin:'目前假设 · 待拍板',
     discussPrompt:`请和我讨论并确认「${entry.name}」这项目前的假设：${entry.description}`
    });
   }else{
    undiscussed.push({
     id:`entry-${entry.id}`,
     kind:entry.kind,
     jumpKind:entry.kind,
     topicLabel,
     title:entry.name,
     summary:entry.description,
     discussPrompt:`目前还未弄清楚「${entry.name}」：${entry.description}。请与我讨论确认具体细节与依据，再更新共同理解。`
    });
   }
  }
 }

 // 3. Check missing structural dimensions even when partial or empty understanding exists
 const countKind=kind=>list(doc?.[kind]).length;
 const nodes=list(scheme?.operatorGraph?.nodes);
 const pendingNodes=list(pendingScheme?.operatorGraph?.nodes);
 const activeCategories=list(scheme?.classificationSpec?.categories);
 const pendingCategories=list(pendingScheme?.classificationSpec?.categories);
 const imageCategoryCounts=collectImageCategoryCounts(data.images);

 if(!countKind('objects')&&!countKind('relations')){
  const wf=data.workflow||{};
  const nodeNames=nodes.map(n=>n.title||n.id).filter(Boolean);
  if(wf.workpiece?.description||list(wf.parts).length||nodeNames.length){
   undiscussed.push({
    id:'missing-objects-relations',
    kind:'objects',
    jumpKind:'objects',
    topicLabel:'对象与空间关系',
    title:'尚未正式定名图中的对象与基准关系',
    summary:nodeNames.length
     ?`目前流程已有节点（${nodeNames.join('、')}），但还没文字确认哪个是待测对象、哪个是参考基准及相对位置含义。`
     :'已有工件记录，尚未补齐对象与几何关系说明。',
    discussPrompt:'请指着原图和现有节点，和我一起定清「哪个是待测对象、哪个是参考基准、两者之间看哪种几何关系」。'
   });
  }else{
   undiscussed.push({
    id:'missing-objects-relations',
    kind:'objects',
    jumpKind:'objects',
    topicLabel:'对象与空间关系',
    title:'图中有哪些对象？要看它们之间的什么关系？',
    summary:'尚未指出被测物、参考基准部位，或两者的包含／距离／位置关系。',
    discussPrompt:'请结合目前的图片与标注，先和我确认图中有哪些关键对象与需要关注的位置关系。'
   });
  }
 }

 // Defects & human categories vs active/pending scheme
 if(!countKind('defects')){
  const nonFallbackCategories=activeCategories.filter(c=>c.quality!=='undetermined');
  const disabledNodeLabels=nodes.filter(n=>n.disabled).map(n=>n.title||n.id);
  const coveredLabels=new Set(nonFallbackCategories.flatMap(c=>[c.id,c.label].filter(Boolean)));
  const uncoveredImageCats=imageCategoryCounts.filter(([cat])=>!coveredLabels.has(cat)&&!/^(good|ok|良品)$/i.test(cat));

  if(nonFallbackCategories.length){
   inDiscussion.push({
    id:'scheme-categories-in-flight',
    kind:'defects',
    jumpKind:'defects',
    topicLabel:topicLabelOf.defects,
    title:`方案已宣告 ${nonFallbackCategories.map(c=>c.id).join('、')}`,
    summary:nonFallbackCategories.map(c=>`${c.id}（${c.label}）`).join('；')+(disabledNodeLabels.length?`；注意正式方案仍有停用节点：${disabledNodeLabels.join('、')}`:''),
    origin:'来自目前方案规则，尚未纳入共识',
    discussPrompt:'请将目前分类规则（包含各不良类别的真实判定边界与例外）整理为可核对的缺陷定义。'
   });
  }
  if(uncoveredImageCats.length||disabledNodeLabels.length){
   const descParts=[];
   if(uncoveredImageCats.length)descParts.push(`图集标注含 ${uncoveredImageCats.map(([c,n])=>`${c}（${n} 张）`).join('、')}，尚未确认为正式已启用的缺陷判定`);
   if(disabledNodeLabels.length)descParts.push(`正式方案中「${disabledNodeLabels.join('、')}」支路目前停用`);
   undiscussed.push({
    id:'missing-defect-coverage',
    kind:'defects',
    jumpKind:'defects',
    topicLabel:topicLabelOf.defects,
    title:'部分不良类别的判定准则尚未定案',
    summary:descParts.join('；')+'。',
    discussPrompt:`针对目前图集标注与尚未定案的缺陷支路（${descParts.join('；')}），请和我逐一确认判成该缺陷的视觉依据与边界。`
   });
  }else if(!nonFallbackCategories.length){
   undiscussed.push({
    id:'missing-defects',
    kind:'defects',
    jumpKind:'defects',
    topicLabel:topicLabelOf.defects,
    title:'哪些情况算良品／不良品？各自差在哪？',
    summary:'尚未定义各类缺陷外观特征、边界与判定优先顺序。',
    discussPrompt:'请根据图集与实例，和我逐类讨论「什么算正常、什么情况算哪一种缺陷」。'
   });
  }
 }

 // Pending candidate scheme proposal awaiting human adoption
 if(data.pendingPurposeScheme){
  const enabledPending=pendingNodes.filter(n=>!n.disabled).map(n=>n.title||n.id);
  const pendingCats=pendingCategories.filter(c=>c.quality!=='undetermined').map(c=>c.id);
  inDiscussion.push({
   id:'pending-scheme-proposal',
   kind:'defects',
   jumpKind:'defects',
   topicLabel:'待审候选方案',
   title:`候选方案 ${pendingFp||'待确认'}（${enabledPending.join(' → ')||'完整流程'}）`,
   summary:`正式方案尚未替换；候选含类别 ${pendingCats.join('、')||'未列出'}，需人工决定是否采用并重跑全图集。`,
   origin:'Agent 候选方案 · 尚未采用',
   discussPrompt:`关于待审候选方案 ${pendingFp}，请说明这次改动针对哪一类缺陷、用了什么门槛与反例依据。`
  });
 }

 // Quantities / tolerances / measurements
 if(!countKind('quantities')){
  const checks=list(data.workflow?.checks);
  if(checks.length){
   inDiscussion.push({
    id:'workflow-checks-quantities',
    kind:'quantities',
    jumpKind:'quantities',
    topicLabel:topicLabelOf.quantities,
    title:checks.map(c=>c.name).join('、'),
    summary:'已在流程检查项设置量测范围，尚未定稿为共同理解。',
    origin:'来自检查项设置',
    discussPrompt:'请将现有检查项的物理量测与公差整理进共同理解并标注单位与门槛依据。'
   });
  }else{
   undiscussed.push({
    id:'missing-quantities',
    kind:'quantities',
    jumpKind:'quantities',
    topicLabel:topicLabelOf.quantities,
    title:'具体要量什么数值？门槛／公差是多少？',
    summary:'还没定下关键物理量、单位（px / mm），以及「经验试验数字」与「正式验收公差」的分界。',
    discussPrompt:'请和我明确要量哪些几何或亮度指标、用什么单位，以及目前的门槛究竟是试探值还是正式公差。'
   });
  }
 }

 // Timing requirement & field conditions
 const timing=readTimingFact(data,scheme||pendingScheme);
 if(timing){
  const item={
   id:'confirmed-timing',
   kind:'conditions',
   jumpKind:'conditions',
   topicLabel:'单件节拍要求',
   title:`单件允许耗时 ≤ ${timing.maxUnitMs} ms`,
   summary:timing.confirmed?'人类已在规格咨询确认此单件耗时上限。':'来源为方案执行配置，待最终验收核对。',
   origin:timing.confirmed?'已确认规格':'方案配置'
  };
  if(timing.confirmed)discussed.push(item);
  else inDiscussion.push({...item,discussPrompt:`请和我确认单件 ${timing.maxUnitMs} ms 耗时要求是否为最终产线节拍上限。`});
 }
 if(!countKind('conditions')){
  undiscussed.push({
   id:'missing-conditions',
   kind:'conditions',
   jumpKind:'conditions',
   topicLabel:'现场与例外条件',
   title:'光照变化、遮挡、脏污或定位失败怎么处理？',
   summary:'尚未约定哪些算测试样本必涵盖条件，以及影像不清楚时应该回落 UNKNOWN 还是报故障。',
   discussPrompt:'请和我讨论这个项目现场可能遇到的干扰（照明、歪斜极限、边缘不清）以及定位不到时的处置方式。'
  });
 }

 // Image dataset categories & references already established
 if(imageCategoryCounts.length){
  discussed.push({
   id:'confirmed-dataset-categories',
   kind:'defects',
   jumpKind:'defects',
   topicLabel:'已备妥图片分类',
   title:`${list(data.images).length} 张图片（${imageCategoryCounts.map(([c,n])=>`${c} ${n}`).join(' · ')}）`,
   summary:'已导入并带有人类分类或预期标签，可作为讨论与回归对照依据。',
   origin:'项目图片集'
  });
 }
 const confirmedRefs=list(data.workflow?.references).filter(r=>r.association==='CONFIRMED');
 if(confirmedRefs.length){
  discussed.push({
   id:'confirmed-references',
   kind:'conditions',
   jumpKind:'conditions',
   topicLabel:'已关联参考资料',
   title:confirmedRefs.map(r=>r.name).join('、'),
   summary:'已确认适用于目前工件版本。',
   origin:'参考资料'
  });
 }

 // Open consultations / questions
 for(const q of readSafeConsultations(project)){
  if(q.status==='WAITING_FOR_HUMAN'||q.status==='SOURCE_REBIND_REQUIRED'){
   undiscussed.push({
    id:`consultation-${q.id}`,
    kind:'questions',
    jumpKind:'questions',
    actionKind:'consultation',
    topicLabel:'待你回答的规格问题',
    title:q.question,
    summary:`来自图像源「${q.sourceName||'默认图像源'}」，尚未提交回答。`,
    discussPrompt:`关于待咨询问题「${q.question}」，请先帮我列出可选选项与影响，再由我确认答案。`
   });
  }else if(q.status==='ANSWERED_PENDING'||q.status==='RECHECK_REQUIRED'){
   inDiscussion.push({
    id:`consultation-${q.id}`,
    kind:'questions',
    jumpKind:'questions',
    actionKind:'consultation',
    topicLabel:'已回答待同步规格',
    title:q.question,
    summary:`你的回答（${q.answer?.answer||''}）已保存，待核对同步至现行方案。`,
    origin:'待咨询回答',
    discussPrompt:`请立即读取我的回答「${q.answer?.answer||''}」并核对是否已套用至目前方案与共同理解。`
   });
  }
 }

 return {
  revision:s.revision,
  hasCurrent:Boolean(s.current),
  hasPending:Boolean(s.pending),
  doc,
  undiscussed,
  inDiscussion,
  discussed,
  counts:{
   undiscussed:undiscussed.length,
   inDiscussion:inDiscussion.length,
   discussed:discussed.length
  }
 };
}
