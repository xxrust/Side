# AgentCV 0.17 的協作入口

桌面版的檢測開發以目前專案的「共同理解」為起點。人和 Agent 使用同一份對象、關係、量測、缺陷與條件；Agent 可以保存提案，人工確認在面板完成。操作流程見 [AgentCV 操作指南](../docs/AgentCV-操作指南.md)。

Agent 應先讀 `get_project_understanding`，需要看圖時讀真實原圖，再提出方案與圖像觀察。`bind_scheme_understanding` 只回傳綁好含義的候選；正式採用仍走方案待審。修改後用同一固定開發基準比較，保留驗收由人啟動。`get_engineering_experience` 和經驗庫只提供有條件的歷史參考。發布前先讀 `get_release_status`；`prepare_release` 不能代替人類發布，也不代表設備驗收。

真實工具清單與輸入格式由 `src/agent-contract.js` 生成到 `scripts/agent-contract.json`。CV skill 位於 `agent-packages/agentcv-cv/skills/cv/`；修改後執行 `node scripts/generate-agent-contract.mjs`，保持橋接工具、skill 身份和介面指南一致。

下列 v0.2 CLI 是保留的 DAG 工具入口，不能用它的成功狀態代替目前桌面版的共同理解確認、完整方案驗收或發布。

# 保留的 AgentOps v0.2 CLI

UI、脚本共用 `src/agent-ops.js` 的 `AgentOps`；无窗口入口：

```sh
npm run agentcv -- init --project /tmp/demo.agentcv.json
npm run agentcv -- create --project /tmp/demo.agentcv.json --input qa/fixtures/dag-v02/proposal.json
npm run agentcv -- run --all --project /tmp/demo.agentcv.json --adapter qa/fixtures/dag-v02/synthetic-adapter.mjs --out /tmp/agentcv-results
npm run agentcv -- run --node defect --project /tmp/demo.agentcv.json --adapter qa/fixtures/dag-v02/synthetic-adapter.mjs --out /tmp/agentcv-one
npm run agentcv -- status --project /tmp/demo.agentcv.json
npm run agentcv -- report --project /tmp/demo.agentcv.json --out /tmp/agentcv-report
```

`runs.json`、`report.html`、`report.svg` 均落盘。示例 adapter 只验证执行契约，输出 `synthetic-fixture`，不做图像检测，不判工业合格。未提供 adapter 时节点明确 failed，下游 blocked。实际算法模块默认导出 `{Locate,Offset,Defect}` 异步处理函数，输入 `{node,inputs}`，输出 `{status,metrics,evidence,conformance}`；执行器不传已知标签。方案內量測不可用但程式正常完成時，必須明確回傳 `status: "SUCCEEDED"` 並在 `result` 使用 `{valid:false,code:"UNKNOWN",reason}`；這會保留正常執行事實並走 UNKNOWN 分類。不要用 exception、`FAILED` 或錯誤輸出契約表達量測不確定性；那些仍是 `FAULT`。`valid:false,code:"NOT_FOUND"` 保留給正常完成但目標未找到。

- `create/accept --input proposal.json`：原子接受节点/边包；方案 B 闸拒绝时退出码 2，项目文件不写。
- `revise --node ID --input patch.json`：保留 ID，升版并沿 requires 失效下游。
- `revise --edge ID --input patch.json`：原子修改边，重新过完整图校验，结果标 stale。
- `remove --input removal.json`：`{"nodes":["id"],"edges":["edgeId"]}`；删除节点同时移除关联边；删除 requires 留下裸 shares 会拒绝，需同包删除。
- `reject --input proposal.json [--edge ID]`：记录否决；删除提案中的 requires 时同时去掉配对 shares，正式图不变。
- `workspace --input workspace.json`：设置 `{assets,boards}`，包含图片/PDF、ROI 选择、视野、气泡、关系钉。
- `validate --input proposal.json`：查询字段路径错误；`status` 查询全部 runs/blocked_by/stale/oob。

API 不依赖 DOM、Tauri 或 Agent 提供方，可后续挂 IPC/HTTP。`snapshot/list/get/status` 返回副本，`subscribe` 提供状态回调；`propose(runtime,intent)` 仅生成待审包，须显式 `accept` 才写入。

默认页面是 DAG。旧壳仅作为 `qa/fixtures/legacy-shell.html` 测试夹具保留，旧算法与旧 UI 测试仍运行，不构成产品路由。
