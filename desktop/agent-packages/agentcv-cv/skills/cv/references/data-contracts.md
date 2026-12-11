# 节点资料契约

新建完整方案使用 `execution.dataContracts:"required"`，用于声明目的节点之间的显式接口（具体 schema 以 `capabilities` 返回为准）。生产端 `expected_outputs[].dataContract` 与消费端 `inputs.<slot>.dataContract` 必须一致。

## 接口语义原则

- **按真实语义选型**：图像用 `image`、二值掩码用 `mask`（单通道二值）、点集/区域用 `points`/`roi`、轮廓用 `contours`、单应变换用 `homography`、量化结果用 `measurement`（带单位）、类别用 `classification`。通用 `json`/`file` 仅用于无标准几何/量测语义的扩展数据，不得用来规避已知几何、坐标或单位校验。
- **坐标系与单位显式绑定**：所有空间产物明确绑定来源帧（原图槽、参考图槽或上游产图）与单位。发生缩放或裁切后即产生新坐标系；若需映射回原图，必须做真实反变换，禁止仅改坐标声明。
- **物理单位必经标定**：像素单位可在未标定图像上开发；使用 `mm` / `m` 等物理单位的固定方案在批量派发前必须具备已验证标定（`calibration.status=VALID`）。
- **单帧多工件基数显式声明**：同帧多件在 `execution.multiplicity` 声明 `tray-grid` 或 `dynamic-multi` 并保持故障隔离；不同模式按真实任务声明槽位、不可评估策略或可选位姿，不伪造不存在的维度。
- **按真实契约回馈修正**：`DATA_CONTRACT_MISMATCH` 须核对生产与消费两端语义而非机械改名；Python 执行成功不代表产物合法，契约违规会触发 `FAULT` 并阻断下游；正常 `NOT_FOUND` 可省略未检出量测，但不得用畸形数据冒充正常 NG。

契约校验通过只代表接口与格式一致，不代替叠图目检或算法精度验收。
