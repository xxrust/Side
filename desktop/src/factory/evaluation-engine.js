import {STATE_PRIORITY, CONDITION_REASON_LABELS} from './bundle-contract.js';
import {checkMeasurementEvidence, measurementDefinitionValid} from '../measurement-evidence.js';

const arr = v => (Array.isArray(v) ? v : []);
const isNum = v => typeof v === 'number' && Number.isFinite(v);

function stableHash(value) {
  const str = JSON.stringify(value ?? null);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Canonical key for a set of field parameter overrides so the evaluator and HMI
 * can verify whether `sample` was ALREADY live-recomputed by the real backend
 * for the exact active `paramOverrides` (avoiding double-applying static heuristics).
 */
export function computeParamOverridesKey(paramOverrides = {}) {
  const entries = Object.entries(paramOverrides || {})
    .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries);
}

/**
 * Non-destructively clone `purposeScheme` and apply dot-path parameter overrides
 * (e.g. `rim.rim_gray_level = 166` or `unweld_analysis.decision.minRingBrightFrac = 0.4`)
 * onto matching `operatorGraph.nodes[*].parameters` (and any matching `nativePlan` params).
 */
export function applyParamOverridesToScheme(scheme, paramOverrides = {}) {
  const cloned = JSON.parse(JSON.stringify(scheme || {}));
  const nodes = cloned?.operatorGraph?.nodes;
  if (!Array.isArray(nodes) || !paramOverrides || typeof paramOverrides !== 'object') return cloned;
  for (const [paramPath, rawVal] of Object.entries(paramOverrides)) {
    if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) continue;
    const parts = String(paramPath).split('.').filter(Boolean);
    if (parts.length < 2) continue;
    const [nodeId, ...keyParts] = parts;
    const node = nodes.find(n => n.id === nodeId);
    if (!node) continue;
    if (!node.parameters || typeof node.parameters !== 'object') node.parameters = {};
    let target = node.parameters;
    for (let i = 0; i < keyParts.length - 1; i++) {
      const k = keyParts[i];
      if (!target[k] || typeof target[k] !== 'object' || Array.isArray(target[k])) target[k] = {};
      target = target[k];
    }
    const leafKey = keyParts[keyParts.length - 1];
    target[leafKey] = rawVal;
    // Also mirror onto Rust nativePlan node params if present
    const nativeNodes = node.nativePlan?.plan?.nodes;
    if (Array.isArray(nativeNodes)) {
      for (const nn of nativeNodes) {
        if (nn?.params && Object.prototype.hasOwnProperty.call(nn.params, leafKey)) {
          nn.params[leafKey] = rawVal;
        }
      }
    }
  }
  return cloned;
}

export function worstState(states) {
  let bestIdx = STATE_PRIORITY.length - 1;
  let picked = 'MONITOR';
  for (const s of states) {
    const idx = STATE_PRIORITY.indexOf(s);
    if (idx >= 0 && idx < bestIdx) {
      bestIdx = idx;
      picked = s;
    }
  }
  return picked;
}

export function formatLimitSpec(tol, unit = '') {
  if (!tol?.specEnabled) return '仅监控（未启用判 NG）';
  const hasLsl = isNum(tol.lsl);
  const hasUsl = isNum(tol.usl);
  const u = unit ? ` ${unit}` : '';
  if (hasLsl && hasUsl) return tol.lsl === tol.usl ? `= ${tol.lsl}${u}` : `${tol.lsl} ~ ${tol.usl}${u}`;
  if (hasLsl) return `≥ ${tol.lsl}${u}`;
  if (hasUsl) return `≤ ${tol.usl}${u}`;
  return '未设上下限';
}

function evalClause(clause, metrics) {
  if (!clause) return false;
  if (Array.isArray(clause.all)) return clause.all.every(c => evalClause(c, metrics));
  if (Array.isArray(clause.any)) return clause.any.some(c => evalClause(c, metrics));
  if (clause.metric) return metrics[clause.metric] === clause.equals;
  return false;
}

/**
 * Compute live classification decision trace (`category` + `ruleTrace` + `ngReasons`)
 * from evaluated check results and the bundle's `contracts.classification` spec.
 */
function evaluateClassification(bundle, checkResults, {hasFault, faultCode}) {
  const spec = bundle?.contracts?.classification;
  const byId = new Map(checkResults.map(r => [r.checkId, r]));

  // Build plain-language failure / abnormal reasons directly from real numbers & limits
  const ngReasons = [];
  for (const r of checkResults) {
    if (r.check.kind === 'gate' && r.status === 'PASS') continue;
    if (r.status === 'NG' && r.worstInstance) {
      const w = r.worstInstance;
      const u = r.check.unit ? ` ${r.check.unit}` : '';
      const boundText = (isNum(r.tolerance.lsl) && w.value < r.tolerance.lsl)
        ? `< 下限 ${r.tolerance.lsl}${u} (${w.delta}${u})`
        : (isNum(r.tolerance.usl) && w.value > r.tolerance.usl)
          ? `> 上限 ${r.tolerance.usl}${u} (+${w.delta}${u})`
          : `超差 (${w.delta}${u})`;
      const loc = r.instances.length > 1 ? `[${w.label}] ` : '';
      ngReasons.push({
        checkId: r.checkId,
        status: 'NG',
        title: r.check.title,
        text: `${r.check.title} ${loc}实测 ${w.value}${u} ${boundText}`,
      });
    } else if (r.status === 'NOT_FOUND') {
      const w = r.worstInstance;
      ngReasons.push({
        checkId: r.checkId,
        status: 'NOT_FOUND',
        title: r.check.title,
        text: `${r.check.title} 未检出：${w?.evidence || w?.reason || '特征未收敛'}`,
      });
    } else if (r.status === 'FAULT') {
      ngReasons.push({
        checkId: r.checkId,
        status: 'FAULT',
        title: r.check.title,
        text: `${r.check.title} 执行故障 (${r.faultCode || faultCode || 'FAULT'})`,
      });
    }
  }

  if (!spec || spec.mode !== 'classification') {
    const anyNg = checkResults.some(r => r.status === 'NG' || r.status === 'NOT_FOUND');
    const ruleTrace = [
      {
        id: 'metrology_ng',
        priority: 1,
        categoryId: 'NG',
        categoryLabel: '不良 (NG)',
        quality: 'bad',
        status: hasFault ? 'FAULT' : (anyNg ? 'MATCHED' : 'NOT_MATCHED'),
        summary: '任一启用公差的量测项超差或关键特征未检出',
        detail: anyNg ? ngReasons.map(x => x.title).join('、') : '所有启用公差项均合格',
        checkIds: checkResults.filter(r => r.status === 'NG' || r.status === 'NOT_FOUND').map(r => r.checkId),
      },
      {
        id: 'metrology_ok',
        priority: 2,
        categoryId: 'OK',
        categoryLabel: '合格 (OK)',
        quality: 'good',
        status: hasFault ? 'FAULT' : (anyNg ? 'BYPASSED' : 'MATCHED'),
        summary: '前置定位通过且全部公差项在 [LSL, USL] 内',
        detail: anyNg ? '已被高优先级不良规则拦截' : '全部量测在公差带内',
        checkIds: checkResults.filter(r => r.status === 'PASS').map(r => r.checkId),
      },
    ];
    const category = hasFault
      ? {id: 'FAULT', label: `执行故障 (${faultCode || 'FAULT'})`, quality: 'fault'}
      : anyNg
        ? {id: 'NG', label: '不良 (超差/未检出)', quality: 'bad'}
        : {id: 'OK', label: '合格 (全部量测达标)', quality: 'good'};
    return {mode: 'metrology', category, metrics: {}, ruleTrace, ngReasons};
  }

  // Live classification metrics computed dynamically from real check results!
  const weldChecks = checkResults.filter(r => r.check.ruleRole === 'weld');
  const clearanceCheck = checkResults.find(r => r.check.ruleRole === 'clearance') || byId.get('chk_lid_clearance');

  const weldEvaluated = weldChecks.length > 0 && weldChecks.every(r => r.status === 'PASS' || r.status === 'NG');
  const anyWeldNg = weldChecks.some(r => r.status === 'NG');
  const allWeldPass = weldChecks.length > 0 && weldChecks.every(r => r.status === 'PASS');

  const unweldedSupported = weldEvaluated && anyWeldNg;
  const weldedSupported = weldEvaluated && allWeldPass;
  const skewSupported = Boolean(clearanceCheck && clearanceCheck.status === 'NG');
  const containedSupported = Boolean(clearanceCheck && clearanceCheck.status === 'PASS');

  const metrics = {
    unweldedSupported,
    weldedSupported,
    skewSupported,
    containedSupported,
  };

  const catById = new Map(arr(spec.categories).map(c => [c.id, c]));
  const ruleTrace = [];
  let matchedRule = null;

  for (const rule of arr(spec.rules)) {
    const matched = !hasFault && evalClause(rule.when, metrics);
    let status = 'NOT_MATCHED';
    if (hasFault) {
      status = 'FAULT';
    } else if (matchedRule) {
      status = 'BYPASSED';
    } else if (matched) {
      status = 'MATCHED';
      matchedRule = rule;
    }

    // Build crisp evidence detail for this rule node
    const linkedResults = arr(rule.checkIds).map(id => byId.get(id)).filter(Boolean);
    let detail = '';
    if (status === 'FAULT') {
      detail = `执行故障 (${faultCode || 'FAULT'})，规则未执行`;
    } else if (status === 'BYPASSED') {
      detail = `已由更高优先级「${matchedRule.categoryId}」抢先命中，本分支跳过`;
    } else if (linkedResults.length) {
      detail = linkedResults.map(r => {
        const w = r.worstInstance;
        const u = r.check.unit ? ` ${r.check.unit}` : '';
        if (r.status === 'NOT_FOUND') return `${r.check.title}: 未收敛`;
        if (r.status === 'BLOCKED_UPSTREAM') return `${r.check.title}: 前置阻断`;
        const lim = formatLimitSpec(r.tolerance, r.check.unit);
        return `${r.check.title} ${w?.value ?? '—'}${u} (${lim})`;
      }).join(' · ');
    } else {
      detail = rule.summary || '';
    }

    ruleTrace.push({
      id: rule.id,
      priority: rule.priority,
      categoryId: rule.categoryId,
      categoryLabel: rule.categoryLabel,
      quality: rule.quality,
      status,
      summary: rule.summary,
      detail,
      checkIds: arr(rule.checkIds),
    });
  }

  let category;
  if (hasFault) {
    category = {id: spec.faultExit || 'FAULT', label: `执行故障 (${faultCode || 'FAULT'})`, quality: 'fault'};
  } else if (matchedRule) {
    const c = catById.get(matchedRule.categoryId);
    category = {id: matchedRule.categoryId, label: c?.label || matchedRule.categoryLabel, quality: c?.quality || matchedRule.quality};
  } else {
    const fbId = spec.fallbackCategoryId || 'UNKNOWN';
    const fb = catById.get(fbId);
    category = {id: fbId, label: fb?.label || '证据不足 / 无法判定', quality: fb?.quality || 'undetermined'};
  }

  // Add fallback trace entry for completeness
  const fbId = spec.fallbackCategoryId || 'UNKNOWN';
  const fbCat = catById.get(fbId);
  ruleTrace.push({
    id: 'fallback',
    priority: ruleTrace.length + 1,
    categoryId: fbId,
    categoryLabel: fbCat?.label || '证据不足 / 无法判定',
    quality: fbCat?.quality || 'undetermined',
    status: hasFault ? 'FAULT' : (!matchedRule ? 'MATCHED' : 'BYPASSED'),
    summary: '所有确定性分类规则均未满足时的兜底出口',
    detail: !hasFault && !matchedRule ? '存在未检出/未收敛项，无法确判合格或缺陷' : '已有前置规则命中',
    checkIds: [],
  });

  // Order NG reasons so the winning rule's failed checks appear FIRST!
  const winningIds = new Set(arr(matchedRule?.checkIds));
  ngReasons.sort((a, b) => (winningIds.has(b.checkId) ? 1 : 0) - (winningIds.has(a.checkId) ? 1 : 0));

  return {
    mode: 'classification',
    category,
    matchedRuleId: matchedRule?.id || null,
    metrics,
    ruleTrace,
    ngReasons,
  };
}

function evaluateCheckList({
  sample,
  checks,
  tunables,
  valuesByCheck,
  nodeStates,
  tolerances,
  paramOverrides,
  effectiveParams,
  rimGrayDelta,
  padcContrastParam,
  padcContrastVal,
  contrastOffsetDelta,
  faultSimulation,
}) {
  const checkResults = [];
  for (const check of checks) {
    // Allow linked field-tunable parameters to drive check limits unless explicitly overridden in `tolerances`
    let derivedLsl = check.lsl;
    let derivedUsl = check.usl;
    for (const t of tunables) {
      if (t.linkedCheckId !== check.id || !t.toleranceBound || paramOverrides[t.paramPath] === undefined) continue;
      const scaled = Number((effectiveParams[t.paramPath] * (t.toleranceScale ?? 1)).toFixed(2));
      if (t.toleranceBound === 'lsl') derivedLsl = scaled;
      if (t.toleranceBound === 'usl') derivedUsl = scaled;
    }

    const userTol = tolerances[check.id] || {};
    const tol = {
      specEnabled: userTol.specEnabled ?? check.specEnabled,
      lsl: userTol.lsl !== undefined ? userTol.lsl : derivedLsl,
      usl: userTol.usl !== undefined ? userTol.usl : derivedUsl,
    };
    const ownNodeState = nodeStates.get(check.nodeId) || {status: 'PASS'};
    const rawInstances = arr(valuesByCheck?.[check.id]);

    // Case A: Upstream dependency blocked -> NEVER fill 0, NEVER mark NG!
    if (ownNodeState.status === 'BLOCKED_UPSTREAM') {
      const blockedBy = ownNodeState.blockedBy;
      const instances = rawInstances.map(inst => ({
        ...inst,
        value: null,
        status: 'BLOCKED_UPSTREAM',
        blockedBy,
        reason: `前置「${blockedBy.title}」未通过，本项未计算`,
      }));
      checkResults.push({
        checkId: check.id,
        check,
        tolerance: tol,
        status: 'BLOCKED_UPSTREAM',
        blockedBy,
        worstInstance: instances[0] || null,
        instances,
        summaryText: `未计算 · 前置阻断：${blockedBy.title}`,
      });
      continue;
    }

    // Case B: Node crashed / timed out -> FAULT (never NG)
    if (ownNodeState.status === 'FAULT') {
      const instances = rawInstances.map(inst => ({
        ...inst,
        value: null,
        status: 'FAULT',
        faultCode: ownNodeState.faultCode,
        reason: ownNodeState.reason,
      }));
      checkResults.push({
        checkId: check.id,
        check,
        tolerance: tol,
        status: 'FAULT',
        faultCode: ownNodeState.faultCode,
        worstInstance: instances[0] || null,
        instances,
        summaryText: `执行异常 (${ownNodeState.faultCode})`,
      });
      continue;
    }

    // Case C: Gate check itself failed
    if (check.kind === 'gate' && ownNodeState.status === 'NOT_FOUND') {
      const base = rawInstances[0] || {instanceId: 'main', label: '前置定位'};
      const instances = [{
        ...base,
        value: isNum(base.value) ? Math.max(0, base.value - 1) : 0,
        status: 'NOT_FOUND',
        reason: ownNodeState.reason,
        evidence: ownNodeState.reason,
      }];
      checkResults.push({
        checkId: check.id,
        check,
        tolerance: tol,
        status: 'NOT_FOUND',
        worstInstance: instances[0],
        instances,
        summaryText: `定位失败 · ${ownNodeState.reason}`,
      });
      continue;
    }

    // Case D: Evaluate each measurement instance
    const lastIdx = rawInstances.length - 1;
    const instances = rawInstances.map((inst, idx) => {
      const isPadcMissing = check.id === 'chk_padc_normal'
        && idx === lastIdx
        && (faultSimulation === 'padc_not_found' || (padcContrastParam && padcContrastVal >= 3.2));
      const isClearanceSimMissing = check.id === 'chk_lid_clearance'
        && faultSimulation === 'padc_not_found'
        && inst.instanceId === 'model_min';
      if (isPadcMissing || isClearanceSimMissing || inst.status === 'NOT_FOUND') {
        const evidence = isPadcMissing
          ? `搜索 ROI 暗脊对比度 1.1 < ${padcContrastVal.toFixed(1)}`
          : (inst.evidence || '前置定位已通过，但在搜索区内未检出有效目标');
        return {
          ...inst,
          value: null,
          status: 'NOT_FOUND',
          evidence,
          reason: inst.reason || '前置定位已通过，但特征未收敛或未检出',
        };
      }

      let value = inst.value;
      // Deterministic physical sensitivity previews when engineer nudges threshold params
      if (!inst.measurementEvidence && isNum(value) && rimGrayDelta !== 0 && ['chk_glue_top', 'chk_glue_side', 'chk_padc_normal'].includes(check.id)) {
        const shiftPx = rimGrayDelta * 0.065;
        value = Number((value + shiftPx * (check.scaleFactor || 1)).toFixed(2));
      }
      if (isNum(value) && contrastOffsetDelta !== 0 && ['chk_weld_ring_bright', 'chk_weld_side_bright'].includes(check.id)) {
        // Raising adaptive bright threshold offset decreases bright-pixel fraction monotonically
        value = Number(Math.max(0, Math.min(100, value - contrastOffsetDelta * 0.45)).toFixed(1));
      }

      if (!isNum(value)) {
        return {...inst, value: null, status: 'NOT_FOUND', reason: '无有效量测值'};
      }
      if (measurementDefinitionValid(check) && !checkMeasurementEvidence(sample, check, inst)) {
        return {...inst, value, status: 'MONITOR', monitorOnly: true, reason: '缺少可校验的量测证据', margin: null, delta: 0};
      }
      if (inst.monitorOnly || !tol.specEnabled || (!isNum(tol.lsl) && !isNum(tol.usl))) {
        return {...inst, value, status: 'MONITOR', margin: null, delta: 0};
      }
      const below = isNum(tol.lsl) && value < tol.lsl;
      const above = isNum(tol.usl) && value > tol.usl;
      if (below || above) {
        const delta = below ? Number((value - tol.lsl).toFixed(2)) : Number((value - tol.usl).toFixed(2));
        return {...inst, value, status: 'NG', delta, margin: delta};
      }
      const distLow = isNum(tol.lsl) ? value - tol.lsl : Infinity;
      const distHigh = isNum(tol.usl) ? tol.usl - value : Infinity;
      const margin = Number(Math.min(distLow, distHigh).toFixed(2));
      return {...inst, value, status: 'PASS', delta: 0, margin};
    });

    const judgedInstances = instances.filter(i => !i.monitorOnly);
    const aggPool = judgedInstances.length ? judgedInstances : instances;
    const aggStatus = aggPool.length ? worstState(aggPool.map(i => i.status)) : 'MONITOR';

    const worstInstance = aggPool.slice().sort((a, b) => {
      const pa = STATE_PRIORITY.indexOf(a.status);
      const pb = STATE_PRIORITY.indexOf(b.status);
      if (pa !== pb) return pa - pb;
      if (a.status === 'NG' && b.status === 'NG') return Math.abs(b.delta || 0) - Math.abs(a.delta || 0);
      if (a.status === 'PASS' && b.status === 'PASS') return (a.margin ?? Infinity) - (b.margin ?? Infinity);
      return 0;
    })[0] || instances[0] || null;

    let summaryText = '—';
    const u = check.unit ? ` ${check.unit}` : '';
    if (worstInstance) {
      if (worstInstance.status === 'NG') {
        const arrow = worstInstance.delta > 0 ? `+${worstInstance.delta} ↑` : `${worstInstance.delta} ↓`;
        summaryText = `${worstInstance.value}${u} (${arrow})`;
      } else if (worstInstance.status === 'NOT_FOUND') {
        summaryText = isNum(worstInstance.nominalRef)
          ? `未收敛 (参考 ${worstInstance.nominalRef}${u})`
          : `未检出 · ${worstInstance.label}`;
      } else if (isNum(worstInstance.value)) {
        summaryText = `${worstInstance.value}${u}`;
      }
    }

    checkResults.push({
      checkId: check.id,
      check,
      tolerance: tol,
      status: aggStatus,
      blockedBy: null,
      worstInstance,
      instances,
      summaryText,
    });
  }
  return checkResults;
}

function evaluateSingleWorkpieceInstance(bundle, wp, {
  sample,
  checks,
  tunables,
  nodeStates,
  globalFault,
  globalFaultCode,
  tolerances,
  paramOverrides,
  effectiveParams,
  rimGrayDelta,
  padcContrastParam,
  padcContrastVal,
  contrastOffsetDelta,
  faultSimulation,
  borderOrOverlapPolicy,
}) {
  const baseMeta = {
    instanceId: wp.instanceId,
    label: wp.label || wp.instanceId,
    slot: wp.slot || null,
    instanceCondition: wp.instanceCondition || null,
    pose: wp.pose || null,
  };

  // 1. Frame-level global fault propagates to instances
  if (globalFault) {
    return {
      ...baseMeta,
      outcome: 'FAULT',
      faultCode: globalFaultCode,
      conditionReason: null,
      category: {id: 'FAULT', label: `帧级执行故障 (${globalFaultCode || 'FAULT'})`, quality: 'fault'},
      classification: null,
      checkResults: [],
      defectCodes: [],
      ngReasons: [{checkId: null, status: 'FAULT', title: '帧级故障', text: `全帧执行故障 (${globalFaultCode || 'FAULT'})`}],
    };
  }

  // 2. Empty fixture slot (tray-grid): NEVER NG, NEVER FAULT, excluded from yield
  if (wp.empty) {
    return {
      ...baseMeta,
      outcome: 'EMPTY',
      faultCode: null,
      conditionReason: 'EMPTY_SLOT',
      category: {id: 'EMPTY', label: '空槽位（无工件）', quality: 'empty'},
      classification: null,
      checkResults: [],
      defectCodes: [],
      ngReasons: [],
    };
  }

  // 3. Isolated per-instance execution failure: ONLY this instance is FAULT; siblings unaffected!
  if (wp.fault) {
    const code = wp.fault.code || 'V-INST-FAULT';
    const reason = wp.fault.reason || '单工件实例执行异常';
    return {
      ...baseMeta,
      outcome: 'FAULT',
      faultCode: code,
      conditionReason: null,
      category: {id: 'FAULT', label: `单件异常 (${code})`, quality: 'fault'},
      classification: null,
      checkResults: [],
      defectCodes: [],
      ngReasons: [{checkId: null, status: 'FAULT', title: `${baseMeta.label} 异常`, text: `${reason} (${code})`}],
    };
  }

  // 4. Non-evaluable spatial/imaging condition (e.g. CLIPPED_BORDER / OVERLAPPED / TOUCHING / OUT_OF_FOCUS)
  if (wp.instanceCondition?.evaluable === false) {
    const reasonCode = wp.instanceCondition.reason || 'NOT_EVALUABLE';
    const reasonZh = CONDITION_REASON_LABELS[reasonCode] || reasonCode;
    const policy = borderOrOverlapPolicy || 'exclude-from-yield';
    if (policy === 'exclude-from-yield') {
      return {
        ...baseMeta,
        outcome: 'EXCLUDED',
        faultCode: null,
        conditionReason: reasonCode,
        category: {id: 'EXCLUDED', label: `不可评估 (${reasonZh})`, quality: 'excluded'},
        classification: null,
        checkResults: [],
        defectCodes: [],
        ngReasons: [],
      };
    }
    if (policy === 'unknown') {
      return {
        ...baseMeta,
        outcome: 'UNKNOWN',
        faultCode: null,
        conditionReason: reasonCode,
        category: {id: 'UNKNOWN', label: `证据不足 (${reasonZh})`, quality: 'undetermined'},
        classification: null,
        checkResults: [],
        defectCodes: [reasonCode],
        ngReasons: [{checkId: null, status: 'NOT_FOUND', title: reasonZh, text: `${baseMeta.label} ${reasonZh}，按策略归为 UNKNOWN`}],
      };
    }
    return {
      ...baseMeta,
      outcome: 'NG',
      faultCode: null,
      conditionReason: reasonCode,
      category: {id: 'NG', label: `条件不良 (${reasonZh})`, quality: 'bad'},
      classification: null,
      checkResults: [],
      defectCodes: [reasonCode],
      ngReasons: [{checkId: null, status: 'NG', title: reasonZh, text: `${baseMeta.label} ${reasonZh}，按策略判 NG`}],
    };
  }

  // 5. Normal evaluable WorkpieceInstance: independent 6-state checks & classification
  const wpChecks = checks
    .filter(c => arr(wp.valuesByCheck?.[c.id]).length > 0 || c.kind === 'gate')
    .map(c => (c.kind === 'gate' ? {...c, lsl: 1, usl: null} : c));
  const wpCheckResults = evaluateCheckList({
    sample,
    checks: wpChecks,
    tunables,
    valuesByCheck: wp.valuesByCheck || {},
    nodeStates,
    tolerances,
    paramOverrides,
    effectiveParams,
    rimGrayDelta,
    padcContrastParam,
    padcContrastVal,
    contrastOffsetDelta,
    faultSimulation,
  });

  const wpFault = wpCheckResults.some(r => r.status === 'FAULT');
  const wpFaultCode = wpFault ? (wpCheckResults.find(r => r.faultCode)?.faultCode || 'V-INST-FAULT') : null;
  const wpClass = evaluateClassification(bundle, wpCheckResults, {hasFault: wpFault, faultCode: wpFaultCode});

  let outcome = 'OK';
  if (wpFault) outcome = 'FAULT';
  else if (wpClass.mode === 'classification') outcome = wpClass.category.quality === 'good' ? 'OK' : 'NG';
  else if (wpCheckResults.some(r => r.status === 'NG' || r.status === 'NOT_FOUND')) outcome = 'NG';

  const defectCodes = wpCheckResults
    .filter(r => r.status === 'NG' || r.status === 'NOT_FOUND')
    .map(r => r.checkId);

  return {
    ...baseMeta,
    outcome,
    faultCode: wpFaultCode,
    conditionReason: null,
    category: wpClass.category,
    classification: wpClass,
    checkResults: wpCheckResults,
    defectCodes,
    ngReasons: wpClass.ngReasons,
  };
}

/**
 * Compute deterministic 6-state evaluation for a single frame against the active
 * Factory Bundle, live tolerance edits (`tolerances`), and field parameter overrides
 * (`paramOverrides`). Strictly enforces:
 * - Upstream gate failure => downstream checks become BLOCKED_UPSTREAM (never fake 0 / never NG!)
 * - Execution crash/timeout => FAULT (never NG!)
 * - Multi-workpiece frames evaluate every WorkpieceInstance independently with failure isolation,
 *   separating EMPTY slots and non-evaluable instanceCondition exclusions from product NG & FAULT.
 */
export function evaluateSample(bundle, sample, {
  tolerances = {},
  paramOverrides = {},
  faultSimulation = null, // null | 'upstream_gate_fail' | 'padc_not_found' | 'compute_timeout' | 'recipe_mismatch'
} = {}) {
  const nodes = arr(bundle?.pipeline?.nodes);
  const checks = arr(bundle?.contracts?.output?.checks);
  const tunables = arr(bundle?.contracts?.tunableParams);
  const alarmCatalog = arr(bundle?.contracts?.alarmCatalog);
  const alarmByCode = new Map(alarmCatalog.map(a => [a.code, a]));
  const multiplicity = bundle?.contracts?.input?.multiplicity || {mode: 'single', isolateInstanceFailures: true};

  // Compute effective parameters
  const effectiveParams = {};
  for (const t of tunables) {
    const raw = paramOverrides[t.paramPath] ?? t.defaultValue;
    effectiveParams[t.paramPath] = Math.max(t.min, Math.min(t.max, Number(raw)));
  }
  const effectiveParamsHash = stableHash({effectiveParams, tolerances});
  const activeParamKey = computeParamOverridesKey(paramOverrides);
  const isLiveRecomputed = Boolean(sample?.liveParamKey && sample.liveParamKey === activeParamKey);

  // 1. Evaluate pipeline node execution & upstream dependency blocking
  const nodeStates = new Map();
  const nodeById = new Map(nodes.map(n => [n.id, n]));

  // When `sample` has already been live-recomputed by the real Python/Rust backend
  // for `activeParamKey`, NEVER apply static JS extrapolation heuristics on top of real outputs!
  const rimGrayParam = isLiveRecomputed ? null : tunables.find(t => t.key === 'rim_gray_level');
  const rimGrayDelta = rimGrayParam ? (effectiveParams[rimGrayParam.paramPath] - rimGrayParam.defaultValue) : 0;
  const padcContrastParam = isLiveRecomputed ? null : tunables.find(t => t.key === 'min_ridge_contrast');
  const padcContrastVal = padcContrastParam ? effectiveParams[padcContrastParam.paramPath] : 1.5;
  const minAreaParam = isLiveRecomputed ? null : tunables.find(t => t.key === 'minAreaPx');
  const contrastOffsetParam = isLiveRecomputed ? null : tunables.find(t => t.key === 'contrastOffset');
  const contrastOffsetDelta = contrastOffsetParam
    ? (effectiveParams[contrastOffsetParam.paramPath] - contrastOffsetParam.defaultValue)
    : 0;

  const activeAlarmCodes = new Set();

  if (faultSimulation === 'recipe_mismatch') {
    activeAlarmCodes.add('H-STOP-003');
  }

  for (const node of nodes) {
    let blockedBy = null;
    for (const depId of arr(node.dependsOn)) {
      const depState = nodeStates.get(depId);
      if (depState && ['NG', 'NOT_FOUND', 'FAULT', 'BLOCKED_UPSTREAM'].includes(depState.status)) {
        blockedBy = depState.blockedBy || {nodeId: depId, title: nodeById.get(depId)?.title || depId};
        break;
      }
    }
    if (blockedBy) {
      nodeStates.set(node.id, {status: 'BLOCKED_UPSTREAM', blockedBy});
      continue;
    }
    if (faultSimulation === 'recipe_mismatch') {
      nodeStates.set(node.id, {status: 'FAULT', faultCode: 'H-STOP-003', reason: 'PLC 配方号不匹配'});
      continue;
    }
    if (faultSimulation === 'compute_timeout' && !node.isGate && node.order === 1) {
      nodeStates.set(node.id, {status: 'FAULT', faultCode: 'V-STOP-005', reason: '算子执行超时 (> 250 ms)'});
      activeAlarmCodes.add('V-STOP-005');
      continue;
    }
    if (node.isGate) {
      const gateCheckId = `gate_${node.id}`;
      const gateInst = arr(sample?.valuesByCheck?.[gateCheckId])[0];
      const gateAreaFail = minAreaParam && isNum(gateInst?.value) && gateInst.value < effectiveParams[minAreaParam.paramPath];
      const rimGrayExtreme = rimGrayParam && (effectiveParams[rimGrayParam.paramPath] >= 210 || effectiveParams[rimGrayParam.paramPath] <= 106);
      if (faultSimulation === 'upstream_gate_fail' || gateInst?.status === 'NOT_FOUND' || gateAreaFail || rimGrayExtreme) {
        const reason = faultSimulation === 'upstream_gate_fail'
          ? (minAreaParam ? '主工件未检出或连通面积不足' : '前置定位未通过（特征框体断裂）')
          : gateAreaFail
            ? `主工件面积 ${gateInst.value} px² < 门限 ${effectiveParams[minAreaParam.paramPath]} px²`
            : rimGrayExtreme
              ? `灰度阈值 ${effectiveParams[rimGrayParam.paramPath]} 过极端，轮廓断裂`
              : (gateInst?.evidence || '前置定位失败');
        nodeStates.set(node.id, {status: 'NOT_FOUND', reason, faultCode: 'V-STOP-003'});
        activeAlarmCodes.add('V-STOP-003');
        continue;
      }
    }
    nodeStates.set(node.id, {status: 'PASS'});
  }

  // 2. Evaluate frame-level check results
  const checkResults = evaluateCheckList({
    sample,
    checks,
    tunables,
    valuesByCheck: sample?.valuesByCheck || {},
    nodeStates,
    tolerances,
    paramOverrides,
    effectiveParams,
    rimGrayDelta,
    padcContrastParam,
    padcContrastVal,
    contrastOffsetDelta,
    faultSimulation,
  });

  // 3. Evaluate Classification Decision Tree + Final mutually-exclusive PLC 3-state outcome
  const hasGlobalFault = checkResults.some(r => r.status === 'FAULT')
    || [...nodeStates.values()].some(s => s.status === 'FAULT' || (s.status === 'NOT_FOUND' && s.faultCode === 'V-STOP-003'));
  const globalFaultCode = hasGlobalFault
    ? ([...activeAlarmCodes].find(c => c.startsWith('H-') || c.startsWith('V-STOP')) || 'V-STOP-003')
    : null;

  const classification = evaluateClassification(bundle, checkResults, {hasFault: hasGlobalFault, faultCode: globalFaultCode});

  // 4. Evaluate each WorkpieceInstance independently (true failure isolation + EMPTY / EXCLUDED separation)
  const rawWorkpieces = arr(sample?.workpieces);
  const isMultiWorkpiece = multiplicity.mode !== 'single' || rawWorkpieces.length > 1;
  const workpieceResults = isMultiWorkpiece
    ? rawWorkpieces.map(wp => evaluateSingleWorkpieceInstance(bundle, wp, {
        sample,
        checks,
        tunables,
        nodeStates,
        globalFault: hasGlobalFault,
        globalFaultCode,
        tolerances,
        paramOverrides,
        effectiveParams,
        rimGrayDelta,
        padcContrastParam,
        padcContrastVal,
        contrastOffsetDelta,
        faultSimulation,
        borderOrOverlapPolicy: multiplicity.borderOrOverlapPolicy || 'exclude-from-yield',
      }))
    : [{
        instanceId: rawWorkpieces[0]?.instanceId || 'main',
        label: rawWorkpieces[0]?.label || sample?.workpieceSn || '主工件',
        slot: rawWorkpieces[0]?.slot || null,
        instanceCondition: rawWorkpieces[0]?.instanceCondition || null,
        pose: rawWorkpieces[0]?.pose || null,
        outcome: hasGlobalFault ? 'FAULT' : (classification.mode === 'classification' ? (classification.category.quality === 'good' ? 'OK' : 'NG') : (checkResults.some(r => r.status === 'NG' || r.status === 'NOT_FOUND') ? 'NG' : 'OK')),
        faultCode: globalFaultCode,
        conditionReason: null,
        category: classification.category,
        classification,
        checkResults,
        defectCodes: checkResults.filter(r => r.status === 'NG' || r.status === 'NOT_FOUND').map(r => r.checkId),
        ngReasons: classification.ngReasons,
      }];

  let okCount = 0, ngCount = 0, faultCount = 0, emptyCount = 0, excludedCount = 0, unknownCount = 0;
  for (const w of workpieceResults) {
    if (w.outcome === 'OK') okCount++;
    else if (w.outcome === 'NG') ngCount++;
    else if (w.outcome === 'FAULT') faultCount++;
    else if (w.outcome === 'EMPTY') emptyCount++;
    else if (w.outcome === 'EXCLUDED') excludedCount++;
    else if (w.outcome === 'UNKNOWN') unknownCount++;
  }
  const evaluatedCount = okCount + ngCount;
  const frameSummary = {
    mode: multiplicity.mode || (workpieceResults.length > 1 ? 'dynamic-multi' : 'single'),
    isMultiWorkpiece,
    totalInstances: workpieceResults.length,
    evaluatedCount,
    okCount,
    ngCount,
    faultCount,
    emptyCount,
    excludedCount,
    unknownCount,
    yieldPct: evaluatedCount > 0 ? Number(((okCount / evaluatedCount) * 100).toFixed(1)) : null,
    rows: multiplicity.rows || null,
    cols: multiplicity.cols || null,
    borderOrOverlapPolicy: multiplicity.borderOrOverlapPolicy || 'exclude-from-yield',
  };

  let outcome = 'OK';
  let faultCode = globalFaultCode;
  if (hasGlobalFault) {
    outcome = 'FAULT';
  } else if (isMultiWorkpiece) {
    if (faultCount > 0 && ngCount === 0 && unknownCount === 0) {
      outcome = 'FAULT';
      faultCode = workpieceResults.find(w => w.outcome === 'FAULT')?.faultCode || 'V-INST-FAULT';
      activeAlarmCodes.add(faultCode);
    } else if (ngCount > 0 || unknownCount > 0) {
      outcome = 'NG';
      if (faultCount > 0) {
        activeAlarmCodes.add(workpieceResults.find(w => w.outcome === 'FAULT')?.faultCode || 'V-INST-FAULT');
      }
    } else {
      outcome = 'OK';
    }
  } else if (classification.mode === 'classification') {
    outcome = classification.category.quality === 'good' ? 'OK' : 'NG';
  } else if (checkResults.some(r => r.status === 'NG' || r.status === 'NOT_FOUND')) {
    outcome = 'NG';
  }

  // Raise V-WARN-004 only when NOT_FOUND is actually decisive (not merely bypassed by Priority 1 UNWELDED)
  const hasDecisiveNotFound = checkResults.some(r => {
    if (r.status !== 'NOT_FOUND' || r.check.kind === 'gate') return false;
    if (classification.mode === 'classification' && classification.category.id === 'UNWELDED' && r.check.ruleRole === 'clearance') {
      return false;
    }
    return true;
  });
  if (hasDecisiveNotFound) activeAlarmCodes.add('V-WARN-004');

  const defectCodes = checkResults
    .filter(r => r.status === 'NG' || (r.status === 'NOT_FOUND' && !(classification.category.id === 'UNWELDED' && r.check.ruleRole === 'clearance')))
    .map(r => r.checkId);

  const alarms = [...activeAlarmCodes].map(code => alarmByCode.get(code) || {code, severity: 'WARN', title: code});

  return {
    sampleId: sample?.id || 'unknown',
    outcome,
    faultCode,
    category: classification.category,
    classification,
    ngReasons: classification.ngReasons,
    defectCodes,
    effectiveParams,
    effectiveParamsHash,
    nodeStates: Object.fromEntries(nodeStates),
    checkResults,
    workpieceResults,
    frameSummary,
    alarms,
    cycleMs: faultSimulation === 'compute_timeout' ? 284 : (sample?.cycleMs || 42),
  };
}

/**
 * Fast What-If historical/golden replay: compare baseline vs candidate tolerances/overrides
 * across a batch of samples and compute exact frame-level AND per-workpiece transition matrices.
 */
export function runWhatIfReplay(bundle, samples, baselineConfig = {}, candidateConfig = {}) {
  const matrix = {
    okToOk: 0,
    okToNg: 0,
    ngToOk: 0,
    ngToNg: 0,
    toFault: 0,
    fromFault: 0,
    categoryChanged: 0,
  };
  const instanceMatrix = {
    totalInstances: 0,
    okToOk: 0,
    okToNg: 0,
    ngToOk: 0,
    ngToNg: 0,
    toFault: 0,
    fromFault: 0,
    emptyOrExcluded: 0,
  };
  const diffs = [];
  for (const sample of arr(samples)) {
    const before = evaluateSample(bundle, sample, baselineConfig);
    const after = evaluateSample(bundle, sample, candidateConfig);
    if (before.outcome === 'OK' && after.outcome === 'OK') matrix.okToOk++;
    else if (before.outcome === 'OK' && after.outcome === 'NG') matrix.okToNg++;
    else if (before.outcome === 'NG' && after.outcome === 'OK') matrix.ngToOk++;
    else if (before.outcome === 'NG' && after.outcome === 'NG') matrix.ngToNg++;
    if (before.outcome !== 'FAULT' && after.outcome === 'FAULT') matrix.toFault++;
    if (before.outcome === 'FAULT' && after.outcome !== 'FAULT') matrix.fromFault++;
    const catChanged = before.category?.id !== after.category?.id;
    if (catChanged) matrix.categoryChanged++;

    const beforeByWp = new Map(arr(before.workpieceResults).map(w => [w.instanceId, w]));
    for (const aw of arr(after.workpieceResults)) {
      const bw = beforeByWp.get(aw.instanceId);
      if (!bw) continue;
      instanceMatrix.totalInstances++;
      if (['EMPTY', 'EXCLUDED'].includes(aw.outcome) && ['EMPTY', 'EXCLUDED'].includes(bw.outcome)) {
        instanceMatrix.emptyOrExcluded++;
        continue;
      }
      if (bw.outcome === 'OK' && aw.outcome === 'OK') instanceMatrix.okToOk++;
      else if (bw.outcome === 'OK' && aw.outcome === 'NG') instanceMatrix.okToNg++;
      else if (bw.outcome === 'NG' && aw.outcome === 'OK') instanceMatrix.ngToOk++;
      else if (bw.outcome === 'NG' && aw.outcome === 'NG') instanceMatrix.ngToNg++;
      if (bw.outcome !== 'FAULT' && aw.outcome === 'FAULT') instanceMatrix.toFault++;
      if (bw.outcome === 'FAULT' && aw.outcome !== 'FAULT') instanceMatrix.fromFault++;
    }

    if (before.outcome !== after.outcome || catChanged) {
      diffs.push({
        sampleId: sample.id,
        sampleName: sample.name,
        before: before.outcome,
        after: after.outcome,
        beforeCategory: before.category?.id,
        afterCategory: after.category?.id,
        afterDefects: after.defectCodes,
        afterFault: after.faultCode,
      });
    }
  }
  return {total: arr(samples).length, matrix, instanceMatrix, diffs};
}

/**
 * Emit standardized MES / SPC telemetry rows (`inspection_events` + `measurement_values`)
 * matching the factory cross-machine analytics contract. For multi-workpiece frames,
 * `eventRows` contains one independent row per WorkpieceInstance (with `frame_id`,
 * `instance_id`, `slot_id`, `condition_reason`, and optional geometric `pose`).
 */
export function buildTelemetryRows(bundle, station, evaluation, sample) {
  const frameId = `frm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const ts = new Date().toISOString();
  const baseFields = {
    frame_id: frameId,
    timestamp_utc: ts,
    plant_id: station.plantId || 'PLANT-01',
    line_id: station.lineId || 'LINE-A',
    station_id: station.stationId || 'VISION-01',
    recipe_id: bundle.manifest.bundleId,
    recipe_version: bundle.manifest.version,
    bundle_fingerprint: bundle.manifest.bundleFingerprint,
    effective_params_hash: evaluation.effectiveParamsHash,
    lot_id: sample?.lotId || 'LOT-DEMO',
    cycle_ms: evaluation.cycleMs,
    image_ref: sample?.name || '',
    human_review_label: null,
  };

  const eventRow = {
    event_id: frameId,
    instance_id: evaluation.frameSummary?.isMultiWorkpiece ? 'FRAME' : (evaluation.workpieceResults?.[0]?.instanceId || 'main'),
    slot_id: evaluation.frameSummary?.isMultiWorkpiece ? null : (evaluation.workpieceResults?.[0]?.slot?.id || null),
    ...baseFields,
    workpiece_sn: sample?.workpieceSn || sample?.name || 'SN-001',
    outcome: evaluation.outcome,
    category_id: evaluation.category?.id || evaluation.outcome,
    condition_reason: null,
    defect_codes: evaluation.defectCodes,
    fault_code: evaluation.faultCode,
  };

  const eventRows = arr(evaluation.workpieceResults).map((wp, idx) => ({
    event_id: `${frameId}-${idx + 1}`,
    instance_id: wp.instanceId,
    slot_id: wp.slot?.id || null,
    ...baseFields,
    workpiece_sn: evaluation.frameSummary?.isMultiWorkpiece
      ? `${sample?.workpieceSn || sample?.name || 'FRAME'}#${wp.slot?.id || wp.instanceId}`
      : (sample?.workpieceSn || sample?.name || 'SN-001'),
    outcome: wp.outcome,
    category_id: wp.category?.id || wp.outcome,
    condition_reason: wp.conditionReason || null,
    pose: wp.pose || null,
    defect_codes: wp.defectCodes,
    fault_code: wp.faultCode,
  }));

  const measurementRows = [];
  if (evaluation.frameSummary?.isMultiWorkpiece) {
    for (const wp of arr(evaluation.workpieceResults)) {
      for (const res of arr(wp.checkResults)) {
        if (res.check.kind === 'gate') continue;
        for (const inst of arr(res.instances)) {
          measurementRows.push({
            event_id: frameId,
            timestamp_utc: ts,
            station_id: baseFields.station_id,
            recipe_id: baseFields.recipe_id,
            workpiece_index: wp.instanceId,
            slot_id: wp.slot?.id || null,
            sub_feature: inst.subFeature || null,
            check_id: res.checkId,
            quantity_id: res.check.quantityId || res.checkId,
            quantity_name: res.check.title,
            value: inst.value,
            unit: res.check.unit,
            lsl: res.tolerance.specEnabled ? res.tolerance.lsl : null,
            usl: res.tolerance.specEnabled ? res.tolerance.usl : null,
            status: inst.status,
          });
        }
      }
    }
  } else {
    for (const res of evaluation.checkResults) {
      if (res.check.kind === 'gate') continue;
      for (const inst of res.instances) {
        measurementRows.push({
          event_id: frameId,
          timestamp_utc: ts,
          station_id: baseFields.station_id,
          recipe_id: baseFields.recipe_id,
          workpiece_index: inst.instanceId,
          check_id: res.checkId,
          quantity_id: res.check.quantityId || res.checkId,
          quantity_name: res.check.title,
          value: inst.value,
          unit: res.check.unit,
          lsl: res.tolerance.specEnabled ? res.tolerance.lsl : null,
          usl: res.tolerance.specEnabled ? res.tolerance.usl : null,
          status: inst.status,
        });
      }
    }
  }
  return {eventRow, eventRows, measurementRows};
}
