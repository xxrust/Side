// Execution, product judgement and measured elapsed time are separate facts.
export function flowExecutionState(node){
 if(node.status==='DISABLED'||node.disabled)return {key:'disabled',label:'已屏蔽（测试时不执行）'};
 if(['FAULT','FAILED','TIMEOUT','ERROR'].includes(node.status)||node.error)return {key:'fault',label:'执行故障（非产品分类）'};
 if(node.status==='RUNNING')return {key:'running',label:'执行中'};
 if(node.status==='NOT_FOUND')return {key:'not-found',label:'执行成功；目标未找到（非故障）'};
 if(node.status==='SUCCEEDED')return {key:'succeeded',label:node.kind==='decision'?'分类执行成功':'执行成功'};
 if(node.status==='AVAILABLE')return {key:'available',label:'原件可用（不代表已执行）'};
 if(node.status==='BRANCH_NOT_SELECTED')return {key:'not-selected',label:'本件未选中此分支'};
 if(node.status==='DECLARED')return {key:'declared',label:'已宣告，尚无本件执行记录'};
 if(node.status==='SKIPPED')return {key:'skipped',label:'已略过'};
 return {key:'unknown',label:'尚无执行状态'};
}
export const recordedDuration=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
export function flowNodeTiming(node){
 const durationMs=recordedDuration(node.durationMs);if(durationMs===null)return null;
 const value=durationMs===0?'0':durationMs<.01?'<0.01':durationMs<1?durationMs.toFixed(2):durationMs.toFixed(1);
 const memory= node.artifactMode==='memory'||(node.artifacts||[]).some(a=>a.storage==='process-memory'||a.pixelRetention==='current-workpiece-memory');
 if(node.timingPrevious)return {durationMs,label:value+' ms',description:'上一件已完成工件的实测耗时；本件此节点尚未产生新计时，完成后更新'};
 return {durationMs,label:value+' ms',description:node.backend==='rust-native'?'Rust 原生算子耗时；主机派发、核验与画面更新另见实算统计时间分解':node.definition?(memory?'Python 程序耗时（含导入、解码与内存图像保留）；主机派发、核验与画面更新另见实算统计时间分解':'Python 程序耗时（含导入、解码与产物写入）；主机派发、核验与画面更新另见实算统计时间分解'):node.durationScope==='own-program'?'本节点程序的实测耗时；不含独立执行的子目的，不作重叠时间相加':node.kind==='procedure'||node.kind==='run'?'本次程序的实测包围耗时，含内部步骤；不将父子计时相加':'本次算子实测耗时'};
}
