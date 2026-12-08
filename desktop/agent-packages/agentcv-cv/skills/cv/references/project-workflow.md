# 从图像源形成可编译的单件方案

先读 get_context、get_canvas_project_context、get_purpose_scheme_capabilities。图像源、参考资料、标记、关系和分类卡均在画板上；不能要求工程师先从固定形状或算子清单选需求。大量图片用 get_dataset_images 分页；需要看哪一张再取其像素。

## 先确定输出类别

classificationSpec 声明 categories（品质 good/bad/undetermined 与类别ID分开）、metrics（型别、单位与范围）、rules、coverage、missing、conflicts、aggregation 与 fault。最终结果 categoryId 只有一个，categoryIds相容数组长度也必须1；同件多个瑕疵另放defectLabels。aggregation.multilabel不能作最终分类。来源记录人类、文件或获授权的推论，不能自称 human confirmed。良品可以有多个尺寸分档；区间端点、重叠优先、缺量测和定位失败映射必须清楚。UNKNOWN 只有工程规格明确声明时才是合法产品类别；不要让工具内部状态自动变产品分类。

缺信息时保存可追溯问题：使用 add_canvas_card kind=consultation 并在当前对话提出具体问题。compile_scheme 返回 questions/errors 的 path/code/hint 也会显示在咨询卡。工程师回答后，保留回答来源再修订分类规格；不要猜测或替人填 confirmed。已授权以good样本暂订试验值时，可做明确标为试验的提案，不冒充工业规格或独立真值。

## 依输出反推前提与节点

由目的分类需要什么量往前倒推，形成 operatorGraph；节点是有目的的算子组合，例如专用滤波、找线、构矩形可内聚为定位。真正共用的预处理独立计算给下游。工程节点 parentId 最多三层，图容器与内部算子不算一层。声明完整分支，再由实际单件记录标出走过／未走的路；不得由一次trace删掉宣告分支。

**面向未知来图设计流程体（禁止过拟合样例图）**：输入的样例图永远只是真实产线来图的极少数样本。设计流程体时，必须把「从样例图看到的偶然件数/方位/坐标」与「物理工艺不变约束」分开：
- 未经人类显式确认存在固定 `rows×cols` 治具前，禁止在节点标题、门控上下限（如 `lsl=usl=3`）或代码分支中写死固定件数（如 `count == 3`）或写死 `left/middle/right` 方位键；
- 换一张来图可能是 0 颗、1 颗、3 颗或 10+ 颗：定位/发现节点应动态输出 `0..N` 个独立 `WorkpieceInstance`，下游量测与分类节点**优先声明 `executionScope: "per-instance"` 与 `forEach: {fromSlot, itemsPath, isolateFailures: true, skipNonEvaluable: true}`**（三段式 `frame → ForEach(per-instance) → frame-reduce`），在 Python 中调用 `for_each_instance(items, fn)` 对纯单件函数逐件扇出并由宿主边界硬隔离异常，而非在每个节点内部各自手写 `for` 循环与 `try/except`（节点内批量循环仅留给跨件 NMS/GPU Batch 等场景）；
- 即使人类确认是固定 `tray-grid`，也默认允许空槽（`allowEmptySlots: true`），空槽归 `EMPTY` 而非阻断整盘或判 NG。

固定参考资产用execution.referenceInputs:{slot:真实imageId}，Python references[slot]/reference_records[slot]读取，影像身份依然绑来源。不可把模板放进待检来源逐件计数，亦不可假装成同工件多相机。

新方案使用 execution:{unit:'workpiece',inputSlots:[...],dataContracts:'required'}；常态只有一张image。多相机必须明确同工件分组及views，不能把整个图像源作为一个输入。节点保存 code、parameters、expected_outputs、节点文档和具名 inputs；输入引用用 {nodeId,artifactId,dataContract} 加真实 edge。产出与输入的型别、坐标系、单位依 [data-contracts.md](data-contracts.md) 声明，由平台验证。下游用 upstream[slot].image（真图片）或 upstream[slot].artifact.data（真JSON），不得重算后冒称共享。

result 以 valid:true 加真实量测值，或 valid:false,code:'NOT_FOUND' 表示正常未找到；metricBindings 把 nodeId/result path 绑定到分类指标。FAULT 是运行故障独立出口，不作NG证据。内部 invoke 的 requires/any_of/when 统一阻挡依赖并让独立支路继续。具体可执行接口读 execution.md 与 capabilities，别虚构接口。

## 编译、单件验证、资料集回归

1. 先 validate_purpose_scheme 提交完整候选 JSON；这是只读预检，不覆写目前方案。依 errors 的 code/path/hint 与 questions 修正，再 set_purpose_scheme 保存并 compile_scheme 核对。格式、引用与拓扑由平台检查，不能只在对话中宣称修好；结构可编译不代表算法已验收。
2. run_workpiece_scheme 先执行当前一件，核对真图、图层、数据、节点文档、正常NOT_FOUND和FAULT出口；get_algorithm_run按需读资料。把结果放回发问画板，不跳到旧页。
3. run_dataset_scheme 对图像源逐件执行同一编译方案，get_dataset_execution分页读进度／单件摘要，get_inspection_unit按ref读回选件。不把所有产图展开在画板，也不把整图集逐张传模型。
4. 将真实有来源的人工标签与推断分开。get_dataset_execution 统计未标注不计准确率；FAULT独列，不能当正确NG。人类确认的expected若通过 units_json 提供必须附 provenance，不能自行生成human标签。
5. 核对每步三依据、独立样本／反例、召回和误判、时间及未测限制。保存图像源关联的classification/statistics卡。未标答案、未给节拍或未完成现场验收时明说，delivered:false；三依据完整与案例通过不能取代发布条件。

旧 purposeCard/imagingConstraintCard/acceptanceCard 与逐图 cases 大脚本仅作既有项目相容路径；不要用它替新需求建立全资料集一次运算。

## 图形与执行语意

方案概览必须连通待检影像／固定参考、目的节点、分类条件、产品出口与独立故障出口。目的节点可展开其真算子／输入／产物；不要拿一排结果图代替完整方案。主图的角色由 schema 决定，Agent 不必拼 HTML 假造可执行流程。

用具名 inputs、metricBindings、when 与依赖实例交代线的实质内容：产生者 → 消费者是资料流，条件决定是否执行是控制流，parentId 是包含而不是先后。若同一对节点兼具资料与执行前提，两种来源都保留；不能依排列顺序或时间戳补线。来源可用不等于使用过、节点已执行不等于产品合格；图上的本件路径只能来自保存的单件事实。

给目的节点、指标与分类取工程师可理解的名称，细节放入可展开的节点文档。禁止为美化流程而增造量测结果、分支或删掉未走过的路。验收时分别看侧栏概览、完整方案、节点内部，并核对正常、否定与真实故障的呈现。
