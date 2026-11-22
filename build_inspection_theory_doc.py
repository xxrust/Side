from pathlib import Path
from textwrap import wrap
import math

from PIL import Image, ImageDraw, ImageFont
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.shared import Inches, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn


ROOT = Path('/Users/liangshiben/13-cv')
OUT = ROOT / 'docs' / 'inspection-theory'
FIG = OUT / 'figures'
OUT.mkdir(parents=True, exist_ok=True)
FIG.mkdir(parents=True, exist_ok=True)

FONT_PATH = '/System/Library/Fonts/Hiragino Sans GB.ttc'
FONT_BOLD_PATH = FONT_PATH


def font(size, bold=False):
    path = FONT_BOLD_PATH if bold else FONT_PATH
    try:
        return ImageFont.truetype(path, size, index=2 if bold else 0)
    except Exception:
        return ImageFont.load_default()


def wrap_lines(text, width):
    lines = []
    for para in text.split('\n'):
        if not para:
            lines.append('')
            continue
        lines.extend(wrap(para, width=width, break_long_words=True, break_on_hyphens=False))
    return lines


def draw_centered(draw, xy, text, fnt, fill='#17324D', max_width=None, line_gap=6):
    x, y = xy
    lines = wrap_lines(text, max_width) if max_width else text.split('\n')
    boxes = [draw.textbbox((0, 0), line if line else ' ', font=fnt) for line in lines]
    heights = [b[3] - b[1] for b in boxes]
    total = sum(heights) + line_gap * max(0, len(lines) - 1)
    cy = y - total / 2
    for line, b, h in zip(lines, boxes, heights):
        w = b[2] - b[0]
        draw.text((x - w / 2 - b[0], cy - b[1]), line, font=fnt, fill=fill)
        cy += h + line_gap


def rounded_box(draw, box, fill, outline='#8FA3B3', radius=18, width=3):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def arrow(draw, start, end, fill='#2E7D7A', width=5, dashed=False):
    x1, y1 = start
    x2, y2 = end
    if dashed:
        dist = math.hypot(x2 - x1, y2 - y1)
        steps = max(1, int(dist / 16))
        for i in range(0, steps, 2):
            a = i / steps
            b = min(1, (i + 1) / steps)
            draw.line(
                (x1 + (x2 - x1) * a, y1 + (y2 - y1) * a, x1 + (x2 - x1) * b, y1 + (y2 - y1) * b),
                fill=fill,
                width=width,
            )
    else:
        draw.line((x1, y1, x2, y2), fill=fill, width=width)
    angle = math.atan2(y2 - y1, x2 - x1)
    size = 13
    p1 = (x2 - size * math.cos(angle - 0.48), y2 - size * math.sin(angle - 0.48))
    p2 = (x2 - size * math.cos(angle + 0.48), y2 - size * math.sin(angle + 0.48))
    draw.polygon([(x2, y2), p1, p2], fill=fill)


def new_canvas(size=(1600, 900)):
    img = Image.new('RGB', size, '#F8F7F4')
    d = ImageDraw.Draw(img)
    d.rectangle((0, 0, size[0], 14), fill='#245C5A')
    return img, d


def save_fig1():
    """图 1：视觉检测本体七层语义骨架与实例边界"""
    img, d = new_canvas((1600, 880))
    draw_centered(d, (800, 56), '视觉检测本体的语义分层与边界', font(40, True), fill='#172B3A')

    top_boxes = [
        ('1 通用本体', '跨项目稳定原语\n实体 · 特征 · 观测 · 代理量\n质量特性 · 程序 · 证据', '#E5F2F0', '#3F7D7A'),
        ('2 领域本体', '产品族共享语义\n如封装盖板 · 焊缝\n常见光学与瑕疵模式', '#E8F0FA', '#4E729A'),
        ('3 项目本体', '当前项目定义\n对象 · 关系 · 代理量\n瑕疵定义 · 干扰因子', '#FFF4DA', '#B8842E'),
        ('4 成像与观测层', '3D→2D 投影桥梁\n相机/打光工况清单\n可见性 · 仿真/实采域', '#F4EBF8', '#7D5C94'),
    ]
    x0, y1, w, h, gap = 50, 130, 345, 220, 40
    for i, (head, body, fill, edge) in enumerate(top_boxes):
        x = x0 + i * (w + gap)
        rounded_box(d, (x, y1, x + w, y1 + h), fill, edge, radius=18, width=3)
        draw_centered(d, (x + w / 2, y1 + 42), head, font(27, True), fill='#172B3A')
        draw_centered(d, (x + w / 2, y1 + 135), body, font(21), fill='#2A3B47', line_gap=7)
        if i < len(top_boxes) - 1:
            arrow(d, (x + w + 6, y1 + h / 2), (x + w + gap - 6, y1 + h / 2), '#245C5A')

    # Second row: Three separated downstream layers
    bot_boxes = [
        ('5 三类规格与约束（严格分账）', '产品规格：公差 / 限度样板 / 瑕疵判据\n算法验收门槛：漏杀 / 过杀 / GR&R / 覆盖\n系统运行约束：节拍 300ms / 算力 / 回退', '#FCECEB', '#B05753'),
        ('6 检测方案与回归基准', '定位 / 量测 / 瑕疵检出节点图\n开发集与保留验收集（分域分账）\n修复 / 退步对比与工程经验库', '#EBF3EC', '#487E56'),
        ('7 工件实例、人工真值与证据', '单件图像 · 实测值 · 候选瑕疵 · 判定\n人工真值标注（独立于算法结果）\n严禁直接回写为本体定义', '#EFEFEF', '#64727D'),
    ]
    bx0, y2, bw, bh, bgap = 50, 445, 470, 245, 45
    for i, (head, body, fill, edge) in enumerate(bot_boxes):
        x = bx0 + i * (bw + bgap)
        rounded_box(d, (x, y2, x + bw, y2 + bh), fill, edge, radius=18, width=3)
        draw_centered(d, (x + bw / 2, y2 + 44), head, font(25, True), fill='#172B3A')
        draw_centered(d, (x + bw / 2, y2 + 150), body, font(21), fill='#2A3B47', line_gap=9)
        if i < len(bot_boxes) - 1:
            arrow(d, (x + bw + 8, y2 + bh / 2), (x + bw + bgap - 8, y2 + bh / 2), '#245C5A')

    # Vertical connections
    arrow(d, (1012, 354), (285, 440), '#5D7384', width=4, dashed=True)
    arrow(d, (1012, 354), (800, 440), '#5D7384', width=4, dashed=True)
    arrow(d, (1397, 354), (1315, 440), '#7D5C94', width=4)

    rounded_box(d, (120, 745, 1480, 832), '#1F3A52', '#1F3A52', radius=14, width=2)
    draw_centered(
        d,
        (800, 788),
        '核心红线：定义层（1–3）与实例/真值层（7）物理隔离；仿真域与实采域强制分账。',
        font(24, True),
        fill='#FFFFFF',
    )
    img.save(FIG / '01_ontology_layers.png')


def save_fig2():
    """图 2：3D 光学仿真与实采双通道接入 2D 算法平台的桥接契约"""
    img, d = new_canvas((1600, 920))
    draw_centered(d, (800, 56), '3D→2D 光学成像桥梁：仿真与实采双通道合流契约', font(38, True), fill='#172B3A')

    # Left column: two acquisition channels (shifted right slightly to leave a clean gutter on the left for feedback)
    rounded_box(d, (75, 130, 485, 430), '#FFF4DA', '#B8842E', radius=18, width=3)
    draw_centered(d, (280, 172), '上游通道 A：Blender 3D 仿真', font(25, True), fill='#172B3A')
    draw_centered(
        d,
        (280, 295),
        '原始 3D 工件模型 + 可控 3D 瑕疵注入\n（尺寸偏差 / 划痕 / 崩边 / 污染）\n仿真光源 · 相机内外参 · 材质\n自动输出：2D 渲染图 + 精确投影掩膜\n证据域标记：blender_sim',
        font(20),
        fill='#2A3B47',
        line_gap=8,
    )

    rounded_box(d, (75, 480, 485, 760), '#E5F2F0', '#3F7D7A', radius=18, width=3)
    draw_centered(d, (280, 522), '上游通道 B：真实产线/实验采图', font(25, True), fill='#172B3A')
    draw_centered(
        d,
        (280, 640),
        '真实物理工件（良品 + 真实瑕疵件）\n真实相机 · 镜头 · 打光 · 标定文件\n含真实反光、噪点、表面微纹理\n人工核对或复判产出参考真值\n证据域标记：real_capture',
        font(20),
        fill='#2A3B47',
        line_gap=8,
    )

    # Middle column: unified contract
    rounded_box(d, (575, 225, 1005, 675), '#F4EBF8', '#7D5C94', radius=20, width=4)
    draw_centered(d, (790, 272), '统一接入契约', font(28, True), fill='#4A2F5E')
    draw_centered(d, (790, 312), 'Acquisition / Scene Manifest', font(22, True), fill='#7D5C94')
    draw_centered(
        d,
        (790, 485),
        '• imageId + sha256 内容身份\n• evidenceDomain（仿真 / 实采）\n• 成像工况标签（打光/视角/标定）\n• 可观测状态（可见/推估/歧义）\n• 干扰因子标注（反光/色差/污渍）\n• 可选 3D 投影真值与注入瑕疵 ID\n\n分开建设阶段：只读导入\n未来合流阶段：共享同一项目本体',
        font(20),
        fill='#2A3B47',
        line_gap=8,
    )

    # Right column: AgentCV downstream
    rounded_box(d, (1095, 145, 1555, 435), '#E8F0FA', '#4E729A', radius=18, width=3)
    draw_centered(d, (1325, 188), '下游：AgentCV 算法平台', font(26, True), fill='#172B3A')
    draw_centered(
        d,
        (1325, 308),
        '消费 2D 图像 + Manifest 元数据\n建立“视觉代理量”与物理特征绑定\n人机协同迭代尺寸与瑕疵检测算子\n记录反例与分工况统计覆盖',
        font(21),
        fill='#2A3B47',
        line_gap=9,
    )

    rounded_box(d, (1095, 485, 1555, 760), '#FCECEB', '#B05753', radius=18, width=3)
    draw_centered(d, (1325, 528), 'Sim-to-Real 门禁规则', font(26, True), fill='#8A2E2B')
    draw_centered(
        d,
        (1325, 645),
        '1. 仿真图：允许光学可行性验证、\n   算法原型开发、极端反例压测\n2. 实采图：唯一可用于正式保留验收、\n   MSA 与产线交付发布\n3. 2D 失败反例可回传 Blender 做定向寻优',
        font(20),
        fill='#2A3B47',
        line_gap=8,
    )

    arrow(d, (490, 280), (568, 360), '#B8842E', width=5)
    arrow(d, (490, 620), (568, 540), '#3F7D7A', width=5)
    arrow(d, (1012, 370), (1088, 300), '#4E729A', width=5)
    arrow(d, (1012, 540), (1088, 600), '#B05753', width=5)

    # Feedback arrow routed cleanly outside all boxes along bottom + far-left gutter into Box A
    d.line((1325, 765, 1325, 835), fill='#B8842E', width=4)
    d.line((1325, 835, 32, 835), fill='#B8842E', width=4)
    d.line((32, 835, 32, 280), fill='#B8842E', width=4)
    arrow(d, (32, 280), (69, 280), '#B8842E', width=4)
    draw_centered(d, (800, 872), '合流反馈：真实/算法失败反例与光学盲区回传 Blender，定向验证新光源与视角方案', font(21, True), fill='#8A5F16')
    img.save(FIG / '02_3d_to_2d_bridge.png')


def save_fig3():
    """图 3：尺寸量测与外观瑕疵双通道统一判定链"""
    img, d = new_canvas((1600, 900))
    draw_centered(d, (800, 54), '尺寸量测与外观瑕疵的统一检测判定链', font(39, True), fill='#172B3A')

    # Top bar: Three separated specs
    specs = [
        (55, 115, 515, 220, '#FFF4DA', '#B8842E', '产品规格（工件合格标准）', '尺寸公差 · 瑕疵定义 · 限度样板'),
        (565, 115, 1035, 220, '#E8F0FA', '#4E729A', '算法验收门槛（交付质量要求）', '漏杀率 / 过杀率 / GR&R / 工况覆盖'),
        (1085, 115, 1545, 220, '#EFEFEF', '#64727D', '系统运行约束（非产品属性）', '单件节拍 300ms · 算力 · 故障策略'),
    ]
    for x1, y1, x2, y2, fill, edge, head, body in specs:
        rounded_box(d, (x1, y1, x2, y2), fill, edge, radius=14, width=3)
        draw_centered(d, ((x1 + x2) / 2, y1 + 36), head, font(22, True), fill='#172B3A')
        draw_centered(d, ((x1 + x2) / 2, y1 + 78), body, font(19), fill='#2A3B47')

    # Channel A: Dimensional Metrology
    d.text((55, 260), '通道 A：定量尺寸量测（Dimensional Metrology）', font=font(24, True), fill='#245C5A')
    row_a = [
        ('被测量与基准', '指定位置焊缝宽度\n物理基准与单位'),
        ('定位与量测程序', '定位 → 视觉代理边\n拟合 → 像素换算'),
        ('测量结果（事实）', '0.90 mm ± U\n有效性 · 图像图层'),
        ('符合性判定', '结合公差 + 保护带\n符合 / 不符合 / 无法判'),
        ('计量统计验证', 'ISO 5725 / GR&R\n偏倚与重复性'),
    ]
    x0, ya, w, h, gap = 55, 305, 274, 170, 30
    for i, (head, body) in enumerate(row_a):
        x = x0 + i * (w + gap)
        rounded_box(d, (x, ya, x + w, ya + h), '#E5F2F0', '#3F7D7A', radius=16, width=3)
        draw_centered(d, (x + w / 2, ya + 42), head, font(23, True), fill='#172B3A')
        draw_centered(d, (x + w / 2, ya + 112), body, font(19), fill='#2A3B47', line_gap=7)
        if i < len(row_a) - 1:
            arrow(d, (x + w + 4, ya + h / 2), (x + w + gap - 4, ya + h / 2), '#245C5A', width=4)

    # Channel B: Appearance & Surface Defects
    d.text((55, 515), '通道 B：定性/外观瑕疵检测（Appearance & Defect Inspection）', font=font(24, True), fill='#8A2E2B')
    row_b = [
        ('瑕疵定义与排除项', '划痕/脏污/崩边形态\n与干扰因子边界'),
        ('检出与分类程序', 'ROI 定位 → 异常提取\n分割/分类/规则复合'),
        ('候选瑕疵观察', '区域轮廓 · 面积/对比度\n置信度 · 证据图层'),
        ('业务判定规则', '结合限度样板与代价\nOK / NG / 灰区复判'),
        ('属性统计验证', '对照人工真值\nFN/FP · Kappa · 覆盖'),
    ]
    yb = 560
    for i, (head, body) in enumerate(row_b):
        x = x0 + i * (w + gap)
        rounded_box(d, (x, yb, x + w, yb + h), '#FCECEB', '#B05753', radius=16, width=3)
        draw_centered(d, (x + w / 2, yb + 42), head, font(23, True), fill='#172B3A')
        draw_centered(d, (x + w / 2, yb + 112), body, font(19), fill='#2A3B47', line_gap=7)
        if i < len(row_b) - 1:
            arrow(d, (x + w + 4, yb + h / 2), (x + w + gap - 4, yb + h / 2), '#B05753', width=4)

    # Bottom clarification strip
    rounded_box(d, (55, 775, 1545, 858), '#1F3A52', '#1F3A52', radius=14, width=2)
    draw_centered(
        d,
        (800, 816),
        '关键区分：0.90 mm 或“暗斑 0.4 平方毫米”是检测事实；结合规格判定后才生成“不符合/缺陷实例”；人工真值是独立验证基准。',
        font(21, True),
        fill='#FFFFFF',
    )
    img.save(FIG / '03_unified_inspection_chain.png')


def save_fig4():
    """图 4：人与 AI 互助闭环与四类人类门禁"""
    img, d = new_canvas((1600, 900))
    draw_centered(d, (800, 54), '人与 AI 互助闭环：视觉接地、基准回归与四类门禁', font(38, True), fill='#172B3A')

    steps = [
        (70, 145, 430, 370, '#E5F2F0', '#3F7D7A', '① 共同理解提案与确认', '人用常用语言提意图与反例\nAI 结构化整理对象/量测/瑕疵/工况\n【门禁 1】人类确认语义与产品规格'),
        (615, 145, 985, 370, '#FFF4DA', '#B8842E', '② 视觉接地与身份核对', 'AI 将实算轮廓/掩膜绑定到本体对象\n明示可见/推估/歧义与限制\n【门禁 2】人类看图确认“找对物体”'),
        (1170, 145, 1530, 370, '#E8F0FA', '#4E729A', '③ 算法迭代与回归对比', 'AI 在固定开发集上探索算子与参数\n对比修复项、新退步项与反例归因\n【门禁 3】人类裁决真值与争议灰区'),
        (615, 510, 985, 735, '#FCECEB', '#B05753', '④ 保留验收、发布与经验', '独立实采保留集验证统计指标\n校验环境/原件/无 STALE 绑定\n【门禁 4】人类批准发布与现场回滚'),
    ]
    for x1, y1, x2, y2, fill, edge, head, body in steps:
        rounded_box(d, (x1, y1, x2, y2), fill, edge, radius=18, width=3)
        draw_centered(d, ((x1 + x2) / 2, y1 + 44), head, font(24, True), fill='#172B3A')
        draw_centered(d, ((x1 + x2) / 2, y1 + 140), body, font(19.5), fill='#2A3B47', line_gap=8)

    arrow(d, (438, 257), (607, 257), '#245C5A', width=5)
    arrow(d, (993, 257), (1162, 257), '#245C5A', width=5)
    arrow(d, (1350, 378), (995, 575), '#4E729A', width=5)

    # Left bottom box: invalidation propagation
    rounded_box(d, (70, 510, 490, 735), '#F4EBF8', '#7D5C94', radius=18, width=3)
    draw_centered(d, (280, 552), '语义变更失效传播（宿主强制）', font(24, True), fill='#4A2F5E')
    draw_centered(
        d,
        (280, 648),
        '对象/关系/量测/瑕疵定义变更时：\n• 自动计算受影响的算子节点\n• 旧观察与旧方案自动标为 STALE\n• 阻止旧语义派发与正式发布',
        font(20),
        fill='#2A3B47',
        line_gap=8,
    )

    # Right bottom box: 3-way error attribution
    rounded_box(d, (1110, 510, 1530, 735), '#EBF3EC', '#487E56', radius=18, width=3)
    draw_centered(d, (1320, 552), '反例三向归因与经验沉淀', font(24, True), fill='#2B5936')
    draw_centered(
        d,
        (1320, 648),
        '遇到误杀/漏杀先分清根源：\n1. 语义定义不清 → 回改 ① 共同理解\n2. 光学不可见 → 回传 Blender 调光\n3. 算法找错/判错 → 迭代 ③ 并存经验',
        font(20),
        fill='#2A3B47',
        line_gap=8,
    )

    arrow(d, (250, 378), (250, 502), '#7D5C94', width=4, dashed=True)
    arrow(d, (498, 622), (607, 622), '#7D5C94', width=4, dashed=True)
    arrow(d, (1350, 378), (1350, 502), '#487E56', width=4, dashed=True)
    arrow(d, (1102, 622), (993, 622), '#487E56', width=4, dashed=True)

    rounded_box(d, (70, 785, 1530, 862), '#1F3A52', '#1F3A52', radius=14, width=2)
    draw_centered(
        d,
        (800, 823),
        '分工边界：AI 负责结构化提议、算子探索、误差归因与经验整理；宿主守住引用/版本/域隔离；人类掌握四类门禁。',
        font(22, True),
        fill='#FFFFFF',
    )
    img.save(FIG / '04_human_ai_loop.png')


def save_fig5():
    """图 5：概念模型与 AgentCV 现有软件模块及扩展契约的映射"""
    img, d = new_canvas((1600, 1010))
    draw_centered(d, (800, 48), '概念层与 AgentCV 软件对象的精准映射', font(38, True), fill='#172B3A')

    headers = [('概念层', 60, 280), ('核心语义内容', 360, 590), ('AgentCV 软件映射与契约', 970, 570)]
    y = 105
    for head, x, w in headers:
        rounded_box(d, (x, y, x + w, y + 60), '#1F3A52', '#1F3A52', radius=12, width=2)
        draw_centered(d, (x + w / 2, y + 30), head, font(24, True), fill='#FFFFFF')

    rows = [
        ('项目语义', '对象、关系、量测、瑕疵定义、干扰因子、工况、未知', 'ProjectUnderstanding\n（含 revision / impact / fingerprint）'),
        ('视觉接地', '对象与像素轮廓绑定、可见/推估/歧义状态、人工核对', 'UnderstandingObservation\n（semantic-observations.js）'),
        ('成像与 3D 契约', '来源域（仿真/实采）、打光/标定工况、可选 3D 投影真值', 'AcquisitionManifest\n（新增：衔接 Blender 与真实采图）'),
        ('产品规格与方案', '分类规则、公差、限度判据、算子节点图与具名 I/O', 'PurposeScheme / PurposeNode\n/ metricBindings'),
        ('基准、真值与门槛', '开发集/保留验收集、人工真值、分工况覆盖、置信区间', 'AcceptanceWorkspace / Baseline\n/ acceptance-conditions.js'),
        ('执行与经验沉淀', '单件实算、图层证据、前后方案回归对比、历史经验库', 'DatasetExecution / Artifact\n/ EngineeringExperience'),
        ('运行约束与交付', '节拍/设备契约、发布包、部署登记、现场观测与回滚', 'ReleaseWorkspace / Deployment\n/ FieldObservation'),
        ('制造与根因（可选）', '工序事件、原因假设（潜在/确认/否定）、纠正措施', 'ProcessCauseExtension\n（外挂扩展域，非核心必选）'),
    ]
    for i, (a, b, c) in enumerate(rows):
        yy = y + 72 + i * 94
        fill = '#FFFFFF' if i % 2 == 0 else '#EFF4F7'
        edge = '#B8842E' if i == 2 else ('#8E9AA4' if i == 7 else '#C7D3DC')
        if i == 2:
            fill = '#FFF8E7'
        elif i == 7:
            fill = '#F4F4F4'
        for txt, x, w, is_bold in [(a, 60, 280, True), (b, 360, 590, False), (c, 970, 570, False)]:
            rounded_box(d, (x, yy, x + w, yy + 84), fill, edge, radius=10, width=2)
            draw_centered(d, (x + w / 2, yy + 42), txt, font(20.5, is_bold), fill='#172B3A', line_gap=6)

    draw_centered(d, (800, 966), '黄色高亮为衔接 Blender 3D 仿真的新增薄契约；灰色为按需外挂的制造根因扩展域。', font(21, True), fill='#556572')
    img.save(FIG / '05_software_mapping.png')


def save_fig6():
    """图 6：分阶段推进与两系统合流路线"""
    img, d = new_canvas((1600, 820))
    draw_centered(d, (800, 54), '分阶段推进：先契约解耦、双轨验证，再闭环合流', font(38, True), fill='#172B3A')

    phases = [
        (
            '阶段 1：统一最小契约',
            '目标：不推翻现有代码，先定清接口',
            '• 敲定 AcquisitionManifest 最小字段\n• 确立 blender_sim / real_capture 分账\n• 项目本体补齐瑕疵定义与干扰因子\n• 区分三类规格与 epistemic/review 状态',
            '#E5F2F0',
            '#3F7D7A',
        ),
        (
            '阶段 2：尺寸 + 瑕疵双轨验证',
            '目标：同一套本体同时撑起尺寸与瑕疵',
            '• 轨道 A（Blender）：同一工件注入 3D 瑕疵\n  + 多组打光，导出图像/清单/投影掩膜\n• 轨道 B（AgentCV）：跑通共同理解→\n  视觉接地→尺寸+瑕疵联合方案→回归\n• 实采对照：暴露并记录 Sim-to-Real 差异',
            '#FFF4DA',
            '#B8842E',
        ),
        (
            '阶段 3：双向合流闭环',
            '目标：从单向供图升级为光学-算法协同',
            '• Blender 直接消费项目本体 ID 生成压测集\n• 2D 真实反例/光学盲区回传 3D 侧\n• 在 Blender 内定量寻优光源角度与视角\n• 验证通过后再回真实工位采图终验',
            '#E8F0FA',
            '#4E729A',
        ),
    ]
    x0, y, w, h, gap = 55, 145, 470, 520, 40
    for i, (head, sub, body, fill, edge) in enumerate(phases):
        x = x0 + i * (w + gap)
        rounded_box(d, (x, y, x + w, y + h), fill, edge, radius=20, width=3)
        draw_centered(d, (x + w / 2, y + 48), head, font(27, True), fill='#172B3A')
        rounded_box(d, (x + 22, y + 88, x + w - 22, y + 146), '#FFFFFF', edge, radius=10, width=2)
        draw_centered(d, (x + w / 2, y + 117), sub, font(18.5, True), fill='#2A3B47')
        draw_centered(d, (x + w / 2, y + 365), body, font(20.5), fill='#2A3B47', line_gap=13)
        if i < len(phases) - 1:
            arrow(d, (x + w + 6, y + h / 2), (x + w + gap - 6, y + h / 2), '#245C5A', width=6)

    rounded_box(d, (55, 712, 1545, 782), '#1F3A52', '#1F3A52', radius=14, width=2)
    draw_centered(
        d,
        (800, 747),
        '落地策略：当前无需重构全部底层，先用 1 个“既有尺寸又有瑕疵”的标杆工件打通阶段 1 与阶段 2。',
        font(22, True),
        fill='#FFFFFF',
    )
    img.save(FIG / '06_roadmap_merge.png')


def set_cell_shading(cell, fill):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = tcPr.find(qn('w:shd'))
    if shd is None:
        shd = OxmlElement('w:shd')
        tcPr.append(shd)
    shd.set(qn('w:fill'), fill)


def set_cell_borders(cell, color='D5DCE2', size='6'):
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    borders = tcPr.first_child_found_in('w:tcBorders')
    if borders is None:
        borders = OxmlElement('w:tcBorders')
        tcPr.append(borders)
    for edge in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'):
        tag = 'w:' + edge
        el = borders.find(qn(tag))
        if el is None:
            el = OxmlElement(tag)
            borders.append(el)
        el.set(qn('w:val'), 'single')
        el.set(qn('w:sz'), size)
        el.set(qn('w:space'), '0')
        el.set(qn('w:color'), color)


def set_cell_text(cell, text, bold=False, color='172B3A', size=9.2):
    cell.text = ''
    p = cell.paragraphs[0]
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.space_before = Pt(2)
    p.paragraph_format.line_spacing = 1.12
    r = p.add_run(text)
    r.bold = bold
    r.font.name = 'Hiragino Sans GB'
    r._element.rPr.rFonts.set(qn('w:eastAsia'), 'Hiragino Sans GB')
    r.font.size = Pt(size)
    r.font.color.rgb = RGBColor.from_string(color)
    cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER


def add_table(doc, headers, rows, widths=None):
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = 'Table Grid'
    for i, head in enumerate(headers):
        set_cell_text(table.rows[0].cells[i], head, bold=True, color='FFFFFF', size=9.4)
        set_cell_shading(table.rows[0].cells[i], '1F3A52')
        set_cell_borders(table.rows[0].cells[i])
    for ridx, row in enumerate(rows):
        cells = table.add_row().cells
        for i, value in enumerate(row):
            set_cell_text(cells[i], str(value), bold=(i == 0), size=9.0)
            set_cell_shading(cells[i], 'FFFFFF' if ridx % 2 == 0 else 'F2F6F8')
            set_cell_borders(cells[i])
    if widths:
        for row in table.rows:
            for i, width in enumerate(widths):
                row.cells[i].width = Inches(width)
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(2)
    return table


def add_figure(doc, path, caption):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(2)
    p.add_run().add_picture(str(path), width=Inches(6.6))
    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_after = Pt(8)
    r = cap.add_run(caption)
    r.italic = True
    r.font.size = Pt(9)
    r.font.color.rgb = RGBColor(85, 101, 114)


def add_para(doc, text, bold_lead=None):
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(5)
    p.paragraph_format.line_spacing = 1.18
    if bold_lead and text.startswith(bold_lead):
        r = p.add_run(bold_lead)
        r.bold = True
        p.add_run(text[len(bold_lead):])
    else:
        p.add_run(text)
    return p


def add_bullet(doc, lead, rest):
    p = doc.add_paragraph(style='List Bullet')
    p.paragraph_format.space_after = Pt(3)
    p.paragraph_format.line_spacing = 1.15
    if lead:
        r = p.add_run(lead)
        r.bold = True
    p.add_run(rest)
    return p


def style_document(doc):
    styles = doc.styles
    normal = styles['Normal']
    normal.font.name = 'Hiragino Sans GB'
    normal._element.rPr.rFonts.set(qn('w:eastAsia'), 'Hiragino Sans GB')
    normal.font.size = Pt(10.2)
    normal.font.color.rgb = RGBColor(28, 39, 48)
    normal.paragraph_format.space_after = Pt(5)
    normal.paragraph_format.line_spacing = 1.16
    for name, size in [('Title', 22), ('Heading 1', 15.5), ('Heading 2', 12.2), ('Heading 3', 10.8)]:
        st = styles[name]
        st.font.name = 'Hiragino Sans GB'
        st._element.rPr.rFonts.set(qn('w:eastAsia'), 'Hiragino Sans GB')
        st.font.size = Pt(size)
        st.font.bold = True
        st.font.color.rgb = RGBColor(23, 43, 58)
        st.paragraph_format.space_before = Pt(11 if name != 'Title' else 0)
        st.paragraph_format.space_after = Pt(5)


def build_doc():
    for fn in (save_fig1, save_fig2, save_fig3, save_fig4, save_fig5, save_fig6):
        fn()

    doc = Document()
    style_document(doc)
    sec = doc.sections[0]
    sec.top_margin = Inches(0.68)
    sec.bottom_margin = Inches(0.62)
    sec.left_margin = Inches(0.75)
    sec.right_margin = Inches(0.75)

    title = doc.add_paragraph(style='Title')
    title.alignment = WD_ALIGN_PARAGRAPH.LEFT
    title.add_run('检测理论与项目本体落地框架（v2.0）')

    sub = doc.add_paragraph()
    sub.paragraph_format.space_after = Pt(10)
    r = sub.add_run('面向“3D 光学仿真 + 人机协同 2D 算法平台”的统一视觉检测语义、尺寸与瑕疵模型及软件契约')
    r.font.size = Pt(11.5)
    r.font.color.rgb = RGBColor(82, 100, 116)

    add_para(
        doc,
        '文档定位：本框架用于指导基于本体的人机协同视觉检测算法平台（AgentCV）的语义与数据结构设计，并提前定义上游“Blender 3D 工件/瑕疵光学仿真”与下游“2D 图像检测算法开发”之间的接入契约，确保当前两块可以独立推进、后期无需推翻本体即可无缝合流。当前仅定语义边界与数据契约，不直接修改既有代码。',
        bold_lead='文档定位：',
    )
    add_para(
        doc,
        '核心判断：视觉检测不是卡尺测量，算法直接面对的是 3D 物理对象在特定光学条件下的 2D 投影。平台必须同时拆清七条边界：定义层与实例层分离、物理实体与视觉代理量分离、尺寸量测与外观瑕疵统一建模、仿真域与实采域强制分账、三类规格严格分开、检测事实与人工真值分离、制造根因作为可选外挂域。',
        bold_lead='核心判断：',
    )

    # Chapter 1
    doc.add_heading('一、语义分层总览（结论先行）', level=1)
    add_table(
        doc,
        ['层次', '回答的核心问题', '跨项目复用性', '确认与治理责任'],
        [
            ['通用本体', '视觉检测有哪些稳定原语（实体、特征、观测、代理量、质量特性、程序、证据）', '直接复用', '平台架构维护'],
            ['领域本体', '某类产品/工艺常见对象、光学工况与典型瑕疵模式有哪些', '通常可复用', '领域专家维护'],
            ['项目本体', '本案的工件对象、关系、视觉代理量、瑕疵定义、干扰因子与适用工况是什么', '局部复用', 'AI 提议 / 人类确认'],
            ['成像与观测层', '3D 对象如何经相机与光源投影为 2D 图像；样本来自仿真还是实采；是否可见', '按工位复用', '设备/仿真清单记录'],
            ['三类规格与约束', '工件合格标准（产品规格）、算法交付标准（验收门槛）、产线资源限制（运行约束）', '一般不可直接复用', '人类确认（分账管理）'],
            ['检测方案与基准', '如何定位、量测、检出瑕疵与判定；在固定样本集上的回归表现如何', '验证后复用', 'AI 迭代 / 人类验收'],
            ['实例、真值与证据', '某件工件实际测到/检出什么；人类对该样本的参考真值是什么', '严禁复用为定义', '只读存证 / 真值人审'],
        ],
        widths=[1.2, 2.75, 1.15, 1.55],
    )
    add_figure(doc, FIG / '01_ontology_layers.png', '图 1 视觉检测本体的七层语义边界：定义与实例隔离，仿真与实采分账。')

    # Chapter 2
    doc.add_heading('二、3D 到 2D 的光学桥梁与仿真/实采隔离', level=1)
    add_para(
        doc,
        '传统计量学默认“被测量可直接接触测量”，但工业视觉检测多了一层关键映射：3D 物理实体及其瑕疵必须通过光源、镜头、相机和视角投影为 2D 图像，算法只能从 2D 像素线索反推物理状态。若跳过这一层，人和 AI 往往会在文字上达成共识，却在像素上各说各话。',
    )

    doc.add_heading('2.1 视觉可观测性的四个基本原语', level=2)
    add_bullet(doc, '物理对象与 3D 特征（Physical Feature）：', '真实或 CAD 中的部件、面、边、基准，以及自然产生或人为注入的 3D 瑕疵形态（如划痕深度/长度、焊缝宽度变化、崩边缺口、异物凸起）。')
    add_bullet(doc, '成像工况（Acquisition Context）：', '相机型号/内外参、镜头焦距与景深、光源类型/角度/波长/偏振、标定状态与工作距离。同一瑕疵换一种打光可能从“高对比可见”变成“完全不可见”。')
    add_bullet(doc, '视觉代理量与可观测状态（Visual Proxy & Observability）：', '算法实际依赖的图像线索（如暗场下的亮边、背光轮廓、灰度梯度跳变、阴影宽度）。每项特征在当前工况下必须显式标记为 visible（直接可见）、estimated（遮挡推估）、ambiguous（歧义）或 not_observed（不可见）。')
    add_bullet(doc, '干扰因子（Nuisance Variations）：', '非缺陷的外观波动，如油污反光、批次色差、表面拉丝纹理、治具轻微偏转。它不是瑕疵，但必须纳入项目本体与适用工况，否则算法会在产线大面积过杀。')

    doc.add_heading('2.2 两系统解耦与合流契约：Acquisition / Scene Manifest', level=2)
    add_para(
        doc,
        '上游（Blender 3D 瑕疵注入与光学仿真）与下游（AgentCV 采图后算法开发）当前分开建设、后期合并。为了避免后期重写，两者通过一份轻量级只读清单（Acquisition Manifest）对接：',
    )
    add_table(
        doc,
        ['契约字段', 'Blender 仿真侧产出', '真实采图侧产出', 'AgentCV 下游消费方式'],
        [
            ['imageId / sha256', '渲染图文件身份与哈希', '真实采图身份与哈希', '证据绑定与防篡改校验'],
            ['evidenceDomain', '固定标记 blender_sim', '固定标记 real_capture', '强隔离分账，禁混入实采终验'],
            ['acquisitionContext', '相机参数、光源位姿/强度、材质版本', '工位、光源档位、标定版本、批次', '映射为适用条件与回归分组'],
            ['injectedDefects / 3D GT', '注入的瑕疵类型 ID、3D 参数、精确 2D 投影掩膜', '无（留空，改由人工真值标注）', '自动作为仿真参考真值与视觉代理量校验基准'],
            ['observabilityHints', '可选：遮挡率、入射角、理论对比度', '由人机看图核对补充', '辅助判断问题是“光学盲区”还是“算法失误”'],
        ],
        widths=[1.35, 1.85, 1.65, 1.8],
    )

    doc.add_heading('2.3 Sim-to-Real 证据域红线', level=2)
    add_para(
        doc,
        'Blender 仿真具备“物理真值精确、瑕疵可控注入、低成本穷举打光角度”的巨大优势，但在真实材质微结构（BRDF）、镜头 MTF/畸变、传感器噪声和产线未知污渍上与真实工位存在 Sim-to-Real 鸿沟。因此系统必须强制执行以下红线：',
    )
    add_bullet(doc, '仿真域（blender_sim）适用范围：', '打光/视角可行性筛选、物理特征与视觉代理量关系验证、尺寸/瑕疵算法原型开发、极端尺寸与罕见瑕疵的反例压测。')
    add_bullet(doc, '实采域（real_capture）适用范围：', '算法保留验收、测量系统分析（GR&R / 属性一致性）、现场交付发布以及 Sim-to-Real 校准。')
    add_bullet(doc, '宿主硬约束：', '任何统计指标与验收报告必须按 evidenceDomain 分账展示；仅在 blender_sim 上通过的方案，发布门禁一律判定为未通过正式实采验收。')
    add_figure(doc, FIG / '02_3d_to_2d_bridge.png', '图 2 3D 仿真与真实采图通过统一 Manifest 接入 AgentCV，并严格执行 Sim-to-Real 门禁隔离。')

    # Chapter 3
    doc.add_heading('三、统一覆盖“尺寸量测”与“外观瑕疵”的检测判定模型', level=1)
    add_para(
        doc,
        '工业视觉既包含定量几何尺寸检测，也包含定性/半定量外观瑕疵检测。两者共享同一套项目本体（对象、关系、成像工况、干扰因子），但在“检测结果表达、符合性判定、统计验证”上分为两条清晰通道，避免把外观瑕疵硬塞进一维公差公式。',
    )
    add_table(
        doc,
        ['对比维度', '通道 A：定量尺寸量测', '通道 B：定性/外观瑕疵检测'],
        [
            ['典型例子', '焊缝宽度、盖板相对底座偏移量、装配角度', '划痕、崩边、脏污、压伤、气泡、漏件、错件'],
            ['本体锚定', '被测量（对象、位置、物理基准、单位、代理边）', '瑕疵类型（所属对象、形态特征、严重度维度、非缺陷排除项）'],
            ['算法输出（事实）', '测量结果：数值 ± 不确定度、有效性、几何图层', '候选瑕疵观察：位置轮廓、面积/长度/对比度、置信度、掩膜图层'],
            ['产品规格输入', '上下限公差（如 1.20–1.50 mm）', '缺陷判据（尺寸/数量/区域组合规则）+ 限度样板边界'],
            ['符合性判定规则', 'ISO 14253-1：符合 / 不符合 / 保护带内无法判定', '业务代价判定：OK / NG / 置信度灰区（转人工复判或拒识）'],
            ['群体统计验证', 'ISO 5725 / MSA：偏倚、重复性、再现性（GR&R）', '对照人工真值：漏杀率(FN)、过杀率(FP)、Kappa、分工况 Wilson 置信区间'],
        ],
        widths=[1.35, 2.6, 2.7],
    )

    doc.add_heading('3.1 必须严格拆开的四个易混概念', level=2)
    add_bullet(doc, '检测事实 ≠ 不符合/缺陷实例：', '“工件 A 焊缝测得 0.90 mm”或“区域 #3 检出 0.4 mm² 暗斑”只是检测事实；只有结合当前版本的《产品规格》与《判定规则》后，才派生出“不符合实例（缺陷实例）”。同一事实在不同规格下结论可能不同。')
    add_bullet(doc, '算法结果 ≠ 人工真值（Ground Truth）：', '人类（或 Blender 3D 注入真值）对样本给出的参考答案是独立对象，带有标注来源、版本与争议状态，用作衡量算法程序的标尺，绝不与算法预测结果或本体定义混写。')
    add_bullet(doc, '“定位”的四层拆解：', '测量基准与位置定义属于项目本体；定位算法属于检测方案；某件工件实际算出的坐标/位姿属于执行结果；定位精度与重复性属于测量系统验证。')
    add_bullet(doc, '三类规格必须分账：', '① 产品规格（工件什么样算合格，如 1.20–1.50 mm、划痕 > 0.3 mm 算 NG）；② 算法验收门槛（算法多准才算可交付，如漏杀率 < 0.1%、过杀率 < 1%、GR&R < 10%、必测工况全覆盖）；③ 系统运行约束（单件节拍 < 300 ms、显存上限、异常停机/剔除策略）。三者决策角色和变更频率完全不同，不可混成一个对象。')
    add_figure(doc, FIG / '03_unified_inspection_chain.png', '图 3 尺寸量测与外观瑕疵双通道统一判定链，以及三类规格的清晰输入边界。')

    # Chapter 4
    doc.add_heading('四、人与 AI 互助闭环：视觉接地、四类门禁与失效传播', level=1)
    add_para(
        doc,
        '在视觉检测算法平台中，人和 AI 的核心冲突往往不是“代码写不出来”，而是“语义没对齐”和“把找错物体当成测准了”。因此人机协同不能只停留在“AI 提议文本、人类点同意”，必须建立四步工程闭环：',
    )
    add_bullet(doc, '1. 共同理解（常用语言 + 稳定 ID）：', '人类用简单、可指图、可举反例的语言说明检测目标；AI 将其整理为带稳定 ID 和来源引用的结构化条目，同一份数据同时渲染为人读文档与 Agent 上下文。')
    add_bullet(doc, '2. 视觉接地（Symbol Grounding）：', '文字确认后，AI 必须把实际算出的轮廓、ROI 或掩膜绑定到对应本体对象，明示可见/推估/歧义状态与局限，由人类看图核对“它找到的确实是物理盖板边缘，而不是反光边”。单一数字不能证明物体身份。')
    add_bullet(doc, '3. 基准回归与反例三向归因：', 'AI 在固定开发集上迭代算子方案，每次改动明确汇报修复了哪些样本、新退步了哪些样本。遇到失败反例时先做三向归因：① 语义或规格界定不清 → 修订共同理解；② 光学工况下根本不可见/被反光淹没 → 回传 Blender 仿真调光或改工位光学；③ 图像清晰但算法找错/判错 → 调整算法并将前后方案与反例沉淀为工程经验。')
    add_bullet(doc, '4. 语义变更的自动失效传播（Invalidation）：', '当对象、关系、量测基准、瑕疵定义或适用工况发生版本变化时，宿主必须自动追踪引用链路，将受影响的方案绑定、视觉接地观察与旧回归结果标为 STALE，并阻止带旧语义派发执行或发布。')

    doc.add_heading('4.1 四类人类确认门禁与 AI 自主边界', level=2)
    add_table(
        doc,
        ['门禁类型', '人类必须把关的内容', 'AI 可以自主完成的工作'],
        [
            ['门禁 1：语义与产品规格', '对象/关系定义、被测量基准、瑕疵判据与排除项、产品公差、适用工况增删', '梳理口述与图纸、拆出未知项与冲突、生成结构化提案并计算影响范围'],
            ['门禁 2：视觉接地核对', '对照实算图像与图层确认 AI 绑定的物体/轮廓身份正确，识别误认与遮挡', '生成对象观察记录、标注可见/推估/歧义、提示遮挡与干扰风险'],
            ['门禁 3：真值与灰区裁决', '确认真实样本的 OK/NG 或缺陷标注真值，裁决限度边界与争议反例', '对比预测与真值、聚拢高风险灰区与反例样本、提出三向归因假设'],
            ['门禁 4：验收、发布与回滚', '启动保留集验收、核对实采统计达标、批准软件发布、审批现场回滚', '在开发集做多方案实验、做同基准修复/退步对比、整理工程经验草稿与发布检查清单'],
        ],
        widths=[1.45, 2.65, 2.55],
    )
    add_figure(doc, FIG / '04_human_ai_loop.png', '图 4 人与 AI 互助闭环：以视觉接地、反例三向归因、宿主失效传播和四类门禁构成闭环。')

    # Chapter 5
    doc.add_heading('五、范围边界：制造过程与缺陷根因作为可选扩展域', level=1)
    add_para(
        doc,
        '产品瑕疵确实由制造过程产生，但视觉检测算法平台的核心职责是“把物理状态稳定、可追溯地从图像中检测出来”。在多数落地场景下，平台并不能实时获取焊接热输入、清洗液浓度或 MES 工艺日志。若将企业 QMS / 8D / CAPA（纠正措施、责任归属、效果验证）硬塞进核心本体，会造成大量无源空壳字段并稀释研发聚焦。',
    )
    add_bullet(doc, '架构定位：', '制造过程与根因分析定义为可插拔的外部扩展域（ProcessCauseExtension），核心检测本体只保留 workpieceId、batchId、stationId、timestamp 等追溯外键。')
    add_bullet(doc, '因果铁律保留：', '当项目接入工序数据并启用该扩展域时，严格区分“缺陷表象（图像证据）”与“制造根因（过程事件/实验证据）”；单张图像只能证实缺陷表象，不能证实根因；原因假设必须显式标记 potential（潜在）/ confirmed（已确认）/ refuted（已否定）。')

    # Chapter 6
    doc.add_heading('六、严格化后的最小数据语义与软件映射', level=1)
    add_para(
        doc,
        '为修复早期草案中“实例混入定义作用域”“认识论状态与审批状态混写”“关系缺少谓词和方向”等问题，每个项目语义定义条目采用以下最小数据结构：',
    )
    add_table(
        doc,
        ['字段', '类型/枚举', '工程用途与硬约束'],
        [
            ['id', 'string（稳定标识）', '永久引用键；允许修改人类名称而不破坏下游节点与真值绑定'],
            ['type', '枚举（对齐 SOSA / IOF）', 'PhysicalObject / Feature / ObservableProxy / QualityCharacteristic / DefectType / Condition / NuisanceFactor'],
            ['name / description', '常用语言文本', '人机共读的定义，要求可指图、可举例、可说明边界与反例'],
            ['relations', '[{predicate, targetId, qualifiers}]', '显式有向关系三元组（如 hasPart、mountedOn、measuredRelativeTo、occludedBy），取代无向列表'],
            ['sourceIds', 'string[] → Source', '指向人类口述、图纸、标准文件、仿真规范或 Agent 提议原文，禁止无源条目'],
            ['epistemicState', 'known / assumed / unresolved / refuted', '认识论状态：明确这件事是已知事实、暂定假设、未弄清，还是已被实验证伪'],
            ['reviewState', 'draft / pending_review / confirmed / rejected / deprecated', '治理审批状态：与 epistemicState 正交；允许“人类已确认它目前仍是一个假设”'],
            ['definitionScope', 'core_ontology / domain_pack / project', '严格限定为定义层作用域；严禁将 workpiece 或 run 实例塞入此字段'],
            ['revision / fingerprint', 'int + sha256', '语义版本与规范化指纹，驱动节点、观察和回归基准的自动 STALE 失效判定'],
        ],
        widths=[1.35, 2.0, 3.3],
    )
    add_para(
        doc,
        '实例、样本与证据对象单独存放在实例层，并强制携带 evidenceDomain（blender_sim / real_capture / field_live）、understandingRevision、schemeFingerprint 与图像 sha256，与定义层物理隔离。',
    )

    doc.add_heading('6.1 与现有 AgentCV 软件模块的精准映射', level=2)
    add_table(
        doc,
        ['概念层', '主要数据对象', 'AgentCV 现有模块或新增契约'],
        [
            ['项目语义', '对象、关系、量测、瑕疵定义、干扰因子、工况、未知', 'ProjectUnderstanding（desktop/src/project-understanding.js）'],
            ['视觉接地', '对象↔像素轮廓绑定、可见/推估/歧义、人工核对', 'UnderstandingObservation（desktop/src/semantic-observations.js）'],
            ['成像与 3D 桥梁', '来源域、相机/光源工况、可选 Blender 投影掩膜', 'AcquisitionManifest（新增轻量契约，衔接 Blender 与实采）'],
            ['产品规格与方案', '公差/分类规则、限度判据、算子图、具名 I/O 绑定', 'PurposeScheme / PurposeNode（desktop/src/semantic-scheme.js）'],
            ['基准、真值与门槛', '开发集/保留验收集、人工真值、分工况覆盖、置信区间', 'AcceptanceWorkspace / acceptance-conditions.js'],
            ['执行与经验沉淀', '单件实算、图层产物、前后方案回归对比、历史经验库', 'DatasetExecution / Artifact / engineering-experience.js'],
            ['运行约束与交付', '节拍与设备契约、发布包、部署登记、现场漂移与回滚', 'ReleaseWorkspace（desktop/src/release-lifecycle.js）'],
            ['制造根因（可选）', '工序事件、原因假设、复现实验、纠正措施', 'ProcessCauseExtension（外挂扩展域，按需启用）'],
        ],
        widths=[1.3, 2.6, 2.75],
    )
    add_figure(doc, FIG / '05_software_mapping.png', '图 5 概念模型与 AgentCV 现有代码模块及新增仿真接入契约的映射关系。')

    # Chapter 7
    doc.add_heading('七、下一步推进路线与待拍板事项', level=1)
    add_para(
        doc,
        '为避免陷入纯理论空转或一次性重写代码，建议按“先定薄契约 → 单工件双轨打通尺寸+瑕疵 → 再做 3D/2D 双向合流”三步推进：',
    )
    add_bullet(doc, '阶段 1（契约固化）：', '冻结 AcquisitionManifest 的最小 JSON Schema（含 evidenceDomain、打光/视角工况、可选 2D 投影掩膜路径）以及项目本体中 DefectType / NuisanceFactor / ObservableProxy 的字段约定。')
    add_bullet(doc, '阶段 2（标杆工件双轨验证）：', '选定 1 个现有尺寸检测工件，在 Blender 侧为其注入 2–3 类可控 3D 瑕疵（如划痕、崩边、表面污染）并渲染多组仿真光源图像；同时在 AgentCV 侧用“仿真图 + 真实采图”跑通“共同理解 → 视觉接地 → 尺寸+瑕疵联合方案 → 分域回归对比”，实测 Sim-to-Real 差距。')
    add_bullet(doc, '阶段 3（双向闭环合流）：', '当真实样本或 2D 算法出现光学不可见、强反光过杀等反例时，将工况条件与失败特征回传 Blender，在 3D 环境中定量筛选新光源/视角方案，再回到真实工位采图验证，形成“3D 光学设计 ↔ 2D 算法验证”的完整闭环。')
    add_figure(doc, FIG / '06_roadmap_merge.png', '图 6 从薄契约解耦到尺寸+瑕疵双轨验证、最终双向合流的推进路线。')

    doc.add_heading('需要共同拍板的四个具体问题', level=2)
    add_bullet(doc, '问题 1（标杆工件与瑕疵清单）：', '第一个既做尺寸又做瑕疵的测试工件选哪一个？优先注入哪 2–3 类典型 3D 瑕疵（例如：几何型崩边/缺口 + 表面型划痕/暗斑）？')
    add_bullet(doc, '问题 2（Blender 导出产物粒度）：', 'Blender 侧除了 2D RGB/灰度渲染图和光源/相机参数外，是否同步导出逐像素对象掩膜（Object Mask）和瑕疵投影掩膜（Defect Mask）作为仿真真值？')
    add_bullet(doc, '问题 3（最小契约落地位置）：', '是否先在 docs/contracts/ 下落一份 acquisition-manifest-v1.json 规范，并用一小批真实渲染样本做端到端导入验证，暂不改动核心 UI？')
    add_bullet(doc, '问题 4（外观瑕疵的判定规则形式）：', '第一版外观瑕疵判定先支持“几何特征阈值 + 限度样板参考 + 灰区人工复判”，还是需要同步预留深度学习分割/异常检测模型输出接口？')

    # Chapter 8
    doc.add_heading('八、参考标准与理论依据', level=1)
    refs = [
        'W3C SOSA / SSN 语义传感器与观测本体（FeatureOfInterest / ObservableProperty / Procedure / Observation）：https://www.w3.org/TR/vocab-ssn/',
        'IOF Core 工业本体铸造厂核心本体（实体、品质、过程与信息制品分层）：https://spec.industrialontologies.org/ontology/core/Core/',
        'BIPM / JCGM VIM 国际计量学词汇：https://jcgm.bipm.org/vim/en/',
        'ISO 14253-1:2017 几何产品规范与符合性判定规则：https://www.iso.org/standard/70137.html',
        'ISO 5725-1:2023 测量方法与结果的准确度（正确度与精密度）：https://www.iso.org/standard/69418.html',
        'ISO 10012:2003 测量管理体系：https://www.iso.org/standard/26033.html',
        'AIAG MSA 第四版（含定量 GR&R 与定性属性一致性分析）：https://www.aiag.org/training-and-resources/manuals/details/MSA-4',
        'EMVA 1288 工业相机与图像传感器表征标准：https://www.emva.org/standards-technology/emva-1288/',
    ]
    for ref in refs:
        p = doc.add_paragraph(style='List Bullet')
        p.paragraph_format.space_after = Pt(2)
        p.add_run(ref)

    footer = sec.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    fr = footer.add_run('检测理论与项目本体落地框架（v2.0）')
    fr.font.size = Pt(8)
    fr.font.color.rgb = RGBColor(120, 130, 138)

    output = OUT / '检测理论与项目本体落地框架.docx'
    doc.save(output)
    return output


if __name__ == '__main__':
    print(build_doc())
