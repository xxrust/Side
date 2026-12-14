import {normalizeHardwareCatalog, findCameraAsset, findLightAsset} from './hardware-catalog.js';

const CATEGORY_EXACT_RE = /^(?:ok|ng|pass|fail|good|bad|良品|不良|不良品|正常|异常|合格|不合格|缺陷|歪斜|划伤|未焊|缺胶|污渍|破损|异物|漏焊|偏移|过焊|虚焊|少件|多件)$/i;
const CAMERA_SEG_RE = /^(?:cam(?:era)?[-_]?(?:top|side|bottom|front|back|left|right|main|[a-z0-9]+)|(?:顶视|侧视|底视|前视|后视)?相机[-_]?[0-9a-z]*)$/i;
const CAMERA_TOKEN_RE = /(?:^|[^a-z0-9])(cam(?:era)?[-_](?:top|side|bottom|front|back|left|right|main|[a-z0-9]+)|cam\d+)(?=$|[^a-z0-9])/gi;
const EXP_ID_SEG_RE = /^exp-[a-z0-9][a-z0-9_-]*$/i;
const LAB_ROOT_RE = /(?:^|[^a-z0-9])(?:lab|lab[-_]?\d+|lab[-_]?bench|optical[-_]?bench)(?=$|[^a-z0-9])|实验室/i;
const BENCH_SEG_RE = /(?:^|[^a-z0-9])(?:bench|rig)[-_]?[a-z0-9]*(?=$|[^a-z0-9])|光学台|实验台|台架/i;
const FIXTURE_SEG_RE = /(?:^|[^a-z0-9])(?:fixture|jig)[-_]?[a-z0-9]*(?=$|[^a-z0-9])|夹具|治具/i;
const PILOT_RE = /(?:^|[^a-z0-9])pilot(?=$|[^a-z0-9])|试产|中试|小批/i;
const SIM_RE = /(?:^|[^a-z0-9])(?:sim|blender|synthetic)(?=$|[^a-z0-9])|仿真/i;
const FACTORY_KEYWORD_RE = /厂|客户|车间|产线|线体|机台|设备|整机|工位|station|workshop|factory|plant|line[-_]?\d+|aoi/i;
const LINE_SEG_RE = /^(?:line[-_]?[a-z0-9]+|[a-z0-9]+线|产线[-_]?[a-z0-9]+|线体[-_]?[a-z0-9]+)$/i;
const MODULE_HINT_RE = /(?:模组|模块|视觉|检测头|mod|module|vm\d*|vis|vision|head|unit)/i;

const LIGHT_ASCII_MAP = Object.freeze({
  coax: 'coaxial',
  coaxial: 'coaxial',
  ring: 'ring',
  bar: 'bar',
  dome: 'dome',
  back: 'backlight',
  backlight: 'backlight',
  linelight: 'line',
  spot: 'spot',
});

const LIGHT_CJK_MAP = Object.freeze({
  同轴光: 'coaxial',
  同轴: 'coaxial',
  环形光: 'ring',
  环形: 'ring',
  环光: 'ring',
  条形光: 'bar',
  条形: 'bar',
  条光: 'bar',
  穹顶光: 'dome',
  穹顶: 'dome',
  碗光: 'dome',
  背光: 'backlight',
  线性光: 'line',
  线光: 'line',
  点光: 'spot',
});

function normSlashes(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+|\/+$/g, '');
}

function splitPathParts(p) {
  const cleaned = normSlashes(p);
  return cleaned ? cleaned.split('/').filter(Boolean) : [];
}

function stemOf(filename) {
  const base = String(filename || '').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

function pickDefined(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  }
  return out;
}

function normalizeCameraId(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^顶视相机/i.test(s)) return 'cam-top';
  if (/^侧视相机/i.test(s)) return 'cam-side';
  if (/^底视相机/i.test(s)) return 'cam-bottom';
  const mZh = s.match(/^相机[-_]?([0-9a-z]+)$/i);
  if (mZh) return `cam-${mZh[1].toLowerCase()}`;
  return s.toLowerCase();
}

function extractCameraTokens(segment) {
  const s = String(segment || '').trim();
  if (!s) return [];
  if (CAMERA_SEG_RE.test(s)) return [normalizeCameraId(s)];
  const out = [];
  let m;
  CAMERA_TOKEN_RE.lastIndex = 0;
  while ((m = CAMERA_TOKEN_RE.exec(s)) !== null) {
    const id = normalizeCameraId(m[1]);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

function stripCameraTokens(segment) {
  let text = String(segment || '');
  if (CAMERA_SEG_RE.test(text.trim())) return '';
  text = text.replace(CAMERA_TOKEN_RE, ' ');
  return text;
}

/**
 * Extract order-independent optical/physical tokens from a path segment or filename suffix.
 */
export function parsePhysicalTokens(rawText) {
  const source = String(rawText || '').trim();
  const cameras = extractCameraTokens(source);
  const text = stripCameraTokens(source);

  let exposureUs = null;
  let gainDb = null;
  let angleDeg = null;
  let polarizer = false;
  let diffuser = false;
  let colorOrNm = null;
  const lights = [];
  const rawTokens = [];

  // 1. Exposure
  const expUnitRe = /(?:^|[^a-z0-9])(?:exp[-_]?)?(\d+(?:\.\d+)?)\s*(us|μs|ms)(?=$|[^a-z0-9])/gi;
  let m;
  while ((m = expUnitRe.exec(text)) !== null) {
    const val = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (Number.isFinite(val) && val > 0) {
      exposureUs = unit === 'ms' ? Math.round(val * 1000 * 1000) / 1000 : val;
      rawTokens.push(`${exposureUs}us`);
      break;
    }
  }
  if (exposureUs === null) {
    // exp2500, exp_1500 (excludes hyphenated exp-01 experiment IDs and 8-digit dates)
    const expBareRe = /(?:^|[^a-z0-9])exp_?(\d{2,7})(?=$|[^a-z0-9])/gi;
    while ((m = expBareRe.exec(text)) !== null) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 0 && !(m[1].length === 8 && /^20\d{6}$/.test(m[1]))) {
        exposureUs = val;
        rawTokens.push(`${exposureUs}us`);
        break;
      }
    }
  }

  // 2. Gain
  for (const re of [
    /(?:^|[^a-z0-9])gain[-_]?(\d+(?:\.\d+)?)(?:db)?(?=$|[^a-z0-9])/gi,
    /(?:^|[^a-z0-9])g(\d+(?:\.\d+)?)(?:db)?(?=$|[^a-z0-9])/gi,
    /(?:^|[^a-z0-9])(\d+(?:\.\d+)?)db(?=$|[^a-z0-9])/gi,
  ]) {
    re.lastIndex = 0;
    const gm = re.exec(text);
    if (gm) {
      const val = Number(gm[1]);
      if (Number.isFinite(val) && val >= 0) {
        gainDb = val;
        rawTokens.push(`${gainDb}dB`);
        break;
      }
    }
  }

  // 3. Polarizer / Diffuser / Color/Wavelength
  if (/(?:^|[^a-z0-9])(?:pol|polar|polarized)(?=$|[^a-z0-9])/i.test(text) || /偏振/.test(text)) {
    polarizer = true;
    rawTokens.push('偏振');
  }
  if (/(?:^|[^a-z0-9])(?:diff|diffuser)(?=$|[^a-z0-9])/i.test(text) || /漫射|柔光/.test(text)) {
    diffuser = true;
    rawTokens.push('漫射');
  }
  const nmMatch = text.match(/(?:^|[^a-z0-9])(\d{3,4}nm)(?=$|[^a-z0-9])/i);
  if (nmMatch) {
    colorOrNm = nmMatch[1].toLowerCase();
    rawTokens.push(colorOrNm);
  } else if (/白光|(?:^|[^a-z0-9])white(?=$|[^a-z0-9])/i.test(text)) {
    colorOrNm = 'white';
  } else if (/红光|(?:^|[^a-z0-9])red(?=$|[^a-z0-9])/i.test(text)) {
    colorOrNm = 'red';
  } else if (/蓝光|(?:^|[^a-z0-9])blue(?=$|[^a-z0-9])/i.test(text)) {
    colorOrNm = 'blue';
  } else if (/红外|(?:^|[^a-z0-9])ir(?=$|[^a-z0-9])/i.test(text)) {
    colorOrNm = 'IR';
  }

  // 4. Standalone angle tokens (30deg, 30度, 30°)
  const angleAsciiRe = /(?:^|[^a-z0-9])(\d+(?:\.\d+)?)\s*(?:deg|°)(?=$|[^a-z0-9])/gi;
  const angleZhRe = /(\d+(?:\.\d+)?)\s*度/g;
  const am1 = angleAsciiRe.exec(text);
  const am2 = !am1 ? angleZhRe.exec(text) : null;
  if (am1 || am2) {
    const val = Number((am1 || am2)[1]);
    if (Number.isFinite(val) && val >= 0 && val <= 180) {
      angleDeg = val;
      rawTokens.push(`${angleDeg}°`);
    }
  }

  // 5. Lights (both single tokens and '+' multi-light combinations like coax180+ring60)
  const addLight = entry => {
    const existing = lights.find(l => l.type === entry.type && l.intensity === undefined && entry.intensity === undefined);
    if (existing) {
      Object.assign(existing, pickDefined(entry));
      return;
    }
    lights.push(pickDefined(entry));
  };

  // Parse ASCII light tokens (supports coax180+ring60, ring30deg, bar_120, back, dome)
  const lightAsciiRe = /(?:^|[^a-z0-9])(coaxial|coax|ring|bar|dome|backlight|back|linelight|spot)(?:[-_]?(\d+(?:\.\d+)?)(deg|°)?(?!(?:us|μs|ms|db|nm)\b))?(?=$|[^a-z0-9])/gi;
  while ((m = lightAsciiRe.exec(text)) !== null) {
    const kw = m[1].toLowerCase();
    const type = LIGHT_ASCII_MAP[kw];
    if (!type) continue;
    const numStr = m[2];
    const isDeg = Boolean(m[3]);
    const entry = {type};
    if (numStr !== undefined) {
      const val = Number(numStr);
      if (Number.isFinite(val)) {
        if (isDeg && val >= 0 && val <= 180) {
          entry.angleDeg = val;
          if (angleDeg === null) {
            angleDeg = val;
            rawTokens.push(`${val}°`);
          }
        } else if (!isDeg && val >= 0) {
          entry.intensity = val;
        }
      }
    }
    addLight(entry);
  }

  // Parse CJK light tokens (同轴180+环形60, 背光, 条形30度, 穹顶, 点光)
  const lightCjkRe = /(同轴光?|环形光?|环光|条形光?|条光|穹顶光?|碗光|背光|线性光|线光|点光)(?:[-_]?(\d+(?:\.\d+)?)(deg|°|度)?)?/g;
  while ((m = lightCjkRe.exec(text)) !== null) {
    const type = LIGHT_CJK_MAP[m[1]];
    if (!type) continue;
    const numStr = m[2];
    const isDeg = Boolean(m[3]);
    const entry = {type};
    if (numStr !== undefined) {
      const val = Number(numStr);
      if (Number.isFinite(val)) {
        if (isDeg && val >= 0 && val <= 180) {
          entry.angleDeg = val;
          if (angleDeg === null) {
            angleDeg = val;
            rawTokens.push(`${val}°`);
          }
        } else if (!isDeg && val >= 0) {
          entry.intensity = val;
        }
      }
    }
    addLight(entry);
  }

  // Attach global angle / polarizer / diffuser / colorOrNm onto parsed lights
  for (const light of lights) {
    if (angleDeg !== null && light.angleDeg === undefined && lights.length === 1) light.angleDeg = angleDeg;
    if (polarizer && light.polarizer === undefined) light.polarizer = true;
    if (diffuser && light.diffuser === undefined) light.diffuser = true;
    if (colorOrNm && light.colorOrNm === undefined) light.colorOrNm = colorOrNm;
    rawTokens.push(
      light.intensity !== undefined
        ? `${light.type}(${light.intensity})`
        : light.angleDeg !== undefined
          ? `${light.type}(${light.angleDeg}°)`
          : light.type,
    );
  }

  const hasOpticalTokens = Boolean(
    exposureUs !== null || gainDb !== null || angleDeg !== null || polarizer || diffuser || lights.length > 0,
  );
  return {
    cameras,
    exposureUs,
    gainDb,
    angleDeg,
    polarizer,
    diffuser,
    colorOrNm,
    activeLights: lights,
    hasOpticalTokens,
    hasAnyToken: hasOpticalTokens || cameras.length > 0,
    tokens: [...new Set(rawTokens)],
  };
}

function parseSkuLotSegment(segment) {
  const s = String(segment || '').trim();
  if (!s || !s.includes('_')) return null;
  // Do not confuse optical/camera segments, lab segments, or factory machine IDs (e.g. AOI_03) as SKU_LOT
  if (parsePhysicalTokens(s).hasAnyToken) return null;
  if (EXP_ID_SEG_RE.test(s) || LAB_ROOT_RE.test(s) || BENCH_SEG_RE.test(s) || FIXTURE_SEG_RE.test(s)) return null;
  if (MODULE_HINT_RE.test(s) || FACTORY_KEYWORD_RE.test(s)) return null;

  const parts = s.split('_').filter(Boolean);
  if (parts.length < 2) return null;
  const left = parts[0];
  const right = parts.slice(1).join('_');
  const explicit = /(?:sku|pn|part|料号)/i.test(left) || /(?:lot|batch|批|b\d{2,}|20\d{4,})/i.test(right);
  const looksStructured = /^[a-z0-9][a-z0-9-]{1,32}$/i.test(left)
    && /^[a-z0-9][a-z0-9-]{2,32}$/i.test(right)
    && /\d/.test(right)
    && (right.length >= 4 || /[a-z]/i.test(right));
  if (!explicit && !looksStructured) return null;
  return {
    productSku: left.replace(/^(?:sku|料号)[-_:]?/i, '') || left,
    lotId: right.replace(/^(?:lot|batch|批次?)[-_:]?/i, '') || right,
    rawProductSku: left,
    rawLotId: right,
  };
}

function parseEquipmentSegment(segment) {
  const s = String(segment || '').trim();
  if (!s) return null;
  // Embedded module pattern: <HostMachine>_<VisionModule> or <HostMachine>__<VisionModule>
  const doubleMatch = s.match(/^(.+?)__(.+)$/);
  if (doubleMatch && !/^\d+$/.test(doubleMatch[2].trim())) {
    const host = doubleMatch[1].trim();
    const mod = doubleMatch[2].trim();
    return {
      deliveryForm: 'embedded_module',
      locationMachineId: host,
      hostMachine: {name: host, machineId: host},
      visionModule: {moduleModel: mod},
    };
  }
  const singleMatch = s.match(/^(.+?)_([^_]+)$/);
  if (singleMatch && MODULE_HINT_RE.test(singleMatch[2].trim())) {
    const host = singleMatch[1].trim();
    const mod = singleMatch[2].trim();
    return {
      deliveryForm: 'embedded_module',
      locationMachineId: host,
      hostMachine: {name: host, machineId: host},
      visionModule: {moduleModel: mod},
    };
  }
  return {
    deliveryForm: 'standalone_machine',
    locationMachineId: s,
    machineModel: undefined,
  };
}

function isConditionDirSegment(seg) {
  const s = String(seg || '').trim();
  if (!s) return false;
  if (CAMERA_SEG_RE.test(s)) return true;
  const parsed = parsePhysicalTokens(s);
  return parsed.hasOpticalTokens;
}

function extractHabitA(stem) {
  // Rule A1: explicit '__' delimiter: WP07__coax_exp1500
  const dbl = stem.indexOf('__');
  if (dbl > 0 && dbl < stem.length - 2) {
    const base = stem.slice(0, dbl).trim();
    const suffix = stem.slice(dbl + 2).trim();
    if (base && suffix) {
      const parsed = parsePhysicalTokens(suffix);
      return {base, suffix, explicitDouble: true, parsed};
    }
  }
  // Rule A2: single '_' trailing optical/camera tokens: WP07_coax_exp1500 or WP07_exp_2500us
  const parts = stem.split('_').filter(Boolean);
  if (parts.length >= 2) {
    let splitAt = parts.length;
    for (let i = parts.length - 1; i >= 1; i--) {
      const partParsed = parsePhysicalTokens(parts[i]);
      if (partParsed.hasAnyToken) {
        splitAt = i;
      } else if (splitAt === i + 1 && /^(?:exp|gain)$/i.test(parts[i])) {
        splitAt = i;
      } else {
        break;
      }
    }
    if (splitAt < parts.length) {
      const base = parts.slice(0, splitAt).join('_');
      const suffix = parts.slice(splitAt).join('_');
      if (base && suffix) {
        return {base, suffix, explicitDouble: false, parsed: parsePhysicalTokens(suffix)};
      }
    }
  }
  return null;
}

function mergeLightLists(baseLights, overrideLights) {
  if (!overrideLights?.length) return baseLights ? baseLights.map(l => ({...l})) : [];
  if (!baseLights?.length) return overrideLights.map(l => ({...l}));
  const out = baseLights.map(l => ({...l}));
  for (const incoming of overrideLights) {
    const existing = out.find(l => l.type === incoming.type);
    if (existing) Object.assign(existing, pickDefined(incoming));
    else out.push({...incoming});
  }
  return out;
}

function mostFrequent(values) {
  const counts = new Map();
  for (const v of values) {
    if (v === undefined || v === null || v === '') continue;
    counts.set(v, (counts.get(v) || 0) + 1);
  }
  let best = null;
  let bestCount = 0;
  for (const [k, c] of counts) {
    if (c > bestCount) {
      best = k;
      bestCount = c;
    }
  }
  return best;
}

function scoreProfileMatch(profile, defaults, cameraIds) {
  if (!profile || typeof profile !== 'object') return {score: -1, reasons: [], concreteMatches: 0};
  let score = 0;
  let concreteMatches = 0;
  const reasons = [];
  const eq = (a, b) => a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

  if (defaults.captureMode && profile.captureMode) {
    if (defaults.captureMode === profile.captureMode) {
      score += 2;
      reasons.push(`captureMode=${profile.captureMode}`);
    } else if (defaults.captureMode === 'lab_bench' || profile.captureMode === 'lab_bench' || defaults.captureMode === 'sim' || profile.captureMode === 'sim') {
      score -= 6;
    }
  }
  if (defaults.deliveryForm && profile.deliveryForm) {
    if (defaults.deliveryForm === profile.deliveryForm) {
      score += 2;
      reasons.push(`deliveryForm=${profile.deliveryForm}`);
    } else {
      score -= 4;
    }
  }

  // Factory location matching
  if (defaults.location && profile.location) {
    for (const [field, weight] of [['customer', 3], ['workshop', 3], ['line', 3], ['machineId', 5]]) {
      if (defaults.location[field] && profile.location[field]) {
        if (eq(defaults.location[field], profile.location[field])) {
          score += weight;
          concreteMatches++;
          reasons.push(`location.${field}=${profile.location[field]}`);
        } else if (field === 'machineId') {
          score -= 6;
        }
      }
    }
  }

  // Standalone machine model
  if (defaults.machineModel && profile.machineModel && eq(defaults.machineModel, profile.machineModel)) {
    score += 4;
    concreteMatches++;
    reasons.push(`machineModel=${profile.machineModel}`);
  }

  // Embedded module matching
  if (defaults.hostMachine && profile.hostMachine) {
    for (const field of ['machineId', 'name', 'model']) {
      if (defaults.hostMachine[field] && profile.hostMachine[field]) {
        if (eq(defaults.hostMachine[field], profile.hostMachine[field])) {
          score += 4;
          concreteMatches++;
          reasons.push(`hostMachine.${field}=${profile.hostMachine[field]}`);
          break;
        }
      }
    }
  }
  if (defaults.visionModule && profile.visionModule) {
    for (const field of ['moduleModel', 'moduleSn']) {
      if (defaults.visionModule[field] && profile.visionModule[field]) {
        if (eq(defaults.visionModule[field], profile.visionModule[field])) {
          score += 5;
          concreteMatches++;
          reasons.push(`visionModule.${field}=${profile.visionModule[field]}`);
        } else {
          score -= 5;
        }
      }
    }
  }

  // Lab rig matching
  if (defaults.labRig && profile.labRig) {
    for (const [field, weight] of [['labId', 3], ['benchId', 4], ['fixtureId', 4], ['moduleModel', 3]]) {
      if (defaults.labRig[field] && profile.labRig[field]) {
        if (eq(defaults.labRig[field], profile.labRig[field])) {
          score += weight;
          concreteMatches++;
          reasons.push(`labRig.${field}=${profile.labRig[field]}`);
        } else if (field === 'benchId' || field === 'fixtureId') {
          score -= 5;
        }
      }
    }
  }

  // Camera slots overlap
  const profileCams = new Set((profile.cameras || []).map(c => String(c.cameraId || '').toLowerCase()));
  for (const cid of cameraIds) {
    if (cid && profileCams.has(String(cid).toLowerCase())) {
      score += 2;
      reasons.push(`cameraId=${cid}`);
    }
  }

  return {score, reasons, concreteMatches};
}

/**
 * Parse a directory import preview (`files`, `rootDirectory`) into layered acquisition
 * metadata, order-independent optical tokens, same-workpiece groups, and L1 profile suggestions.
 */
export function parseAcquisitionImportPaths({
  files = [],
  rootDirectory = '',
  existingProfiles = [],
  hardwareCatalog = null,
  templateMode = 'auto',
} = {}) {
  const mode = ['auto', 'factory', 'lab'].includes(templateMode) ? templateMode : 'auto';
  const catalog = hardwareCatalog ? normalizeHardwareCatalog(hardwareCatalog) : null;
  const rootParts = splitPathParts(rootDirectory);
  const rootName = rootParts.at(-1) || '';
  const rootTail = rootParts.slice(-3);
  const rootTokens = parsePhysicalTokens(rootName);

  // Check if rootDirectory tail explicitly indicates lab/bench/fixture/experiment
  const rootLabRig = {};
  let rootExpId = null;
  let rootHasLab = false;
  for (const seg of rootTail) {
    if (EXP_ID_SEG_RE.test(seg)) { rootExpId = seg; rootHasLab = true; }
    else if (FIXTURE_SEG_RE.test(seg)) { rootLabRig.fixtureId = seg; rootHasLab = true; }
    else if (BENCH_SEG_RE.test(seg)) { rootLabRig.benchId = seg; rootHasLab = true; }
    else if (LAB_ROOT_RE.test(seg)) { rootLabRig.labId = seg; rootHasLab = true; }
  }
  const rootSkuLot = parseSkuLotSegment(rootName);

  // Per-file initial extraction
  const parsedFiles = files.map(file => {
    const rel = normSlashes(file.relative || file.path || '');
    const parts = splitPathParts(rel);
    const filename = parts.at(-1) || stemOf(file.path || '');
    const stem = stemOf(filename);
    const relDirs = parts.slice(0, -1);

    let cameraId = null;
    let inferredCategory = null;
    let experimentId = rootExpId;
    let workpiece = rootSkuLot ? {productSku: rootSkuLot.rawProductSku, lotId: rootSkuLot.rawLotId} : {};
    let labRig = {...rootLabRig};
    let location = {};
    let machineModel = null;
    let hostMachine = null;
    let visionModule = null;
    let deliveryForm = null;
    let captureMode = null;

    let exposureUs = rootTokens.exposureUs;
    let gainDb = rootTokens.gainDb;
    let angleDeg = rootTokens.angleDeg;
    let polarizer = rootTokens.polarizer;
    let diffuser = rootTokens.diffuser;
    let activeLights = rootTokens.activeLights.map(l => ({...l}));
    const tokenList = [...rootTokens.tokens];

    if (rootTokens.cameras.length) cameraId = rootTokens.cameras[0];

    const leftoverDirs = [];
    const conditionOrCameraDirs = [];
    const scopeDirs = [];
    let hasLabSignal = rootHasLab;
    let hasSimSignal = SIM_RE.test(rootName);
    let hasPilotSignal = PILOT_RE.test(rootName);

    for (let i = 0; i < relDirs.length; i++) {
      const seg = relDirs[i];
      const isLeafDir = i === relDirs.length - 1;
      if (SIM_RE.test(seg)) hasSimSignal = true;
      if (PILOT_RE.test(seg)) hasPilotSignal = true;

      // 1. Camera directory
      if (CAMERA_SEG_RE.test(seg)) {
        cameraId = normalizeCameraId(seg);
        conditionOrCameraDirs.push(seg);
        tokenList.push(cameraId);
        continue;
      }

      // 2. Experiment ID directory (exp-...)
      if (EXP_ID_SEG_RE.test(seg)) {
        experimentId = seg;
        hasLabSignal = true;
        scopeDirs.push(seg);
        continue;
      }

      // 3. Lab / Bench / Fixture directories
      if (LAB_ROOT_RE.test(seg) || BENCH_SEG_RE.test(seg) || FIXTURE_SEG_RE.test(seg)) {
        hasLabSignal = true;
        if (FIXTURE_SEG_RE.test(seg)) labRig.fixtureId = seg;
        else if (BENCH_SEG_RE.test(seg)) labRig.benchId = seg;
        else labRig.labId = seg;
        scopeDirs.push(seg);
        continue;
      }

      // 4. Optical condition directory (coax180+ring60, coax_exp1500, etc.)
      const segTokens = parsePhysicalTokens(seg);
      if (segTokens.hasOpticalTokens) {
        conditionOrCameraDirs.push(seg);
        if (segTokens.cameras.length) cameraId = segTokens.cameras[0];
        if (segTokens.exposureUs !== null) exposureUs = segTokens.exposureUs;
        if (segTokens.gainDb !== null) gainDb = segTokens.gainDb;
        if (segTokens.angleDeg !== null) angleDeg = segTokens.angleDeg;
        if (segTokens.polarizer) polarizer = true;
        if (segTokens.diffuser) diffuser = true;
        activeLights = mergeLightLists(activeLights, segTokens.activeLights);
        tokenList.push(...segTokens.tokens);
        continue;
      }

      // 5. <SKU>_<LOT> segment
      const skuLot = parseSkuLotSegment(seg);
      if (skuLot && !workpiece.productSku) {
        workpiece = {productSku: skuLot.rawProductSku, lotId: skuLot.rawLotId};
        scopeDirs.push(seg);
        continue;
      }

      // 6. Category directory (leaf or explicit OK/NG/PASS/FAIL/良品/不良)
      if (CATEGORY_EXACT_RE.test(seg)) {
        inferredCategory = seg;
        scopeDirs.push(seg);
        continue;
      }

      // Otherwise track as positional/leftover segment
      leftoverDirs.push({seg, index: i, isLeafDir});
      scopeDirs.push(seg);
    }

    // Parse filename tokens (including Habit A condition suffix if present)
    const habitA = extractHabitA(stem);
    const filenameTokens = habitA ? habitA.parsed : parsePhysicalTokens(stem);
    if (filenameTokens.hasAnyToken) {
      if (filenameTokens.cameras.length) cameraId = filenameTokens.cameras[0];
      if (filenameTokens.exposureUs !== null) exposureUs = filenameTokens.exposureUs;
      if (filenameTokens.gainDb !== null) gainDb = filenameTokens.gainDb;
      if (filenameTokens.angleDeg !== null) angleDeg = filenameTokens.angleDeg;
      if (filenameTokens.polarizer) polarizer = true;
      if (filenameTokens.diffuser) diffuser = true;
      activeLights = mergeLightLists(activeLights, filenameTokens.activeLights);
      tokenList.push(...filenameTokens.tokens);
    }

    // Decide whether leftoverDirs represent factory hierarchy vs short category path
    const hasOpticalEvidence = activeLights.length > 0 || exposureUs !== null || gainDb !== null || angleDeg !== null || polarizer;
    const isLab = mode === 'lab' || (mode === 'auto' && (hasLabSignal || (hasOpticalEvidence && leftoverDirs.length < 3)));

    let factoryParsed = false;
    if (!isLab && leftoverDirs.length >= 3) {
      // Standard factory layout: <customer>/<workshop>/[<line>/]<equipment[_module]>
      // Pop leaf as custom category only when separated by a recognized segment (camera/SKU_LOT) or >= 5 leftovers
      const dirsForLoc = [...leftoverDirs];
      if (!inferredCategory && dirsForLoc.at(-1)?.isLeafDir && (
        dirsForLoc.length >= 5 ||
        (dirsForLoc.length >= 4 && dirsForLoc.at(-1).index > dirsForLoc.at(-2).index + 1)
      )) {
        inferredCategory = dirsForLoc.pop().seg;
      }

      if (dirsForLoc.length >= 3) {
        factoryParsed = true;
        location.customer = dirsForLoc[0].seg;
        location.workshop = dirsForLoc[1].seg;
        let equipSeg;
        if (dirsForLoc.length >= 4) {
          location.line = dirsForLoc[2].seg;
          equipSeg = dirsForLoc[3].seg;
        } else {
          equipSeg = dirsForLoc[2].seg;
        }
        const equip = parseEquipmentSegment(equipSeg);
        if (equip) {
          deliveryForm = equip.deliveryForm;
          location.machineId = equip.locationMachineId;
          if (equip.hostMachine) hostMachine = equip.hostMachine;
          if (equip.visionModule) visionModule = equip.visionModule;
          if (equip.machineModel) machineModel = equip.machineModel;
        }
      }
    } else if (!isLab && mode === 'factory' && leftoverDirs.length > 0) {
      // Explicit factory mode with fewer segments: only map segments that have explicit factory keywords
      for (const {seg} of leftoverDirs) {
        if (LINE_SEG_RE.test(seg) && !location.line) location.line = seg;
        else if (/车间|workshop/i.test(seg) && !location.workshop) location.workshop = seg;
        else if (/厂|客户|factory|plant/i.test(seg) && !location.customer) location.customer = seg;
        else if (/机台|设备|整机|aoi|station|模组/i.test(seg) && !location.machineId) {
          const equip = parseEquipmentSegment(seg);
          deliveryForm = equip.deliveryForm;
          location.machineId = equip.locationMachineId;
          if (equip.hostMachine) hostMachine = equip.hostMachine;
          if (equip.visionModule) visionModule = equip.visionModule;
        }
      }
      factoryParsed = Object.keys(location).length > 0;
    }

    // Fallback category from short directory (never stuffed into location!)
    if (!inferredCategory) {
      if (file.group && !isConditionDirSegment(file.group) && !EXP_ID_SEG_RE.test(file.group) && !LAB_ROOT_RE.test(file.group) && !parseSkuLotSegment(file.group) && !factoryParsed) {
        inferredCategory = file.group;
      } else if (!factoryParsed && leftoverDirs.length > 0 && leftoverDirs.length <= 2) {
        inferredCategory = leftoverDirs[0].seg;
      }
    }

    // Capture mode & delivery form resolution
    if (hasSimSignal) {
      captureMode = 'sim';
      deliveryForm = deliveryForm || (isLab ? 'lab_bench' : 'standalone_machine');
    } else if (isLab) {
      captureMode = 'lab_bench';
      deliveryForm = 'lab_bench';
    } else if (factoryParsed) {
      captureMode = hasPilotSignal ? 'factory_pilot' : 'factory_prod';
      deliveryForm = deliveryForm || 'standalone_machine';
    } else {
      captureMode = hasPilotSignal ? 'factory_pilot' : 'factory_pilot';
      deliveryForm = deliveryForm || 'standalone_machine';
    }

    return {
      path: file.path,
      relative: file.relative || '',
      group: file.group || '',
      dirKey: relDirs.join('/'),
      stem,
      habitA,
      conditionOrCameraDirs,
      scopeDirs,
      factoryParsed,
      isLab,
      inferredCategory: inferredCategory || null,
      cameraId: cameraId || 'cam-1',
      explicitCamera: Boolean(cameraId),
      workpieceInstanceId: null,
      captureSlot: null,
      groupingHabit: null,
      exposureUs,
      gainDb,
      angleDeg,
      polarizer,
      diffuser,
      activeLights,
      workpiece: Object.keys(workpiece).length ? workpiece : null,
      location: Object.keys(location).length ? location : null,
      machineModel,
      hostMachine,
      visionModule,
      labRig: Object.keys(labRig).length ? labRig : null,
      experimentId: experimentId || null,
      captureMode,
      deliveryForm,
      tokens: [...new Set(tokenList)],
    };
  });

  // ── Same-Workpiece Automatic Grouping ──
  // Habit A: Same directory, different condition suffix (WP07__coax_exp1500 & WP07__ring30_exp2500)
  const byDirAndBase = new Map();
  for (const item of parsedFiles) {
    if (!item.habitA) continue;
    const key = `${item.dirKey}::${item.habitA.base.toLowerCase()}`;
    if (!byDirAndBase.has(key)) byDirAndBase.set(key, []);
    byDirAndBase.get(key).push(item);
  }
  for (const group of byDirAndBase.values()) {
    const distinctSuffixes = new Set(group.map(x => x.habitA.suffix.toLowerCase()));
    const isExplicitMulti = group.length >= 2 && distinctSuffixes.size >= 2;
    const isExplicitSingleDouble = group.length === 1 && group[0].habitA.explicitDouble && group[0].habitA.parsed.hasAnyToken;
    if (isExplicitMulti || isExplicitSingleDouble) {
      for (const item of group) {
        item.workpieceInstanceId = item.habitA.base;
        item.captureSlot = item.habitA.suffix;
        item.groupingHabit = 'same_dir_suffix';
      }
    }
  }

  // Habit B: Split directories by optical condition or camera, same filename stem (coax_exp1500/007.bmp & ring30_exp2500/007.bmp, cam-top/007.bmp & cam-side/007.bmp)
  const byScopeAndStem = new Map();
  for (const item of parsedFiles) {
    if (item.workpieceInstanceId) continue;
    if (!item.conditionOrCameraDirs.length) continue;
    const key = `${item.scopeDirs.join('/')}::${item.stem.toLowerCase()}`;
    if (!byScopeAndStem.has(key)) byScopeAndStem.set(key, []);
    byScopeAndStem.get(key).push(item);
  }
  for (const group of byScopeAndStem.values()) {
    const distinctSlots = new Set(group.map(x => x.conditionOrCameraDirs.join('/').toLowerCase()));
    if (group.length >= 2 && distinctSlots.size >= 2) {
      for (const item of group) {
        item.workpieceInstanceId = item.stem;
        item.captureSlot = item.conditionOrCameraDirs.join('/');
        item.groupingHabit = 'split_dir_same_name';
      }
    }
  }

  // Build multi-image workpiece group summary
  const wpGroupMap = new Map();
  for (const item of parsedFiles) {
    if (!item.workpieceInstanceId) continue;
    const key = item.workpieceInstanceId;
    if (!wpGroupMap.has(key)) {
      wpGroupMap.set(key, {
        workpieceInstanceId: key,
        habit: item.groupingHabit,
        count: 0,
        captureSlots: [],
        filePaths: [],
      });
    }
    const g = wpGroupMap.get(key);
    g.count++;
    if (item.captureSlot && !g.captureSlots.includes(item.captureSlot)) g.captureSlots.push(item.captureSlot);
    g.filePaths.push(item.path);
  }
  const workpieceGroups = [...wpGroupMap.values()].filter(g => g.count >= 2);

  // Aggregate batch-level defaults
  const anyFactory = parsedFiles.some(f => f.factoryParsed);
  const anyLab = parsedFiles.some(f => f.isLab);
  const templateUsed = mode === 'lab'
    ? 'lab'
    : mode === 'factory'
      ? (anyFactory ? 'factory' : 'short_fallback')
      : anyFactory
        ? 'factory'
        : anyLab
          ? 'lab'
          : 'short_fallback';
  const degraded = templateUsed === 'short_fallback';

  const captureMode = mostFrequent(parsedFiles.map(f => f.captureMode)) || (templateUsed === 'lab' ? 'lab_bench' : 'factory_pilot');
  const deliveryForm = mostFrequent(parsedFiles.map(f => f.deliveryForm)) || (templateUsed === 'lab' ? 'lab_bench' : 'standalone_machine');
  const location = pickDefined({
    customer: mostFrequent(parsedFiles.map(f => f.location?.customer)),
    workshop: mostFrequent(parsedFiles.map(f => f.location?.workshop)),
    line: mostFrequent(parsedFiles.map(f => f.location?.line)),
    machineId: mostFrequent(parsedFiles.map(f => f.location?.machineId)),
  });
  const hostMachine = pickDefined({
    name: mostFrequent(parsedFiles.map(f => f.hostMachine?.name)),
    type: mostFrequent(parsedFiles.map(f => f.hostMachine?.type)),
    model: mostFrequent(parsedFiles.map(f => f.hostMachine?.model)),
    machineId: mostFrequent(parsedFiles.map(f => f.hostMachine?.machineId)),
  });
  const visionModule = pickDefined({
    moduleModel: mostFrequent(parsedFiles.map(f => f.visionModule?.moduleModel)),
    moduleSn: mostFrequent(parsedFiles.map(f => f.visionModule?.moduleSn)),
    mountPosition: mostFrequent(parsedFiles.map(f => f.visionModule?.mountPosition)),
  });
  const labRig = pickDefined({
    labId: mostFrequent(parsedFiles.map(f => f.labRig?.labId)),
    benchId: mostFrequent(parsedFiles.map(f => f.labRig?.benchId)),
    fixtureId: mostFrequent(parsedFiles.map(f => f.labRig?.fixtureId)),
    moduleModel: mostFrequent(parsedFiles.map(f => f.labRig?.moduleModel)),
  });
  const workpiece = pickDefined({
    productSku: mostFrequent(parsedFiles.map(f => f.workpiece?.productSku)),
    lotId: mostFrequent(parsedFiles.map(f => f.workpiece?.lotId)),
    processStage: mostFrequent(parsedFiles.map(f => f.workpiece?.processStage)),
  });

  const explicitCameras = [...new Set(parsedFiles.filter(f => f.explicitCamera).map(f => f.cameraId))];
  const cameraId = explicitCameras[0] || 'cam-1';
  const cameraIds = explicitCameras.length ? explicitCameras : ['cam-1'];
  const exposureUs = mostFrequent(parsedFiles.map(f => f.exposureUs));
  const gainDb = mostFrequent(parsedFiles.map(f => f.gainDb));
  const experimentId = mostFrequent(parsedFiles.map(f => f.experimentId));

  // Aggregate unique default activeLights (take first file with lights or merge unique types)
  const firstWithLights = parsedFiles.find(f => f.activeLights.length > 0);
  const defaultLights = firstWithLights ? firstWithLights.activeLights.map(l => ({...l})) : [];

  // Optional catalog suggestions
  const suggestedLightAssetIds = [];
  if (catalog) {
    for (const light of defaultLights) {
      const match = findLightAsset(catalog, {type: light.type});
      if (match) {
        light.lightAssetId = match.id;
        suggestedLightAssetIds.push(match.id);
      }
    }
  }
  const suggestedCameraAssetId = catalog?.cameras?.length === 1 ? catalog.cameras[0].id : null;

  const defaults = {
    captureMode,
    deliveryForm,
    experimentId: experimentId || null,
    location: Object.keys(location).length ? location : null,
    machineModel: mostFrequent(parsedFiles.map(f => f.machineModel)) || null,
    hostMachine: Object.keys(hostMachine).length ? hostMachine : null,
    visionModule: Object.keys(visionModule).length ? visionModule : null,
    labRig: Object.keys(labRig).length ? labRig : null,
    workpiece: Object.keys(workpiece).length ? workpiece : null,
    cameraId,
    exposureUs: exposureUs ?? null,
    gainDb: gainDb ?? null,
    activeLights: defaultLights,
    suggestedCameraAssetId,
    suggestedLightAssetIds,
  };

  // L1 Profile auto-matching
  let matchedProfileId = null;
  let matchedProfileScore = 0;
  let matchedProfileReasons = [];
  for (const profile of Array.isArray(existingProfiles) ? existingProfiles : []) {
    const result = scoreProfileMatch(profile, defaults, cameraIds);
    if (result.concreteMatches > 0 && result.score >= 5 && result.score > matchedProfileScore) {
      matchedProfileId = profile.id;
      matchedProfileScore = result.score;
      matchedProfileReasons = result.reasons;
    }
  }

  // Gentle holdout hints
  const missingHoldoutHints = [];
  if (deliveryForm === 'lab_bench') {
    if (!defaults.labRig) missingHoldoutHints.push('实验室台架');
  } else if (deliveryForm === 'embedded_module') {
    if (!defaults.location && !defaults.hostMachine) missingHoldoutHints.push('产线/宿主设备');
    if (!defaults.visionModule) missingHoldoutHints.push('检测模组');
  } else {
    if (!defaults.location) missingHoldoutHints.push('厂区/机台位置');
  }
  if (!defaults.workpiece?.productSku) missingHoldoutHints.push('料号 SKU');
  if (!defaults.workpiece?.lotId) missingHoldoutHints.push('批次 Lot');
  if ((deliveryForm === 'lab_bench' || !matchedProfileId) && !defaults.activeLights.length) {
    missingHoldoutHints.push('光源工况');
  }
  if ((deliveryForm === 'lab_bench' || !matchedProfileId) && defaults.exposureUs == null) {
    missingHoldoutHints.push('曝光时间');
  }

  const categories = [...new Set(parsedFiles.map(f => f.inferredCategory).filter(Boolean))];
  const detectedTokens = [...new Set(parsedFiles.flatMap(f => f.tokens))];

  return {
    templateUsed,
    degraded,
    summary: {
      fileCount: parsedFiles.length,
      categories,
      cameraIds,
      workpieceGroups,
      multiConditionGroupCount: workpieceGroups.length,
      detectedTokens,
      missingHoldoutHints,
    },
    defaults,
    matchedProfileId,
    matchedProfileScore,
    matchedProfileReasons,
    files: parsedFiles.map(({dirKey, stem, habitA, conditionOrCameraDirs, scopeDirs, factoryParsed, isLab, explicitCamera, ...clean}) => clean),
  };
}
