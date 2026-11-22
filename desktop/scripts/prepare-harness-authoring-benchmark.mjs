// Original public OpenCV images only; starts with no scheme or execution history.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {Workspace} from '../src/workspace.js';
import {decodeBenchmarkImage} from './agentcv-benchmark-batch.mjs';
const out=path.resolve(process.argv[2]||'../codex-audit-logs/20261102-agent-harness/pi-authoring-01'),root=path.resolve(import.meta.dirname,'..'),assets=path.resolve(root,'../research/opencv-traditional-10-2026-10-25');
await fs.mkdir(out,{recursive:true});const p=new Workspace(),b=p.ensureProjectCanvas(),sources=[];
for(const name of ['smarties.png','extra-fruits.png']){
 const bytes=await fs.readFile(assets+'/assets/'+name),sha256=createHash('sha256').update(bytes).digest('hex');
 const manifest=JSON.parse(await fs.readFile(assets+'/sources/asset-manifest-'+(name==='smarties.png'?'main':'extra')+'.json','utf8'));
 const records=Array.isArray(manifest)?manifest:manifest.assets||manifest.files;const record=records?.find(x=>x.name===name);
 if(!record)throw Error('Missing original source manifest for '+name);
 if(record.sha256&&record.sha256!==sha256)throw Error('Original source hash changed: '+name);
 sources.push({name,sha256,source:record});await p.addImages([{name,dataUrl:'data:image/png;base64,'+bytes.toString('base64')}],decodeBenchmarkImage);
}
p.bindCanvasImages(b.id,b.projectSpaces.sources[0].id,p.data.images.map(i=>i.id));await p.selectImage(p.data.images[0].id);
await fs.writeFile(out+'/input.agentcv.json',p.serialize());await fs.writeFile(out+'/baseline.json',JSON.stringify({scope:'Fresh project with original OpenCV sample images. No algorithm, mock runtime, prior answers, runs or human ground-truth labels.',workpieceCount:p.data.images.length,sources},null,2));
await fs.writeFile(out+'/prompt.txt','请用目前图像源建立一个可重新执行的完整检测方案：检测白背景上的彩色小零件，分割、找轮廓，输出对象数量、每个候选的面积与轮廓标记；同时要识别不适用的场景，避免把任何彩色图片都当零件。这是用公开 OpenCV 图片做工程研究，不是量产，我授权你自行提出试验门槛并记录来源及限制，不要假装有人类真值或实际尺寸。请自行看图选算法，节点按目的组合，保留可理解的前后资料关系。完成后先跑目前工件，再逐件跑完整图像源，读回结果与检查原图上的轮廓；将实算结果放回目前面板。不要只给文字、草稿或手画结果，要让我可以直接再执行。');
console.log(JSON.stringify({out,scheme:p.purposeScheme,images:sources.map(({name,sha256})=>({name,sha256}))}));
