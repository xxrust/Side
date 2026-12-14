import {copy, object, text, boundedJson} from './understanding-utils.js';

export const HARDWARE_CATALOG_SCHEMA = 'agentcv-hardware-catalog-1';

export const LIGHT_TYPES = Object.freeze([
  'ring',
  'coaxial',
  'bar',
  'dome',
  'backlight',
  'line',
  'spot',
  'other',
]);

export const DELIVERY_FORMS = Object.freeze([
  'standalone_machine',
  'embedded_module',
  'lab_bench',
]);

export const CAPTURE_MODES = Object.freeze([
  'factory_prod',
  'factory_pilot',
  'lab_bench',
  'sim',
]);

export const LABEL_STATUSES = Object.freeze([
  'unlabeled',
  'draft_inferred',
  'human_confirmed',
  'needs_review',
]);

export const DATASET_SPLITS = Object.freeze([
  'dev',
  'holdout_acceptance',
  'field_feedback',
]);

export const COLOR_MODES = Object.freeze(['mono', 'color']);
export const CALIBRATION_STATUSES = Object.freeze(['VALID', 'THEORETICAL', 'UNKNOWN']);
export const MOTION_MODES = Object.freeze(['static', 'flying_trigger']);

function optionalText(value, label, max = 2000) {
  if (value === undefined || value === null || value === '') return undefined;
  return text(value, label, max);
}

function optionalPositiveNumber(value, label) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw Error(`${label} 必须是正数`);
  }
  return value;
}

function optionalAngle(value, label) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 180) {
    throw Error(`${label} 必须在 0 到 180 度之间`);
  }
  return value;
}

function optionalFlagOrText(value, label) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return text(value, label, 100);
  throw Error(`${label} 必须是布尔值或简短文字`);
}

function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function uniqueId(prefix, hint, existingIds) {
  const base = slugify(hint);
  const candidate = base ? `${prefix}-${base}` : `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  if (!existingIds.has(candidate)) return candidate;
  for (let i = 2; i < 1000; i++) {
    const next = `${candidate}-${i}`;
    if (!existingIds.has(next)) return next;
  }
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function mergeOptionalObject(prev, patch) {
  if (patch === undefined) return prev ? copy(prev) : undefined;
  if (patch === null) return undefined;
  if (!object(patch)) return patch;
  return {...(object(prev) ? copy(prev) : {}), ...copy(patch)};
}

export function createEmptyHardwareCatalog() {
  return {
    schema: HARDWARE_CATALOG_SCHEMA,
    cameras: [],
    lights: [],
  };
}

export function normalizeCameraAsset(raw) {
  if (!object(raw)) throw Error('相机资产条目必须是对象');
  const id = text(raw.id, '相机资产 id', 200);
  const model = text(raw.model, '相机型号', 200);
  const name = optionalText(raw.name, '相机名称', 200) || model;
  const vendor = optionalText(raw.vendor, '相机厂商', 200);
  const workingDistanceMm = optionalPositiveNumber(raw.workingDistanceMm, '工作距离 workingDistanceMm');
  const notes = optionalText(raw.notes, '相机备注', 4000);

  let sensor;
  if (raw.sensor !== undefined && raw.sensor !== null) {
    if (!object(raw.sensor)) throw Error('相机 sensor 必须是对象');
    const out = {};
    const resolution = optionalText(raw.sensor.resolution, '分辨率 resolution', 100);
    if (resolution !== undefined) out.resolution = resolution;
    const pixelPitchUm = optionalPositiveNumber(raw.sensor.pixelPitchUm, '像元尺寸 pixelPitchUm');
    if (pixelPitchUm !== undefined) out.pixelPitchUm = pixelPitchUm;
    if (raw.sensor.colorMode !== undefined && raw.sensor.colorMode !== null && raw.sensor.colorMode !== '') {
      if (!COLOR_MODES.includes(raw.sensor.colorMode)) {
        throw Error('相机色彩模式 colorMode 必须是 mono 或 color');
      }
      out.colorMode = raw.sensor.colorMode;
    }
    if (Object.keys(out).length) sensor = out;
  }

  let defaultLens;
  if (raw.defaultLens !== undefined && raw.defaultLens !== null) {
    if (!object(raw.defaultLens)) throw Error('默认镜头 defaultLens 必须是对象');
    const out = {};
    const lensModel = optionalText(raw.defaultLens.model, '镜头型号', 200);
    if (lensModel !== undefined) out.model = lensModel;
    const focalLengthMm = optionalPositiveNumber(raw.defaultLens.focalLengthMm, '焦距 focalLengthMm');
    if (focalLengthMm !== undefined) out.focalLengthMm = focalLengthMm;
    const magnification = optionalPositiveNumber(raw.defaultLens.magnification, '倍率 magnification');
    if (magnification !== undefined) out.magnification = magnification;
    if (Object.keys(out).length) defaultLens = out;
  }

  let calibration;
  if (raw.calibration !== undefined && raw.calibration !== null) {
    if (!object(raw.calibration)) throw Error('相机标定 calibration 必须是对象');
    const out = {};
    const umPerPx = optionalPositiveNumber(raw.calibration.umPerPx, '像素当量 umPerPx');
    if (umPerPx !== undefined) out.umPerPx = umPerPx;
    if (raw.calibration.status !== undefined && raw.calibration.status !== null && raw.calibration.status !== '') {
      if (!CALIBRATION_STATUSES.includes(raw.calibration.status)) {
        throw Error('标定状态 status 必须是 VALID、THEORETICAL 或 UNKNOWN');
      }
      out.status = raw.calibration.status;
    }
    if (Object.keys(out).length) calibration = out;
  }

  return {
    id,
    name,
    ...(vendor !== undefined ? {vendor} : {}),
    model,
    ...(sensor ? {sensor} : {}),
    ...(defaultLens ? {defaultLens} : {}),
    ...(workingDistanceMm !== undefined ? {workingDistanceMm} : {}),
    ...(calibration ? {calibration} : {}),
    ...(notes !== undefined ? {notes} : {}),
  };
}

export function normalizeLightAsset(raw) {
  if (!object(raw)) throw Error('光源资产条目必须是对象');
  const id = text(raw.id, '光源资产 id', 200);
  const model = text(raw.model, '光源型号', 200);
  const name = optionalText(raw.name, '光源名称', 200) || model;
  const vendor = optionalText(raw.vendor, '光源厂商', 200);
  const type = raw.type;
  if (!LIGHT_TYPES.includes(type)) {
    throw Error(`光源类型 type 必须是 ${LIGHT_TYPES.join(' / ')} 之一`);
  }
  const colorOrNm = optionalText(raw.colorOrNm, '光源颜色或波长', 120);
  const defaultAngleDeg = optionalAngle(raw.defaultAngleDeg, '默认照射角度 defaultAngleDeg');
  const polarizer = optionalFlagOrText(raw.polarizer, '偏振片 polarizer');
  const diffuser = optionalFlagOrText(raw.diffuser, '漫射板 diffuser');
  const controllerType = optionalText(raw.controllerType, '控制器型号 controllerType', 200);
  const notes = optionalText(raw.notes, '光源备注', 4000);

  return {
    id,
    name,
    ...(vendor !== undefined ? {vendor} : {}),
    model,
    type,
    ...(colorOrNm !== undefined ? {colorOrNm} : {}),
    ...(defaultAngleDeg !== undefined ? {defaultAngleDeg} : {}),
    ...(polarizer !== undefined ? {polarizer} : {}),
    ...(diffuser !== undefined ? {diffuser} : {}),
    ...(controllerType !== undefined ? {controllerType} : {}),
    ...(notes !== undefined ? {notes} : {}),
  };
}

export function normalizeHardwareCatalog(raw) {
  if (raw === undefined || raw === null) return createEmptyHardwareCatalog();
  boundedJson(raw, '硬件资源库', 2 * 1024 * 1024);
  if (!object(raw)) throw Error('硬件资源库（hardwareCatalog）必须是对象');
  if (raw.schema !== undefined && raw.schema !== HARDWARE_CATALOG_SCHEMA) {
    throw Error(`硬件资源库 schema 必须是 ${HARDWARE_CATALOG_SCHEMA}`);
  }
  if (raw.cameras !== undefined && (!Array.isArray(raw.cameras) || raw.cameras.length > 512)) {
    throw Error('硬件资源库 cameras 必须是不超过 512 项的数组');
  }
  if (raw.lights !== undefined && (!Array.isArray(raw.lights) || raw.lights.length > 512)) {
    throw Error('硬件资源库 lights 必须是不超过 512 项的数组');
  }

  const cameraIds = new Set();
  const cameras = (raw.cameras || []).map(entry => {
    const normalized = normalizeCameraAsset(entry);
    if (cameraIds.has(normalized.id)) throw Error(`相机资产 id 重复：${normalized.id}`);
    cameraIds.add(normalized.id);
    return normalized;
  });

  const lightIds = new Set();
  const lights = (raw.lights || []).map(entry => {
    const normalized = normalizeLightAsset(entry);
    if (lightIds.has(normalized.id)) throw Error(`光源资产 id 重复：${normalized.id}`);
    lightIds.add(normalized.id);
    return normalized;
  });

  return {
    schema: HARDWARE_CATALOG_SCHEMA,
    cameras,
    lights,
  };
}

export function upsertCameraAsset(catalog, input) {
  if (!object(input)) throw Error('相机资产条目必须是对象');
  const base = normalizeHardwareCatalog(catalog);
  const existingIds = new Set(base.cameras.map(c => c.id));
  const id = optionalText(input.id, '相机资产 id', 200) || uniqueId('cam', input.model || input.name, existingIds);
  const index = base.cameras.findIndex(c => c.id === id);
  const existing = index >= 0 ? base.cameras[index] : null;
  const merged = existing
    ? {
      ...copy(existing),
      ...copy(input),
      id,
      sensor: mergeOptionalObject(existing.sensor, input.sensor),
      defaultLens: mergeOptionalObject(existing.defaultLens, input.defaultLens),
      calibration: mergeOptionalObject(existing.calibration, input.calibration),
    }
    : {
      ...copy(input),
      id,
      name: optionalText(input.name, '相机名称', 200) || optionalText(input.model, '相机型号', 200),
    };
  const normalized = normalizeCameraAsset(merged);
  const cameras = base.cameras.map(copy);
  if (index >= 0) cameras[index] = normalized;
  else cameras.push(normalized);
  return {
    schema: HARDWARE_CATALOG_SCHEMA,
    cameras,
    lights: base.lights.map(copy),
  };
}

export function upsertLightAsset(catalog, input) {
  if (!object(input)) throw Error('光源资产条目必须是对象');
  const base = normalizeHardwareCatalog(catalog);
  const existingIds = new Set(base.lights.map(l => l.id));
  const id = optionalText(input.id, '光源资产 id', 200) || uniqueId('light', input.model || input.name || input.type, existingIds);
  const index = base.lights.findIndex(l => l.id === id);
  const existing = index >= 0 ? base.lights[index] : null;
  const merged = existing
    ? {
      ...copy(existing),
      ...copy(input),
      id,
    }
    : {
      ...copy(input),
      id,
      type: input.type ?? 'other',
      name: optionalText(input.name, '光源名称', 200) || optionalText(input.model, '光源型号', 200),
    };
  const normalized = normalizeLightAsset(merged);
  const lights = base.lights.map(copy);
  if (index >= 0) lights[index] = normalized;
  else lights.push(normalized);
  return {
    schema: HARDWARE_CATALOG_SCHEMA,
    cameras: base.cameras.map(copy),
    lights,
  };
}

export function findCameraAsset(catalog, query) {
  const list = Array.isArray(catalog?.cameras) ? catalog.cameras : [];
  if (!list.length || query === undefined || query === null) return null;
  if (typeof query === 'string') {
    const q = query.trim();
    if (!q) return null;
    const lower = q.toLowerCase();
    const exact = list.find(c => c?.id === q)
      || list.find(c => String(c?.model || '').toLowerCase() === lower)
      || list.find(c => String(c?.name || '').toLowerCase() === lower);
    return exact ? copy(exact) : null;
  }
  if (!object(query)) return null;
  const found = list.find(c => {
    if (!c) return false;
    if (query.id && c.id !== query.id) return false;
    if (query.model && String(c.model || '').toLowerCase() !== String(query.model).trim().toLowerCase()) return false;
    if (query.name && String(c.name || '').toLowerCase() !== String(query.name).trim().toLowerCase()) return false;
    if (query.vendor && String(c.vendor || '').toLowerCase() !== String(query.vendor).trim().toLowerCase()) return false;
    return true;
  });
  return found ? copy(found) : null;
}

export function findLightAsset(catalog, query) {
  const list = Array.isArray(catalog?.lights) ? catalog.lights : [];
  if (!list.length || query === undefined || query === null) return null;
  if (typeof query === 'string') {
    const q = query.trim();
    if (!q) return null;
    const lower = q.toLowerCase();
    const exact = list.find(l => l?.id === q)
      || list.find(l => String(l?.model || '').toLowerCase() === lower)
      || list.find(l => String(l?.name || '').toLowerCase() === lower);
    return exact ? copy(exact) : null;
  }
  if (!object(query)) return null;
  const found = list.find(l => {
    if (!l) return false;
    if (query.id && l.id !== query.id) return false;
    if (query.model && String(l.model || '').toLowerCase() !== String(query.model).trim().toLowerCase()) return false;
    if (query.name && String(l.name || '').toLowerCase() !== String(query.name).trim().toLowerCase()) return false;
    if (query.vendor && String(l.vendor || '').toLowerCase() !== String(query.vendor).trim().toLowerCase()) return false;
    if (query.type && l.type !== query.type) return false;
    if (query.colorOrNm && String(l.colorOrNm || '').toLowerCase() !== String(query.colorOrNm).trim().toLowerCase()) return false;
    return true;
  });
  return found ? copy(found) : null;
}
