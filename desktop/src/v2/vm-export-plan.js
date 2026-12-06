// Build the dependency closure only when a user requests an export.
export function vmExportPlan(scheme, targetId) {
  const graph = scheme?.operatorGraph;
  const definitions = new Map(graph?.nodes.map(node => [node.id, node]));
  if (!definitions.has(targetId)) throw Error('当前方案没有这个节点。');
  const execution = scheme.execution || {};
  const slots = execution.inputSlots || [];
  if (slots.length > 1 || Object.keys(execution.referenceInputs || {}).length ||
      Object.keys(execution.resourceInputs || {}).length) {
    throw Error('VM 4.3 首版支持单张原图。此方案声明了多路输入、参考图或外部资源。');
  }
  const nodes = [], seen = new Set(), visiting = new Set();
  function visit(id) {
    if (seen.has(id)) return;
    if (visiting.has(id)) throw Error('节点依赖形成了环。');
    const node = definitions.get(id);
    if (!node) throw Error('找不到上游节点 ' + id);
    if (!node.code || node.nativePlan || node.executionBackend === 'rust-native' || !['python', 'python3'].includes(node.language || 'python') ||
        node.disabled || node.when || node.parentId || node.prerequisites?.anyOf?.length ||
        graph.nodes.some(child => child.parentId === id) || Object.keys(node.resourceInputs || {}).length) {
      throw Error('节点 ' + id + ' 无法导出。首版支持已启用、无条件分支的 Python 节点。');
    }
    visiting.add(id);
    for (const edge of graph.edges || []) if (edge.to === id) visit(edge.from);
    const inputs = {};
    for (const [slot, {nodeId, artifactId}] of Object.entries(node.inputs || {})) {
      visit(nodeId);
      const output = definitions.get(nodeId).expected_outputs?.find(out => out.id === artifactId);
      if (!output || !['image', 'json'].includes(output.dataContract?.kind || (output.type === 'evidence' ? 'json' : output.type))) {
        throw Error(id + '.' + slot + ' 缺少可传递的图像或 JSON 输出 ' + artifactId);
      }
      inputs[slot] = {nodeId, artifactId};
    }
    visiting.delete(id);
    seen.add(id);
    nodes.push({id, title: node.title || id, inputs, code: node.code, parameters: node.parameters || {},
      expected_outputs: node.expected_outputs || []});
  }
  visit(targetId);
  const ports = [], unavailable = [];
  const names = new Set(['resultvalid','modustatus','inimage']);
  const metrics = scheme.classificationSpec?.metrics || [];
  for (const binding of scheme.metricBindings || []) {
    if (binding.nodeId !== targetId) continue;
    const metric = metrics.find(item => item.id === binding.metric);
    const type = metric && (metric.type || 'number');
    if (!['boolean', 'integer', 'number', 'float'].includes(type) || !binding.path) {
      unavailable.push(binding.metric);
      continue;
    }
    let port = binding.metric;
    if (!/^[A-Za-z][A-Za-z0-9]{0,47}$/.test(port) || names.has(port.toLowerCase())) {
      let index = ports.length + 1;
      do {port = 'Value' + index++;} while (names.has(port.toLowerCase()));
    }
    names.add(port.toLowerCase());
    ports.push({port, metric: binding.metric, path: binding.path, type,
      vmType: ['float', 'number'].includes(type) ? 'FLOAT' : 'INT'});
  }
  unavailable.push(...nodes.at(-1).expected_outputs.map(output => output.id));
  if (ports.length > 64) throw Error('VM 导出最多支持 64 个测量端口。');
  return {schema:'agentcv-vm43-1', targetId, inputSlot: slots[0]?.id || 'image', nodes, ports, unavailable};
}
