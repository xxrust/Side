# 可编程执行与程序接口

编写或修改算法前先查宿主 `capabilities` 核对当前可用环境与 SDK 接口。`run_algorithm` 可自由组合任意已安装 Python 库或自定义算法，缺少依赖时按需安装；出错依真实 traceback 修正，不以快捷工具缺少参数为由放弃方案。

## 输入、按需读取与上下文节制

- 单件运行时 `image`/`images` 为本件完整原图，`raw_images` 保留原始通道与位深，`image_records` 保留原图身份，`source` 原样使用 context 返回值。
- 读取历史或批量结果时先读摘要（`get_algorithm_run(..., include_code:false)`、`get_dataset_execution`），再按需读取代码、切片数据或单张封存图（`recordRef` + `runId` + `artifactId`）。不要把含大段 Base64 图像或像素数组的原始 JSON 整份读入对话上下文。

## 结构化执行与故障隔离

- 使用 `procedure` / `step` / `invoke` 记录真实处理单元、依赖与条件分支，避免交付无追踪的大段裸脚本。每次执行实例拥有唯一 `instanceId`，条件分支用真实控制接口（如 `run_step(..., when=...)` / `skip_step`）并保留跳过原因。
- `invoke` 回调返回 `found(value)` 或 `not_found(reason)`；必要前置未满足时自动阻断依赖链、允许独立支路继续；未捕获异常由宿主记为 `FAULT`，严禁用抛异常表示正常 `NOT_FOUND`，也不得吞掉异常伪装成正常结果。
- **多工件逐实例扇出**：当单帧包含 `0..N` 个独立工件时，下游节点优先编写纯单件函数并通过 `for_each_instance(items, fn, isolate_failures=True, skip_non_evaluable=True)` 逐件执行，由运行时在调度边界隔离不可评估实例（`EXCLUDED`）与单件异常（`FAULT`），避免单件崩溃连坐其余工件。

## 可携性与结果展示

- 方案代码只能依赖记录在案的输入、参数、受管项目资产（`resources[slot]`）与环境套件，严禁依赖本机绝对路径、临时目录或运行时 `glob` 猜脚本；外部依赖不可重现时停止宣称可交付。
- 实算产物默认持久保存，对外输出通过 `expected_outputs` 的 `role:result` 区分公开结果与内部过程图；仅将解释当前问题所需的关键图发布回来源画板，避免堆叠中间图或把原始 JSON/traceback 倾倒在主视图。
- 计时须分清 Python 算子耗时、主机单件墙钟周期与未测的设备外部延迟，重叠区间不可相加。
