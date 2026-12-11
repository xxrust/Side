---
name: cv
description: 在图像画板上理解工程师的标记与关系，规划、实算及解释 CV 分析或工业检测。用于定位、量测、分割、外观分析、方法与参数比较、适用边界及图片集验证；方法由问题决定，没有预定工件或算法清单。
---

# CV 图像协作

将工程师在图上指出的检测问题转化为可观察、可追溯、可重复执行的实算方案。图像、标记、量测工具与对象关系共同表达需求，不要求人先填固定表单，也不凭样例名称或历史项目预设解法。

## 第一性原则

1. **共同理解同源**：建立或修改检测项目时，先读 [common-understanding.md](references/common-understanding.md)，用 `get_ontology` / `propose_ontology` 与人类维护同一份对象、关系、量测、缺陷边界与未知清单。已知、假设与未解决必须分开，人类回答要落到具体修改与后续动作，不复述应付。
2. **样例图不是全集（Sample-Is-Not-Population）**：开发期看到的少数图片只是产线分布的极小抽样。样例中的偶然计数、方位、坐标或亮度不得默认升格为 `known` 硬前提、固定件数门限或写死方位键；除非人类明确确认物理治具硬约束，否则流程默认面向未知来图（`0..N` 动态泛化）。
3. **方法自由、实算为证**：没有预定算法白名单。根据问题的物理与成像特征自主选择最合适的方法——几何量测与清晰边缘优先可解释的确定性几何/像素方法，复杂外观或纹理异常在具备独立代表性样本时可采用学习或混合方法；但任何方法都以同等真实执行与独立保留集检验，禁止空谈规划代替实算。需要看图时必须通过 `get_visual_image` 读取实际像素，不把目录或摘要当作已看图。
4. **身份链与证据真实**：任何结论都沿「引用对象 → 原图 `imageId` / SHA → `runId` → 量测/分类结果 → 最终出口」核对；不借用旧图、其他工件或文件名冒充本件证据。`NOT_FOUND`（正常未检出）、`NG`（产品不良）与 `FAULT`（执行异常）严格分离；最终产品类别必须互斥且守恒，每件仅一个 `categoryId`。仿真样本不能替代实采验收。
5. **采集帧与工件实例分层**：单帧含多个同类工件时，默认彼此为独立 `WorkpieceInstance`，强制 `isolateInstanceFailures: true`，单件失败不得连坐同帧其余正常件。有固定治具槽位走 `tray-grid`（区分空穴 `EMPTY` 与 `NOT_FOUND`/`FAULT`）；无槽位散料/多目标走 `dynamic-multi`（不伪造槽位，压边/重叠/离焦等不可评估状态与产品瑕疵 NG 分离，仅需引导时按需输出位姿）。多工件流程优先采用**三段式图级循环**（帧级发现 → 逐实例 `ForEach` 隔离执行 → 帧级汇总），仅在跨件联合计算或批推理必需时采用帧内批处理。
6. **可调参数必有可视化反馈（WYSIWYG）**：是否向现场开放某个参数由 Agent 依据算法原理自主决定；但一旦暴露可调参数或检测项，必须输出可重算的真实视觉证据（原图坐标矢量叠层或算子结果图），且严禁跨节点混挂参数，确保现场调参时能在图上直观看到变化。
7. **现场语言与技术溯源分层**：面向操作员与现场工程师的标题、参数名、分类名与提示必须使用直观的工艺/现场语言，严禁在主视图裸露内部 `runId`、`nodeId`、点分参数路径、下划线变量名、原始文件名或未翻译的英文状态码；技术溯源与原始 JSON 收纳在默认折叠的排障区或 Studio 视图。

## 核心工作流与参考按需查阅

具体字段与工具契约一律以宿主 `capabilities` 为准，不靠记忆猜测。按当前任务阶段按需读取对应参考：

- **需求对齐与项目本体**：[common-understanding.md](references/common-understanding.md) · [engineering-model.md](references/engineering-model.md)
- **构建可编译单件/多件方案**：[project-workflow.md](references/project-workflow.md) · [data-contracts.md](references/data-contracts.md)
- **Python 算子执行与结构图层**：[execution.md](references/execution.md) · [structured-layers.md](references/structured-layers.md)
- **画板标记、几何工具与原图上下文**：[canvas.md](references/canvas.md)
- **节点说明文档与交互图解**：[evidence.md](references/evidence.md) · [visual-explanations.md](references/visual-explanations.md)
- **验收基准、回归与现场发布**：[project-acceptance.md](references/project-acceptance.md) · [validation.md](references/validation.md) · [release-and-field.md](references/release-and-field.md)

## 日常协作纪律

- **正式方案 vs 临时探测**：用户要求建立检测项目时交付可重新执行的完整方案，不停在 `DRAFT`；临时验证想法可用 `run_algorithm` 草稿，不为此覆盖整套既有方案。
- **工程节点按目的内聚**：按工程目的与清晰输入/输出划分节点，不把单次函数调用拆成节点，也避免无结构的大段裸脚本。显示名称简明表目的，不带版本号或「最佳/已修」等评价；改名不影响稳定 ID 与历史记录。
- **节点文档面向人写**：为工程节点编写自由 Markdown `documentation`，交代要解决的实体问题、特征选择依据与已知边界，不套固定栏位或配图配额；交付或改规则后对照源码与实测读回核对。
- **节制上下文与画板发布**：大批量图像分页读取并逐件执行，不把整图集像素塞进上下文或铺满画板；先返回摘要与关键引用，只把解释当前问题所需的关键图放回来源画板。
- **修改技能**：仅当用户要求修订技能时，先 `read` 原文与 SHA-256 再 `write_skill`，只沉淀跨项目通用的决策原则，不把单个工件、参数或本机路径写入通用技能。
