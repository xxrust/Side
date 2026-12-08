# 节点资料契约与平台回馈

新建完整方案使用 `execution.dataContracts:"required"`。这是目的节点间的接口，不是把 OpenCV 逐算子重包装。`expected_outputs[].dataContract` 宣告产物语义，`inputs.<slot>.dataContract` 宣告消费端需求；两端必须一致。细节以 `get_purpose_scheme_capabilities.canonicalSchema` 与 `get_algorithm_capabilities.dataContractSchema` 为准。

## 选择接口

| kind | 储存方法／资料内容 |
|---|---|
| image | `save_image`；`coordinates` 指定像素坐标系 |
| mask | 同上，必须单通道、0/1 或 0/像素型别最大值的二值图 |
| points / roi | `save_json`：`{coordinates,points:[{x,y},...]}`，ROI 至少三点 |
| contours | `save_json`：`{coordinates,contours:[[{x,y},...],...]}`；可以没有轮廓，但每条已有轮廓至少一点 |
| homography | `save_json`：`{from,to,matrix:[[...],[...],[...]]}`；from/to 是两个 coordinates，matrix 是有限 3×3 矩阵 |
| measurement | 契约 `{kind:"measurement",unit:"px2"}`；资料 `{value:实算有限数值,unit:"px2"}` |
| classification | 契约 categories 是合法 ID 数组；资料 `{categoryId:实际类别ID}`。这不是另建一份最终分类规格 |
| json / file | 任意 JSON / 文件。此时只验证传输型别，不宣称已验证其内部语义；不能用来规避已知轮廓、坐标或量测接口 |

`coordinates` 例：`{frame:{kind:"input",slot:"image"},unit:"px"}`。
固定模板用 `{kind:"reference",slot:"template"}`；某步产图用 `{kind:"artifact",nodeId:"segment",artifactId:"resized"}`。坐标系绑定到本次真实来源／产物，不填猜测的 image ID。单图 draft 使用 input slot `image`；多图使用具名 workpiece inputSlots/views。

**单帧多工件基数声明（`execution.multiplicity`）**：一帧内含多个独立工件时，必须在方案 `execution.multiplicity` 显式声明 `mode`（`single` / `tray-grid` / `dynamic-multi`）且保持 `isolateInstanceFailures: true`。其中 `tray-grid` 必须声明 `rows` 与 `cols` 并区分 `EMPTY` 空穴；`dynamic-multi`（无槽位多目标/散料，覆盖显微镜一次性采图挑瑕疵、散料质检与引导抓取）禁止伪造 `rows/cols`，通过 `borderOrOverlapPolicy` 隔离压边/重叠/粘连等不可评估实例，`ordering`、`emitPose`、`conveyorTracking` 按具体任务按需声明。

缩放／裁切图像拥有新坐标系。若轮廓需回原图，程序必须真正做反变换后输出原图坐标，不能只改 coordinates。平台检查引用、尺寸、资料格式与单位，不会证明变换数学正确；仍要叠图目检及回归。

例如轮廓端口宣告：

```json
{"id":"contours","type":"evidence","dataContract":{"kind":"contours","coordinates":{"frame":{"kind":"input","slot":"image"},"unit":"px"}}}
```

下游 `inputs.curves` 指向产生者 nodeId/artifactId，复用相同 dataContract。有真实 edge 后，读 `upstream["curves"]["artifact"]["data"]`；平台只传同件本次有效上游。不能拿历史 run 填入或重算后宣称用了该输入。

## 依实际回馈修正

- `validate_purpose_scheme` 的 `errors` 带 code/path/hint；先修完整候选，再保存、编译与执行。`DATA_CONTRACT_MISMATCH` 要比较生产端与消费端，不只是照错误文字换名称。
- `get_algorithm_run` 的 `dataContractAudit` 记录实际产物检查及已解析的来源绑定；`execution.errors` 亦保留失败位置。Python status=SUCCEEDED 不等于输出有效：平台可因契约违反给 execution=FAULT，并阻止下游。
- 正常 `result.valid:false` 可以缺少未取得的量测，依分类规格处理。若仍有产物，其资料格式必须正确；不得把格式错误伪装为正常 NG。
- 旧方案没有契约时，编译 warnings 明示未验证覆盖；修改时逐步补齐，不声称旧方案已获型别保证。

任何检查通过都不是算法准确率、召回率或正式验收的替代品。
