// Project numerical results into a bounded tool response. Image artifacts stay in the runtime.
export function inspectionReport(image, record, runs, verdict, nodeId) {
  let remaining = 16384;
  let truncated = false;
  function value(input, depth = 0) {
    if (remaining <= 0 || depth > 8) { truncated = true; return undefined; }
    remaining -= 8;
    if (typeof input === 'string') {
      if (input.startsWith('data:')) { truncated = true; return undefined; }
      const text = input.slice(0, Math.max(0, Math.min(remaining, 1024)));
      remaining -= text.length;
      if (text !== input) truncated = true;
      return text;
    }
    if (input === null || typeof input !== 'object') return input;
    const out = Array.isArray(input) ? [] : Object.create(null);
    for (const key in input) {
      if (!Object.hasOwn(input,key)) continue;
      if (remaining <= key.length) { truncated = true; break; }
      if (['pixels','base64','dataUrl','dataURL','code'].includes(key)) { truncated = true; continue; }
      remaining -= key.length;
      const item = value(input[key], depth + 1);
      if (item !== undefined) out[key] = item;
    }
    return out;
  }
  const nodes = runs.filter(run => !nodeId || run.schemeNodeId === nodeId).map(run => ({
    nodeId:run.schemeNodeId, runId:run.runId, status:run.status, durationMs:run.durationMs,
    result:value(run.result), error:value(run.error || run.execution?.error),
  }));
  return {
    image:{id:image.id,name:image.name}, at:record?.at, durationMs:record?.timing?.totalMs,
    verdict:verdict && {categoryId:verdict.categoryId, categoryTitle:verdict.categoryTitle,
      quality:verdict.quality, regressionStatus:verdict.regressionStatus, executionStatus:verdict.executionStatus},
    nodeStates:(record?.nodeStates || []).filter(s => !nodeId || s.nodeId === nodeId)
      .map(s => ({nodeId:s.nodeId,status:s.status,runId:s.runId})),
    nodes, truncated,
  };
}
