// Narrow recovery of the historical dynamic wrapper. This does not execute code,
// read files, mutate runs, or claim to prove which bytes were read historically.
const OLD="'verification':{'kind':'artifact','id':artifact}";
const NEW="'verification':{'kind':'artifact','type':'evidence' if artifact.endswith('stats') else 'image','id':artifact}";
const fail=(code,message)=>{const error=new Error(message);error.code=code;throw error};
const stable=value=>JSON.stringify(value===null||typeof value!=='object'?value:Array.isArray(value)?value.map(v=>JSON.parse(stable(v))):Object.fromEntries(Object.keys(value).sort().map(k=>[k,JSON.parse(stable(value[k]))])));
const sha256=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(n=>n.toString(16).padStart(2,'0')).join('');
function expectedWrapper(root){return `from pathlib import Path
root=Path('${root}')
files=list(root.glob('*.py'))
candidates=[f for f in files if "with procedure('analysis'" in f.read_text()]
assert candidates, '找不到前次留存算法，停止而不使用推测结果'
original=candidates[0].read_text()
original=original.replace("${OLD}","${NEW}")
exec(compile(original,str(candidates[0]),'exec'))`;}
/**
 * Reconstruct only a completely matched legacy wrapper from an independently
 * obtained, complete current listing of its original directory. The host must
 * supply sourceFiles from a trusted real file read, never from guessed paths.
 * `listingComplete` attests every top-level *.py file was listed and read.
 * The resulting code is a new candidate; host must run and validate it.
 */
export async function recoverPortableProgram({sourceRun,wrapperRun,sourceFiles,listingComplete=false}={}){
 if(!sourceRun||!wrapperRun||typeof sourceRun.runId!=='string'||typeof wrapperRun.runId!=='string'||sourceRun.runId===wrapperRun.runId||typeof sourceRun.code!=='string'||typeof wrapperRun.code!=='string')fail('RECOVERY_INVALID_RUNS','需提供不同且完整保存的原程序与 wrapper 执行记录');
 const root=sourceRun.runDirectory;
 if(typeof root!=='string'||!/^\/(?:[^'\\\r\n]+)$/.test(root)||root.endsWith('/')||root.split('/').some(part=>part==='..'||part==='.')||wrapperRun.code.trimEnd()!==expectedWrapper(root))fail('RECOVERY_UNSUPPORTED_WRAPPER','此 wrapper 不是已核对的精确形式，或来源目录不符；停止重建');
 if(!/^[a-f0-9]{64}$/.test(sourceRun.codeSha256||'')||await sha256(sourceRun.code)!==sourceRun.codeSha256)fail('RECOVERY_SOURCE_HASH_MISMATCH','原程序内容与已记录 SHA-256 不符');
 if(!/^[a-f0-9]{64}$/.test(wrapperRun.codeSha256||'')||await sha256(wrapperRun.code)!==wrapperRun.codeSha256)fail('RECOVERY_WRAPPER_HASH_MISMATCH','wrapper 内容与已记录 SHA-256 不符');
 const first=sourceRun.sourceBinding?.images,second=wrapperRun.sourceBinding?.images;
 if(!Array.isArray(first)||!first.length||!Array.isArray(second)||stable(first)!==stable(second)||stable(sourceRun.parameters??{})!==stable(wrapperRun.parameters??{}))fail('RECOVERY_INPUT_MISMATCH','两次记录的图片绑定或参数不同，不能视为此重建情况');
 if(!listingComplete||!Array.isArray(sourceFiles)||!sourceFiles.length||sourceFiles.some(f=>!f||typeof f.name!=='string'||!/^([^/\\]+)\.py$/.test(f.name)||typeof f.text!=='string')||new Set(sourceFiles.map(f=>f.name)).size!==sourceFiles.length)fail('RECOVERY_SOURCE_LIST_INCOMPLETE','需要实际读取来源目录完整的 Python 文件清单，不能猜测原文件');
 const matching=sourceFiles.filter(f=>f.text.includes("with procedure('analysis'"));
 if(matching.length!==1||matching[0].name!=='algorithm.py')fail('RECOVERY_SOURCE_AMBIGUOUS','wrapper 的来源候选缺失或不唯一，停止重建');
 if(matching[0].text!==sourceRun.code||await sha256(matching[0].text)!==sourceRun.codeSha256)fail('RECOVERY_SOURCE_FILE_MISMATCH','目前实际原文件与保存的原程序不一致，停止重建');
 if(sourceRun.code.split(OLD).length-1!==1)fail('RECOVERY_TRANSFORM_MISMATCH','原始替换位置不是唯一一处，停止重建');
 const code=sourceRun.code.replace(OLD,NEW),codeSha256=await sha256(code);
 return {schema:'agentcv-portable-program-candidate-1',code,codeSha256,source:{sourceRunId:sourceRun.runId,sourceCodeSha256:sourceRun.codeSha256,wrapperRunId:wrapperRun.runId,wrapperCodeSha256:wrapperRun.codeSha256,observedSourcePath:root+'/algorithm.py',observedSourceSha256:sourceRun.codeSha256,transformCount:1},status:'CANDIDATE_UNVERIFIED',scope:'目前原文件与保存程序一致；历史 wrapper 未保存动态文件 hash，无法严格证明当时读取的位元组。此候选需以真实输入重跑验证，不能改写旧执行记录。'};
}
