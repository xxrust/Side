# 计算几何图层：先读契约，再保存

编写 `save_layers` 前，读取 `get_algorithm_capabilities().sdk.structuredLayers`。Python producer 与画板 consumer 共用 `structured-layers-contract.json`；SDK 返回完整 schema、默认规则和范例，不要靠记忆猜字段。

| 对象 type | geometry 必填内容 | 表达 |
| --- | --- | --- |
| `roi` | `points:[{x,y},…]`，至少3点 | 封闭多边形搜寻范围 |
| `line` | `points:[{x,y},{x,y}]` | 直线段 |
| `polyline` | `points:[{x,y},…]`，至少2点 | 开放折线 |
| `blob` | `points:[{x,y},…]`，至少3点 | 封闭实测轮廓 |
| `circle` | `center:{x,y}, radius`，radius>0 | 拟合圆或明确说明的几何圆 |
| `measurement` | `points:[{x,y},…], value, unit` | 实际量测数字及其位置 |
| `note` | `points:[{x,y},…], text` | 与图中位置相连的说明 |

`polygon` **不是**合法 type，也没有自动别名。多边形使用 `roi` 和 `geometry.points`。量测的 `value`、`unit` 位于 `geometry` 内；`geometry.from/to` 不能代替 `points`。所有数字必须有限，不能用 NaN 表达找不到；找不到应返回正常 NOT_FOUND，不能生成假几何。

## 身份与自动补充

每层必须自行提供唯一 `id` 及 `objects`；每个对象必须提供唯一 `id`、合法 `type` 和真正计算的 `geometry`。每次 run 最多256层、每层20000对象、每个对象100000点。

- `imageId` 是本次 `image_records[i]['id']`。单张输入可省略；多张工件输入必须明确指出是哪一张，不能拿文件名或画板资产ID代替。固定参考图的ID来自 `reference_records[slot]['id']`；要在参考图上产生几何时必须明确指定。
- `sourceId` 默认为本层 `imageId`，同样必须指向本次实际输入影像。
- `stepId` 在 `with step(...)` 内自动绑定当前真实 instanceId；在区块外调用时，必须填已执行过的 step。无歧义的基础 step id 会解析为 instanceId；重复执行的 step 请用 `contour#2` 这种确切身份。
- 缺少对象 `coordinateSpace` 时，SDK 补 `{imageId:本层imageId, kind:'original-image-pixels', unit:'px'}`。坐标值一律是原图像素；不会因显示缩放而改变。
- 跨另一张输入影像的坐标必须提供可逆 `coordinateSpace.transform=[a,b,c,d,tx,ty]`，意义为 `x'=a*x+c*y+tx`、`y'=b*x+d*y+ty`。没有实际坐标关系时不能假设对齐。
- **多工件显式实例归属（平台硬规矩）**：当一帧图像包含多个独立工件时，每个几何/量测对象必须通过一等字段 `instanceId`（非空字符串）声明所属工件实例：
  - **有槽位（`tray-grid`）**：另填 `slot: {id, row?, col?, index?}`（例如 `{id: "R2C4", row: 1, col: 3, index: 8}`）；
  - **无槽位多目标 / 散料（`dynamic-multi`，如显微镜挑瑕疵、散料分选或引导抓取）**：**不填伪造 `slot`**；遇压边、重叠、粘连、离焦等不可完整评估条件时，填一等字段 `instanceCondition: {evaluable: false, reason}` 与产品缺陷 NG 区分；仅当任务需要坐标/朝向引导时，按需填可选 `pose: {x, y, thetaDeg?, unit: "px"|"mm"}`。
  - **禁止**把实例归属编码在 `id` 字符串前缀（如 `left_padA`、`middle_rim`、`right_padC`）中让下游正则猜测。
- SDK 补 `locked:true`。工程师仍能选取与问询；人工修改应另留版本，不覆写计算事实。

几何可以延伸到影像边界外；SDK不自动裁切。算法必须说明采样、遮罩和边界处置。

## 真实计算的保存方式

以下是取得实际轮廓后的保存结构。轮廓是怎么选出的、为何有资格作为工件，仍需节点文档；不能因为这段程序可执行就宣称定位可靠。

```python
with step('contour-measurement'):
    # contour 必须来自前述真实找轮廓与选择结果；不存在时走 NOT_FOUND。
    x, y, width, height = cv2.boundingRect(contour)
    points = [{'x': float(p[0][0]), 'y': float(p[0][1])} for p in contour]
    save_layers('measured-geometry', [{
        'id': 'actual-contour-and-width',
        'imageId': image_records[0]['id'],
        'objects': [
            {'id': 'actual-contour', 'type': 'blob',
             'geometry': {'points': points}},
            {'id': 'bounding-width', 'type': 'measurement',
             'geometry': {
                 'points': [{'x': float(x), 'y': float(y)},
                            {'x': float(x + width), 'y': float(y)}],
                 'value': float(width), 'unit': 'px'},
             'label': '轮廓包围盒宽度，非精密边缘拟合'}
        ]
    }])
```

`save_layers` 保存前验证整批；非法type、字段、来源、坐标或step会给出 `code/path/type/hint`，本批不写入不可用的图层档。读取错误后按具体路径修正，再重跑；不能只改说明文字或绕过SDK直接塞 `structuredLayers`。直接指派也会在执行结束时验证。

画板对旧版非法图层会返回 `diagnostics` 并隔离该层；其他正确图层仍显示。这不代表旧事实已被修复，不能改写历史文件来隐藏问题。
