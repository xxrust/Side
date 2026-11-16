import {inspectionRunReference} from './inspection-run-details.js';
import {workpieceArtifactPixel} from './workpiece-live-state.js';
import {observationStatus} from './semantic-observations.js';
import {annotationOutline} from './annotation-editing.js';

const el=(tag,value)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;return n;};
export function understandingEvidenceView(view,observation){
 const p=view.project,epoch=p.epoch,source=observation.evidence,root=el('figure'),open=el('button','查看這份圖像依據'),body=el('div');open.type='button';root.className='understanding-evidence';root.append(open,body);
 open.onclick=async()=>{
  open.disabled=true;let dispose=()=>{};
  try{
   if(observationStatus(p,observation)==='STALE')throw Error('依據已改變，請先保留歷史並新增目前觀察；不使用其他圖像替代。');
   let src,width,height,mark;
   if(source.kind==='annotation'){
    const asset=p.data.visualInquiry.assets.find(a=>a.id===source.assetId);if(!asset)throw Error('原標記圖像已不在工作區');src=asset.dataURL;width=asset.width;height=asset.height;mark=source.annotation;
   }else{
    const run=p.data.algorithmRuns?.find(r=>r.runId===source.runId),artifact=run?.artifacts?.find(a=>a.id===source.artifactId);
    if(source.artifactType==='image'){
     if(!artifact)throw Error('此觀察的實算圖尚未載入，請先開啟對應的單件紀錄；不以原圖代替實算圖。');
     src=artifact.dataURL||artifact.dataUrl||workpieceArtifactPixel(p,run.workpieceUnit?.id,run.runId,artifact.id);width=artifact.width;height=artifact.height;
     if(!src){const reference=inspectionRunReference(p,run.runId);if(!reference||!view.onReadInspectionArtifact)throw Error('此圖像尚未載入，請從對應的單件紀錄開啟');src=(await view.onReadInspectionArtifact({...reference,runId:run.runId,artifactId:artifact.id})).dataURL;}
    }else{
     const identity=source.images[0],image=p.imageRecord(identity.imageId);if(!image||identity.sha256!==(image.contentSha256||image.assetRef?.sha256||image.sha256))throw Error('原圖身份已改變');
     const display=await p.readImageDisplay(identity.imageId);dispose=display.dispose;src=display.src;width=image.width;height=image.height;
     const shape=source.geometry;if(shape?.geometry?.points)mark={type:shape.type==='roi'?'pen':'line',points:shape.geometry.points,color:'#d14132',strokeWidth:Math.max(1,width/400),closed:shape.type==='roi'};
    }
   }
   if(epoch!==p.epoch||!root.isConnected){dispose();return;}
   if(typeof src!=='string'||!src)throw Error('指定圖像沒有可用像素');
   const image=el('img');image.alt=source.kind==='annotation'?'此觀察保存的標記與原圖':'此觀察引用的同件實算圖或原圖';image.src=src;image.onload=dispose;image.onerror=()=>{dispose();body.replaceChildren(el('p','這份圖像載入失敗，未使用其他圖像。'));};
   const frame=el('div');frame.className='understanding-evidence-frame';frame.append(image);
   if(mark&&width&&height){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),outline=annotationOutline(mark),path=document.createElementNS(ns,'polyline');svg.setAttribute('viewBox',`0 0 ${width} ${height}`);if(['rect','ellipse','mask'].includes(mark.type)||mark.closed)outline.push(outline[0]);path.setAttribute('points',outline.map(pt=>`${pt.x},${pt.y}`).join(' '));path.setAttribute('fill',mark.type==='mask'?'#f0b34033':'none');path.setAttribute('stroke',mark.color||'#c54232');path.setAttribute('stroke-width',String(Math.max(mark.strokeWidth||2,width/400)));svg.append(path);frame.append(svg);}
   body.replaceChildren(frame,el('figcaption',source.kind==='annotation'?'圖上的標記用來表達含義；它不等於算法實測。':source.geometry?'紅線引用此觀察保存的實算幾何。':'請對照這張圖和保存的量測說明；未提供幾何時不補畫測點。'));open.hidden=true;
  }catch(e){dispose();body.replaceChildren(el('p',e.message));open.disabled=false;}
 };
 return root;
}
