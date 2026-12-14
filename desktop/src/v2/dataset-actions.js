import {invoke, isTauri} from '@tauri-apps/api/core';
import {decode} from '../image.js';
import {buildImageExpectedClassification} from '../workpiece-expected-label.js';
import {
  normalizeHardwareCatalog,
  upsertCameraAsset,
  upsertLightAsset,
  findCameraAsset,
  findLightAsset,
} from '../hardware-catalog.js';
import {
  captureModeToEvidenceDomain,
  normalizeAcquisitionProfile,
  normalizeAcquisitionProfiles,
  normalizeImportBatch,
  normalizeImportBatches,
  normalizeImageAcquisition,
  validateHoldoutReadiness,
} from '../acquisition-manifest.js';

const norm = value => String(value ?? '').trim().normalize('NFC');
const basename = path => path?.split('/').filter(Boolean).at(-1) || '';
const cleanStr = value => {
  const s = String(value ?? '').trim();
  return s || undefined;
};
const cleanPositive = value => {
  if (value === '' || value === null || value === undefined) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const cleanNonNegative = value => {
  if (value === '' || value === null || value === undefined) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};
const cleanAngle = value => {
  if (value === '' || value === null || value === undefined) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 180 ? n : undefined;
};
const compactObj = obj => {
  if (!obj || typeof obj !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
};

function autoProfileName({deliveryForm, location, hostMachine, visionModule, labRig, cameraId}) {
  if (deliveryForm === 'lab_bench') {
    const parts = [labRig?.labId, labRig?.benchId, labRig?.fixtureId, labRig?.moduleModel].filter(Boolean);
    return parts.length ? parts.join(' · ') : `实验室台架 (${cameraId || 'cam-1'})`;
  }
  if (deliveryForm === 'embedded_module') {
    const parts = [location?.customer, location?.workshop, hostMachine?.name || hostMachine?.machineId, visionModule?.moduleModel].filter(Boolean);
    return parts.length ? parts.join(' · ') : `嵌入式模组 (${cameraId || 'cam-1'})`;
  }
  const parts = [location?.customer, location?.workshop, location?.line, location?.machineId].filter(Boolean);
  return parts.length ? parts.join(' · ') : `产线整机 (${cameraId || 'cam-1'})`;
}

function isPopulatedLightRow(row) {
  if (!row || typeof row !== 'object') return false;
  return Boolean(
    row.fromParsed
    || row.touched
    || cleanStr(row.lightAssetId)
    || cleanStr(row.model)
    || cleanStr(row.colorOrNm)
    || cleanAngle(row.angleDeg) !== undefined
    || cleanNonNegative(row.intensity) !== undefined
    || row.polarizer === true
    || (typeof row.polarizer === 'string' && row.polarizer.trim())
    || row.diffuser === true
    || (typeof row.diffuser === 'string' && row.diffuser.trim()),
  );
}

function mergePerImageLights(parsedLights, formLights) {
  if (Array.isArray(parsedLights) && parsedLights.length) {
    return parsedLights.map((pl, idx) => {
      const matched = (formLights || []).find(fl => (pl.lightId && fl.lightId === pl.lightId) || (pl.lightAssetId && fl.lightAssetId === pl.lightAssetId) || (pl.type && fl.type === pl.type));
      return compactObj({
        lightId: pl.lightId || matched?.lightId || `light-${idx + 1}`,
        lightAssetId: pl.lightAssetId || matched?.lightAssetId,
        model: pl.model || matched?.model,
        type: pl.type || matched?.type,
        colorOrNm: pl.colorOrNm || matched?.colorOrNm,
        angleDeg: pl.angleDeg ?? matched?.angleDeg,
        controllerChannel: pl.controllerChannel || matched?.controllerChannel,
        intensity: pl.intensity ?? matched?.intensity,
        polarizer: pl.polarizer ?? matched?.polarizer,
        diffuser: pl.diffuser ?? matched?.diffuser,
      });
    }).filter(Boolean);
  }
  return Array.isArray(formLights) && formLights.length
    ? formLights.map(l => ({...l}))
    : [];
}

function applyLayeredAcquisitionImport(project, {plan, added, sourceId, mapping, acquisition}) {
  if (!acquisition || typeof acquisition !== 'object') return null;
  const nowIso = new Date().toISOString();
  const parsed = acquisition.parsed || null;
  const draftOnly = Boolean(acquisition.draftOnly);
  const captureMode = acquisition.captureMode || parsed?.defaults?.captureMode || 'factory_pilot';
  const deliveryForm = acquisition.deliveryForm || parsed?.defaults?.deliveryForm || (captureMode === 'lab_bench' ? 'lab_bench' : 'standalone_machine');
  const defaultSplit = draftOnly ? 'dev' : (acquisition.defaultSplit || 'dev');
  const cameraId = cleanStr(acquisition.cameraId) || parsed?.defaults?.cameraId || 'cam-1';
  const exposureUs = cleanPositive(acquisition.exposureUs);
  const gainDb = cleanNonNegative(acquisition.gainDb);
  const capturedAt = cleanStr(acquisition.capturedAt) || nowIso;
  const experimentId = cleanStr(acquisition.experimentId);

  const location = deliveryForm === 'lab_bench' ? undefined : compactObj({
    customer: cleanStr(acquisition.location?.customer),
    workshop: cleanStr(acquisition.location?.workshop),
    line: cleanStr(acquisition.location?.line),
    machineId: cleanStr(acquisition.location?.machineId),
  });
  const machineModel = deliveryForm === 'standalone_machine' ? cleanStr(acquisition.machineModel) : undefined;
  const hostMachine = deliveryForm === 'embedded_module' ? compactObj({
    name: cleanStr(acquisition.hostMachine?.name),
    type: cleanStr(acquisition.hostMachine?.type),
    model: cleanStr(acquisition.hostMachine?.model),
    machineId: cleanStr(acquisition.hostMachine?.machineId),
  }) : undefined;
  const visionModule = deliveryForm === 'embedded_module' ? compactObj({
    moduleModel: cleanStr(acquisition.visionModule?.moduleModel),
    moduleSn: cleanStr(acquisition.visionModule?.moduleSn),
    mountPosition: cleanStr(acquisition.visionModule?.mountPosition),
  }) : undefined;
  const labRig = deliveryForm === 'lab_bench' ? compactObj({
    labId: cleanStr(acquisition.labRig?.labId),
    benchId: cleanStr(acquisition.labRig?.benchId),
    fixtureId: cleanStr(acquisition.labRig?.fixtureId),
    moduleModel: cleanStr(acquisition.labRig?.moduleModel),
  }) : undefined;
  const workpiece = compactObj({
    productSku: cleanStr(acquisition.workpiece?.productSku),
    lotId: cleanStr(acquisition.workpiece?.lotId),
    processStage: cleanStr(acquisition.workpiece?.processStage),
  });

  project.data.hardwareCatalog = normalizeHardwareCatalog(project.data.hardwareCatalog);
  project.data.acquisitionProfiles = normalizeAcquisitionProfiles(project.data.acquisitionProfiles);
  project.data.importBatches = normalizeImportBatches(project.data.importBatches);

  // 1. Hardware Catalog upsert (cameras & lights)
  const camForm = acquisition.cameraAsset || {};
  let cameraAssetId = cleanStr(camForm.id);
  const cameraModel = cleanStr(camForm.model);
  const lensModel = cleanStr(camForm.lensModel);
  const workingDistanceMm = cleanPositive(camForm.workingDistanceMm);
  const umPerPx = cleanPositive(camForm.umPerPx);
  const calibrationStatus = cleanStr(camForm.calibrationStatus);

  if (!draftOnly && cameraModel && camForm.saveToCatalog !== false) {
    const matched = cameraAssetId
      ? findCameraAsset(project.data.hardwareCatalog, cameraAssetId)
      : findCameraAsset(project.data.hardwareCatalog, {model: cameraModel});
    const payload = compactObj({
      id: cameraAssetId || matched?.id,
      name: cleanStr(camForm.name) || matched?.name || cameraModel,
      vendor: cleanStr(camForm.vendor) || matched?.vendor,
      model: cameraModel,
      defaultLens: lensModel ? {model: lensModel} : undefined,
      workingDistanceMm,
      calibration: umPerPx ? {umPerPx, status: calibrationStatus || 'THEORETICAL'} : undefined,
    });
    project.data.hardwareCatalog = upsertCameraAsset(project.data.hardwareCatalog, payload);
    cameraAssetId = payload.id || findCameraAsset(project.data.hardwareCatalog, {model: cameraModel})?.id;
  }

  const rawLights = Array.isArray(acquisition.lights) ? acquisition.lights : [];
  const formLights = [];
  for (let idx = 0; idx < rawLights.length; idx++) {
    const row = rawLights[idx];
    if (!isPopulatedLightRow(row)) continue;
    let lightAssetId = cleanStr(row.lightAssetId);
    const model = cleanStr(row.model);
    const type = cleanStr(row.type) || 'other';
    const colorOrNm = cleanStr(row.colorOrNm);
    const angleDeg = cleanAngle(row.angleDeg);
    const intensity = cleanNonNegative(row.intensity);
    const controllerChannel = cleanStr(row.controllerChannel);
    const polarizer = row.polarizer === true || (typeof row.polarizer === 'string' && row.polarizer.trim())
      ? (typeof row.polarizer === 'string' ? row.polarizer.trim() : true)
      : undefined;
    const diffuser = row.diffuser === true || (typeof row.diffuser === 'string' && row.diffuser.trim())
      ? (typeof row.diffuser === 'string' ? row.diffuser.trim() : true)
      : undefined;

    if (!draftOnly && model && row.saveToCatalog !== false) {
      const matched = lightAssetId
        ? findLightAsset(project.data.hardwareCatalog, lightAssetId)
        : findLightAsset(project.data.hardwareCatalog, {model, type});
      const lightPayload = compactObj({
        id: lightAssetId || matched?.id,
        name: cleanStr(row.name) || matched?.name || model,
        vendor: cleanStr(row.vendor) || matched?.vendor,
        model,
        type,
        colorOrNm,
        defaultAngleDeg: angleDeg,
        polarizer,
        diffuser,
      });
      project.data.hardwareCatalog = upsertLightAsset(project.data.hardwareCatalog, lightPayload);
      lightAssetId = lightPayload.id || findLightAsset(project.data.hardwareCatalog, {model, type})?.id;
    }

    formLights.push(compactObj({
      lightId: cleanStr(row.lightId) || `light-${formLights.length + 1}`,
      lightAssetId,
      model,
      type,
      colorOrNm,
      angleDeg,
      controllerChannel,
      intensity,
      polarizer,
      diffuser,
    }));
  }

  // 2. L1 Acquisition Profile upsert
  let effectiveProfileId = cleanStr(acquisition.profileId);
  if (!draftOnly && acquisition.saveProfile) {
    const profileId = effectiveProfileId || `profile-${crypto.randomUUID().slice(0, 8)}`;
    const existing = project.data.acquisitionProfiles.find(p => p.id === profileId) || null;
    const existingCam = existing?.cameras?.find(c => c.cameraId === cameraId) || null;
    const camEntry = compactObj({
      ...(existingCam || {}),
      cameraId,
      cameraAssetId: cameraAssetId || existingCam?.cameraAssetId,
      cameraModel: cameraModel || existingCam?.cameraModel,
      lensModel: lensModel || existingCam?.lensModel,
      workingDistanceMm: workingDistanceMm ?? existingCam?.workingDistanceMm,
      umPerPx: umPerPx ?? existingCam?.umPerPx,
      calibrationStatus: calibrationStatus || existingCam?.calibrationStatus,
      defaultExposureUs: exposureUs ?? existingCam?.defaultExposureUs,
      defaultGainDb: gainDb ?? existingCam?.defaultGainDb,
      lights: formLights.length
        ? formLights.map(l => compactObj({
          lightId: l.lightId,
          lightAssetId: l.lightAssetId,
          model: l.model,
          type: l.type,
          colorOrNm: l.colorOrNm,
          angleDeg: l.angleDeg,
          controllerChannel: l.controllerChannel,
          defaultIntensity: l.intensity,
          polarizer: l.polarizer,
          diffuser: l.diffuser,
        }))
        : (existingCam?.lights || []),
    });
    const cameras = existing
      ? [
        ...existing.cameras.filter(c => c.cameraId !== cameraId),
        camEntry,
      ]
      : [camEntry];

    const profile = normalizeAcquisitionProfile(compactObj({
      id: profileId,
      name: cleanStr(acquisition.profileName) || existing?.name || autoProfileName({deliveryForm, location, hostMachine, visionModule, labRig, cameraId}),
      captureMode,
      deliveryForm,
      location,
      machineModel,
      hostMachine,
      visionModule,
      labRig,
      cameras,
      fixtureExtension: acquisition.fixtureExtension || existing?.fixtureExtension,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    }));
    const idx = project.data.acquisitionProfiles.findIndex(p => p.id === profile.id);
    if (idx >= 0) project.data.acquisitionProfiles[idx] = profile;
    else project.data.acquisitionProfiles.push(profile);
    effectiveProfileId = profile.id;
  }

  // 3. L2 Import Batch record
  const batchOverrides = compactObj({
    cameraId,
    cameraAssetId,
    cameraModel,
    lensModel,
    umPerPx,
    exposureUs,
    gainDb,
    activeLights: formLights.length ? formLights : undefined,
  });
  const batch = normalizeImportBatch(compactObj({
    id: `batch-${crypto.randomUUID().slice(0, 8)}`,
    sourceId,
    profileId: effectiveProfileId,
    captureMode,
    deliveryForm,
    experimentId,
    workpiece,
    location,
    machineModel,
    hostMachine,
    visionModule,
    labRig,
    fixtureExtension: acquisition.fixtureExtension,
    capturedAt,
    defaultSplit,
    draftOnly,
    overrides: batchOverrides,
    pathTemplateUsed: parsed?.templateUsed || 'auto',
    createdAt: nowIso,
  }));
  project.data.importBatches.push(batch);

  // 4. L3 per-image acquisition records
  const evidenceDomain = captureModeToEvidenceDomain(captureMode);
  added.forEach((image, i) => {
    const pf = parsed?.files?.[i] || null;
    const imgCameraId = pf?.cameraId && pf.cameraId !== 'cam-1' ? pf.cameraId : (cameraId || pf?.cameraId || 'cam-1');
    const imgExposureUs = pf?.exposureUs ?? exposureUs;
    const imgGainDb = pf?.gainDb ?? gainDb;
    const imgActiveLights = mergePerImageLights(pf?.activeLights, formLights);
    const imgWorkpiece = compactObj({
      ...(workpiece || {}),
      ...(pf?.workpiece || {}),
    });
    const assigned = Boolean(mapping.get(plan.files[i]?.group));
    const labelStatus = assigned ? 'human_confirmed' : (pf?.inferredCategory ? 'draft_inferred' : 'unlabeled');
    const imageHash = image.contentSha256 || image.assetRef?.sha256 || image.sha256;

    const rawL3 = compactObj({
      schemaVersion: 2,
      evidenceDomain,
      batchId: batch.id,
      profileId: effectiveProfileId,
      captureMode,
      deliveryForm,
      cameraId: imgCameraId,
      cameraAssetId,
      workpieceInstanceId: pf?.workpieceInstanceId,
      captureSlot: pf?.captureSlot,
      activeLights: imgActiveLights.length ? imgActiveLights : undefined,
      exposureUs: imgExposureUs,
      gainDb: imgGainDb,
      capturedAt,
      workpiece: imgWorkpiece,
      location,
      machineModel,
      hostMachine,
      visionModule,
      labRig,
      fixtureExtension: acquisition.fixtureExtension,
      labelStatus,
      split: defaultSplit,
      imageId: image.id,
      fileName: image.name,
      ...(imageHash ? {sha256: imageHash} : {}),
    });
    const normalized = normalizeImageAcquisition(rawL3);
    const readiness = validateHoldoutReadiness(project, {...image, acquisition: normalized});
    normalized.metadataComplete = readiness.ready;
    image.acquisition = normalized;
  });

  return {batchId: batch.id, profileId: effectiveProfileId || null, draftOnly};
}

export function sampleCategories(project) {
  const choices = (project.purposeScheme?.classificationSpec?.categories || []).map(c => ({id:c.id, name:c.label || c.title || c.id}));
  for (const c of project.data.sampleCategories || []) {
    if (!choices.some(item => item.id === c.id || norm(item.name) === norm(c.name))) choices.push(c);
  }
  return choices;
}

export function sampleLabel(image, choices = []) {
  if (!image) return '';
  const answer = image.expected;
  if (answer?.datasetLabel) return answer.datasetLabel;
  if (answer?.categoryIds?.length) {
    return answer.categoryIds.map(id => choices.find(c => c.id === id)?.name || id).join('、');
  }
  const fields = image.sourceMeaning?.actor === 'human' ? image.sourceMeaning.fields : null;
  return fields?.category || fields?.defectLabels?.join('、') || answer?.status || fields?.quality || '';
}

export function importPaths(raw) {
  const paths = [];
  let part = '', quote = '', escaped = false;
  for (const c of raw.trim()) {
    if (escaped) { part += c; escaped = false; }
    else if (c === '\\' && quote !== "'") escaped = true;
    else if (quote) { if (c === quote) quote = ''; else part += c; }
    else if (c === '"' || c === "'") quote = c;
    else if (/\s/u.test(c)) { if (part) paths.push(part); part = ''; }
    else part += c;
  }
  if (escaped || quote) throw Error('请补全路径的引号或转义字符');
  if (part) paths.push(part);
  return paths;
}

export function prepareImport(project, scan) {
  const known = new Set(project.data.images.map(i => i.source_path || i.sourcePath).filter(Boolean));
  const files = [], groups = new Map();
  for (const file of scan.files) {
    if (known.has(file.path)) continue;
    known.add(file.path); files.push(file);
    groups.set(file.group, (groups.get(file.group) || 0)+1);
  }
  return {...scan, files, groups, duplicates:scan.files.length-files.length};
}

function assignAnswer(project, image, choice) {
  const defined = project.purposeScheme?.classificationSpec?.categories?.some(c => c.id === choice.id);
  const at = new Date().toISOString();
  image.expected = defined ? buildImageExpectedClassification(project,image.id,{categoryId:choice.id}) :
    {categoryIds:[choice.id], at, source:'human', imageSha256:image.contentSha256 || image.sha256,
      provenance:{type:'human',status:'confirmed',ref:'sample:'+image.id+':'+at}};
  image.expected.datasetLabel = choice.name;
}

function resolveChoice(project, name) {
  const text = norm(name);
  if (!text || text.length > 160) throw Error('类别名称须为 1 至 160 个字符');
  const found = sampleCategories(project).find(c => c.id === text || norm(c.name) === text);
  if (found) return found;
  const choice = {id:'human-'+crypto.randomUUID(), name:text};
  (project.data.sampleCategories ??= []).push(choice);
  return choice;
}

export class DatasetActions {
  constructor(store) {
    this.store = store;
    this.mode = null;
    this.importing = false;
    this.labelUndo = [];
    this.decodeImage = decode;
  }
  async import(raw, droppedFiles) {
    if (this.importing || this.store.busy) throw Error('请等待当前导入或检测完成');
    this.importing = true;
    const project = this.store.project;
    try {
      const folder = raw.trim() === 'folder';
      const paths = folder ? [] : importPaths(raw);
      const scan = droppedFiles ? {files:Array.from(droppedFiles)
        .filter(f=>/\.(png|jpe?g|bmp|webp|tiff?)$/i.test(f.name))
        .map(file=>({file,path:file.path||file.name,relative:file.name,group:''}))} : isTauri() ? await invoke('preview_image_import',{folder,paths}) : await this.pickBrowser?.(folder,paths);
      if (this.store.project !== project) throw Error('项目已切换');
      if (!scan?.files?.length) return {ok:false,text:scan?.directory ? '目录中没有支持的图片' : '未选择图片'};
      const plan = prepareImport(project,scan);
      if (!plan.files.length) return {ok:true,text:'所选图片已在项目中，同路径跳过 '+plan.duplicates+' 张'};
      const previewResult = plan.directory ? await this.preview(plan) : new Map();
      if (!previewResult) return {ok:false,text:'已取消导入'};
      const files = !droppedFiles && isTauri() ? (await invoke('index_selected_images',{paths:plan.files.map(f=>f.path)})).images :
        await Promise.all(plan.files.map(async f=>({name:f.file.name,sourcePath:f.path,dataUrl:await fileData(f.file)})));
      if (this.store.project !== project || this.store.busy) throw Error('项目或运行状态已改变，请重新导入');
      const result = await this.commit(project,plan,files,previewResult);
      return {ok:true,added:result,text:`已导入 ${result} 张，同路径跳过 ${plan.duplicates} 张`};
    } finally { this.importing = false; }
  }
  async commit(project,plan,files,previewResult,explicitAcquisition=null) {
    const isStructured = previewResult && !(previewResult instanceof Map) && typeof previewResult === 'object';
    const mapping = isStructured
      ? (previewResult.mapping instanceof Map ? previewResult.mapping : new Map())
      : (previewResult instanceof Map ? previewResult : new Map());
    const acquisition = isStructured ? (previewResult.acquisition || explicitAcquisition) : explicitAcquisition;

    for (const name of mapping.values()) if (norm(name).length > 160) throw Error('类别名称最多 160 个字符');
    const board = project.ensureProjectCanvas();
    const existing = board.projectSpaces.sources.find(s => plan.directory && project.data.sampleDirectories?.[s.id] === plan.directory);
    const sourceId = existing?.id || crypto.randomUUID();
    const before = project.data.images.length;
    await project.addImages(files.map((f,i)=>({...f,sourceId,sourceRelativePath:plan.files[i].relative})),this.decodeImage);
    if(project!==this.store.project)throw Error('项目已切换，未向新项目导入图像');
    const added = project.data.images.slice(before);
    const ids = added.map(image=>image.id);
    if (existing) project.bindCanvasImages(board.id,sourceId,[...existing.imageIds,...ids]);
    else {
      project.addCanvasSource(board.id,{id:sourceId,title:(basename(plan.directory) || (files.length===1 ? files[0].name : files[0].name+' 等 '+files.length+' 张')).slice(0,220),imageIds:ids});
      if (plan.directory) (project.data.sampleDirectories ??= {})[sourceId]=plan.directory;
    }
    const choices = new Map();
    added.forEach((image,i)=>{
      const name=mapping.get(plan.files[i].group);
      if (!name) return;
      if (!choices.has(name)) choices.set(name,resolveChoice(project,name));
      assignAnswer(project,image,choices.get(name));
    });
    if (acquisition) {
      applyLayeredAcquisitionImport(project, {plan, added, sourceId, mapping, acquisition});
    }
    project.dirty=true;
    if (project === this.store.project) {
      this.close();
      this.store.emitChange('project-loaded',{title:this.store.projectTitle,imageCount:project.data.images.length});
      await this.store.persistDatasetEdits();
    }
    return added.length;
  }
  label(name) {
    if (this.store.busy || this.importing) throw Error('请等待当前检测或导入完成');
    const image=this.store.activeImage();
    if (!image) throw Error('请先导入图片');
    if (name.trim()) {
      this.close();
      this.setAnswer(image,name);
      return {ok:true,text:'已标记 '+image.name+' · '+image.expected.datasetLabel};
    }
    this.store.setProjection('stage');
    const images = this.store.project.data.images;
    const pending = images.filter(item => !sampleLabel(item));
    const review = pending.length === 0;
    const remaining = new Set((review ? images : pending).map(item => item.id));
    remaining.add(image.id);
    this.mode = {review, remaining};
    this.store.emitChange('dataset-label-mode');
    return {ok:true,text:review ? '图集已有分类，从当前图开始逐张复核 · Esc 结束' : '连续分类 · Esc 结束'};
  }
  setAnswer(image,name) {
    if (this.store.busy) throw Error('检测中不能更改人工答案');
    const project=this.store.project;
    const choice=resolveChoice(project,name);
    const previous=structuredClone(image.expected);
    assignAnswer(project,image,choice);
    this.labelUndo.push({id:image.id,previous,ref:image.expected.provenance.ref});
    this.changed();
    if (this.mode) this.advance();
  }
  changed() {
    this.store.project.dirty=true;
    this.store.emitChange('dataset-label-changed');
    this.store.persistDatasetEdits().catch(error=>this.store.emitChange('toast',{level:'error',text:'分类保存失败：'+(error.message||error)}));
  }
  advance() {
    if (!this.mode) return;
    const {remaining, review} = this.mode;
    const images = this.store.project.data.images;
    const current = this.store.activeImage();
    remaining.delete(current.id);
    if (remaining.size) {
      const index = images.indexOf(current);
      for (let offset = 1; offset < images.length; offset++) {
        const next = images[(index + offset) % images.length];
        if (remaining.has(next.id)) {
          this.store.selectImage(next.id);
          return;
        }
      }
    }
    this.close();
    this.store.emitChange('toast',{level:'info',text:review ? '本轮复核已结束' : '本轮分类已结束'});
  }
  undo() {
    const edit=this.labelUndo.pop();
    const image=edit && this.store.findImage(edit.id);
    if (!image || image.expected?.provenance?.ref!==edit.ref) return;
    image.expected=edit.previous;
    this.mode?.remaining.add(image.id);
    this.store.selectImage(image.id);
    this.changed();
  }
  close() {
    if (!this.mode) return;
    this.mode=null;
    this.store.emitChange('dataset-label-mode');
  }
}

function fileData(file) {
  return new Promise((resolve,reject)=>{
    const r=new FileReader();
    r.onload=()=>resolve(r.result); r.onerror=()=>reject(r.error); r.readAsDataURL(file);
  });
}
