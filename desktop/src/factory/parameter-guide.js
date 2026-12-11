import {svg, text, line, circle, arrow, ink} from '../svg-kit.js';
import {renderChatMarkdown} from '../chat-markdown.js';
import {documentationFigures, documentationVisual} from '../node-documentation-page.js';
import {normalizeParameterGuide, parameterGuideText} from './parameter-guide-definition.js';

// Definition-only illustrations. Never accept a sample, evaluation or draft config here.
const limits = symbol => text(20, 208, `LSL ≤ ${symbol} ≤ USL：下限 / 上限；启用判定后，超出范围判 NG`, 13)
  + text(20, 232, '关闭判定仅监控；缺测不以 0 代替。限值不改变量测几何。', 13, ink.muted);
const diagrams = {
  'area-equivalent-circle': () => svg(
    '<path d="M40 85 Q30 35 90 40 Q150 18 175 75 Q195 115 145 145 Q80 175 45 130 Z" fill="none" stroke="#f4b362" stroke-width="2"/>'
    + text(38, 186, '源轮廓 → 面积 A', 14, ink.orange)
    + arrow(193, 95, 230, 95)
    + circle(297, 95, 51, 'none', 'stroke="#78bddd" stroke-width="2"')
    + circle(297, 95, 3) + arrow(297, 95, 348, 95)
    + text(314, 86, 'R', 18) + text(245, 163, '面积相同的等效圆', 14, ink.blue)
    + text(245, 186, 'R = √(A / π)', 16) + limits('R'),
    {width: 440, height: 250, label: '面积等效半径：源轮廓、等效圆、R 与上下限'}),
  'normal-segment': () => svg(
    line(40, 140, 390, 140, ink.orange, 3) + text(244, 168, '基准直边', 14, ink.orange)
    + circle(150, 46, 4) + text(166, 48, '量测起点', 14)
    + arrow(150, 46, 150, 140) + text(118, 101, 'd', 18, ink.blue)
    + '<path d="M150 128 H162 V140" fill="none" stroke="#78bddd"/>'
    + text(20, 186, 'd：起点沿基准直边法向的距离（垂直于直边）', 14) + limits('d'),
    {width: 440, height: 250, label: '法向距离：量测起点、基准直边、垂距与上下限'}),
  segment: () => svg(
    circle(86, 104, 5, ink.orange) + text(48, 84, '起点 P1', 14, ink.orange)
    + circle(354, 104, 5, ink.orange) + text(312, 84, '终点 P2', 14, ink.orange)
    + arrow(92, 104, 348, 104) + text(214, 90, 'L', 18, ink.blue)
    + text(20, 176, 'L：两点之间的直接量测线段长度', 14) + limits('L'),
    {width: 440, height: 250, label: '线段距离：量测起终点、线段长度与上下限'}),
};

export function resolveParameterGuide(bundle, check) {
  const node = bundle.pipeline?.nodes?.find(n => n.id === check.nodeId)
    || bundle.docs?.operators?.find(n => n.id === check.nodeId);
  const authored = normalizeParameterGuide(check.parameterGuide) || normalizeParameterGuide(node?.parameterGuide);
  const diagram = Object.hasOwn(diagrams, check.measurementGeometry) ? diagrams[check.measurementGeometry] : null;
  const saved = parameterGuideText(node?.documentation);
  const hasSavedFigure = /agentcv-figure:|<(?:svg|html|figure)\b|```(?:svg|html)\b/i.test(saved);
  // Prefer an authored group guide; otherwise use known geometry and/or saved L1 prose.
  const documentation = authored?.documentation || (!diagram || hasSavedFigure ? saved : '');
  const drawing = !authored && !hasSavedFigure && diagram ? diagram() : '';
  if (!documentation && !drawing) return null;
  const paths = new Set(check.tunableParamPaths || []);
  return {
    key: `${check.nodeId || ''}:${check.id}`,
    documentation,
    drawing,
    parameters: (bundle.contracts?.tunableParams || []).filter(t => t.nodeId === check.nodeId && paths.has(t.paramPath)),
  };
}

export function buildParameterGuide(bundle, check, openStates, doc = globalThis.document) {
  const guide = resolveParameterGuide(bundle, check);
  if (!guide) return null;
  const details = doc.createElement('details');
  details.className = 'fh-parameter-guide';
  details.dataset.guideKey = guide.key;
  const summary = doc.createElement('summary');
  summary.textContent = '参数图解';
  details.append(summary);
  const content = doc.createElement('div');
  content.className = 'fh-parameter-guide-content';
  const note = doc.createElement('p');
  note.textContent = '测量原理说明（静态示意，不随当前图片变化）';
  content.append(note);
  if (guide.drawing) {
    const drawing = doc.createElement('div');
    drawing.innerHTML = guide.drawing;
    content.append(drawing);
  }
  if (guide.documentation) content.append(renderChatMarkdown(guide.documentation, {
    document: doc,
    renderFigure: documentationFigures(doc, bundle.docs?.resourceAssets || []),
    renderVisual: metadata => {
      const visual = documentationVisual(metadata, {document: doc});
      // Static authored diagrams cannot run scripts or fetch live measurements.
      visual.frame.setAttribute('sandbox', '');
      visual.frame.srcdoc = visual.html;
      return visual.figure;
    },
  }));
  for (const param of guide.parameters) {
    const row = doc.createElement('p');
    row.textContent = `${param.label || param.key || param.paramPath}${param.tuningHint ? '：' + param.tuningHint : ''}`;
    content.append(row);
  }
  details.append(content);
  details.open = openStates.get(guide.key) === true;
  details.addEventListener('toggle', () => {
    // A queued toggle from a replaced detail must not overwrite its replacement.
    if (details.isConnected) openStates.set(guide.key, details.open);
  });
  // Store immediately on activation, before another control can trigger a rerender.
  summary.addEventListener('click', event => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    details.open = !details.open;
    openStates.set(guide.key, details.open);
  });
  summary.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      summary.click();
    }
  });
  return details;
}
