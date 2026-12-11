# 计算几何图层

编写 `save_layers` 前，先查阅 `get_algorithm_capabilities().sdk.structuredLayers` 获取最新 schema 与范例。

## 几何类型与坐标原则

- 合法对象类型：`roi`（≥3 点封闭区域）、`line`（两点线段）、`polyline`（≥2 点折线）、`blob`（≥3 点封闭轮廓）、`circle`（`center` + 正 `radius`）、`measurement`（`points` + `value` + `unit`）、`note`（`points` + `text`）。无 `polygon` 别名，封闭多边形使用 `roi` 或 `blob`。
- 所有坐标与数值必须有限；未检出时走正常 `NOT_FOUND`，禁止写入 `NaN` 或虚构几何。
- 图层坐标默认位于对应 `imageId` 的原图像素坐标系，不随显示缩放变化；多图输入或参考图叠加时必须显式指定 `imageId`，跨图像坐标须提供真实可逆仿射变换。
- `save_layers` 保存前校验整批对象；若返回 `diagnostics` 或校验错误，按具体 `code`/`path`/`hint` 修正并重跑，不绕过 SDK 强塞脏数据，也不改写历史坏层掩盖问题。

## 多工件实例归属

单帧含多个独立工件时，每个几何/量测对象必须通过一等字段声明归属，禁止把归属编码在 `id` 字符串前缀（如 `left_padA`、`middle_rim`）中让下游猜测：
- `instanceId`：必填，所属工件实例的稳定唯一标识；
- `slot`：有固定治具槽位（`tray-grid`）时填写槽位对象（如 `{id, row, col, index}`），无槽位场景不得伪造；
- `instanceCondition`：遇压边、重叠、粘连、离焦等不可完整评估条件时显式标注，与产品瑕疵 NG 区分；
- `pose`：仅当任务需要定位引导或朝向输出时按需填写，静态质检不强加位姿字段。
