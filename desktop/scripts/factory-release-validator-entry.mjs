// Fixed backend entry. Never import a station-provided module or execute recipe code.
import {lintFactoryBundle} from '../src/factory/bundle-contract.js';
import {runWhatIfReplay} from '../src/factory/evaluation-engine.js';
import {evaluateReleaseGate} from '../src/factory/quality-engine.js';

export function validateRegisteredChange({bundle, baseline, snapshot, policy}) {
  const hardErrors = [];
  if (bundle?.schema !== 'agentcv-factory-bundle-1' || !bundle?.manifest?.bundleId) hardErrors.push('未注册的配方格式');
  if (!Array.isArray(bundle?.goldenSamples) || !bundle.goldenSamples.length) hardErrors.push('注册配方缺少固定回测样本');
  if (!Array.isArray(bundle?.contracts?.output?.checks) || !bundle.contracts.output.checks.length) hardErrors.push('注册配方缺少检测项');
  if (hardErrors.length) return {hardErrors, passed: false};
  hardErrors.push(...lintFactoryBundle(bundle).filter(i => i.severity === 'error').map(i => `${i.code}: ${i.message}`));
  const checks = new Map(bundle.contracts.output.checks.map(c => [c.id, c]));
  const params = new Map((bundle.contracts.tunableParams || []).map(p => [p.paramPath, p]));
  for (const config of [baseline, snapshot]) {
    for (const [id, bounds] of Object.entries(config.tolerances || {})) {
      if (!checks.has(id)) hardErrors.push(`未知检测项 ${id}`);
      for (const key of ['lsl', 'usl']) if (bounds[key] != null && !Number.isFinite(bounds[key])) hardErrors.push(`限值无效 ${id}.${key}`);
      if (Number.isFinite(bounds.lsl) && Number.isFinite(bounds.usl) && bounds.lsl > bounds.usl) hardErrors.push(`限值顺序无效 ${id}`);
    }
    for (const [path, value] of Object.entries(config.paramOverrides || {})) {
      const spec = params.get(path);
      if (!spec || !Number.isFinite(value) || !Number.isFinite(spec.min) || !Number.isFinite(spec.max) || value < spec.min || value > spec.max) hardErrors.push(`参数未登记或超范围 ${path}`);
    }
  }
  if (hardErrors.length) return {hardErrors, passed: false};
  // Exactly the registered golden data, not caller-supplied replay summaries or mutable UI pools.
  let replay;
  if (bundle.manifest.productionBackend === 'lid-pkg-native-v1' && !Object.keys(baseline.paramOverrides || {}).length && !Object.keys(snapshot.paramOverrides || {}).length) {
    const classify = (sample, config) => {
      if (!['GOOD', 'UNKNOWN', 'UNWELDED', 'SKEW', 'FAULT'].includes(sample.nativeCategoryId)) throw new Error('固定样本缺少原生分类来源');
      if (sample.nativeCategoryId !== 'GOOD') return sample.nativeCategoryId;
      for (const check of checks.values()) {
        const limit = {...check, ...config.tolerances?.[check.id]};
        if (!limit.specEnabled || (!Number.isFinite(limit.lsl) && !Number.isFinite(limit.usl))) continue;
        const rows = sample.valuesByCheck?.[check.id] || [];
        if (!rows.length || rows.some(r => r.status !== 'MEASURED' || !Number.isFinite(r.value) || (Number.isFinite(limit.lsl) && r.value < limit.lsl) || (Number.isFinite(limit.usl) && r.value > limit.usl))) return 'UNKNOWN';
      }
      return 'GOOD';
    };
    const matrix = {okToOk: 0, okToNg: 0, ngToOk: 0, ngToNg: 0, toFault: 0, fromFault: 0, categoryChanged: 0};
    try {
      for (const sample of bundle.goldenSamples) {
        const before = classify(sample, baseline), after = classify(sample, snapshot);
        matrix[before === 'GOOD' ? (after === 'GOOD' ? 'okToOk' : 'okToNg') : (after === 'GOOD' ? 'ngToOk' : 'ngToNg')]++;
        if (before !== after) matrix.categoryChanged++;
      }
    } catch (err) { return {hardErrors: [err.message], passed: false}; }
    replay = {matrix};
  } else replay = runWhatIfReplay(bundle, bundle.goldenSamples, baseline, snapshot);
  const gate = evaluateReleaseGate(replay, policy);
  return {hardErrors, passed: gate.passed, gate, matrix: replay.matrix, sampleCount: bundle.goldenSamples.length,
    boundary: '后端固定 JS 校验器执行已注册配方的固定样本回放与同源量测 lint；不重新采图或运行现场算法，不证明样本覆盖现场分布。'};
}

if (process.argv.includes('--backend-stdio')) {
  let text = '';
  for await (const chunk of process.stdin) { text += chunk; if (text.length > 32_000_000) throw new Error('验证输入过大'); }
  try { process.stdout.write(JSON.stringify(validateRegisteredChange(JSON.parse(text)))); }
  catch { process.stdout.write(JSON.stringify({hardErrors: ['固定校验器执行失败'], passed: false})); process.exitCode = 1; }
}
