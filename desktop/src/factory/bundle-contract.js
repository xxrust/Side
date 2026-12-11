import {understandingEntries, understandingState} from '../project-understanding.js';
import {checkMeasurementEvidence, measurementDefinitionValid, measurementUnit, runMeasurementEvidence} from '../measurement-evidence.js';
import {nodeDocumentation} from '../node-documentation.js';
import {normalizeParameterGuide, parameterGuideText} from './parameter-guide-definition.js';
import {normalizeMachineSpec, lintMachineSpec} from './machine-spec.js';

export const FACTORY_BUNDLE_SCHEMA = 'agentcv-factory-bundle-1';
export const FACTORY_OVERRIDES_SCHEMA = 'agentcv-factory-overrides-1';

export const ITEM_STATES = Object.freeze([
  'PASS',
  'NG',
  'MONITOR',
  'NOT_FOUND',
  'BLOCKED_UPSTREAM',
  'FAULT',
]);

export const STATE_PRIORITY = Object.freeze([
  'FAULT',
  'NG',
  'NOT_FOUND',
  'BLOCKED_UPSTREAM',
  'PASS',
  'MONITOR',
]);

export const STATE_META = Object.freeze({
  PASS: {label: '合格', short: 'OK', icon: '✓', tone: 'pass'},
  NG: {label: '超差 NG', short: 'NG', icon: '✕', tone: 'ng'},
  MONITOR: {label: '仅监控', short: '监控', icon: '◈', tone: 'monitor'},
  NOT_FOUND: {label: '未检出', short: '未检出', icon: '△', tone: 'not_found'},
  BLOCKED_UPSTREAM: {label: '前置阻断', short: '未计算', icon: '⊘', tone: 'blocked'},
  FAULT: {label: '执行异常', short: 'FAULT', icon: '⚡', tone: 'fault'},
});

export const WORKPIECE_OUTCOME_META = Object.freeze({
  OK: {label: '合格 OK', short: 'OK', icon: '✓', tone: 'ok'},
  NG: {label: '不良 NG', short: 'NG', icon: '✕', tone: 'ng'},
  FAULT: {label: '执行异常 FAULT', short: 'FAULT', icon: '⚡', tone: 'fault'},
  EMPTY: {label: '空槽 EMPTY', short: '空', icon: '○', tone: 'empty'},
  EXCLUDED: {label: '不可评估', short: '排除', icon: '◌', tone: 'excluded'},
  UNKNOWN: {label: '证据不足', short: '未知', icon: '?', tone: 'not_found'},
});

export const CONDITION_REASON_LABELS = Object.freeze({
  CLIPPED_BORDER: '压边截断',
  OVERLAPPED: '目标重叠',
  TOUCHING: '目标粘连',
  OUT_OF_FOCUS: '离焦模糊',
  OCCLUDED: '遮挡不全',
});

export const TELEMETRY_TABLES_SCHEMA = Object.freeze({
  inspection_events: [
    'event_id', 'frame_id', 'instance_id', 'slot_id', 'timestamp_utc', 'plant_id', 'line_id', 'station_id',
    'recipe_id', 'recipe_version', 'bundle_fingerprint', 'effective_params_hash',
    'lot_id', 'workpiece_sn', 'outcome', 'category_id', 'condition_reason', 'defect_codes',
    'fault_code', 'cycle_ms', 'image_ref', 'human_review_label',
  ],
  measurement_values: [
    'event_id', 'timestamp_utc', 'station_id', 'recipe_id', 'workpiece_index',
    'check_id', 'quantity_id', 'quantity_name', 'value', 'unit', 'lsl', 'usl', 'status',
  ],
  machine_health_snapshots: [
    'timestamp_utc', 'station_id', 'machine_state', 'recipe_id', 'throughput_ppm',
    'yield_1h', 'fault_rate_1h', 'ct_p50_ms', 'ct_p99_ms',
    'illumination_mean', 'illumination_drift_pct', 'disk_free_gb', 'active_alarm_codes',
  ],
  audit_and_alarm_events: [
    'id', 'timestamp_utc', 'station_id', 'event_type', 'actor', 'code', 'severity', 'payload_json',
  ],
});

const arr = v => (Array.isArray(v) ? v : []);
const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round = (v, d = 2) => (num(v) == null ? null : Number(v.toFixed(d)));

const SIDE_LABELS = {
  top: '上侧 (Top)',
  bottom: '下侧 (Bottom)',
  left: '左侧 (Left)',
  right: '右侧 (Right)',
};

function stableHash(value) {
  const str = JSON.stringify(value ?? null);
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

function detectCalibrationScale(content) {
  const text = [
    content?.goal || '',
    ...arr(content?.conditions).map(c => `${c.name} ${c.description}`),
    ...arr(content?.quantities).map(q => `${q.name} ${q.description}`),
  ].join(' ');
  const m = text.match(/(\d+(?:\.\d+)?)\s*(?:μm|um)\s*\/\s*px/i);
  if (m) return {factor: Number(m[1]), unit: 'μm', rawUnit: 'px', label: `${m[1]} μm/px`};
  return {factor: 1, unit: 'px', rawUnit: 'px', label: '1 px/px'};
}

function topoSortNodes(nodes, edges) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const indeg = new Map(nodes.map(n => [n.id, 0]));
  const outs = new Map(nodes.map(n => [n.id, []]));
  const deps = new Map(nodes.map(n => [n.id, []]));
  for (const e of edges) {
    if (!byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue;
    outs.get(e.from).push(e.to);
    deps.get(e.to).push(e.from);
    indeg.set(e.to, (indeg.get(e.to) || 0) + 1);
  }
  const q = nodes.filter(n => (indeg.get(n.id) || 0) === 0).map(n => n.id);
  const order = [];
  while (q.length) {
    const id = q.shift();
    order.push(id);
    for (const next of outs.get(id) || []) {
      indeg.set(next, indeg.get(next) - 1);
      if (indeg.get(next) === 0) q.push(next);
    }
  }
  for (const n of nodes) if (!order.includes(n.id)) order.push(n.id);
  return {order, deps, outs};
}

function mergeDeepObjects(base, extra) {
  const out = clone(base || {});
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return out;
  for (const [k, v] of Object.entries(extra)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = mergeDeepObjects(out[k], v);
    } else if (out[k] === undefined) {
      out[k] = clone(v);
    }
  }
  return out;
}

const KNOWN_PARAM_META = {
  rim_gray_level: {
    label: 'Kovar 内缘灰度阈值',
    unit: 'gray',
    min: v => Math.max(0, Math.round(v - 50)),
    max: v => Math.min(255, Math.round(v + 70)),
    step: 2,
    hint: '光源偏暗或亮框发灰时适当调低；腔内反光导致边缘误粘连时适当调高。',
  },
  min_ridge_contrast: {
    label: 'padC 暗脊最小对比度',
    unit: 'gray',
    min: v => Math.max(0.2, round(v * 0.3, 2)),
    max: v => round(v * 3, 2),
    step: 0.1,
    hint: '暗脊对比偏弱漏检时适当调低；背景噪声误检时适当调高。',
  },
  minRingBrightFrac: {
    label: '焊缝环带亮带占比下限',
    unit: 'ratio',
    min: () => 0.05,
    max: () => 0.85,
    step: 0.02,
    linkedCheckId: 'chk_weld_ring_bright',
    toleranceScale: 100,
    toleranceBound: 'lsl',
    hint: '判定「已焊 vs 未焊」的整环亮像素占比门槛（对应下限 LSL %）；调高更严防未焊漏检，调低减少过杀。',
  },
  minSideBrightFrac: {
    label: '单侧最小焊缝亮带下限',
    unit: 'ratio',
    min: () => 0.02,
    max: () => 0.75,
    step: 0.02,
    linkedCheckId: 'chk_weld_side_bright',
    toleranceScale: 100,
    toleranceBound: 'lsl',
    hint: '四侧中任意一侧焊缝亮带低于此比例即判未焊（对应下限 LSL %）。',
  },
  minRingContrastDelta: {
    label: '焊缝环带对比差下限 ΔI',
    unit: 'gray',
    min: () => 5,
    max: () => 110,
    step: 2,
    linkedCheckId: 'chk_weld_contrast',
    toleranceScale: 1,
    toleranceBound: 'lsl',
    hint: '焊缝环带均值相对盖板内腔中位灰度的最小亮度差（对应下限 LSL gray）。',
  },
  contrastOffset: {
    label: '焊缝自适应亮像素偏移',
    unit: 'gray',
    min: () => 15,
    max: () => 90,
    step: 2,
    hint: '自适应亮阈值 = 盖板内腔中位灰度 + 此偏移量；光源变化大时先跑历史回测再微调。',
  },
  pixelTolerancePx: {
    label: '盖板越界像素容差',
    unit: 'px',
    min: () => 0,
    max: () => 25,
    step: 0.5,
    linkedCheckId: 'chk_lid_clearance',
    toleranceScale: -1,
    toleranceBound: 'lsl',
    hint: '允许盖板相对底座边界的最大负余量容差（LSL = −容差 px）；超出即判歪斜 (SKEW)。',
  },
  seedLevel: {
    label: '主工件分割灰度门槛',
    unit: 'gray',
    min: v => Math.max(5, Math.round(v - 30)),
    max: v => Math.min(200, Math.round(v + 55)),
    step: 2,
    hint: '用于从背景分割主工件区域的初始灰度门槛；背景偏亮时适当调高。',
  },
  minAreaPx: {
    label: '主工件最小面积门限',
    unit: 'px²',
    min: v => Math.max(5000, Math.round(v * 0.25)),
    max: v => Math.round(v * 3),
    step: 5000,
    hint: '低于此像素面积视为未检测到完整工件，暂停下游检测。',
  },
  glue_edge_gradient: {
    label: '胶点径向边缘梯度阈值',
    unit: 'gray/px',
    min: v => Math.max(1, round(v * 0.25, 1)),
    max: v => round(Math.max(v * 3, 16), 1),
    step: 0.5,
    hint: '胶点边界偏糊或有效边不足时适当调低；反光杂点干扰圆拟合时适当调高。',
  },
};

const FIELD_TUNABLE_KEY_RE = /^(rim_gray_level|glue_edge_gradient|min_ridge_contrast|minRingBrightFrac|minSideBrightFrac|minRingContrastDelta|contrastOffset|pixelTolerancePx|seedLevel|minAreaPx)$|(gray|thresh|level|bright|contrast|ridge|grad|gradient|tolerance)/i;
const SKIP_PARAM_BRANCH_RE = /^(display|lidPrior|pkgPrior|poseModel|quality|radiusModel|scan|lidWeldRing)$/i;

/**
 * Automatically infer field-tunable parameter declarations from Studio operator nodes
 * AND their latest executed `run.parameters` (handling nested groups like `decision.*` / `search.*`).
 */
function buildTunableParams(nodes, latestRunByNode, ontologyContent) {
  const tunables = [];
  const entries = understandingEntries(ontologyContent);
  const seenPaths = new Set();

  for (const node of nodes) {
    if (Array.isArray(node.fieldTunables) && node.fieldTunables.length) {
      for (const spec of node.fieldTunables) {
        const paramPath = spec.paramPath || `${node.id}.${spec.key}`;
        seenPaths.add(paramPath);
        tunables.push({...spec, nodeId: spec.nodeId || node.id, paramPath});
      }
      continue;
    }

    const runParams = latestRunByNode.get(node.id)?.parameters || {};
    const mergedParams = mergeDeepObjects(mergeDeepObjects(node.params || {}, node.parameters || {}), runParams);

    const walk = (obj, prefix = [], depth = 0) => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj) || depth > 2) return;
      for (const [key, val] of Object.entries(obj)) {
        if (depth === 0 && SKIP_PARAM_BRANCH_RE.test(key)) continue;
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          walk(val, [...prefix, key], depth + 1);
          continue;
        }
        if (typeof val !== 'number' || !Number.isFinite(val)) continue;
        if (!FIELD_TUNABLE_KEY_RE.test(key)) continue;
        if (/trial|sigma|count|step|sample|margin|inner|outer|span|frac$/i.test(key) && !KNOWN_PARAM_META[key]) continue;

        const keyPath = [...prefix, key].join('.');
        const paramPath = `${node.id}.${keyPath}`;
        if (seenPaths.has(paramPath)) continue;
        seenPaths.add(paramPath);

        const known = KNOWN_PARAM_META[key];
        const isGradient = /grad|gradient|slope/i.test(key);
        const isContrast = !isGradient && /contrast|ridge|delta/i.test(key);
        const isGray = !isGradient && !isContrast && !/offset|frac|ratio/i.test(key) && /gray|thresh|level|bright/i.test(key);
        const defaultMin = known ? known.min(val)
          : isGray ? Math.max(0, Math.round(val - 50))
            : isGradient ? Math.max(0.5, round(val * 0.25, 2))
              : isContrast ? Math.max(0.2, round(val * 0.3, 2))
                : round(val * 0.5, 2);
        const defaultMax = known ? known.max(val)
          : isGray ? Math.min(255, Math.round(val + 70))
            : isGradient ? round(Math.max(val * 3, 16), 2)
              : isContrast ? round(val * 3, 2)
                : round(val * 1.5, 2);
        const step = known ? known.step
          : isGray ? 2
            : isGradient ? 0.5
              : isContrast ? 0.1
                : round(Math.max(0.1, (defaultMax - defaultMin) / 40), 2);

        const linked = entries.find(e =>
          (isGray && /kovar|亮框|灰度|阈值/i.test(`${e.name} ${e.description}`))
          || (isGradient && /胶点|padA|padB|边界|边缘/i.test(`${e.name} ${e.description}`))
          || (isContrast && /padc|暗脊|对比度/i.test(`${e.name} ${e.description}`)),
        );
        tunables.push({
          paramPath,
          nodeId: node.id,
          key,
          keyPath,
          label: known?.label || (isGray
            ? `${node.title || node.id} · 灰度阈值`
            : isGradient
              ? `${node.title || node.id} · 边缘梯度阈值`
              : isContrast
                ? `${node.title || node.id} · 对比度阈值`
                : `${node.title || node.id} · ${key}`),
          unit: known?.unit ?? (isGradient ? 'gray/px' : (isGray || isContrast) ? 'gray' : ''),
          defaultValue: val,
          min: defaultMin,
          max: defaultMax,
          step,
          linkedCheckId: known?.linkedCheckId || null,
          toleranceScale: known?.toleranceScale ?? null,
          toleranceBound: known?.toleranceBound || null,
          roleRequired: 'process_engineer',
          requiresReplayCheck: true,
          aboutOntologyId: linked?.id || null,
          tuningHint: known?.hint || '在受控范围内按现场实采样本微调，建议先运行历史回测对比。',
        });
      }
    };

    walk(mergedParams);
  }
  return tunables;
}

/**
 * Automatically build the standardized Q / V / H / S factory alarm catalog,
 * enriching visual alarms with probable causes straight from project ontology
 * `nuisanceFactors` and `conditions`.
 */
function shortFieldPhrase(text, maxLen = 22) {
  const cleaned = String(text || '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/#\d+/g, '')
    .replace(/\b[a-z][a-z0-9_]{2,}\b/gi, '')
    .replace(/[「」『』]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

/**
 * Detect Studio / algorithm-R&D prose that should not appear raw in shop-floor
 * `check.description` or `tunable.tuningHint` (canvas mark IDs, local math
 * domains, code caveats, single-reference-image measurements, or long essays).
 */
export function findStudioJargonInDescription(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (/画布\s*#\d+|(?<![A-Za-z0-9_])#\d+\b|\bmark_\d+\b/i.test(s)) {
    return '包含 Studio 画布标注编号';
  }
  if (/当前(?:方案)?代码|暂(?:以|输出)\s*px|需统一切换为|不写死|0\.\.N|\b(?:BLOCKED_UPSTREAM|NOT_FOUND|SUCCEEDED|FAILED|ForEach|executionScope)\b/.test(s)) {
    return '包含研发阶段代码说明或内部状态码';
  }
  if (/\b(?:Huber|RANSAC|Otsu|Canny|Sobel|sqrt)\b|[xy]\s*[∈<>≤≥]|\[xmin\s*,\s*xmax\]|\br_eq\s*=/.test(s)) {
    return '包含算法公式或局部坐标系参数';
  }
  if (/参考图.*实测|实测\s*\d+(?:\.\d+)?\s*(?:–|-|~)\s*\d+|约\s*\d+(?:\.\d+)?\s*px|当前暂无公差要求/.test(s)) {
    return '包含参考图调试读数或研发备注';
  }
  if (s.length > 85) {
    return '说明过长（超过 85 字），不适合现场快速阅读';
  }
  return null;
}

/**
 * Convert raw Studio ontology/node descriptions into concise, plain shop-floor
 * specifications for field engineers while keeping original R&D text separable.
 */
export function sanitizeFieldDescription(raw, fallback = '') {
  const src = String(raw || '').replace(/\s+/g, ' ').trim();
  const fb = String(fallback || '').replace(/\s+/g, ' ').trim();
  if (!src) return fb;
  if (!findStudioJargonInDescription(src)) return src;
  if (fb && !findStudioJargonInDescription(fb)) return fb;

  // Strip fullwidth Studio/R&D parentheticals BEFORE splitting sentences so
  // nested ASCII `(0.12, 0.88)` or semicolons inside `（...；...）` never leak.
  const studioParenRe = /画布|#\d+|mark_\d+|局部|[xy]\s*[∈<>≤≥]|px|μm\/px|当前|阈值|Huber|RANSAC|automatic|换算|实测/i;
  let pre = src.replace(/（[^）]*）/g, m => (studioParenRe.test(m) ? '' : m));
  // Strip innermost ASCII parentheticals containing R&D/math tokens (2 passes for nesting).
  for (let i = 0; i < 2; i++) {
    pre = pre.replace(/\([^()]*\)/g, m => (studioParenRe.test(m) ? '' : m));
  }

  const sentences = pre
    .split(/[。；;!\n]+/)
    .map(part => part.trim())
    .filter(Boolean);

  const physicalCandidates = sentences.filter(part =>
    !/^物理单位[：:]/.test(part)
    && !/参考图|实测\s*\d|当前暂无公差|当前(?:方案)?代码|暂(?:以|输出)\s*px|需统一切换|同时保留/.test(part),
  );

  const pick = physicalCandidates[0] || sentences[0] || '';
  const cleaned = pick
    .replace(/^物理单位[：:].*$/g, '')
    .replace(/\[xmin\s*,\s*xmax\]/gi, '')
    .replace(/\b(?:Huber|RANSAC|Otsu|Canny|Sobel)\s*/gi, '')
    .replace(/\br_eq\s*=\s*sqrt\([^)]*\)/gi, '')
    .replace(/画布\s*#\d+(?:[、,，]\s*#\d+)*/g, '')
    .replace(/(?<![A-Za-z0-9_])#\d+\b/g, '')
    .replace(/\bmark_\d+\b/gi, '')
    .replace(/\b(?:BLOCKED_UPSTREAM|NOT_FOUND)\b/g, '前置阻断')
    .replace(/\s+/g, ' ')
    .replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2')
    .replace(/^[，,、：:\s]+|[，,、：:\s]+$/g, '')
    .trim();

  if (cleaned) {
    const capped = cleaned.length > 60 ? `${cleaned.slice(0, 59)}…` : cleaned;
    const finalized = /[。…]$/.test(capped) ? capped : `${capped}。`;
    if (!findStudioJargonInDescription(finalized)) return finalized;
  }
  return fb;
}

function fieldDescriptionProps(raw, fallback = '') {
  const rawText = String(raw || '').replace(/\s+/g, ' ').trim();
  const description = sanitizeFieldDescription(rawText, fallback);
  return {
    description,
    ...(rawText && rawText !== description ? {studioDescription: rawText} : {}),
  };
}

export function buildAlarmCatalog(ontologyContent, nodes = []) {
  const nuisances = arr(ontologyContent?.nuisanceFactors);
  const shortNuisances = nuisances
    .map(n => shortFieldPhrase(n?.name, 20))
    .filter(Boolean)
    .slice(0, 2);
  const locatorName = shortFieldPhrase(nodes[0]?.title, 18) || '前置定位';

  return [
    {
      code: 'Q-WARN-001',
      domain: 'Q',
      severity: 'WARN',
      stopLine: false,
      plcBit: 'ALM_YIELD_LOW',
      title: '良率低于预警线',
      description: '近期检测良率低于工艺预警线（不含设备异常）。',
      probableCauses: ['来料工艺偏移', '治具松动导致偏位'],
      operatorSteps: ['在「回测 & SPC」查看近期 NG 原图', '确认是否为同一项连续超差并通知工艺员'],
    },
    {
      code: 'Q-STOP-002',
      domain: 'Q',
      severity: 'STOP',
      stopLine: true,
      plcBit: 'ALM_CONSECUTIVE_NG',
      title: '连续同类不良停线',
      description: '连续 3 件及以上命中同类不良，已自动停线防流出。',
      probableCauses: ['上游机台或耗材异常', '公差设置过严'],
      operatorSteps: ['复检最近 3 件实物，区分真不良与误剔', '真不良请调整上游机台；误剔请工艺员复核公差'],
    },
    {
      code: 'V-STOP-001',
      domain: 'V',
      severity: 'STOP',
      stopLine: true,
      plcBit: 'ALM_INPUT_FORMAT',
      title: '相机图像格式不符',
      description: '实采图像尺寸或格式与当前配方不一致，已停线保护。',
      probableCauses: ['相机参数被误改', '相机通道或线缆松动'],
      operatorSteps: ['核对相机分辨率与取图配置', '重新加载相机配置并单拍验证'],
    },
    {
      code: 'V-STOP-003',
      domain: 'V',
      severity: 'STOP',
      stopLine: true,
      plcBit: 'ALM_LOCATOR_FAILED',
      title: '前置定位失败（下游已暂停）',
      description: `${locatorName}未找到工件或轮廓断裂，下游项已跳过且不计入不良。`,
      probableCauses: ['工件漏放、偏位或遮挡', '光源亮度异常或强反光', ...shortNuisances].slice(0, 3),
      operatorSteps: [
        '检查载盘是否到位、工件有无漏放或异物遮挡',
        '检查光源是否正常点亮、表面有无油污反光',
        '切至「精度验机」执行 MSA 验证；若光照衰减请工艺员微调参数',
      ],
    },
    {
      code: 'V-WARN-004',
      domain: 'V',
      severity: 'WARN',
      stopLine: false,
      plcBit: 'ALM_FEATURE_NOT_FOUND',
      title: '局部特征未检出',
      description: '工件已定位，但局部目标缺失或边缘过弱无法量测。',
      probableCauses: ['目标缺失（缺胶/漏焊/漏件）', '局部对比度偏低或反光', ...shortNuisances].slice(0, 3),
      operatorSteps: ['在图中确认目标位置是否真实缺失或脏污', '若实物清晰仍未检出，保存样本交工艺员复核'],
    },
    {
      code: 'V-STOP-005',
      domain: 'V',
      severity: 'STOP',
      stopLine: true,
      plcBit: 'ALM_COMPUTE_FAULT',
      title: '检测超时或程序异常',
      description: '单帧检测超时或运算异常，已安全停线并隔离该件。',
      probableCauses: ['工控机 CPU 负载过高', '输入图像损坏或异常'],
      operatorSteps: ['检查工控机后台占用情况', '在「主监控」点击「错误复位」重试；反复出现请通知研发排查'],
    },
    {
      code: 'H-STOP-003',
      domain: 'H',
      severity: 'STOP',
      stopLine: true,
      plcBit: 'ALM_RECIPE_MISMATCH',
      title: 'PLC 配方号不匹配',
      description: 'PLC 下发的配方号与当前视觉配方不一致，已禁止放行。',
      probableCauses: ['换型后未切换视觉配方', 'PLC 配方编号映射错误'],
      operatorSteps: ['核对当前生产型号与顶部配方名', '在「设置 → 本机配方库」切至正确配方后复位'],
    },
    {
      code: 'H-STOP-004',
      domain: 'H',
      severity: 'STOP',
      stopLine: true,
      plcBit: 'ALM_TRIGGER_OVERRUN',
      title: '触发信号过密（丢帧）',
      description: '上一件尚未测完收到新触发，已停线防止结果错位。',
      probableCauses: ['感应器抖动产生误触发', '机台节拍快于视觉耗时'],
      operatorSteps: ['检查光电感应器防抖延时', '核对机台节拍与单件检测耗时余量'],
    },
    {
      code: 'S-WARN-001',
      domain: 'S',
      severity: 'WARN',
      stopLine: false,
      plcBit: 'ALM_DISK_LOW',
      title: '磁盘剩余空间不足',
      description: '存图磁盘剩余空间低于警戒线，请及时清理过期 OK 图。',
      probableCauses: ['开启全量存图且未启自动清理', '历史文件长期未归档'],
      operatorSteps: ['打开「存图与设备 IO」点击「立即清理过期 OK 图」', '确认按天数与空间双自动清理策略已开启'],
    },
  ];
}

function getRunImageId(run) {
  if (!run) return null;
  if (run.imageId) return run.imageId;
  if (run.inputContext?.imageId) return run.inputContext.imageId;
  if (run.workpieceUnit?.imageId) return run.workpieceUnit.imageId;
  for (const l of arr(run.structuredLayers)) {
    if (l?.imageId) return l.imageId;
  }
  return null;
}

/**
 * Strictly resolve the exact executed runs for each imageId without ever mixing
 * structuredLayers or measurements from a different image!
 */
function resolveImageExecutionMap(data) {
  const images = arr(data.images);
  const runs = arr(data.algorithmRuns);
  const runById = new Map();
  for (const r of runs) {
    const id = r.runId || r.id;
    if (id) runById.set(id, r);
  }

  // Index datasetExecutions units by imageId (prefer the latest unit whose runIds resolve in runById,
  // with full-dataset executions providing coverage for every image)
  const unitByImageId = new Map();
  const execs = arr(data.datasetExecutions);
  for (const exec of execs) {
    for (const u of arr(exec.units)) {
      const iid = arr(u.imageIds)[0];
      if (!iid) continue;
      const resolvedRuns = arr(u.runIds).map(rid => runById.get(rid)).filter(Boolean);
      const prev = unitByImageId.get(iid);
      if (!prev || execs.indexOf(exec) >= prev.executionIndex) {
        unitByImageId.set(iid, {unit: u, resolvedRuns, executionIndex: execs.indexOf(exec)});
      }
    }
  }

  const singleImageProject = images.length === 1;
  const result = new Map();

  for (const img of images) {
    const entry = unitByImageId.get(img.id);
    const runsByNode = new Map();

    // 1. Prefer exact runs referenced by the datasetExecution unit for this imageId
    if (entry) {
      for (const r of entry.resolvedRuns) {
        const rImgId = getRunImageId(r);
        if (rImgId && rImgId !== img.id) continue;
        if (r.schemeNodeId) runsByNode.set(r.schemeNodeId, r);
      }
    }

    // 2. Fill any remaining nodes using runs strictly matching this imageId
    for (const r of runs) {
      if (!r.schemeNodeId) continue;
      const rImgId = getRunImageId(r);
      const matchesImg = rImgId === img.id || (singleImageProject && !rImgId);
      if (!matchesImg) continue;
      if (entry) continue; // A new partial/failed execution must never borrow older node results.
      if (!runsByNode.has(r.schemeNodeId)) {
        runsByNode.set(r.schemeNodeId, r);
      } else if (!entry) {
        // Without a datasetExecution unit, prefer the latest run for this exact imageId
        runsByNode.set(r.schemeNodeId, r);
      }
    }

    if (runsByNode.size > 0 || entry) {
      result.set(img.id, {
        image: img,
        unit: entry?.unit || null,
        runsByNode,
      });
    }
  }

  return {byImageId: result, runById};
}

function segmentMidpoint(pts) {
  if (!pts?.length) return null;
  const a = Array.isArray(pts[0]) ? {x: pts[0][0], y: pts[0][1]} : pts[0];
  const b = Array.isArray(pts[pts.length - 1]) ? {x: pts[pts.length - 1][0], y: pts[pts.length - 1][1]} : pts[pts.length - 1];
  if (!Number.isFinite(a?.x) || !Number.isFinite(b?.x)) return null;
  return {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
}

/**
 * Attach semantic anchors (`checkId`, `instanceId`, `nodeId`, `role`, `closed`) to raw
 * structuredLayer objects from ALL matched node runs for a single image.
 */
function anchorOverlayObjects(rawTaggedObjects, {nodeIds, gateNodeId, objectsNodeId, unweldNodeId}) {
  const rimNode = gateNodeId || nodeIds.find(id => /rim|locate|frame|preprocess/i.test(id)) || nodeIds[0] || 'locator';
  const glueNode = nodeIds.find(id => /glue|dot|pad/i.test(id)) || nodeIds[1] || rimNode;
  const padcNode = nodeIds.find(id => /padc|seat/i.test(id)) || nodeIds[2] || rimNode;
  const objNode = objectsNodeId || nodeIds.find(id => /object|skew|lid/i.test(id)) || rimNode;
  const unwNode = unweldNodeId || nodeIds.find(id => /unweld|weld/i.test(id)) || rimNode;

  const anchored = [];
  const byId = new Map();

  for (const item of arr(rawTaggedObjects)) {
    const obj = item.obj || item;
    const sourceNodeId = item.sourceNodeId || obj.nodeId || rimNode;
    const id = String(obj.id || '');
    const mPos = id.match(/^(left|middle|right)_(.+)$/i);
    const mSide = id.match(/^(lid|pkg)-(top|bottom|left|right)(-support)?$/i);

    // Prefer first-class platform instanceId / slot; fall back to legacy positional prefixes only for historical runs
    const explicitInstanceId = (typeof obj.instanceId === 'string' && obj.instanceId.trim())
      ? obj.instanceId.trim()
      : (typeof obj.slot?.id === 'string' && obj.slot.id.trim() ? obj.slot.id.trim() : null);
    let instanceId = explicitInstanceId
      || (mPos ? mPos[1].toLowerCase() : (mSide ? mSide[2].toLowerCase() : 'default'));
    // Separate WorkpieceInstance identity (workpieceId) from intra-workpiece sub-feature/side (instanceId)
    const workpieceId = explicitInstanceId || (mPos ? mPos[1].toLowerCase() : 'main');
    const slot = (obj.slot && typeof obj.slot === 'object' && obj.slot.id) ? clone(obj.slot) : null;
    const instanceCondition = (obj.instanceCondition && typeof obj.instanceCondition === 'object' && typeof obj.instanceCondition.evaluable === 'boolean') ? clone(obj.instanceCondition) : null;
    const pose = (obj.pose && typeof obj.pose === 'object' && num(obj.pose.x) != null && num(obj.pose.y) != null) ? clone(obj.pose) : null;
    let tail = mPos ? mPos[2] : id;
    if (!mPos && explicitInstanceId) {
      if (id.startsWith(`${explicitInstanceId}_`)) tail = id.slice(explicitInstanceId.length + 1);
      else if (id.startsWith(`${explicitInstanceId}-`)) tail = id.slice(explicitInstanceId.length + 1);
    }

    let checkId = obj.checkId || null;
    let nodeId = sourceNodeId;
    let role = obj.role || 'geometry';
    let closed = Boolean(obj.closed);

    // Lid-Pkg overlays
    if (/^lid-inner-edge$/i.test(id)) {
      checkId = 'chk_weld_ring_bright';
      nodeId = unwNode;
      role = 'datum';
      closed = true;
    } else if (/^lid-weld-outer$/i.test(id)) {
      checkId = 'chk_weld_ring_bright';
      nodeId = unwNode;
      role = 'geometry';
      closed = true;
    } else if (/^lid-model$/i.test(id)) {
      checkId = 'chk_lid_clearance';
      nodeId = objNode;
      instanceId = 'model_min';
      role = 'geometry';
      closed = true;
    } else if (/^pkg-model$/i.test(id)) {
      checkId = 'chk_lid_clearance';
      nodeId = objNode;
      instanceId = 'model_min';
      role = 'datum';
      closed = true;
    } else if (mSide) {
      const entity = mSide[1].toLowerCase();
      const side = mSide[2].toLowerCase();
      const isSupport = Boolean(mSide[3]);
      checkId = 'chk_lid_clearance';
      nodeId = objNode;
      instanceId = side;
      role = isSupport ? 'support' : (entity === 'pkg' ? 'datum' : 'geometry');
    }
    // PadC overlays
    else if (/^rim$/i.test(tail)) {
      checkId = `gate_${rimNode}`;
      nodeId = rimNode;
      role = 'datum';
      closed = true;
    } else if (/^fitted_(top|left|right)|^bottom$/i.test(tail)) {
      checkId = /top/i.test(tail) ? 'chk_glue_top' : /bottom/i.test(tail) ? 'chk_padc_normal' : 'chk_glue_side';
      nodeId = /bottom/i.test(tail) ? padcNode : rimNode;
      role = 'datum';
    } else if (/^pad[ab]$/i.test(tail)) {
      checkId = 'chk_glue_radius';
      nodeId = glueNode;
      role = 'geometry';
      closed = true;
    } else if (/^pad[ab]_center_top$/i.test(tail)) {
      checkId = 'chk_glue_top';
      nodeId = glueNode;
      role = 'measurement';
    } else if (/^pad[ab]_center_(left|right)$/i.test(tail)) {
      checkId = 'chk_glue_side';
      nodeId = glueNode;
      role = 'measurement';
    } else if (/^seat$/i.test(tail)) {
      checkId = 'chk_padc_normal';
      nodeId = padcNode;
      role = 'geometry';
    } else if (/^normal$/i.test(tail)) {
      checkId = 'chk_padc_normal';
      nodeId = padcNode;
      role = 'measurement';
    }

    const subFeature = /padA/i.test(tail) ? 'padA' : /padB/i.test(tail) ? 'padB' : /seat|normal/i.test(tail) ? 'padC' : null;
    const ov = {
      id,
      type: obj.type || 'polyline',
      label: obj.label || id,
      checkId,
      nodeId,
      workpieceId,
      instanceId,
      ...(slot ? {slot} : {}),
      ...(instanceCondition ? {instanceCondition} : {}),
      ...(pose ? {pose} : {}),
      subFeature,
      role,
      closed,
      geometry: clone(obj.geometry),
    };
    anchored.push(ov);
    byId.set(id, ov);
  }

  // Synthesize crisp 2-point clearance callout connectors between pkg-{side} and lid-{side}
  for (const side of ['top', 'bottom', 'left', 'right']) {
    const lidOv = byId.get(`lid-${side}`);
    const pkgOv = byId.get(`pkg-${side}`);
    if (!lidOv || !pkgOv) continue;
    const pLid = segmentMidpoint(lidOv.geometry?.points);
    const pPkg = segmentMidpoint(pkgOv.geometry?.points);
    if (!pLid || !pPkg) continue;
    anchored.push({
      id: `clearance-${side}`,
      type: 'polyline',
      label: `${SIDE_LABELS[side]} 余量`,
      checkId: 'chk_lid_clearance',
      nodeId: objNode,
      workpieceId: lidOv.workpieceId || 'main',
      instanceId: side,
      subFeature: null,
      role: 'measurement',
      closed: false,
      geometry: {points: [[pPkg.x, pPkg.y], [pLid.x, pLid.y]]},
    });
  }

  return anchored;
}

function normalizeInstanceLabel(pos, sub) {
  const p = (!pos || pos === 'default') ? '工件' : String(pos);
  return sub ? `${p} · ${sub}` : p;
}

function buildWorkpiecesForSample({
  img,
  runsByNode,
  anchoredOverlays,
  perCheckValues,
  checks,
  gateNode,
  hasPadMeasurements,
  multiplicityHint,
}) {
  // Overlay metadata index per workpieceId
  const ovMetaByWp = new Map();
  for (const ov of arr(anchoredOverlays)) {
    const wpId = ov.workpieceId;
    if (!wpId || wpId === 'main') continue;
    if (!ovMetaByWp.has(wpId)) {
      ovMetaByWp.set(wpId, {
        slot: ov.slot || null,
        instanceCondition: ov.instanceCondition || null,
        pose: ov.pose || null,
        overlayIds: [],
      });
    }
    const meta = ovMetaByWp.get(wpId);
    meta.overlayIds.push(ov.id);
    if (!meta.slot && ov.slot) meta.slot = ov.slot;
    if (!meta.instanceCondition && ov.instanceCondition) meta.instanceCondition = ov.instanceCondition;
    if (!meta.pose && ov.pose) meta.pose = ov.pose;
  }

  // Case 1: Explicit generic multi-workpiece array on any node run (result.workpieces / result.instances)
  const wpRun = [...runsByNode.values()].find(r => Array.isArray(r?.result?.workpieces) || Array.isArray(r?.result?.instances));
  const rawWps = wpRun ? arr(wpRun.result.workpieces || wpRun.result.instances) : [];
  if (rawWps.length > 0) {
    const built = rawWps.map((raw, idx) => {
      const wpId = String(raw.instanceId || raw.slot?.id || raw.id || `wp-${String(idx + 1).padStart(2, '0')}`);
      const ovMeta = ovMetaByWp.get(wpId);
      const slot = raw.slot || ovMeta?.slot || null;
      const instanceCondition = raw.instanceCondition || ovMeta?.instanceCondition || null;
      const pose = raw.pose || ovMeta?.pose || null;
      const empty = Boolean(raw.empty || raw.status === 'EMPTY');
      const fault = raw.fault && typeof raw.fault === 'object'
        ? {code: raw.fault.code || 'V-INST-FAULT', reason: raw.fault.reason || '单实例执行异常'}
        : (raw.status === 'FAULT' ? {code: raw.faultCode || 'V-INST-FAULT', reason: raw.reason || '单实例执行异常'} : null);
      const label = raw.label || (slot?.id ? `槽位 ${slot.id}` : `工件 #${idx + 1}`);

      const wpValues = {};
      if (raw.valuesByCheck && typeof raw.valuesByCheck === 'object') {
        for (const [cid, rows] of Object.entries(raw.valuesByCheck)) {
          wpValues[cid] = arr(rows).map(r => ({...clone(r), workpieceId: wpId}));
        }
      } else if (raw.metrics && typeof raw.metrics === 'object') {
        for (const chk of arr(checks)) {
          if (chk.kind === 'gate') {
            wpValues[chk.id] = [{
              instanceId: wpId,
              workpieceId: wpId,
              label: slot?.id ? `${slot.id} 定位` : `${label} 定位`,
              value: empty ? 0 : 1,
              status: empty ? 'NOT_FOUND' : 'MEASURED',
              evidence: empty ? '空槽位' : '定位通过',
            }];
            continue;
          }
          const rawVal = raw.metrics[chk.id] ?? raw.metrics[chk.quantityId];
          if (rawVal === undefined) continue;
          if (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
            wpValues[chk.id] = [{
              instanceId: rawVal.instanceId || wpId,
              workpieceId: wpId,
              label: rawVal.label || chk.title,
              value: num(rawVal.value),
              status: rawVal.status || (num(rawVal.value) != null ? 'MEASURED' : 'NOT_FOUND'),
              evidence: rawVal.evidence || null,
              overlayId: rawVal.overlayId || ovMeta?.overlayIds?.[0] || null,
            }];
          } else {
            wpValues[chk.id] = [{
              instanceId: wpId,
              workpieceId: wpId,
              label: chk.title,
              value: num(rawVal),
              status: num(rawVal) != null ? 'MEASURED' : 'NOT_FOUND',
              overlayId: ovMeta?.overlayIds?.[0] || null,
            }];
          }
        }
      }

      return {
        instanceId: wpId,
        label,
        ...(slot ? {slot: clone(slot)} : {}),
        ...(instanceCondition ? {instanceCondition: clone(instanceCondition)} : {}),
        ...(pose ? {pose: clone(pose)} : {}),
        ...(empty ? {empty: true} : {}),
        ...(fault ? {fault} : {}),
        valuesByCheck: wpValues,
      };
    });

    // Also fill frame-level perCheckValues from workpieces if empty so legacy summaries work
    for (const chk of arr(checks)) {
      if (arr(perCheckValues[chk.id]).length) continue;
      const merged = [];
      for (const wp of built) {
        if (wp.empty || wp.fault || wp.instanceCondition?.evaluable === false) continue;
        for (const r of arr(wp.valuesByCheck[chk.id])) {
          merged.push({
            ...clone(r),
            instanceId: `${wp.instanceId}::${r.instanceId || chk.id}`,
            workpieceId: wp.instanceId,
            label: `${wp.label}${r.label && r.label !== chk.title ? ` · ${r.label}` : ''}`,
          });
        }
      }
      if (merged.length) perCheckValues[chk.id] = merged;
    }
    return built;
  }

  // Case 2: Legacy PadC multi-crystal measurements lifted into independent WorkpieceInstance records
  if (hasPadMeasurements) {
    const wpIds = [];
    const seen = new Set();
    for (const rows of Object.values(perCheckValues)) {
      for (const r of arr(rows)) {
        const g = r.group;
        if (!g || seen.has(g)) continue;
        seen.add(g);
        wpIds.push(g);
      }
    }
    if (wpIds.length > 0) {
      return wpIds.map((wpId, idx) => {
        const ovMeta = ovMetaByWp.get(wpId);
        const wpValues = {};
        if (gateNode) {
          wpValues[`gate_${gateNode.id}`] = [{
            instanceId: wpId,
            workpieceId: wpId,
            group: wpId,
            label: '亮框定位',
            value: 1,
            status: 'MEASURED',
            evidence: 'Kovar 亮框闭合',
          }];
        }
        for (const [cid, rows] of Object.entries(perCheckValues)) {
          if (cid.startsWith('gate_')) continue;
          const own = arr(rows).filter(r => r.group === wpId).map(r => ({
            ...clone(r),
            workpieceId: wpId,
            label: r.subFeature ? `${r.subFeature}` : r.label,
          }));
          if (own.length) wpValues[cid] = own;
        }
        return {
          instanceId: wpId,
          label: `工件 #${idx + 1} (${wpId})`,
          ...(ovMeta?.slot ? {slot: clone(ovMeta.slot)} : {}),
          ...(ovMeta?.instanceCondition ? {instanceCondition: clone(ovMeta.instanceCondition)} : {}),
          ...(ovMeta?.pose ? {pose: clone(ovMeta.pose)} : {}),
          valuesByCheck: wpValues,
        };
      });
    }
  }

  // Case 3: Structured-layer-only explicit multi-workpiece instances (e.g. 20 tray slots or microscope specimens)
  if (ovMetaByWp.size > 1 || (multiplicityHint?.mode && multiplicityHint.mode !== 'single' && ovMetaByWp.size >= 1)) {
    const ordered = [...ovMetaByWp.entries()].sort((a, b) => {
      const sa = a[1].slot, sb = b[1].slot;
      if (sa && sb) {
        if (num(sa.index) != null && num(sb.index) != null) return sa.index - sb.index;
        if (num(sa.row) != null && num(sb.row) != null && sa.row !== sb.row) return sa.row - sb.row;
        if (num(sa.col) != null && num(sb.col) != null) return sa.col - sb.col;
      }
      return a[0].localeCompare(b[0]);
    });
    return ordered.map(([wpId, meta], idx) => ({
      instanceId: wpId,
      label: meta.slot?.id ? `槽位 ${meta.slot.id}` : `工件 #${idx + 1}`,
      ...(meta.slot ? {slot: clone(meta.slot)} : {}),
      ...(meta.instanceCondition ? {instanceCondition: clone(meta.instanceCondition)} : {}),
      ...(meta.pose ? {pose: clone(meta.pose)} : {}),
      valuesByCheck: {},
    }));
  }

  // Case 4: Single workpiece per frame (e.g. Lid-Pkg)
  return [{
    instanceId: 'main',
    label: img?.name || '主工件',
    valuesByCheck: clone(perCheckValues),
  }];
}

/**
 * Build a structured Classification Flow Contract (`contracts.classification`) so the
 * Factory HMI renders a live interactive Classification Decision Diagram (`分类判定图`).
 */
function buildClassificationContract(scheme, {hasWeldChecks, hasClearanceChecks}) {
  const spec = scheme?.classificationSpec;
  const hasProductClasses = arr(spec?.categories).some(c => c.quality === 'good' || c.quality === 'bad');
  if (!spec || !hasProductClasses) {
    return {
      mode: 'metrology',
      id: 'metrology-ok-ng-fault',
      categories: [
        {id: 'OK', label: '合格 (全部量测项在公差内)', quality: 'good'},
        {id: 'NG', label: '不良 (任一量测项超差或未检出)', quality: 'bad'},
      ],
      rules: [
        {
          id: 'metrology_ng',
          priority: 1,
          categoryId: 'NG',
          categoryLabel: '不良 (NG)',
          quality: 'bad',
          defectLabels: ['尺寸超差 / 特征未检出'],
          summary: '任一已启用公差的量测项超差 (NG) 或关键特征未检出',
          checkIds: [],
          when: {anyCheckStatus: ['NG', 'NOT_FOUND']},
        },
        {
          id: 'metrology_ok',
          priority: 2,
          categoryId: 'OK',
          categoryLabel: '合格 (OK)',
          quality: 'good',
          defectLabels: [],
          summary: '前置定位通过，且全部启用公差的量测项均在 [LSL, USL] 范围内',
          checkIds: [],
          when: {allChecksPass: true},
        },
      ],
      fallbackCategoryId: 'NG',
      faultExit: 'FAULT',
      provenance: [],
    };
  }

  const catById = new Map(arr(spec.categories).map(c => [c.id, c]));
  const priorityOrder = arr(spec.conflicts?.priority);
  const sortedRules = arr(spec.rules).slice().sort((a, b) => {
    const ia = priorityOrder.indexOf(a.id);
    const ib = priorityOrder.indexOf(b.id);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
  });

  const metricToChecks = {
    unweldedSupported: hasWeldChecks ? ['chk_weld_ring_bright', 'chk_weld_side_bright', 'chk_weld_contrast'] : [],
    weldedSupported: hasWeldChecks ? ['chk_weld_ring_bright', 'chk_weld_side_bright', 'chk_weld_contrast'] : [],
    skewSupported: hasClearanceChecks ? ['chk_lid_clearance'] : [],
    containedSupported: hasClearanceChecks ? ['chk_lid_clearance'] : [],
  };

  const describeClause = clause => {
    if (!clause) return '';
    if (Array.isArray(clause.all)) return clause.all.map(describeClause).filter(Boolean).join(' 且 ');
    if (Array.isArray(clause.any)) return clause.any.map(describeClause).filter(Boolean).join(' 或 ');
    if (clause.metric) {
      const m = clause.metric;
      const eq = clause.equals;
      if (m === 'unweldedSupported') return eq ? '焊缝亮带/对比度不达标' : '非未焊';
      if (m === 'weldedSupported') return eq ? '四侧焊缝亮带完整达标' : '未达已焊门槛';
      if (m === 'skewSupported') return eq ? '盖板余量低于容差下限 (越界)' : '无盖板越界';
      if (m === 'containedSupported') return eq ? '盖板完整在底座容差内' : '未确认包含';
      return `${m} = ${String(eq)}`;
    }
    return '';
  };

  const collectClauseMetrics = (clause, acc = new Set()) => {
    if (!clause) return acc;
    if (Array.isArray(clause.all)) clause.all.forEach(c => collectClauseMetrics(c, acc));
    if (Array.isArray(clause.any)) clause.any.forEach(c => collectClauseMetrics(c, acc));
    if (clause.metric) acc.add(clause.metric);
    return acc;
  };

  const rules = sortedRules.map((r, idx) => {
    const cat = catById.get(r.categoryId);
    const metrics = [...collectClauseMetrics(r.when)];
    const checkIds = [...new Set(metrics.flatMap(m => metricToChecks[m] || []))];
    return {
      id: r.id,
      priority: idx + 1,
      categoryId: r.categoryId,
      categoryLabel: cat?.label || r.categoryId,
      quality: cat?.quality || 'bad',
      defectLabels: arr(r.defectLabels),
      summary: describeClause(r.when) || arr(r.evidence).map(e => e.label).join('；'),
      evidenceLabels: arr(r.evidence).map(e => e.label).filter(Boolean),
      checkIds,
      when: clone(r.when),
    };
  });

  return {
    mode: 'classification',
    id: spec.id || 'classification-spec',
    categories: arr(spec.categories).map(c => ({
      id: c.id,
      label: c.label || c.id,
      quality: c.quality || 'undetermined',
    })),
    rules,
    fallbackCategoryId: spec.coverage?.fallbackCategoryId || 'UNKNOWN',
    faultExit: spec.fault?.exit || 'FAULT',
    provenance: arr(spec.provenance).map(p => p.ref).filter(Boolean),
  };
}

/**
 * Compile an AgentCV Studio project into an immutable, self-documenting
 * offline Factory Bundle (`agentcv-factory-bundle-1`).
 */
export function compileFactoryBundle(projectData, {
  version = '1.0.0',
  targetPlatform = 'universal',
  imageResolver = null,
  projectPath = null,
} = {}) {
  const data = projectData?.data || projectData || {};
  const scheme = data.purposeScheme || {};
  const graph = scheme.operatorGraph || {nodes: [], edges: []};
  const nodes = arr(graph.nodes);
  const edges = arr(graph.edges);
  const {order, deps} = topoSortNodes(nodes, edges);
  const uState = understandingState(data);
  const ontology = uState.current?.content || uState.pending?.content || null;
  const calibration = detectCalibrationScale(ontology);

  const {byImageId} = resolveImageExecutionMap(data);

  // Collect representative latest run per node for parameter & schema inspection
  const latestRunByNode = new Map();
  for (const r of arr(data.algorithmRuns)) {
    if (r.schemeNodeId) latestRunByNode.set(r.schemeNodeId, r);
  }

  const orderedNodes = order.map(id => nodes.find(n => n.id === id)).filter(Boolean);
  const pipelineNodes = orderedNodes.map((n, idx) => {
    const dependsOn = deps.get(n.id) || [];
    const hasDownstream = edges.some(e => e.from === n.id);
    const mergedParams = mergeDeepObjects(
      mergeDeepObjects(n.params || {}, n.parameters || {}),
      latestRunByNode.get(n.id)?.parameters || {},
    );
    return {
      id: n.id,
      title: n.title || n.name || n.id,
      dependsOn,
      isGate: dependsOn.length === 0 && hasDownstream,
      order: idx,
      language: n.language || (n.rustSource ? 'rust' : 'python'),
      params: mergedParams,
      documentation: nodeDocumentation(n).text,
      parameterGuide: normalizeParameterGuide(n.parameterGuide),
    };
  });

  const nodeIds = pipelineNodes.map(n => n.id);
  const gateNode = pipelineNodes.find(n => n.isGate) || pipelineNodes[0] || null;
  const glueNode = pipelineNodes.find(n => /glue|dot/i.test(n.id)) || pipelineNodes[1] || gateNode;
  const padcNode = pipelineNodes.find(n => /padc|seat/i.test(n.id)) || pipelineNodes[2] || gateNode;

  // Detect real domain capabilities from executed runs across images
  const allRuns = arr(data.algorithmRuns);
  const padReportRun = allRuns.findLast(r => r.schemeNodeId === 'report' && arr(r.result?.measurements).length)
    || allRuns.findLast(r => arr(r.result?.measurements).length);
  const hasPadMeasurements = arr(padReportRun?.result?.measurements)
    .some(m => m.radius_px !== undefined || m.center_to_top_px !== undefined || m.normal_distance_px !== undefined);

  const unweldSampleRun = allRuns.findLast(r => r.result?.ringBrightFraction !== undefined || r.result?.sidesBrightFraction);
  const objectsSampleRun = allRuns.findLast(r => r.result?.clearance || r.result?.modelClearance);
  const sharedPrepSampleRun = allRuns.findLast(r => r.result?.shared_data?.areaPx !== undefined);

  const unweldNodeId = unweldSampleRun?.schemeNodeId || pipelineNodes.find(n => /unweld|weld/i.test(n.id))?.id || null;
  const objectsNodeId = objectsSampleRun?.schemeNodeId || pipelineNodes.find(n => /object|skew/i.test(n.id))?.id || null;
  const hasWeldChecks = Boolean(unweldSampleRun);
  const hasClearanceChecks = Boolean(objectsSampleRun);

  const tunableParams = buildTunableParams(orderedNodes, latestRunByNode, ontology);
  const alarmCatalog = buildAlarmCatalog(ontology, pipelineNodes);

  // Build structured Check definitions (Gate -> Dependent Measurements with REAL thresholds)
  const checks = [];
  const ontQuantities = arr(ontology?.quantities);
  const findOntQty = pattern => ontQuantities.find(q => pattern.test(`${q.id} ${q.name}`));

  if (gateNode) {
    if (sharedPrepSampleRun) {
      const minArea = num(sharedPrepSampleRun.result?.shared_data?.minAreaPx)
        ?? num(sharedPrepSampleRun.parameters?.search?.minAreaPx)
        ?? 50000;
      checks.push({
        id: `gate_${gateNode.id}`,
        kind: 'gate',
        nodeId: gateNode.id,
        dependsOnNodeIds: [],
        title: gateNode.title || '主工件定位与预处理',
        displayKind: 'gate',
        unit: 'px²',
        scaleFactor: 1,
        specEnabled: true,
        lsl: minArea,
        usl: null,
        description: '提取主工件轮廓与外接框；未检出或面积不足时暂停下游检测。',
        tunableParamPaths: tunableParams.filter(t => t.nodeId === gateNode.id).map(t => t.paramPath),
      });
    } else if (hasPadMeasurements) {
      checks.push({
        id: `gate_${gateNode.id}`,
        kind: 'gate',
        nodeId: gateNode.id,
        dependsOnNodeIds: [],
        title: gateNode.title || '动态工件定位与发现',
        aboutOntologyId: arr(ontology?.objects).find(o => /kovar|框|封装/i.test(o.name))?.id || null,
        displayKind: 'gate',
        unit: '件',
        scaleFactor: 1,
        specEnabled: true,
        lsl: 1,
        usl: null,
        description: '自动定位视野内所有晶振工件与基准内缘；未检出有效目标时暂停下游检测。',
        tunableParamPaths: tunableParams.filter(t => t.nodeId === gateNode.id).map(t => t.paramPath),
      });
    } else {
      checks.push({
        id: `gate_${gateNode.id}`,
        kind: 'gate',
        nodeId: gateNode.id,
        dependsOnNodeIds: [],
        title: gateNode.title || '前置工件定位',
        displayKind: 'gate',
        unit: '项',
        scaleFactor: 1,
        specEnabled: true,
        lsl: 1,
        usl: null,
        description: '前置定位通过后方可执行下游量测与分类判断。',
        tunableParamPaths: tunableParams.filter(t => t.nodeId === gateNode.id).map(t => t.paramPath),
      });
    }
  }

  if (hasWeldChecks) {
    const th = unweldSampleRun.result?.thresholds || unweldSampleRun.parameters?.decision || {};
    const minRingPct = round((num(th.minRingBrightFrac) ?? 0.35) * 100, 1);
    const minSidePct = round((num(th.minSideBrightFrac) ?? 0.20) * 100, 1);
    const minDelta = round(num(th.minRingContrastDelta) ?? 35, 1);

    checks.push(
      {
        id: 'chk_weld_ring_bright',
        kind: 'measurement',
        nodeId: unweldNodeId || gateNode?.id || 'unweld_analysis',
        dependsOnNodeIds: gateNode && gateNode.id !== unweldNodeId ? [gateNode.id] : [],
        title: '焊缝环带亮带占比',
        quantityId: 'weld_ring_bright',
        displayKind: 'scalar',
        unit: '%',
        scaleFactor: 1,
        stepSize: 1,
        specEnabled: true,
        lsl: minRingPct,
        usl: null,
        ruleRole: 'weld',
        description: `动态焊缝环带（外扩 5~30 px）内亮像素占比须 ≥ ${minRingPct}%；低于下限即支持判定「未焊 (UNWELDED)」。`,
        tunableParamPaths: tunableParams
          .filter(t => t.nodeId === unweldNodeId && ['minRingBrightFrac', 'contrastOffset'].includes(t.key))
          .map(t => t.paramPath),
      },
      {
        id: 'chk_weld_side_bright',
        kind: 'measurement',
        nodeId: unweldNodeId || gateNode?.id || 'unweld_analysis',
        dependsOnNodeIds: gateNode && gateNode.id !== unweldNodeId ? [gateNode.id] : [],
        title: '四侧焊缝亮带占比 (最弱边)',
        quantityId: 'weld_min_side_bright',
        displayKind: 'scalar',
        unit: '%',
        scaleFactor: 1,
        stepSize: 1,
        specEnabled: true,
        lsl: minSidePct,
        usl: null,
        ruleRole: 'weld',
        description: `上/下/左/右四侧焊缝亮带占比须全部 ≥ ${minSidePct}%；任一侧缺失即支持判定「未焊 (UNWELDED)」。`,
        tunableParamPaths: tunableParams
          .filter(t => t.nodeId === unweldNodeId && ['minSideBrightFrac', 'contrastOffset'].includes(t.key))
          .map(t => t.paramPath),
      },
      {
        id: 'chk_weld_contrast',
        kind: 'measurement',
        nodeId: unweldNodeId || gateNode?.id || 'unweld_analysis',
        dependsOnNodeIds: gateNode && gateNode.id !== unweldNodeId ? [gateNode.id] : [],
        title: '焊缝环带内外对比差 ΔI',
        quantityId: 'weld_contrast_delta',
        displayKind: 'scalar',
        unit: 'gray',
        scaleFactor: 1,
        stepSize: 2,
        specEnabled: true,
        lsl: minDelta,
        usl: null,
        ruleRole: 'weld',
        description: `焊缝环带平均灰度相对盖板内腔中位灰度的亮度差须 ≥ ${minDelta} gray；偏低说明缺乏金属反光焊缝。`,
        tunableParamPaths: tunableParams
          .filter(t => t.nodeId === unweldNodeId && ['minRingContrastDelta'].includes(t.key))
          .map(t => t.paramPath),
      },
    );
  }

  if (hasClearanceChecks) {
    const tolPx = num(objectsSampleRun.parameters?.decision?.pixelTolerancePx)
      ?? Math.abs(num(arr(objectsSampleRun.result?.boundaryChecks).find(b => b.id === 'model_clearance')?.threshold?.minimumPx) ?? 4);
    const lslPx = round(-Math.abs(tolPx), 1);

    checks.push(
      {
        id: 'chk_lid_clearance',
        kind: 'measurement',
        nodeId: objectsNodeId || gateNode?.id || 'objects',
        dependsOnNodeIds: gateNode && gateNode.id !== objectsNodeId ? [gateNode.id] : [],
        title: '盖板-底座四侧余量 (歪斜越界)',
        quantityId: 'model_clearance',
        displayKind: 'linear',
        unit: 'px',
        scaleFactor: 1,
        stepSize: 0.5,
        specEnabled: true,
        lsl: lslPx,
        usl: null,
        ruleRole: 'clearance',
        description: `盖板四侧边界相对底座外缘的内缩余量（正值=底座包住盖板，负值=盖板越出底座）；低于 ${lslPx} px 判定「歪斜 (SKEW)」。`,
        tunableParamPaths: tunableParams
          .filter(t => t.nodeId === objectsNodeId && ['pixelTolerancePx'].includes(t.key))
          .map(t => t.paramPath),
      },
      {
        id: 'chk_pkg_model_quality',
        kind: 'measurement',
        nodeId: objectsNodeId || gateNode?.id || 'objects',
        dependsOnNodeIds: gateNode && gateNode.id !== objectsNodeId ? [gateNode.id] : [],
        title: '盖板模型边缘拟合残差',
        quantityId: 'coherent_model_quality',
        displayKind: 'scalar',
        unit: 'px',
        scaleFactor: 1,
        stepSize: 0.5,
        specEnabled: false, // Diagnostic monitor check (upper bound 5.0 px)
        lsl: null,
        usl: 5.0,
        ruleRole: 'diagnostic',
        description: '四侧实测边缘点到正交圆角矩形模型的法向拟合残差（监控项，参考上限 5.0 px）。',
        tunableParamPaths: [],
      },
    );
  }

  if (hasPadMeasurements) {
    const scale = calibration.factor;
    const unit = calibration.unit;
    const qRadius = findOntQty(/radius|半径/i);
    const qTop = findOntQty(/top|上内缘/i);
    const qSide = findOntQty(/side|同侧/i);
    const qPadc = findOntQty(/padc|normal|法向/i);

    const hasGlueRimEvidence = arr(data.algorithmRuns).some(r =>
      arr(r.artifacts?.find(a => a.type === 'json' && a.id === 'dots')?.data?.rows)
        .some(row => row?.measured === true && (row?.center_to_rim?.top || row?.center_to_rim?.left || row?.center_to_rim?.right))
      || arr(r.result?.measurements).some(m => m?.metricId === 'center-to-top' || m?.metricId === 'center-to-side'),
    );

    checks.push(
      {
        id: 'chk_glue_top',
        ...(hasGlueRimEvidence ? {measurementMetricId: 'center-to-top', measurementGeometry: 'normal-segment'} : {}),
        kind: 'measurement',
        nodeId: glueNode?.id || 'glue',
        dependsOnNodeIds: gateNode ? [gateNode.id] : [],
        title: '胶点质心至上内缘垂距',
        quantityId: qTop?.id || 'qty_glue_center_to_top',
        aboutOntologyId: qTop?.id || null,
        displayKind: 'linear',
        unit,
        scaleFactor: scale,
        specEnabled: true,
        lsl: round(65 * scale, 1),
        usl: round(85 * scale, 1),
        ...fieldDescriptionProps(qTop?.description, '测量导电胶点质心到上内缘直边的垂直距离。'),
        tunableParamPaths: tunableParams.filter(t => t.nodeId === glueNode?.id).map(t => t.paramPath),
      },
      {
        id: 'chk_glue_side',
        ...(hasGlueRimEvidence ? {measurementMetricId: 'center-to-side', measurementGeometry: 'normal-segment'} : {}),
        kind: 'measurement',
        nodeId: glueNode?.id || 'glue',
        dependsOnNodeIds: gateNode ? [gateNode.id] : [],
        title: '胶点质心至同侧内缘垂距',
        quantityId: qSide?.id || 'qty_glue_center_to_side',
        aboutOntologyId: qSide?.id || null,
        displayKind: 'linear',
        unit,
        scaleFactor: scale,
        specEnabled: true,
        lsl: round(68 * scale, 1),
        usl: round(88 * scale, 1),
        ...fieldDescriptionProps(qSide?.description, '测量导电胶点质心到同侧内缘直边的垂直距离。'),
        tunableParamPaths: tunableParams.filter(t => t.nodeId === glueNode?.id).map(t => t.paramPath),
      },
      {
        id: 'chk_glue_radius',
        measurementMetricId: 'equivalent-radius',
        measurementGeometry: 'area-equivalent-circle',
        kind: 'measurement',
        nodeId: glueNode?.id || 'glue',
        dependsOnNodeIds: gateNode ? [gateNode.id] : [],
        title: '导电胶点等效半径',
        quantityId: qRadius?.id || 'qty_glue_equiv_radius',
        aboutOntologyId: qRadius?.id || null,
        displayKind: 'scalar',
        unit,
        scaleFactor: scale,
        specEnabled: false,
        lsl: round(30 * scale, 1),
        usl: round(46 * scale, 1),
        ...fieldDescriptionProps(qRadius?.description, '按胶点封闭面积换算的等效半径（默认仅监控，可按需开启公差判定）。'),
        tunableParamPaths: tunableParams.filter(t => t.nodeId === glueNode?.id).map(t => t.paramPath),
      },
      {
        id: 'chk_padc_normal',
        measurementMetricId: 'normal-distance',
        measurementGeometry: 'normal-segment',
        kind: 'measurement',
        nodeId: padcNode?.id || 'padc',
        dependsOnNodeIds: gateNode ? [gateNode.id] : [],
        title: 'padC 枕座至下内缘法向距',
        quantityId: qPadc?.id || 'qty_padc_normal_distance',
        aboutOntologyId: qPadc?.id || null,
        displayKind: 'linear',
        unit,
        scaleFactor: scale,
        specEnabled: true,
        lsl: round(30 * scale, 1),
        usl: round(45 * scale, 1),
        ...fieldDescriptionProps(qPadc?.description, '测量 padC 枕座中心到下内缘直边的法向距离。'),
        tunableParamPaths: tunableParams.filter(t => t.nodeId === padcNode?.id).map(t => t.paramPath),
      },
    );
  }

  // Generic fallback for any future project without PadC / Lid-Pkg specific keys
  if (!hasPadMeasurements && !hasWeldChecks && !hasClearanceChecks) {
    const seenCheckIds = new Set(checks.map(c => c.id));
    const checkDefRun = arr(data.algorithmRuns).find(r => Array.isArray(r?.result?.checkDefs));
    for (const def of arr(checkDefRun?.result?.checkDefs)) {
      if (!def?.id || seenCheckIds.has(def.id)) continue;
      seenCheckIds.add(def.id);
      const defNodeId = def.nodeId || pipelineNodes.at(-1)?.id || 'report';
      checks.push({
        id: def.id,
        kind: def.kind || 'measurement',
        nodeId: defNodeId,
        dependsOnNodeIds: Array.isArray(def.dependsOnNodeIds) ? def.dependsOnNodeIds : (gateNode && gateNode.id !== defNodeId ? [gateNode.id] : []),
        title: def.title || def.id,
        quantityId: def.quantityId || def.id,
        aboutOntologyId: def.aboutOntologyId || null,
        displayKind: def.displayKind || 'scalar',
        ...(def.measurementMetricId !== undefined || def.measurementGeometry !== undefined ? {
          measurementMetricId: def.measurementMetricId,
          measurementGeometry: def.measurementGeometry,
        } : {}),
        unit: def.unit || 'px',
        scaleFactor: num(def.scaleFactor) ?? 1,
        specEnabled: def.specEnabled ?? (num(def.lsl) != null || num(def.usl) != null),
        lsl: num(def.lsl),
        usl: num(def.usl),
        ...fieldDescriptionProps(def.description, ''),
        ...(normalizeParameterGuide(def.parameterGuide) ? {parameterGuide: normalizeParameterGuide(def.parameterGuide)} : {}),
        tunableParamPaths: arr(def.tunableParamPaths).length
          ? def.tunableParamPaths
          : tunableParams.filter(t => t.nodeId === defNodeId).map(t => t.paramPath),
      });
    }
    for (const q of ontQuantities) {
      const cid = `chk_${q.id}`;
      if (seenCheckIds.has(cid)) continue;
      seenCheckIds.add(cid);
      const qNodeId = pipelineNodes.at(-1)?.id || 'report';
      checks.push({
        id: cid,
        kind: 'measurement',
        nodeId: qNodeId,
        dependsOnNodeIds: gateNode && gateNode.id !== qNodeId ? [gateNode.id] : [],
        title: q.name,
        quantityId: q.id,
        aboutOntologyId: q.id,
        displayKind: /距|宽|高|长|偏移|gap|dist/i.test(q.name) ? 'linear' : 'scalar',
        unit: q.unit || 'px',
        scaleFactor: 1,
        specEnabled: q.specEnabled ?? (num(q.lsl) != null || num(q.usl) != null),
        lsl: num(q.lsl),
        usl: num(q.usl),
        ...fieldDescriptionProps(q.description, ''),
        tunableParamPaths: tunableParams.filter(t => t.nodeId === qNodeId).map(t => t.paramPath),
      });
    }
  }

  const classification = buildClassificationContract(scheme, {hasWeldChecks, hasClearanceChecks});

  // Build Golden Samples from ALL real executed images (activeImg FIRST, strict imageId matching!)
  const images = arr(data.images);
  const activeImg = images.find(i => i.id === data.activeId) || images[0] || null;

  const candidateImages = [];
  const seenImgIds = new Set();
  if (activeImg) {
    candidateImages.push(activeImg);
    seenImgIds.add(activeImg.id);
  }
  for (const img of images) {
    if (seenImgIds.has(img.id)) continue;
    if (byImageId.has(img.id)) {
      candidateImages.push(img);
      seenImgIds.add(img.id);
    }
  }

  const goldenSamples = [];
  for (const img of candidateImages) {
    const execRec = byImageId.get(img.id);
    const runsByNode = execRec?.runsByNode || new Map();
    const unit = execRec?.unit || null;

    // Collect ONLY layers belonging to THIS exact imageId across ALL matched node runs!
    const rawTaggedLayers = [];
    for (const [nodeId, run] of runsByNode) {
      if (['FAILED', 'FAULT', 'TIMEOUT'].includes(run.status) || run.execution?.status === 'FAULT' || run.result?.valid === false) continue;
      for (const layer of arr(run.structuredLayers)) {
        if (layer.imageId && layer.imageId !== img.id) continue;
        for (const obj of arr(layer.objects)) {
          rawTaggedLayers.push({obj, sourceNodeId: nodeId});
        }
      }
    }
    const anchoredOverlays = anchorOverlayObjects(rawTaggedLayers, {
      nodeIds,
      gateNodeId: gateNode?.id,
      objectsNodeId,
      unweldNodeId,
    });

    const perCheckValues = {};
    let totalCycleMs = 0;
    for (const run of runsByNode.values()) totalCycleMs += num(run.durationMs) || 0;

    // 1. Gate values
    if (gateNode) {
      const gateRun = runsByNode.get(gateNode.id);
      if (sharedPrepSampleRun) {
        const sd = gateRun?.result?.shared_data;
        const areaPx = num(sd?.areaPx);
        const bbox = arr(gateRun?.result?.bbox || sd?.bbox);
        const valid = gateRun ? gateRun.result?.valid !== false && areaPx != null : true;
        perCheckValues[`gate_${gateNode.id}`] = [{
          instanceId: 'main',
          label: '主工件连通面积',
          value: areaPx != null ? Math.round(areaPx) : null,
          status: valid ? 'MEASURED' : 'NOT_FOUND',
          evidence: bbox.length === 4 ? `外接框 ${bbox[2]}×${bbox[3]} px` : '主工件已定位',
        }];
      } else if (hasPadMeasurements) {
        const repRunForGate = runsByNode.get('report') || [...runsByNode.values()].find(r => arr(r.result?.measurements).length);
        const discoveredIds = new Set(
          arr(repRunForGate?.result?.measurements)
            .map(m => m.instanceId || m.slot?.id || m.position)
            .filter(Boolean),
        );
        const gateCount = num(gateRun?.result?.count);
        const detectedCount = gateCount != null && gateCount === 0 ? 0 : discoveredIds.size;
        perCheckValues[`gate_${gateNode.id}`] = [{
          instanceId: 'all',
          label: '视野检出独立工件数',
          value: detectedCount,
          status: detectedCount > 0 ? 'MEASURED' : 'NOT_FOUND',
          evidence: detectedCount > 0
            ? `已动态发现 ${detectedCount} 件独立工件`
            : (gateRun?.result?.issue || '本帧未检出有效工件'),
        }];
      } else {
        const countZero = num(gateRun?.result?.count) === 0;
        const failed = gateRun?.result?.valid === false || countZero;
        perCheckValues[`gate_${gateNode.id}`] = [{
          instanceId: countZero ? 'all' : 'main',
          label: countZero ? '视野检出独立工件数' : '定位状态',
          value: failed ? 0 : 1,
          status: failed ? 'NOT_FOUND' : 'MEASURED',
          evidence: gateRun?.result?.issue || (failed ? '本帧未检出有效工件（前置定位失败）' : '定位通过'),
        }];
      }
    }

    // 2. Weld analysis real values
    if (hasWeldChecks) {
      const unwRun = runsByNode.get(unweldNodeId);
      const ures = unwRun?.result;
      if (ures && ures.ringBrightFraction !== undefined) {
        const ringPct = round(ures.ringBrightFraction * 100, 1);
        perCheckValues.chk_weld_ring_bright = [{
          instanceId: 'ring',
          group: 'ring',
          label: '整环焊缝亮带',
          value: ringPct,
          status: 'MEASURED',
          overlayId: 'lid-weld-outer',
          datumOverlayId: 'lid-inner-edge',
          evidence: `亮像素门槛 ${ures.adaptiveBrightThreshold ?? '—'} · 环带 ${ures.bandPixels ?? '—'} px`,
        }];

        const sbf = ures.sidesBrightFraction || {};
        perCheckValues.chk_weld_side_bright = ['top', 'bottom', 'left', 'right']
          .filter(side => num(sbf[side]) != null)
          .map(side => ({
            instanceId: side,
            group: side,
            label: SIDE_LABELS[side],
            value: round(sbf[side] * 100, 1),
            status: 'MEASURED',
            overlayId: 'lid-weld-outer',
            evidence: `单侧亮带占比 ${(sbf[side] * 100).toFixed(1)}%`,
          }));

        const scd = ures.sidesContrastDelta || {};
        const contrastRows = [{
          instanceId: 'ring',
          group: 'ring',
          label: '整环内外对比差 ΔI',
          value: round(ures.ringContrastDelta, 1),
          status: 'MEASURED',
          overlayId: 'lid-weld-outer',
          evidence: `环带均值 ${round(ures.ringMean, 1)} vs 内腔中位 ${round(ures.interiorMedian, 1)}`,
        }];
        for (const side of ['top', 'bottom', 'left', 'right']) {
          if (num(scd[side]) != null) {
            contrastRows.push({
              instanceId: `side_${side}`,
              group: side,
              label: `${SIDE_LABELS[side]} 对比差 (参考)`,
              value: round(scd[side], 1),
              status: 'MEASURED',
              monitorOnly: true, // Per-side contrast is diagnostic; overall ringContrastDelta drives rule!
              overlayId: 'lid-weld-outer',
            });
          }
        }
        perCheckValues.chk_weld_contrast = contrastRows;
      }
    }

    // 3. Lid-Pkg clearance & model quality real values
    if (hasClearanceChecks) {
      const objRun = runsByNode.get(objectsNodeId);
      const ores = objRun?.result;
      if (ores) {
        const bChecks = arr(ores.boundaryChecks);
        const bClearance = bChecks.find(b => b.id === 'model_clearance');
        const bQuality = bChecks.find(b => b.id === 'coherent_model_quality');
        const bSupport = bChecks.find(b => b.id === 'independent_pkg_support');
        const isNotEvaluated = bClearance?.status === 'NOT_EVALUATED';
        const mc = ores.modelClearance || {};
        const clr = ores.clearance || {};

        if (isNotEvaluated) {
          const reasonDetail = bSupport?.status === 'FAIL'
            ? '底座独立可见边不足'
            : bQuality?.status === 'FAIL'
              ? '模型圆角/质量未收敛（常见于未焊件无亮边）'
              : '越界检查未触发';
          const nomRef = num(mc.nominalPx) != null ? ` · 名义参考 ${round(mc.nominalPx, 1)} px` : '';
          const rows = [{
            instanceId: 'model_min',
            group: 'model_min',
            label: '模型最小余量',
            value: null,
            nominalRef: round(mc.nominalPx, 1),
            status: 'NOT_FOUND',
            overlayId: 'lid-model',
            datumOverlayId: 'pkg-model',
            evidence: `${reasonDetail}${nomRef}`,
          }];
          for (const side of ['top', 'bottom', 'left', 'right']) {
            if (num(clr[side]?.nominal) != null) {
              rows.push({
                instanceId: side,
                group: side,
                label: `${SIDE_LABELS[side]} (未收敛参考)`,
                value: round(clr[side].nominal, 1),
                status: 'MEASURED',
                monitorOnly: true,
                overlayId: `clearance-${side}`,
                datumOverlayId: `pkg-${side}`,
                evidence: `模型未收敛，名义值 ${round(clr[side].nominal, 1)} px`,
              });
            }
          }
          perCheckValues.chk_lid_clearance = rows;
        } else {
          const rows = [];
          const modelMinVal = num(mc.candidateFamilyMinimumPx) ?? num(mc.nominalPx);
          if (modelMinVal != null) {
            rows.push({
              instanceId: 'model_min',
              group: 'model_min',
              label: '模型全局最小余量',
              value: round(modelMinVal, 1),
              status: 'MEASURED',
              overlayId: 'lid-model',
              datumOverlayId: 'pkg-model',
              evidence: num(mc.nominalPx) != null ? `名义最小 ${round(mc.nominalPx, 1)} px` : '模型全局余量',
            });
          }
          for (const side of ['top', 'bottom', 'left', 'right']) {
            const c = clr[side];
            if (num(c?.nominal) != null) {
              rows.push({
                instanceId: side,
                group: side,
                label: SIDE_LABELS[side],
                value: round(c.nominal, 1),
                status: 'MEASURED',
                overlayId: `clearance-${side}`,
                datumOverlayId: `pkg-${side}`,
                evidence: num(c.low) != null && num(c.high) != null
                  ? `边界区间 [${round(c.low, 1)}, ${round(c.high, 1)}] px`
                  : `名义余量 ${round(c.nominal, 1)} px`,
              });
            }
          }
          perCheckValues.chk_lid_clearance = rows;
        }

        // Model fit residual monitor rows
        const resMap = ores.selectedModel?.lid?.normalResidualPx || {};
        const anchors = arr(bSupport?.actual?.anchors).join(' + ') || '—';
        const qRows = ['top', 'bottom', 'left', 'right']
          .filter(side => num(resMap[side]) != null)
          .map(side => ({
            instanceId: side,
            group: side,
            label: `${SIDE_LABELS[side]} 拟合残差`,
            value: round(resMap[side], 2),
            status: 'MEASURED',
            overlayId: `lid-${side}`,
            evidence: `底座可见锚点：${anchors}`,
          }));
        if (qRows.length) perCheckValues.chk_pkg_model_quality = qRows;
      }
    }

    // 4. PadC measurements
    if (hasPadMeasurements) {
      const repRun = runsByNode.get('report') || [...runsByNode.values()].find(r => arr(r.result?.measurements).length);
      const rawMeasurements = arr(repRun?.result?.measurements);
      const scale = calibration.factor;
      perCheckValues.chk_glue_top = [];
      perCheckValues.chk_glue_side = [];
      perCheckValues.chk_glue_radius = [];
      perCheckValues.chk_padc_normal = [];
      for (const m of rawMeasurements) {
        const pos = m.instanceId || m.slot?.id || m.position || 'default';
        const sub = m.pad || '';
        const instKey = `${pos}_${sub}`.toLowerCase();
        const label = normalizeInstanceLabel(pos, sub);
        if (Number.isFinite(m.center_to_top_px)) {
          perCheckValues.chk_glue_top.push({
            instanceId: instKey, group: pos, subFeature: sub, objectId: pos, targetId: sub, label,
            value: round(m.center_to_top_px * scale, 2),
            rawPx: m.center_to_top_px,
            status: 'MEASURED',
            overlayId: `${pos}_${sub}_center_top`,
            datumOverlayId: `${pos}_fitted_top`,
          });
        }
        if (Number.isFinite(m.center_to_side_px)) {
          perCheckValues.chk_glue_side.push({
            instanceId: instKey, group: pos, subFeature: sub, objectId: pos, targetId: sub, label,
            value: round(m.center_to_side_px * scale, 2),
            rawPx: m.center_to_side_px,
            status: 'MEASURED',
            overlayId: `${pos}_${sub}_center_${m.side || (sub === 'padA' ? 'right' : 'left')}`,
            datumOverlayId: `${pos}_fitted_${m.side || (sub === 'padA' ? 'right' : 'left')}`,
          });
        }
        if (Number.isFinite(m.radius_px)) {
          perCheckValues.chk_glue_radius.push({
            instanceId: instKey, group: pos, subFeature: sub, objectId: pos, targetId: sub, label,
            value: round(m.radius_px * scale, 2),
            rawPx: m.radius_px,
            status: 'MEASURED',
            overlayId: `${pos}_${sub}`,
            center: m.center_xy,
          });
        }
        if (Number.isFinite(m.normal_distance_px)) {
          perCheckValues.chk_padc_normal.push({
            instanceId: instKey, group: pos, subFeature: 'padC', objectId: pos, targetId: 'padC', label,
            value: round(m.normal_distance_px * scale, 2),
            rawPx: m.normal_distance_px,
            status: 'MEASURED',
            overlayId: `${pos}_normal`,
            datumOverlayId: `${pos}_bottom`,
            evidence: m.source === 'estimated_dark_ridge' ? '自动暗脊提取' : '参考线校准',
          });
        }
      }
    }

    // Generic producer-defined checks keep their explicit value/geometry identity.
    for (const check of checks) {
      const run = runsByNode.get(check.nodeId);
      const rows = run?.result?.valuesByCheck?.[check.id];
      if (Array.isArray(rows) && !['FAILED', 'FAULT', 'TIMEOUT'].includes(run.status) && run.execution?.status !== 'FAULT') perCheckValues[check.id] = clone(rows);
    }

    const stepEvidence = Object.fromEntries([...runsByNode].map(([nodeId, run]) => [nodeId, {
      runId: run.runId || run.id || null, status: run.status, result: clone(run.result), imageId: img.id,
    }]));
    const measurementChecks = checks.filter(measurementDefinitionValid);
    const measurementNodeIds = new Set(measurementChecks.map(check => check.nodeId));
    const measurementsByNode = new Map([...measurementNodeIds].map(id => [id, runMeasurementEvidence(img, runsByNode.get(id))]));
    for (const check of measurementChecks) {
      const rows = perCheckValues[check.id] ??= [];
      const hasDeclaredRows = Array.isArray(runsByNode.get(check.nodeId)?.result?.valuesByCheck?.[check.id]);
      const evidence = measurementsByNode.get(check.nodeId)?.filter(e => e.metricId === check.measurementMetricId
        && e.kind === check.measurementGeometry && e.unit === measurementUnit(check.unit)) || [];
      for (const e of evidence) {
        const matches = rows.filter(row => row.objectId === e.objectId && row.targetId === e.targetId);
        if (matches.length > 1 || matches[0]?.status === 'NOT_FOUND') continue;
        if (matches.length) {
          const row = matches[0];
          if (hasDeclaredRows && (!Number.isFinite(row.value) || row.value !== e.value
            || (row.unit && measurementUnit(row.unit) !== e.unit))) continue;
          // Legacy reducer values may be rounded independently of their source row.
          // The producer's value is the one paired with the geometry and judged.
          row.value = e.value;
          row.unit = e.unit;
          row.measurementEvidence = e;
        } else if (!hasDeclaredRows) {
          rows.push({instanceId: JSON.stringify([e.objectId, e.targetId]), group: e.objectId,
            subFeature: e.targetId, objectId: e.objectId, targetId: e.targetId, label: e.label || e.targetId,
            value: e.value, unit: e.unit, status: 'MEASURED', measurementEvidence: e});
        }
      }
    }

    // Reverse-anchoring provides presentation context for legacy checks only.
    const checkById = new Map(checks.map(c => [c.id, c]));
    const overlayById = new Map(anchoredOverlays.map(o => [o.id, o]));
    for (const [cid, instList] of Object.entries(perCheckValues)) {
      const chk = checkById.get(cid);
      if (!chk || measurementDefinitionValid(chk)) continue;
      for (const inst of arr(instList)) {
        if (inst.overlayId && overlayById.has(inst.overlayId)) {
          const ov = overlayById.get(inst.overlayId);
          if (!ov.checkId) ov.checkId = cid;
          if (!ov.nodeId && chk.nodeId) ov.nodeId = chk.nodeId;
          if (ov.type === 'measurement') ov.role = 'measurement';
        }
        if (inst.datumOverlayId && overlayById.has(inst.datumOverlayId)) {
          const dov = overlayById.get(inst.datumOverlayId);
          if (!dov.checkId) dov.checkId = cid;
          if (dov.role === 'geometry') dov.role = 'datum';
        }
      }
    }
    const gateCheck = checks.find(c => c.kind === 'gate') || checks[0] || null;
    for (const ov of anchoredOverlays) {
      if (ov.checkId || ov.role === 'support') continue;
      const byNode = checks.find(c => c.nodeId === ov.nodeId && c.kind !== 'gate')
        || checks.find(c => c.nodeId === ov.nodeId);
      if (byNode) {
        ov.checkId = byNode.id;
      } else if ((ov.type === 'roi' || ov.closed) && gateCheck) {
        ov.checkId = gateCheck.id;
      } else if (checks[0]) {
        ov.checkId = checks[0].id;
      }
    }

    // Universal node raster preview extraction (for live operator raster toggle on ANY project)
    const nodePreviewImages = {};
    for (const [nid, run] of runsByNode) {
      const imgArt = arr(run?.artifacts).find(a =>
        a?.type === 'image' && typeof (a.dataURL || a.dataUrl) === 'string' && /^(?:data:image\/|https?:\/\/|blob:|asset:\/\/)/i.test(a.dataURL || a.dataUrl),
      );
      if (imgArt) {
        nodePreviewImages[nid] = {
          artifactId: imgArt.id,
          label: imgArt.label || imgArt.name || imgArt.id,
          dataURL: imgArt.dataURL || imgArt.dataUrl,
        };
      }
    }

    const resolvedUrl = imageResolver ? imageResolver(img) : (img.dataURL || img.dataUrl || null);
    const sha = img.contentSha256 || img.assetRef?.sha256 || null;
    const baseDir = projectPath ? String(projectPath).replace(/\/manifest\.agentcv\.json$/i, '').replace(/\/+$/, '') : null;
    const assetFilePath = (baseDir && sha)
      ? `${baseDir}/assets/${sha}.bmp`
      : (img.source_path || null);
    const recordedCategory = unit?.result?.categoryId
      || (typeof unit?.finalExit === 'string' && unit.finalExit.startsWith('PRODUCT:') ? unit.finalExit.slice(8) : null);
    const expectedCategory = arr(unit?.regression?.expected)[0] || null;

    const workpieces = buildWorkpiecesForSample({
      img,
      runsByNode,
      anchoredOverlays,
      perCheckValues,
      checks,
      gateNode,
      hasPadMeasurements,
      multiplicityHint: scheme?.execution?.multiplicity || null,
    });
    for (const wp of workpieces) {
      if (wp.empty || wp.fault || wp.instanceCondition?.evaluable === false) continue;
      for (const check of measurementChecks) {
        const bound = perCheckValues[check.id]?.filter(row => row.objectId === wp.instanceId && row.measurementEvidence);
        if (!bound?.length) continue;
        const unbound = arr(wp.valuesByCheck[check.id]).filter(row =>
          !bound.some(item => row.targetId === item.targetId || row.instanceId === item.instanceId));
        wp.valuesByCheck[check.id] = [...unbound, ...bound.map(row => ({...row, workpieceId: wp.instanceId, label: row.targetId}))];
      }
    }

    goldenSamples.push({
      id: img.id,
      name: img.name || `sample-${goldenSamples.length + 1}`,
      lotId: recordedCategory ? `DATASET-${recordedCategory}` : 'GOLDEN-REF',
      workpieceSn: img.name || `REF-${goldenSamples.length + 1}`,
      width: img.width || 1280,
      height: img.height || 1024,
      sha256: sha,
      assetFilePath,
      imageUrl: resolvedUrl,
      cycleMs: Math.round(totalCycleMs || 42),
      illuminationMean: round(runsByNode.get(unweldNodeId)?.result?.interiorMedian ?? 168.4, 1),
      recordedCategory,
      expectedCategory,
      valuesByCheck: perCheckValues,
      workpieces,
      overlays: anchoredOverlays,
      stepEvidence,
      ...(Object.keys(nodePreviewImages).length ? {nodePreviewImages} : {}),
    });
  }

  // Infer effective multiplicity when not declared explicitly on scheme
  const inferredMultiplicity = (() => {
    if (scheme?.execution?.multiplicity) return clone(scheme.execution.multiplicity);
    const maxWps = goldenSamples.reduce((m, s) => Math.max(m, arr(s.workpieces).length), 0);
    if (maxWps <= 1) return {mode: 'single', isolateInstanceFailures: true};
    const allSlots = goldenSamples.flatMap(s => arr(s.workpieces).map(w => w.slot).filter(Boolean));
    if (allSlots.length >= maxWps && allSlots.some(sl => Number.isInteger(sl.row) && Number.isInteger(sl.col))) {
      const rows = Math.max(...allSlots.map(sl => (sl.row ?? 0) + 1));
      const cols = Math.max(...allSlots.map(sl => (sl.col ?? 0) + 1));
      return {mode: 'tray-grid', rows, cols, slotOrder: 'row-major', allowEmptySlots: true, isolateInstanceFailures: true};
    }
    return {mode: 'dynamic-multi', ordering: 'reading-order', borderOrOverlapPolicy: 'exclude-from-yield', isolateInstanceFailures: true};
  })();

  const bundleCore = {
    schema: FACTORY_BUNDLE_SCHEMA,
    manifest: {
      bundleId: `bundle-${stableHash({name: data.name, version, nodeIds})}`,
      name: data.name || '未命名视觉配方',
      version,
      plcRecipeNo: 1,
      targetPlatform,
      createdAt: new Date().toISOString(),
      schemeFingerprint: stableHash({nodes: pipelineNodes, edges}),
      understandingRevision: uState.revision || 0,
      calibration,
    },
    pipeline: {
      nodes: pipelineNodes,
      edges: clone(edges),
    },
    contracts: {
      input: {
        slots: [{id: 'primary', width: activeImg?.width || null, height: activeImg?.height || null, channels: 3, bitDepth: 8}],
        multiplicity: inferredMultiplicity,
        maxCycleMs: scheme?.execution?.timingRequirement?.maxUnitMs || 250,
        timingScope: 'triggerToOutput',
      },
      output: {
        plcStates: ['OK', 'NG', 'FAULT'],
        mutuallyExclusive: true,
        faultNeverMapsToNg: true,
        checks,
      },
      classification,
      tunableParams,
      alarmCatalog,
      telemetryTables: TELEMETRY_TABLES_SCHEMA,
      ...(normalizeMachineSpec(data.machineSpec || scheme?.machineSpec) ? {machineSpec: normalizeMachineSpec(data.machineSpec || scheme?.machineSpec)} : {}),
    },
    docs: {
      goal: ontology?.goal || arr(scheme.classificationSpec?.provenance).map(p => p.ref).join('；') || '（未填写项目目标）',
      ontologySummary: ontology ? {
        objects: arr(ontology.objects).map(o => ({id: o.id, name: o.name, description: o.description, state: o.state, observability: o.observability})),
        relations: arr(ontology.relations).map(r => ({id: r.id, name: r.name, predicate: r.predicate, subjectId: r.subjectId, objectId: r.objectId})),
        conditions: arr(ontology.conditions),
        nuisanceFactors: arr(ontology.nuisanceFactors),
        questions: arr(ontology.questions),
        sources: arr(ontology.sources),
      } : null,
      operators: pipelineNodes.map(n => ({id: n.id, title: n.title, language: n.language, documentation: n.documentation})),
      resourceAssets: arr(data.resourceAssets).filter(asset => typeof asset?.sha256 === 'string'
        && /^data:image\/(?:png|jpeg|webp);base64,/.test(asset.dataURL || '')
        && [...pipelineNodes.map(n => n.parameterGuide?.documentation || n.documentation), ...checks.map(c => c.parameterGuide?.documentation || '')]
          .some(documentation => parameterGuideText(documentation).includes(`agentcv-figure:${asset.sha256}`)))
        .map(({sha256, dataURL}) => ({sha256, dataURL})),
    },
    goldenSamples,
  };

  bundleCore.contracts.lintIssues = lintFactoryBundle(bundleCore);

  bundleCore.manifest.bundleFingerprint = stableHash({
    pipeline: bundleCore.pipeline,
    contracts: bundleCore.contracts,
  });

  return bundleCore;
}

/**
 * Detect developer/internal technical tokens that should never appear raw in
 * operator- or field-engineer-facing labels (titles, parameter names, categories).
 */
export function findTechnicalJargonInLabel(label) {
  const s = String(label || '').trim();
  if (!s) return null;
  if (/\b(?:py-fe-[a-z0-9_-]+|run-[a-z0-9_-]{3,}|chk_[a-z0-9_]+|gate_[a-z0-9_]+)\b/i.test(s)) {
    return '包含内部运行或检测项编码';
  }
  if (/\b[a-z][a-z0-9_-]*\.[a-z][a-z0-9_]{2,}\b/.test(s) && !/\.(?:mm|um|μm|px|ms|s|g|kg|v|ma)\b/i.test(s)) {
    return '包含内部点分参数路径';
  }
  if (/\.(?:bmp|png|jpe?g|tiff?|json)\b/i.test(s)) {
    return '包含原始文件名';
  }
  if (/\b(?:BLOCKED_UPSTREAM|NOT_FOUND|SUCCEEDED|FAILED)\b/.test(s)) {
    return '包含未翻译的内部英文状态码';
  }
  if (/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/i.test(s)) {
    return '直接使用代码下划线变量名';
  }
  return null;
}

/**
 * Platform-level Factory Bundle Contract Linter.
 * Prevents cross-node tunable parameter leakage (e.g. showing an upstream gate's
 * Kovar gray threshold inside a downstream glue check), dangling param paths,
 * gradient/ratio unit mismatches, and technical jargon leaking into field UI labels.
 */
export function lintFactoryBundle(bundle) {
  const issues = [];
  const checks = arr(bundle?.contracts?.output?.checks);
  const tunables = arr(bundle?.contracts?.tunableParams);
  const nodes = arr(bundle?.pipeline?.nodes);
  const samples = arr(bundle?.goldenSamples);
  const nodeIds = new Set(nodes.map(n => n.id));
  const tunableByPath = new Map(tunables.map(t => [t.paramPath, t]));

  for (const t of tunables) {
    if (nodes.length && t.nodeId && !nodeIds.has(t.nodeId)) {
      issues.push({
        severity: 'error',
        code: 'TUNABLE_UNKNOWN_NODE',
        path: `contracts.tunableParams.${t.paramPath}`,
        message: `可调参数 ${t.paramPath} 指向不存在的算子节点 ${t.nodeId}。`,
      });
    }
    const k = String(t.key || '');
    if (/grad|gradient|slope/i.test(k) && (t.unit === 'gray' || /灰度阈值/.test(String(t.label || '')))) {
      issues.push({
        severity: 'error',
        code: 'TUNABLE_UNIT_SEMANTIC_MISMATCH',
        path: `contracts.tunableParams.${t.paramPath}`,
        message: `梯度参数 ${t.paramPath} 不得标为绝对灰度阈值或单位 gray（应使用 gray/px 等梯度语义）。`,
      });
    }
  }

  for (const chk of checks) {
    const declaresMeasurement = chk.measurementMetricId !== undefined || chk.measurementGeometry !== undefined;
    if (declaresMeasurement && !measurementDefinitionValid(chk)) {
      issues.push({severity: 'error', code: 'MEASUREMENT_DEFINITION_INVALID', path: `contracts.output.checks.${chk.id}`,
        message: `检测项 ${chk.title || chk.id} 缺少有效量测指标身份或图形类型。`});
    } else if (declaresMeasurement) {
      let validCount = 0;
      let invalidCount = 0;
      for (const sample of samples) {
        for (const instance of arr(sample.valuesByCheck?.[chk.id])) {
          if (!Number.isFinite(instance.value) || instance.status === 'NOT_FOUND') continue;
          if (checkMeasurementEvidence(sample, chk, instance)) { validCount++; continue; }
          invalidCount++;
          issues.push({severity: 'error', code: 'MEASUREMENT_EVIDENCE_INVALID',
            path: `goldenSamples.${sample.id}.valuesByCheck.${chk.id}.${instance.instanceId}`,
            message: `检测项 ${chk.title || chk.id} 的目标 ${instance.label || instance.instanceId} 缺少可核对的同图、同次运行量测几何和计算来源。`});
        }
      }
      if (validCount === 0 && invalidCount === 0) {
        issues.push({severity: 'error', code: 'MEASUREMENT_EVIDENCE_MISSING', path: `contracts.output.checks.${chk.id}`,
          message: `检测项 ${chk.title || chk.id} 尚无可核对的实算量测证据。`});
      }
    }
    if (nodes.length && chk.nodeId && !nodeIds.has(chk.nodeId)) {
      issues.push({
        severity: 'warning',
        code: 'CHECK_NODE_MISSING',
        path: `contracts.output.checks.${chk.id}`,
        message: `检测项 ${chk.id} 指向未知节点 ${chk.nodeId}。`,
      });
    }
    for (const p of arr(chk.tunableParamPaths)) {
      const t = tunableByPath.get(p);
      if (!t) {
        issues.push({
          severity: 'error',
          code: 'TUNABLE_UNKNOWN_PATH',
          path: `contracts.output.checks.${chk.id}.tunableParamPaths`,
          message: `检测项 ${chk.id} 引用了未声明的白名单参数 ${p}。`,
        });
        continue;
      }
      if (chk.nodeId && t.nodeId && t.nodeId !== chk.nodeId) {
        issues.push({
          severity: 'error',
          code: 'TUNABLE_CROSS_NODE_LEAK',
          path: `contracts.output.checks.${chk.id}.tunableParamPaths`,
          message: `检测项 ${chk.id}（归属节点 ${chk.nodeId}）越界绑定了其他节点 ${t.nodeId} 的参数 ${p}（${t.label || t.key}）；每个检测项只应展示所属节点自身的真实参数。`,
        });
      }
    }
  }

  // Visual observability contract across ALL golden samples & ALL projects:
  // 1) No non-support overlay may be left orphaned with checkId == null.
  // 2) Every check & every exposed tunable parameter MUST have visual representation
  //    (anchored vector overlay OR live node raster preview) so tuning ALWAYS reflects on the image!
  const samplesWithVisuals = samples.filter(s =>
    arr(s.overlays).length > 0 || Object.keys(s.nodePreviewImages || {}).length > 0,
  );
  for (const s of samples) {
    const unanchored = arr(s.overlays).filter(o => o.role !== 'support' && !o.checkId);
    if (unanchored.length) {
      issues.push({
        severity: 'error',
        code: 'OVERLAY_UNANCHORED_CHECK',
        path: `goldenSamples.${s.id}.overlays`,
        message: `样本 ${s.name || s.id} 存在 ${unanchored.length} 个未绑定 checkId 的视觉叠层（例如 ${unanchored[0].id}）；画布无法按检测项高亮或显示公差带。`,
      });
    }
  }

  const checkHasVisual = chk => {
    if (measurementDefinitionValid(chk)) return samples.some(sample =>
      arr(sample.valuesByCheck?.[chk.id]).some(instance => checkMeasurementEvidence(sample, chk, instance)));
    if (!samplesWithVisuals.length) return true;
    return samplesWithVisuals.some(s => {
      const ovs = arr(s.overlays);
      if (ovs.some(o => o.checkId === chk.id)) return true;
      const ovIds = new Set(ovs.map(o => o.id));
      const insts = arr(s.valuesByCheck?.[chk.id]);
      if (insts.some(i => (i.overlayId && ovIds.has(i.overlayId)) || (i.datumOverlayId && ovIds.has(i.datumOverlayId)))) return true;
      if (chk.nodeId && s.nodePreviewImages?.[chk.nodeId]?.dataURL) return true;
      if (chk.nodeId && ovs.some(o => o.nodeId === chk.nodeId && o.role !== 'support')) return true;
      return false;
    });
  };

  if (samplesWithVisuals.length) {
    for (const chk of checks) {
      if (chk.kind === 'gate' || measurementDefinitionValid(chk)) continue;
      if (!checkHasVisual(chk)) {
        issues.push({
          severity: 'error',
          code: 'CHECK_NO_VISUAL_REPRESENTATION',
          path: `contracts.output.checks.${chk.id}`,
          message: `检测项 ${chk.title || chk.id} 在基准样本上缺少已锚定的矢量叠层或算子结果图，画布无法直观体现该项检测与调参变化。`,
        });
      }
    }
    for (const t of tunables) {
      const ownerChecks = checks.filter(c => arr(c.tunableParamPaths).includes(t.paramPath));
      if (!ownerChecks.length) {
        issues.push({
          severity: 'error',
          code: 'TUNABLE_UNBOUND_TO_CHECK',
          path: `contracts.tunableParams.${t.paramPath}`,
          message: `白名单参数 ${t.paramPath}（${t.label || t.key}）未绑定到任何检测项，无法在模板配置中调节。`,
        });
        continue;
      }
      const hasAnyVisual = ownerChecks.some(checkHasVisual)
        || samplesWithVisuals.some(s => Boolean(t.nodeId && (s.nodePreviewImages?.[t.nodeId]?.dataURL || arr(s.overlays).some(o => o.nodeId === t.nodeId && o.role !== 'support'))));
      if (!hasAnyVisual) {
        issues.push({
          severity: 'error',
          code: 'TUNABLE_NO_VISUAL_FEEDBACK',
          path: `contracts.tunableParams.${t.paramPath}`,
          message: `白名单参数 ${t.paramPath}（${t.label || t.key}）所属节点/检测项缺少画布叠层或算子结果图；调节此参数时用户无法在图中看到实际变化。`,
        });
      }
    }
  }

  // Field-language readability lint: operator/field-engineer labels and specs must use
  // plain process terminology rather than raw internal IDs, Studio canvas mark numbers,
  // math domain notation, code caveats, or single-image debug measurements.
  for (const chk of checks) {
    const why = findTechnicalJargonInLabel(chk.title);
    if (why) {
      issues.push({
        severity: 'warning',
        code: 'FIELD_LABEL_TECHNICAL_LEAK',
        path: `contracts.output.checks.${chk.id}.title`,
        message: `检测项标题「${chk.title}」${why}，应改为现场可理解的工艺名称。`,
      });
    }
    const descWhy = findStudioJargonInDescription(chk.description);
    if (descWhy) {
      issues.push({
        severity: 'warning',
        code: 'FIELD_DESC_STUDIO_LEAK',
        path: `contracts.output.checks.${chk.id}.description`,
        message: `检测项「${chk.title || chk.id}」的规格说明${descWhy}，应精简为现场工程师可直接理解的一句话工艺定义。`,
      });
    }
  }
  for (const t of tunables) {
    const why = findTechnicalJargonInLabel(t.label);
    if (why) {
      issues.push({
        severity: 'warning',
        code: 'FIELD_LABEL_TECHNICAL_LEAK',
        path: `contracts.tunableParams.${t.paramPath}.label`,
        message: `参数名称「${t.label}」${why}，应改为现场可理解的参数说明。`,
      });
    }
    const hintWhy = findStudioJargonInDescription(t.tuningHint);
    if (hintWhy) {
      issues.push({
        severity: 'warning',
        code: 'FIELD_DESC_STUDIO_LEAK',
        path: `contracts.tunableParams.${t.paramPath}.tuningHint`,
        message: `参数「${t.label || t.paramPath}」的调节提示${hintWhy}，应精简为现场可直接操作的调参指引。`,
      });
    }
  }
  for (const cat of arr(bundle?.contracts?.classification?.categories)) {
    const why = findTechnicalJargonInLabel(cat.label);
    if (why) {
      issues.push({
        severity: 'warning',
        code: 'FIELD_LABEL_TECHNICAL_LEAK',
        path: `contracts.classification.categories.${cat.id}.label`,
        message: `分类名称「${cat.label}」${why}，应改为操作员可直接识别的中文判定名。`,
      });
    }
  }

  if (bundle?.contracts?.machineSpec) {
    issues.push(...lintMachineSpec(bundle.contracts.machineSpec));
  }

  return issues;
}
