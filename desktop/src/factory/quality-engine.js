import {evaluateSample} from './evaluation-engine.js';

const arr = v => (Array.isArray(v) ? v : []);
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const round = (v, d = 2) => (isNum(v) ? Number(v.toFixed(d)) : null);

/**
 * Complementary error function approximation (Abramowitz & Stegun 7.1.26, max err < 1.5e-7)
 * used for normal-tail PPM defect estimation.
 */
function erfcApprox(x) {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const ans = t * Math.exp(
    -z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418
    + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587
    + t * (-0.82215223 + t * 0.17087277)))))))),
  );
  return x >= 0 ? ans : 2 - ans;
}

function normalTailProb(z) {
  if (!isNum(z)) return 0;
  return 0.5 * erfcApprox(z / Math.SQRT2);
}

function quantile(sorted, p) {
  if (!sorted.length) return null;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Compute full Statistical Process Control (SPC) capability metrics & Nelson Run Rules.
 * Properly distinguishes:
 * - Short-term within-run sigma via Moving Range (MR_bar / 1.128) -> Cp / Cpk
 * - Long-term overall sample sigma -> Pp / Ppk (exposes thermal/batch drift when Cpk >> Ppk)
 * - Two-sided [LSL, USL] vs one-sided (>= LSL or <= USL) specifications
 * - Western Electric / Nelson run rules for pre-NG drift detection!
 */
export function computeSpcMetrics(rawValues, {
  lsl = null,
  usl = null,
  alertPolicy = {},
} = {}) {
  const values = arr(rawValues).filter(isNum);
  const n = values.length;
  if (!n) {
    return {
      n: 0, mean: null, stdOverall: null, stdWithin: null,
      min: null, max: null, q1: null, median: null, q3: null, iqr: null,
      ca: null, cp: null, cpk: null, pp: null, ppk: null,
      specType: isNum(lsl) && isNum(usl) ? 'two-sided' : isNum(lsl) ? 'lower-only' : isNum(usl) ? 'upper-only' : 'none',
      oosCount: 0, oosPct: 0, estPpm: null,
      ucl: null, lcl: null,
      nelsonAlerts: [],
      policyAlerts: [],
      grade: 'NO_DATA',
    };
  }

  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (n - 1) : 0;
  const stdOverall = Math.sqrt(variance);

  // Moving-Range estimator for short-term sigma (d2 = 1.128 for subgroup size 2)
  let mrSum = 0;
  for (let i = 1; i < n; i++) mrSum += Math.abs(values[i] - values[i - 1]);
  const mrBar = n > 1 ? mrSum / (n - 1) : 0;
  const stdWithin = mrBar > 0 ? mrBar / 1.128 : stdOverall;

  const sorted = values.slice().sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[n - 1];
  const q1 = quantile(sorted, 0.25);
  const median = quantile(sorted, 0.5);
  const q3 = quantile(sorted, 0.75);
  const iqr = q3 - q1;

  const hasLsl = isNum(lsl);
  const hasUsl = isNum(usl);
  const specType = hasLsl && hasUsl ? 'two-sided' : hasLsl ? 'lower-only' : hasUsl ? 'upper-only' : 'none';

  let ca = null, cp = null, cpk = null, pp = null, ppk = null, estPpm = null;
  const safeWithin = stdWithin > 1e-9 ? stdWithin : null;
  const safeOverall = stdOverall > 1e-9 ? stdOverall : null;

  if (specType === 'two-sided' && usl > lsl) {
    const mid = (usl + lsl) / 2;
    const halfTol = (usl - lsl) / 2;
    ca = Math.abs(mean - mid) / halfTol;
    if (safeWithin) {
      cp = (usl - lsl) / (6 * safeWithin);
      cpk = Math.min((usl - mean) / (3 * safeWithin), (mean - lsl) / (3 * safeWithin));
    }
    if (safeOverall) {
      pp = (usl - lsl) / (6 * safeOverall);
      ppk = Math.min((usl - mean) / (3 * safeOverall), (mean - lsl) / (3 * safeOverall));
      const pLow = normalTailProb((mean - lsl) / safeOverall);
      const pHigh = normalTailProb((usl - mean) / safeOverall);
      estPpm = Math.round((pLow + pHigh) * 1e6);
    }
  } else if (specType === 'lower-only') {
    if (safeWithin) cpk = (mean - lsl) / (3 * safeWithin);
    if (safeOverall) {
      ppk = (mean - lsl) / (3 * safeOverall);
      estPpm = Math.round(normalTailProb((mean - lsl) / safeOverall) * 1e6);
    }
  } else if (specType === 'upper-only') {
    if (safeWithin) cpk = (usl - mean) / (3 * safeWithin);
    if (safeOverall) {
      ppk = (usl - mean) / (3 * safeOverall);
      estPpm = Math.round(normalTailProb((usl - mean) / safeOverall) * 1e6);
    }
  }

  let oosCount = 0;
  for (const v of values) {
    if ((hasLsl && v < lsl) || (hasUsl && v > usl)) oosCount++;
  }
  const oosPct = (oosCount / n) * 100;

  const sigmaCtrl = stdWithin > 1e-9 ? stdWithin : stdOverall;
  const ucl = mean + 3 * sigmaCtrl;
  const lcl = mean - 3 * sigmaCtrl;

  // Western Electric / Nelson Run Rules (early pre-NG drift alarms!)
  const nelsonAlerts = [];
  const abnormalIndices = new Set();

  // Rule 1: Point beyond +/- 3 sigma
  if (sigmaCtrl > 1e-9) {
    const out3 = [];
    values.forEach((v, i) => {
      if (v > ucl || v < lcl) { out3.push(i); abnormalIndices.add(i); }
    });
    if (out3.length) {
      nelsonAlerts.push({
        rule: 'WE-1',
        severity: 'STOP',
        title: '超出 ±3σ 控制限',
        detail: `${out3.length} 个样本越过 3σ 统计控制界限`,
        indices: out3,
      });
    }

    // Rule 2: 7 consecutive points on one side of centerline (mean shift)
    let runSide = 0, runLen = 0, runStart = 0;
    for (let i = 0; i < n; i++) {
      const side = values[i] > mean ? 1 : values[i] < mean ? -1 : 0;
      if (side !== 0 && side === runSide) {
        runLen++;
      } else {
        runSide = side;
        runLen = side ? 1 : 0;
        runStart = i;
      }
      if (runLen === 7) {
        const idxs = Array.from({length: 7}, (_, k) => runStart + k);
        idxs.forEach(k => abnormalIndices.add(k));
        nelsonAlerts.push({
          rule: 'WE-2',
          severity: 'WARN',
          title: '连续 7 点位于均值同侧（均值偏移）',
          detail: `第 ${runStart + 1}~${i + 1} 点持续偏${runSide > 0 ? '高' : '低'}，存在系统漂移`,
          indices: idxs,
        });
        break;
      }
    }

    // Rule 3: 6 consecutive points strictly increasing or decreasing (monotonic drift)
    let trendDir = 0, trendLen = 1, trendStart = 0;
    for (let i = 1; i < n; i++) {
      const dir = values[i] > values[i - 1] ? 1 : values[i] < values[i - 1] ? -1 : 0;
      if (dir !== 0 && dir === trendDir) {
        trendLen++;
      } else {
        trendDir = dir;
        trendLen = dir ? 2 : 1;
        trendStart = i - 1;
      }
      if (trendLen === 6) {
        const idxs = Array.from({length: 6}, (_, k) => trendStart + k);
        idxs.forEach(k => abnormalIndices.add(k));
        nelsonAlerts.push({
          rule: 'WE-3',
          severity: 'WARN',
          title: `连续 6 点单调${trendDir > 0 ? '上升' : '下降'}（趋势漂移）`,
          detail: `第 ${trendStart + 1}~${i + 1} 点呈持续单向漂移（如光源衰减或工装磨损）`,
          indices: idxs,
        });
        break;
      }
    }
  }

  // Evaluate configurable dual-strategy SPC Alert Policy
  const policy = {
    maxOosCount: alertPolicy.maxOosCount ?? 3,
    minCpk: alertPolicy.minCpk ?? 1.33,
    maxCa: alertPolicy.maxCa ?? 0.25,
    enableNelson: alertPolicy.enableNelson ?? true,
  };
  const policyAlerts = [];
  if (oosCount >= policy.maxOosCount && policy.maxOosCount > 0) {
    policyAlerts.push({code: 'SPC-OOS', severity: 'STOP', text: `超限次数 ${oosCount} ≥ 告警门限 ${policy.maxOosCount}`});
  }
  if (isNum(cpk) && cpk < policy.minCpk) {
    policyAlerts.push({code: 'SPC-CPK', severity: cpk < 1.0 ? 'STOP' : 'WARN', text: `过程能力 Cpk ${cpk.toFixed(2)} < 门限 ${policy.minCpk}`});
  }
  if (isNum(ca) && ca > policy.maxCa) {
    policyAlerts.push({code: 'SPC-CA', severity: 'WARN', text: `中心偏移 |Ca| ${ca.toFixed(2)} > 门限 ${policy.maxCa}`});
  }
  if (policy.enableNelson && nelsonAlerts.length) {
    for (const na of nelsonAlerts) policyAlerts.push({code: na.rule, severity: na.severity, text: `${na.title}（${na.detail}）`});
  }

  let grade = 'MONITOR';
  if (specType !== 'none') {
    if (isNum(cpk)) {
      if (cpk >= 1.67) grade = 'A+';
      else if (cpk >= 1.33) grade = 'A';
      else if (cpk >= 1.0) grade = 'B';
      else grade = 'C';
    } else if (oosCount === 0) {
      grade = 'A';
    } else {
      grade = 'C';
    }
  }

  return {
    n,
    mean: round(mean, 3),
    stdOverall: round(stdOverall, 3),
    stdWithin: round(stdWithin, 3),
    min: round(min, 3),
    max: round(max, 3),
    q1: round(q1, 3),
    median: round(median, 3),
    q3: round(q3, 3),
    iqr: round(iqr, 3),
    ca: round(ca, 3),
    cp: round(cp, 3),
    cpk: round(cpk, 3),
    pp: round(pp, 3),
    ppk: round(ppk, 3),
    specType,
    oosCount,
    oosPct: round(oosPct, 2),
    estPpm,
    ucl: round(ucl, 3),
    lcl: round(lcl, 3),
    abnormalIndices: [...abnormalIndices],
    nelsonAlerts,
    policyAlerts,
    grade,
  };
}

/**
 * Deterministic pseudo-normal noise generator (Box-Muller from LCG) so offline MSA
 * repeat-cycle simulations are 100% reproducible across runs and tests.
 */
function seededNormal(seed) {
  let s = (seed >>> 0) || 123456789;
  const next = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return (s + 1) / 4294967297;
  };
  return () => {
    const u1 = Math.max(1e-9, next());
    const u2 = next();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
}

/**
 * Scientific Measurement System Analysis (MSA / Gage R&R + Attribute Agreement).
 * Goes far beyond a single Max Range:
 * - Pooled Repeatability StdDev (EV = sigma_repeat), 6*EV spread, Max Range, Avg Range
 * - %P/T (% of Tolerance Band) for two-sided specs, or %Margin for one-sided specs
 * - %GRR (Repeatability / Total Variation) & NDC (Number of Distinct Categories)
 * - AIAG MSA Grading: <10% PASS, 10~30% MARGINAL, >30% FAIL
 * - Classification Attribute Agreement (Repeat consistency, Confusion Matrix, Escape/False-Reject Rate)
 */
export function runMsaStudy(bundle, samples, {
  cycles = 10,
  mode = 'static', // 'static' (camera stationary) | 'dynamic' (re-clamping / tray motion jitter)
  config = {},
} = {}) {
  const pool = arr(samples);
  const m = Math.max(2, Math.min(30, Math.round(cycles)));
  const randn = seededNormal(mode === 'dynamic' ? 987654321 : 246813579);
  const jitterFactor = mode === 'dynamic' ? 1.0 : 0.35;

  const checks = arr(bundle?.contracts?.output?.checks).filter(c => c.kind !== 'gate');
  const perCheck = [];

  for (const check of checks) {
    const tol = {
      specEnabled: config.tolerances?.[check.id]?.specEnabled ?? check.specEnabled,
      lsl: config.tolerances?.[check.id]?.lsl ?? check.lsl,
      usl: config.tolerances?.[check.id]?.usl ?? check.usl,
    };
    // Characteristic measurement noise scale per unit (realistic sub-pixel vision noise)
    const baseNoise = check.unit === '%' ? 0.35
      : check.unit === 'gray' ? 0.55
        : check.unit === 'μm' ? 0.32
          : 0.22;
    const sigmaNoise = baseNoise * jitterFactor;

    const partRows = [];
    const partMeans = [];
    let sumWithinVar = 0;
    let validParts = 0;
    let maxRange = 0;
    let sumRange = 0;

    for (const s of pool.slice(0, 12)) {
      const baseEv = evaluateSample(bundle, s, config);
      const res = baseEv.checkResults.find(r => r.checkId === check.id);
      const baseVal = res?.worstInstance?.value;
      if (!isNum(baseVal)) continue;

      const readings = [];
      for (let c = 0; c < m; c++) {
        readings.push(round(baseVal + randn() * sigmaNoise, 3));
      }
      const mean = readings.reduce((a, b) => a + b, 0) / m;
      const rMin = Math.min(...readings);
      const rMax = Math.max(...readings);
      const range = rMax - rMin;
      const withinVar = readings.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (m - 1);

      validParts++;
      partMeans.push(mean);
      sumWithinVar += withinVar;
      sumRange += range;
      if (range > maxRange) maxRange = range;

      partRows.push({
        sampleId: s.id,
        sampleName: s.name,
        mean: round(mean, 2),
        range: round(range, 3),
        std: round(Math.sqrt(withinVar), 3),
        readings,
      });
    }

    if (!validParts) continue;

    const sigmaRepeat = Math.sqrt(sumWithinVar / validParts);
    const spread6s = 6 * sigmaRepeat;
    const avgRange = sumRange / validParts;

    // Part-to-part variation (PV)
    let sigmaPart = 0;
    if (partMeans.length > 1) {
      const grandMean = partMeans.reduce((a, b) => a + b, 0) / partMeans.length;
      const pvVar = partMeans.reduce((acc, v) => acc + (v - grandMean) ** 2, 0) / (partMeans.length - 1);
      sigmaPart = Math.sqrt(Math.max(0, pvVar - (sigmaRepeat ** 2) / m));
    }
    const sigmaTotal = Math.sqrt(sigmaRepeat ** 2 + sigmaPart ** 2);
    const pctGrrTv = sigmaTotal > 1e-9 ? (sigmaRepeat / sigmaTotal) * 100 : 0;
    const ndc = sigmaRepeat > 1e-9 && sigmaPart > 0 ? Math.max(1, Math.floor(1.41 * (sigmaPart / sigmaRepeat))) : null;

    // %P/T (% of Tolerance Band) for two-sided specs, or % of safety margin for one-sided
    let pctTolerance = null;
    let tolBasis = '无公差';
    if (isNum(tol.lsl) && isNum(tol.usl) && tol.usl > tol.lsl) {
      pctTolerance = (spread6s / (tol.usl - tol.lsl)) * 100;
      tolBasis = `公差带 ${(tol.usl - tol.lsl).toFixed(1)} ${check.unit}`;
    } else if (isNum(tol.lsl)) {
      const goodVals = partMeans.filter(v => v >= tol.lsl);
      const refSpan = goodVals.length
        ? Math.max(5, Math.abs((goodVals.reduce((a, b) => a + b, 0) / goodVals.length) - tol.lsl))
        : Math.max(5, Math.abs(tol.lsl));
      pctTolerance = (3 * sigmaRepeat / refSpan) * 100;
      tolBasis = `单边余量 ${refSpan.toFixed(1)} ${check.unit}`;
    } else if (isNum(tol.usl)) {
      const refSpan = Math.max(5, Math.abs(tol.usl));
      pctTolerance = (3 * sigmaRepeat / refSpan) * 100;
      tolBasis = `单边上限 ${tol.usl} ${check.unit}`;
    }

    const gradeMetric = isNum(pctTolerance) ? pctTolerance : pctGrrTv;
    const aiagGrade = gradeMetric < 10 ? 'PASS' : gradeMetric <= 30 ? 'MARGINAL' : 'FAIL';

    perCheck.push({
      checkId: check.id,
      title: check.title,
      unit: check.unit,
      partsTested: validParts,
      cycles: m,
      sigmaRepeat: round(sigmaRepeat, 3),
      spread6s: round(spread6s, 3),
      maxRange: round(maxRange, 3),
      avgRange: round(avgRange, 3),
      sigmaPart: round(sigmaPart, 3),
      pctTolerance: round(pctTolerance, 1),
      pctGrrTv: round(pctGrrTv, 1),
      ndc,
      tolBasis,
      aiagGrade,
      partRows,
    });
  }

  // Attribute Agreement Analysis (Classification Repeatability + Escape / False-Reject Rate)
  let totalEval = 0, agreed = 0, expectedBad = 0, escaped = 0, expectedGood = 0, falseRejected = 0;
  const confusion = {};
  const isClassificationMode = bundle?.contracts?.classification?.mode === 'classification';
  if (isClassificationMode) {
    for (const s of pool) {
      const ev = evaluateSample(bundle, s, config);
      const pred = ev.category?.id || ev.outcome;
      const truth = s.expectedCategory || s.recordedCategory;
      if (!truth) continue;
      totalEval++;
      if (pred === truth) agreed++;
      const key = `${truth}→${pred}`;
      confusion[key] = (confusion[key] || 0) + 1;
      const truthIsGood = truth === 'GOOD' || truth === 'OK';
      const predIsGood = pred === 'GOOD' || pred === 'OK';
      if (truthIsGood) {
        expectedGood++;
        if (!predIsGood) falseRejected++;
      } else {
        expectedBad++;
        if (predIsGood) escaped++;
      }
    }
  }

  const attributeAgreement = totalEval ? {
    total: totalEval,
    agreed,
    agreementPct: round((agreed / totalEval) * 100, 1),
    escapeCount: escaped,
    escapeRatePct: expectedBad ? round((escaped / expectedBad) * 100, 2) : 0,
    falseRejectCount: falseRejected,
    falseRejectRatePct: expectedGood ? round((falseRejected / expectedGood) * 100, 2) : 0,
    confusion,
  } : null;

  const overallGrade = perCheck.some(c => c.aiagGrade === 'FAIL') || (attributeAgreement && attributeAgreement.escapeCount > 0)
    ? 'FAIL'
    : perCheck.some(c => c.aiagGrade === 'MARGINAL')
      ? 'MARGINAL'
      : 'PASS';

  return {
    mode,
    cycles: m,
    sampleCount: pool.length,
    overallGrade,
    perCheck,
    attributeAgreement,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Evaluate Recipe Release Gate (CI/CD Acceptance Criteria) before committing draft changes.
 */
export function evaluateReleaseGate(replay, gatePolicy = {}) {
  const policy = {
    maxOkToNg: gatePolicy.maxOkToNg ?? 0,
    maxNgToOk: gatePolicy.maxNgToOk ?? 0,
    maxCategoryChanges: gatePolicy.maxCategoryChanges ?? 0,
    maxToFault: gatePolicy.maxToFault ?? 0,
  };
  const m = replay?.matrix || {};
  const violations = [];
  if ((m.ngToOk || 0) > policy.maxNgToOk) {
    violations.push(`漏检风险 (NG→OK) ${m.ngToOk} 件 > 门禁上限 ${policy.maxNgToOk}`);
  }
  if ((m.okToNg || 0) > policy.maxOkToNg) {
    violations.push(`新增误剔 (OK→NG) ${m.okToNg} 件 > 门禁上限 ${policy.maxOkToNg}`);
  }
  if ((m.categoryChanged || 0) > policy.maxCategoryChanges) {
    violations.push(`分类漂移 ${m.categoryChanged} 件 > 门禁上限 ${policy.maxCategoryChanges}`);
  }
  if ((m.toFault || 0) > policy.maxToFault) {
    violations.push(`新增执行故障 (FAULT) ${m.toFault} 件 > 门禁上限 ${policy.maxToFault}`);
  }
  return {
    passed: violations.length === 0,
    policy,
    violations,
    summary: violations.length === 0 ? '通过发布门禁（无超限回归风险）' : `门禁拦截：${violations.join('；')}`,
  };
}

/**
 * Render crisp dark-theme anti-glare SVG charts for SPC:
 * - 'control': I-MR Control Chart with USL/LSL spec lines, UCL/CL/LCL control lines, and Nelson alerts
 * - 'histogram': Value distribution histogram + Gaussian bell curve + USL/LSL markers
 * - 'boxplot': Grouped Box-and-Whisker plot across instances (e.g. left/middle/right or top/bottom/left/right)
 */
export function buildSpcChartSvg(chartType, values, spc, {
  lsl = null,
  usl = null,
  unit = '',
  groups = null, // [{label, values: number[]}]
  theme = 'dark', // 'dark' | 'light'
} = {}) {
  const isLight = theme === 'light';
  const pal = isLight ? {
    axis: '#cbd5e1',
    grid: '#e2e8f0',
    tick: '#475569',
    label: '#1e293b',
    spec: '#dc2626',
    ctrl: '#d97706',
    cl: '#059669',
    series: '#0284c7',
    barFill: 'rgba(2,132,199,0.22)',
    barStroke: '#0284c7',
    oosFill: 'rgba(220,38,38,0.24)',
    oosStroke: '#dc2626',
    median: '#0f172a',
    dotStroke: '#ffffff',
  } : {
    axis: '#263142',
    grid: '#1e2736',
    tick: '#64748b',
    label: '#cbd5e1',
    spec: '#f87171',
    ctrl: 'rgba(234,179,8,0.7)',
    cl: '#34d399',
    series: '#38bdf8',
    barFill: 'rgba(56,189,248,0.62)',
    barStroke: '#38bdf8',
    oosFill: 'rgba(248,113,113,0.68)',
    oosStroke: '#f87171',
    median: '#f8fafc',
    dotStroke: '#0b0f16',
  };
  const W = 720, H = 290;
  const pad = {l: 54, r: 24, t: 22, b: 32};
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;

  const clean = arr(values).filter(isNum);
  if (!clean.length) {
    return `<svg viewBox="0 0 ${W} ${H}" class="fh-spc-svg"><text x="${W / 2}" y="${H / 2}" fill="${pal.tick}" font-size="13" text-anchor="middle">暂无有效量测数据</text></svg>`;
  }

  const hasLsl = isNum(lsl);
  const hasUsl = isNum(usl);
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  if (chartType === 'histogram') {
    const allBounds = [...clean];
    if (hasLsl) allBounds.push(lsl);
    if (hasUsl) allBounds.push(usl);
    const rawMin = Math.min(...allBounds);
    const rawMax = Math.max(...allBounds);
    const span = Math.max(1e-3, rawMax - rawMin);
    const minX = rawMin - span * 0.1;
    const maxX = rawMax + span * 0.1;
    const bins = Math.max(6, Math.min(16, Math.ceil(Math.sqrt(clean.length) * 1.4)));
    const binW = (maxX - minX) / bins;
    const counts = new Array(bins).fill(0);
    for (const v of clean) {
      const idx = Math.max(0, Math.min(bins - 1, Math.floor((v - minX) / binW)));
      counts[idx]++;
    }
    const maxCount = Math.max(1, ...counts);
    const xOf = v => pad.l + ((v - minX) / (maxX - minX)) * pw;
    const yOf = c => pad.t + ph - (c / maxCount) * ph;

    let bars = '';
    for (let i = 0; i < bins; i++) {
      const bx0 = minX + i * binW;
      const bMid = bx0 + binW / 2;
      const isOos = (hasLsl && bMid < lsl) || (hasUsl && bMid > usl);
      const x = xOf(bx0) + 1;
      const w = Math.max(2, (pw / bins) - 2);
      const y = yOf(counts[i]);
      const h = pad.t + ph - y;
      bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${isOos ? pal.oosFill : pal.barFill}" stroke="${isOos ? pal.oosStroke : pal.barStroke}" stroke-width="1"/>`;
    }

    // Normal density overlay
    let curve = '';
    if (isNum(spc?.mean) && isNum(spc?.stdOverall) && spc.stdOverall > 1e-6) {
      const pts = [];
      const peakScale = clean.length * binW / (spc.stdOverall * Math.sqrt(2 * Math.PI));
      for (let i = 0; i <= 48; i++) {
        const vx = minX + (i / 48) * (maxX - minX);
        const z = (vx - spc.mean) / spc.stdOverall;
        const density = peakScale * Math.exp(-0.5 * z * z);
        pts.push(`${xOf(vx).toFixed(1)},${yOf(Math.min(maxCount, density)).toFixed(1)}`);
      }
      curve = `<polyline fill="none" stroke="${pal.cl}" stroke-width="2.2" points="${pts.join(' ')}"/>`;
    }

    let markers = '';
    if (hasLsl) {
      const lx = xOf(lsl);
      markers += `<line x1="${lx.toFixed(1)}" y1="${pad.t}" x2="${lx.toFixed(1)}" y2="${pad.t + ph}" stroke="${pal.spec}" stroke-width="1.6" stroke-dasharray="5,3"/><text x="${(lx + 4).toFixed(1)}" y="${pad.t + 12}" fill="${pal.spec}" font-size="11" font-weight="700">LSL ${lsl}</text>`;
    }
    if (hasUsl) {
      const ux = xOf(usl);
      markers += `<line x1="${ux.toFixed(1)}" y1="${pad.t}" x2="${ux.toFixed(1)}" y2="${pad.t + ph}" stroke="${pal.spec}" stroke-width="1.6" stroke-dasharray="5,3"/><text x="${(ux - 4).toFixed(1)}" y="${pad.t + 12}" fill="${pal.spec}" font-size="11" font-weight="700" text-anchor="end">USL ${usl}</text>`;
    }
    const ticks = [minX, (minX + maxX) / 2, maxX].map(v =>
      `<text x="${xOf(v).toFixed(1)}" y="${H - 8}" fill="${pal.tick}" font-size="11" text-anchor="middle">${v.toFixed(1)}${unit ? ` ${esc(unit)}` : ''}</text>`
    ).join('');

    return `<svg viewBox="0 0 ${W} ${H}" class="fh-spc-svg">
      <line x1="${pad.l}" y1="${pad.t + ph * 0.5}" x2="${W - pad.r}" y2="${pad.t + ph * 0.5}" stroke="${pal.grid}" stroke-dasharray="2,3"/>
      <line x1="${pad.l}" y1="${pad.t + ph}" x2="${W - pad.r}" y2="${pad.t + ph}" stroke="${pal.axis}"/>
      ${bars}${curve}${markers}${ticks}
    </svg>`;
  }

  if (chartType === 'boxplot') {
    const grpList = (arr(groups).length ? groups : [{label: '全部样本', values: clean}])
      .filter(g => arr(g.values).filter(isNum).length > 0);
    const allVals = grpList.flatMap(g => g.values.filter(isNum));
    if (hasLsl) allVals.push(lsl);
    if (hasUsl) allVals.push(usl);
    const minY = Math.min(...allVals);
    const maxY = Math.max(...allVals);
    const span = Math.max(1e-3, maxY - minY);
    const lo = minY - span * 0.12;
    const hi = maxY + span * 0.12;
    const yOf = v => pad.t + ph - ((v - lo) / (hi - lo)) * ph;

    let specLines = '';
    if (hasLsl) {
      const y = yOf(lsl);
      specLines += `<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="${pal.spec}" stroke-width="1.5" stroke-dasharray="5,3"/><text x="${pad.l - 6}" y="${(y + 3).toFixed(1)}" fill="${pal.spec}" font-size="10.5" font-weight="700" text-anchor="end">LSL</text>`;
    }
    if (hasUsl) {
      const y = yOf(usl);
      specLines += `<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="${pal.spec}" stroke-width="1.5" stroke-dasharray="5,3"/><text x="${pad.l - 6}" y="${(y + 3).toFixed(1)}" fill="${pal.spec}" font-size="10.5" font-weight="700" text-anchor="end">USL</text>`;
    }

    const colW = pw / grpList.length;
    let boxes = '';
    grpList.forEach((g, idx) => {
      const s = g.values.filter(isNum).sort((a, b) => a - b);
      const q1 = quantile(s, 0.25), med = quantile(s, 0.5), q3 = quantile(s, 0.75);
      const gMin = s[0], gMax = s[s.length - 1];
      const cx = pad.l + colW * (idx + 0.5);
      const bw = Math.min(46, colW * 0.45);
      const anyOos = s.some(v => (hasLsl && v < lsl) || (hasUsl && v > usl));
      const stroke = anyOos ? pal.oosStroke : pal.barStroke;
      const fill = anyOos ? pal.oosFill : pal.barFill;
      boxes += `
        <line x1="${cx.toFixed(1)}" y1="${yOf(gMax).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yOf(gMin).toFixed(1)}" stroke="${stroke}" stroke-width="1.5"/>
        <line x1="${(cx - bw * 0.35).toFixed(1)}" y1="${yOf(gMax).toFixed(1)}" x2="${(cx + bw * 0.35).toFixed(1)}" y2="${yOf(gMax).toFixed(1)}" stroke="${stroke}" stroke-width="1.5"/>
        <line x1="${(cx - bw * 0.35).toFixed(1)}" y1="${yOf(gMin).toFixed(1)}" x2="${(cx + bw * 0.35).toFixed(1)}" y2="${yOf(gMin).toFixed(1)}" stroke="${stroke}" stroke-width="1.5"/>
        <rect x="${(cx - bw / 2).toFixed(1)}" y="${yOf(q3).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(3, yOf(q1) - yOf(q3)).toFixed(1)}" rx="3" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
        <line x1="${(cx - bw / 2).toFixed(1)}" y1="${yOf(med).toFixed(1)}" x2="${(cx + bw / 2).toFixed(1)}" y2="${yOf(med).toFixed(1)}" stroke="${pal.median}" stroke-width="2.2"/>
        <text x="${cx.toFixed(1)}" y="${H - 8}" fill="${pal.label}" font-size="11.5" text-anchor="middle">${esc(g.label)}</text>
      `;
    });

    const yTicks = [lo, (lo + hi) / 2, hi].map(v =>
      `<line x1="${pad.l}" y1="${yOf(v).toFixed(1)}" x2="${W - pad.r}" y2="${yOf(v).toFixed(1)}" stroke="${pal.grid}" stroke-dasharray="2,3"/>
       <text x="${pad.l - 6}" y="${(yOf(v) + 3).toFixed(1)}" fill="${pal.tick}" font-size="10.5" text-anchor="end">${v.toFixed(1)}</text>`
    ).join('');

    return `<svg viewBox="0 0 ${W} ${H}" class="fh-spc-svg">
      ${yTicks}
      <line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ph}" stroke="${pal.axis}"/>
      <line x1="${pad.l}" y1="${pad.t + ph}" x2="${W - pad.r}" y2="${pad.t + ph}" stroke="${pal.axis}"/>
      ${specLines}${boxes}
    </svg>`;
  }

  // Default: I-MR Control Chart
  const allVals = [...clean];
  if (hasLsl) allVals.push(lsl);
  if (hasUsl) allVals.push(usl);
  if (isNum(spc?.ucl)) allVals.push(spc.ucl);
  if (isNum(spc?.lcl)) allVals.push(spc.lcl);
  const minY = Math.min(...allVals);
  const maxY = Math.max(...allVals);
  const span = Math.max(1e-3, maxY - minY);
  const lo = minY - span * 0.1;
  const hi = maxY + span * 0.1;
  const xOf = i => pad.l + (clean.length === 1 ? pw / 2 : (i / (clean.length - 1)) * pw);
  const yOf = v => pad.t + ph - ((v - lo) / (hi - lo)) * ph;

  const hLine = (v, color, label, dash = '') => {
    if (!isNum(v)) return '';
    const y = yOf(v);
    return `<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="${color}" stroke-width="1.4"${dash ? ` stroke-dasharray="${dash}"` : ''}/>
      <text x="${W - pad.r - 2}" y="${(y - 4).toFixed(1)}" fill="${color}" font-size="10.5" font-weight="600" text-anchor="end">${label} ${v.toFixed(1)}</text>`;
  };

  const abn = new Set(spc?.abnormalIndices || []);
  const pts = clean.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
  const dots = clean.map((v, i) => {
    const oos = (hasLsl && v < lsl) || (hasUsl && v > usl);
    const isWarn = abn.has(i);
    const fill = oos ? pal.spec : isWarn ? pal.ctrl : pal.series;
    const r = oos || isWarn ? 4.6 : 3.5;
    return `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(v).toFixed(1)}" r="${r}" fill="${fill}" stroke="${pal.dotStroke}" stroke-width="1.2"><title>#${i + 1}: ${v} ${esc(unit)}</title></circle>`;
  }).join('');

  const yTicks = [lo, (lo + hi) / 2, hi].map(v =>
    `<line x1="${pad.l}" y1="${yOf(v).toFixed(1)}" x2="${W - pad.r}" y2="${yOf(v).toFixed(1)}" stroke="${pal.grid}" stroke-dasharray="2,3"/>
     <text x="${pad.l - 6}" y="${(yOf(v) + 3).toFixed(1)}" fill="${pal.tick}" font-size="10.5" text-anchor="end">${v.toFixed(1)}</text>`
  ).join('');

  return `<svg viewBox="0 0 ${W} ${H}" class="fh-spc-svg">
    ${yTicks}
    <line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ph}" stroke="${pal.axis}"/>
    <line x1="${pad.l}" y1="${pad.t + ph}" x2="${W - pad.r}" y2="${pad.t + ph}" stroke="${pal.axis}"/>
    ${hLine(usl, pal.spec, 'USL', '5,3')}
    ${hLine(lsl, pal.spec, 'LSL', '5,3')}
    ${hLine(spc?.ucl, pal.ctrl, 'UCL', '3,3')}
    ${hLine(spc?.mean, pal.cl, 'CL', '')}
    ${hLine(spc?.lcl, pal.ctrl, 'LCL', '3,3')}
    <polyline fill="none" stroke="${pal.series}" stroke-width="2" points="${pts}"/>
    ${dots}
    <text x="${pad.l}" y="${H - 8}" fill="${pal.tick}" font-size="11">#1</text>
    <text x="${W - pad.r}" y="${H - 8}" fill="${pal.tick}" font-size="11" text-anchor="end">#${clean.length} (${esc(unit || 'val')})</text>
  </svg>`;
}
