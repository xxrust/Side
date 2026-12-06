import {compileScheme,schemeFingerprint} from './purpose-compiler.js';
import {auditSchemeUnderstanding} from './semantic-scheme.js';
import {resourceBindingIssues} from './project-resources.js';
import {humanAnnotatedCategoryIssues} from './workpiece-expected-label.js';
// Context validation supplements, never replaces, the shared structural and
// semantic compiler. It uses metadata; it cannot assert algorithm accuracy.
export function validateProjectScheme(project,scheme,{mode='scheme',sampleEvaluation=false}={}){
 const compilation=compileScheme(scheme,{mode,policy:'strict'});
 const semantic=scheme?.execution?.unit==='workpiece'?auditSchemeUnderstanding(project,scheme):null;
 const errors=[...(compilation.errors||[]),...(semantic?.errors||[]),...resourceBindingIssues(project,scheme)];
 if(mode!=='draft'&&scheme?.execution?.unit==='workpiece'){
  errors.push(...humanAnnotatedCategoryIssues(project,scheme,{sampleEvaluation}));
  const references=scheme.execution.referenceInputs;
  if(references&&typeof references==='object'&&!Array.isArray(references))for(const [slot,id]of Object.entries(references)){
   if(typeof id==='string'&&!project.data.images.some(image=>image.id===id))errors.push({code:'REFERENCE_IMAGE_UNAVAILABLE',path:`execution.referenceInputs.${slot}`,message:'固定参考图像不存在于目前项目。',hint:'用 get_dataset_images 取得真实 image id，或先从面板导入参考图。'});
  }
 }
 const questions=[...(compilation.questions||[])];for(const e of errors)if(!questions.some(q=>q.code===e.code&&q.path===e.path))questions.push({id:`${e.code}:${e.path}`,code:e.code,path:e.path,question:e.message});
 return {...compilation,ok:errors.length===0,errors,warnings:[...(compilation.warnings||[]),...(semantic?.warnings||[])],understanding:semantic,questions,schemeFingerprint:schemeFingerprint(scheme),validationScope:'结构、引用、已绑定的检测含义与明示规则检查；不证明物体身份、算法精度或效能。'};
}
export function parseSchemeProposal(json){
 let value;
 try{value=JSON.parse(json);}catch{const error=Error('方案不是有效 JSON。');error.code='SCHEME_JSON_INVALID';error.errors=[{code:error.code,path:'scheme_json',message:error.message,hint:'修正 JSON 语法后重新 validate_purpose_scheme；不修改目前方案。'}];throw error;}
 const patch=value&&typeof value==='object'&&Object.hasOwn(value,'$patch');
 if(!value||typeof value!=='object'||Array.isArray(value)||patch){
  const error=Error(patch?'此接口需要完整方案，不支持 $patch 差量封包。':'方案必须是完整 JSON 对象。');
  error.code=patch?'SCHEME_PATCH_UNSUPPORTED':'SCHEME_DOCUMENT_REQUIRED';error.errors=[{code:error.code,path:patch?'scheme_json.$patch':'scheme_json',message:error.message,hint:'先 get_purpose_scheme，在取得的完整 scheme 对象修改目标字段；完整候选交 validate_purpose_scheme，再 set_purpose_scheme。尚未修改目前方案。'}];throw error;
 }
 return value;
}
