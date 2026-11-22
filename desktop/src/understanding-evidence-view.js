import {inspectionRunReference} from './inspection-run-details.js';
import {workpieceArtifactPixel} from './workpiece-live-state.js';
import {observationStatus} from './semantic-observations.js';
import {annotationOutline} from './annotation-editing.js';

const el=(tag,value)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;return n;};
export function understandingEvidenceView(view,observation){
 const p=view.project,epoch=p.epoch,source=observation.evidence,root=el('figure'),open=el('button','查看这份图像依据'),body=el('div');open.type='button';root.className='understanding-evidence';root.append(open,body);
 open.onclick=async()=>{
  open.disabled=true;let dispose=()=>{};
  try{
   if(observationStatus(p,observation)==='STALE')throw Error('依据已改变，请先保留历史并新增目前观察；不使用其他图像替代。');
   let src,width,height,mark;
   if(source.kind==='annotation'){
    const asset=p.data.visualInquiry.assets.find(a=>a.id===source.assetId);if(!asset)throw Error('原标记图像已不在工作区');src=asset.dataURL;width=asset.width;height=asset.height;mark=source.annotation;
   }else{
    const run=p.data.algorithmRuns?.find(r=>r.runId===source.runId),artifact=run?.artifacts?.find(a=>a.id===source.artifactId);
    if(source.artifactType==='image'){
     if(!artifact)throw Error('此观察的实算图尚未载入，请先开启对应的单件记录；不以原图代替实算图。');
     src=artifact.dataURL||artifact.dataUrl||workpieceArtifactPixel(p,run.workpieceUnit?.id,run.runId,artifact.id);width=artifact.width;height=artifact.height;
     if(!src){const reference=inspectionRunReference(p,run.runId);if(!reference||!view.onReadInspectionArtifact)throw Error('此图像尚未载入，请从对应的单件记录开启');src=(await view.onReadInspectionArtifact({...reference,runId:run.runId,artifactId:artifact.id})).dataURL;}
    }else{
     const identity=source.images[0],image=p.imageRecord(identity.imageId);if(!image||identity.sha256!==(image.contentSha256||image.assetRef?.sha256||image.sha256))throw Error('原图身份已改变');
     const display=await p.readImageDisplay(identity.imageId);dispose=display.dispose;src=display.src;width=image.width;height=image.height;
     const shape=source.geometry;if(shape?.geometry?.points)mark={type:shape.type==='roi'?'pen':'line',points:shape.geometry.points,color:'#d14132',strokeWidth:Math.max(1,width/400),closed:shape.type==='roi'};
    }
   }
   if(epoch!==p.epoch||!root.isConnected){dispose();return;}
   if(typeof src!=='string'||!src)throw Error('指定图像没有可用像素');
   const image=el('img');image.alt=source.kind==='annotation'?'此观察保存的标记与原图':'此观察引用的同件实算图或原图';image.src=src;image.onload=dispose;image.onerror=()=>{dispose();body.replaceChildren(el('p','这份图像载入失败，未使用其他图像。'));};
   const frame=el('div');frame.className='understanding-evidence-frame';frame.append(image);
   if(mark&&width&&height){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),outline=annotationOutline(mark),path=document.createElementNS(ns,'polyline');svg.setAttribute('viewBox',`0 0 ${width} ${height}`);if(['rect','ellipse','mask'].includes(mark.type)||mark.closed)outline.push(outline[0]);path.setAttribute('points',outline.map(pt=>`${pt.x},${pt.y}`).join(' '));path.setAttribute('fill',mark.type==='mask'?'#f0b34033':'none');path.setAttribute('stroke',mark.color||'#c54232');path.setAttribute('stroke-width',String(Math.max(mark.strokeWidth||2,width/400)));svg.append(path);frame.append(svg);}
   body.replaceChildren(frame,el('figcaption',source.kind==='annotation'?'图上的标记用来表达含义；它不等于算法实测。':source.geometry?'红线引用此观察保存的实算几何。':'请对照这张图和保存的量测说明；未提供几何时不补画测点。'));open.hidden=true;
  }catch(e){dispose();body.replaceChildren(el('p',e.message));open.disabled=false;}
 };
 return root;
}
