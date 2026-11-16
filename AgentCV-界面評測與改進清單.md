# AgentCV / SIDE 界面審美評測與可執行改進清單

> 適用對象：以本體（Ontology）為基礎、人與 Agent 共建圖像檢測算法的桌面工作台（`/Users/liangshiben/13-cv/desktop`）。

---

## 一、全局審美與架構診斷：四大根本病灶

### 1. 色彩與主題系統「四重人格分裂」，且違背工業視覺檢測的色彩學基本常識
前端同時存在**四套互不兼容的色彩體系**，在不同容器與組件間硬編碼交錯：
1. **第一層（底層深色石油藍綠）**：`desktop/src/style.css` 與 20 餘個組件 CSS 以 `#111a20`、`#142b35`、`#172630` 為基底，搭配 `#a4efc3`（薄荷綠）高亮。
2. **第二層（強行覆蓋的櫻花粉／薰衣草紙本淺色主題）**：`desktop/src/side-theme.css` 在 `body.side-workbench` 上定義了 `--side-paper: #fbf5f6`、`--side-wash: #f1e5e9`、`--side-selection: #f3e4ed`、`--side-canvas: #f4ecef`。
3. **第三層（暖米黃復古紙張色）**：`desktop/src/project-understanding.css`（同時被「共同理解」、「工程經驗」、「發布與運行」三個核心面板共用）硬編碼了 `#fcfaf4`、`#f5f0e5` 與 `#c8bfaf` 邊框。
4. **第四層（冷白醫療文檔色）**：`desktop/src/node-documentation-view.css` 硬編碼了 `#ffffff`、`#f1f5f7`、`#24323a`。

**直接後果**：
* **淺色外殼內嵌黑塊（破圖級反差）**：`side-theme.css` 只覆蓋了部分頂層容器，大量子組件仍保留深色硬編碼。例如在淺色懸浮窗（`.project-floating-panel`）打開「實算統計」或「分類與驗收規格」時，內部卡片直接渲染為深黑藍塊（`project-statistics.css` 的 `#112832`、`#102730`；`project-acceptance.css` 的 `.pa-checks>div { background: #10242c }`；`purpose-workspace-view.css` 的 `.ontology-guide { background: #19343a }`）。
* **偏色干擾工業判圖**：圖像檢測（AOI／機器視覺）對灰階對比度、邊緣銳度與色差極度敏感。大面積使用帶紅／品紅傾向的 `#fbf5f6` 與 `#f4ecef` 作為畫布底色，會引發人眼**同時對比效應（Simultaneous Contrast）**與色適應偏差，干擾工程師對細微缺陷、反光、暗場灰階的肉眼判讀。專業視覺算法平台必須使用**絕對中性色階（Neutral Slate / Achromatic Gray）**。

---

### 2. 「考古地層式」DOM 結構與運行時拆東牆補西牆
* **舊版 7 步嚮導殘留**：`desktop/index.html` 保留早期「匯入與問題 → 圖像集 → 檢測目標 → 方案與計劃 → 執行與驗證 → 結果比較 → 匯出」的 7 步嚮導 DOM（`#steps`、`#boardArea`、`#emptyPage`、`.page-footer`），再用 `workspace-layout.css`、`program-flow-view.css`、`project-rail-controls.css` 層層疊加 `display: none !important` 隱藏。
* **運行時暴力搬移 DOM**：`desktop/src/project-rail-controls.js` 的 `mountProjectRail()` 在啟動時把散落在各處的 `.brand`、`.inquiry-heading`、`.flow-execution-controls`、`#openPurposeScheme`、`.solution-version-entry` 動態搬移塞進左側欄 `.app-rail>.app-header`，導致 DOM 結構與視覺層級脫節。

---

### 3. 空間分配失衡：左側欄 7 層堆疊擠壓，畫布區 8 個浮層互擋
* **左側欄（`250px–310px`）頭重腳輕**：在 `body.canvas-rail-workspace` 下，`.app-rail` 頂部塞滿了 **7 層控件**（Logo + 專案名 + 5 個檔案圖標 + 執行控制列 + 目的方案狀態條 + 7 個專案檢視圖標 + 畫板控制與模式切換），把真正需要縱向空間的**程式流程圖（DAG）**擠壓在下半截狹窄區域內。
* **畫布區浮層疊床架屋**：在 `visual-inquiry-view.css` 與 `program-flow-view.css` 中，畫布四周同時懸浮著：
  1. 左上工具條 `.inquiry-tools`（`left: 6px; top: 8px`）
  2. 左上選取動作條 `.intent-selection-actions`（`left: 46px; top: 8px`）
  3. 左上局部節點依賴圖 `.program-node-context`（`left: 10px; top: 10px`）
  4. 右上幾何檢視器 `.inquiry-geometry-inspector`（`right: 10px; top: 10px; width: 252px`）
  5. 右側節點文檔抽屜 `.program-evidence-panel`（`right: 8px; top: 8px; width: min(1000px, calc(100% - 24px))`）
  6. 全局固定懸浮面板 `.project-floating-panel`（`position: fixed; right: 18px; top: 18px; width: 420px–760px`，彈出時直接遮擋右側 Agent 對話欄與畫布右半部）
  7. 左下標註動作列 `.inquiry-annotation-actions` 與討論歷史 `.canvas-discussion-history`
  8. 右下縮放條 `.inquiry-zoom`

---

### 4. 本體核心價值被「無文字謎語圖標」與「裸表單長卷」掩蓋
* 六大本體核心入口被縮成左側欄一排 `30×28px` **無文字標籤的純圖標按鈕**（`.rail-project-dock`），用戶必須逐個懸停看 `title` 才知道哪個圖標是「共同理解」、哪個是「分類與驗收規格」、哪個是「工程經驗」。
* 點開後，本體結構沒有視覺化圖譜或關係卡片，而是退化成上百行無分組的 `<input>`、`<textarea>` 與 `<select multiple>` 垂直表單。

---

## 二、分界面逐一深度評測

### 1. 左側導航欄與頂部控制區（`project-rail-controls.js`、`project-rail-controls.css`、`side-theme.css`）
* **Logo 裁切 Hack**：`style.css` 與 `side-theme.css` 用 `width: 112px; left: -33px; top: -6px; clip-path: inset(0 0 40% 0)` 強行裁切 `/sideways-ai.png` 來當圖標，邊緣與比例失真。
* **6 行工具欄無視覺主次**：檔案操作（5 個圖標）、執行控制（3 個圖標 + 階段截圖開關）、目的方案條（11px 擠壓文字）、專案工作台（7 個圖標）、畫板選擇與管理（下拉框 + 5 個圖標）、視圖切換（`輸入／輸出` vs `討論畫布`）全部堆在 `250px` 寬度內，按鈕尺寸在 `26px`、`28px`、`30px`、`32px` 之間混用。
* **缺少流程引導感**：`.rail-project-dock` 把「共同理解」、「工程經驗」、「發布與運行」、「實算統計」、「分類與驗收規格」、「圖像諮詢」、「方案歷史」平鋪成無順序與狀態指示的小方塊。

### 2. 專案畫布與空間卡片系統（`canvas-project-view.js`、`canvas-project-view.css`、`reference-eater.css`）
* **DOM 隨畫布縮放導致字體與控件失真**：`.canvas-project-layer` 直接套用 `transform: translate(...) scale(zoom)`。當畫布縮小查看全局時，卡片內的 `<select>`、按鈕與文字縮小到無法閱讀與點擊；放大時卡片邊框與按鈕又變得巨大。
* **圖像源卡片（`.canvas-source-card`）頂欄極度擁擠**：用 `width * 0.056` 動態計算 `--source-chrome-height`（約 `22px–28px`），塞入拖拽手柄 `⠿`、標題、寬僅 `66px` 字號 `10px` 的篩選 `<select>`、分類過濾條、匯入按鈕、圖像管理員按鈕、更多選單按鈕。
* **吉祥物與工業精密調性嚴重衝突**：參考資料卡（`.canvas-reference-card`）內嵌 `200×183px` 的卡通動畫角色 `ReferenceEater`（含眨眼、咀嚼、冒愛心 `.heart` 與閃光 `.sparkle` 動畫），破壞工業視覺算法平台的專業信任感。
* **卡片展開模式（`.is-expanded`）雙重捲軸**：卡片在畫布內展開時內部嵌入完整表單視圖（`.canvas-card-full-body`），在可平移縮放的無限畫布上產生局部滾動條與畫布滾輪縮放的事件爭搶。

### 3. 共同畫板與視覺問詢（`visual-inquiry-view.js`、`visual-inquiry-view.css`、`inquiry-geometry-view.css`）
* **Canvas 2D 硬編碼深色標題欄**：`visual-inquiry-view.js` 在繪製畫布圖片卡片時，直接用 Canvas 2D API 硬編碼 `ctx.fillStyle = '#122b36ee'`（深藍黑標題欄）與 `'#bad3dc'` 文字，放在淺色畫布上顯得突兀。
* **標註動作浮層未適配主題**：`.inquiry-annotation-actions` 硬編碼 `background: #17332eef; border: 1px solid #4cc38a99`，與淺色主題脫節。
* **幾何量測檢視器（`.inquiry-geometry-inspector`）體驗生硬**：固定在右上角 `width: 252px`，當打開右側節點證據抽屜或專案懸浮窗時會被直接蓋住。

### 4. 程式流程圖（DAG）與算子拓撲（`program-flow-view.js`、`program-flow-map.css`、`operator-topology-view.js`）
* **主流程圖被降級為左側欄小縮略圖**：DAG 流程圖（`.program-flow-map`）被塞在左側欄底部（寬僅 `234px–290px`），節點文字被強制截斷（`clip(node.title, 14)`）。
* **連通性診斷與圖例交互割裂**：底部 3 個圖標按鈕（`.program-flow-actions`）彈出的 `.program-flow-drawer` 限高 `132px`，空間極度局促。
* **算子拓撲彈窗（`operator-topology-dialog`）雙套配色衝突**：`operator-topology-view.css` 使用深色背景 `#0c171d` 與深藍節點 `#132631`，與 `side-theme.css` 覆蓋規則及 `operator-topology-view.js` 硬編碼的 SVG `marker` 顏色、淺色狀態文字衝突。

### 5. 節點即時輸入／輸出與圖像源面板（`node-output-view.js`、`flow-node-panel.js`、`node-output-view.css`、`flow-node-panel.css`）
* **雙視窗工具列遮擋圖像**：`.node-image-pane` 的縮放與旋轉按鈕列（`.node-image-tools`）與底部 RGB 座標讀數（`.image-cursor-readout`）直接浮在圖像畫布四角，遮擋邊角檢測目標。
* **局部節點依賴浮窗（`.program-node-context`）位置尷尬**：在 `輸入／輸出` 模式下，左上角浮出 `240px×118px` 的微型上下文框，與下方雙聯圖像視窗缺乏結構對齊。
* **圖像源膠片條（`.flow-source-gallery`）信息密度與可讀性失衡**：在 `168px` 高的橫向滾動條裡放 `176px` 寬按鈕，底部兩行 `10px` 文字全部單行截斷，缺乏明確的 OK / NG / 待確認色彩語義徽章。

### 6. 本體共建四大面板：「共同理解」、「分類與驗收規格」、「工程經驗」、「發布與運行」（`project-understanding-view.js`、`project-acceptance-view.js`、`engineering-experience-view.js`、`release-lifecycle-view.js`）
* **「共同理解」（`project-understanding-view.js`）**：
  - 進入「編輯理解」後，界面渲染出 6 個大類（對象、關係、物理量、缺陷、工況、待決問題），每個條目都是包含多個 `<input>`、`<textarea>` 和高度 `100px` 的 `<select multiple>` 的 `<article class="pu-editor-item">`。
  - 對象與關係、缺陷與物理量之間的**本體關聯（Ontology Links）**靠原生 `<select multiple>` 列表勾選，既看不見全貌，也極易誤操作清空多選狀態。
* **「分類與驗收規格」（`project-acceptance-view.js`）**：
  - **基準圖片 Tab（`renderSamples`）沒有圖片縮略圖**：每一行（`.pa-sample`）只顯示檔名、資料集下拉框、人工答案下拉框、分組輸入框、工況輸入框和缺陷多選按鈕。
  - **回歸對比 Tab** 的檢查卡片（`.pa-checks>div`）直接露出 `#10242c` 深色底與 `#d5e6eb` 淺色字。
* **「工程經驗」與「發布與運行」（`engineering-experience-view.js`、`release-lifecycle-view.js`）**：
  - 復用 `.project-understanding` 的米黃色調（`#fcfaf4`）。
  - 「現場與回退」Tab 把「新增現場表現」、「一鍵回退到上一穩定發布」、「演練回退與恢復」的十幾個輸入框和按鈕垂直堆在一起，沒有危險操作警示區隔與時間軸視圖。

### 7. 完整方案與案例結果（`purpose-workspace-view.js`、`purpose-workspace-view.css`）
* **垂直空間被頭部橫幅吃光**：`purpose-workspace-view.css` 定義了 8 行 Grid（`grid-template-rows: auto auto auto auto auto auto minmax(180px, 1fr) auto`）。標題、方案身份卡、6 格統計卡、4 格本體引導卡（`.ontology-guide`，深色 `#19343a` 硬編碼）、按鈕列佔據上半部近 `350px` 高度，導致真正核心的「方案結構圖 + 案例結果表」（`.purpose-workspace-columns`）被壓扁。
* **裸露 JSON 編輯器**：點開 `<details class="purpose-workspace-advanced">` 時，CSS 規則直接把整個圖表與結果區隱藏，露出原始 JSON `<textarea id="purposeSchemeEditor">`。

### 8. 實算統計與節點文檔（`project-statistics-view.js`、`project-statistics.css`、`node-documentation-view.css`）
* **實算統計完全未適配淺色主題**：KPI 卡片（`#112832`）、圖表塊（`#102730`）、徽章（`#244c40`、`#5c3e35`）以及手寫 SVG 折線圖的座標軸文字（`fill="#b9cdd3"`）全部是深色模式硬編碼，在淺色懸浮窗中呈現黑塊拼貼。
* **節點文檔（`node-documentation-view.css`）字號過大且割裂**：標題 `clamp(22px, 2.3vw, 30px)`、章節 `20px`，純白底色 `#fff` 嵌在 `#0c1419` 純黑彈窗右側時，左右兩欄黑白對立割裂。

### 9. Agent 協作面板與圖像管理員（`index.html`、`agent-activity-view.css`、`image-manager-view.js`、`image-manager.css`）
* **角色命名精神分裂**：界面文案同時混用 **「Agent」**、**「SIDE」**、**「螃蟹」** 與 **「圖像管理員」** 四種稱呼。
* **右側 Agent 欄寬度鎖死 `330px`**：無拖拽調整寬度（Resizer）機制。
* **圖像管理員（`image-manager`）成為孤立的第二個聊天室**：彈出 `1120px` 寬的深色模態框（`#142c37`、`#193640`、`#224739`），未適配淺色主題，且左側目錄樹預設隱藏（`this.showFiles = false`）。

---

## 三、可執行改進清單（Actionable Improvement Checklist）

### 【P0】建立單一工業級設計系統（Design Tokens）與佈局止血

- [x] **P0-1：廢除四套配色混戰，建立單一「工業精密中性色（Neutral Slate + 無色偏看圖視窗）」Design Token 體系**
  - 移除 `side-theme.css` 的櫻花粉色系（`#fbf5f6`、`#f1e5e9`、`#f4ecef`、`#f3e4ed`）與 `project-understanding.css` 的米黃色系（`#fcfaf4`、`#f5f0e5`）。
  - 統一為無色偏中性色階（Neutral Slate）：工作台表面 `#f8fafc` / `#f1f5f9` / `#ffffff`，結構邊框 `#cbd5e1` / `#e2e8f0`，文字 `#0f172a` / `#475569`，工業主色 `#0f766e`；看圖視窗採用標準中性深灰 `#18181b`。
  - 全面消除組件內殘留的深色硬編碼（`project-statistics.css`、`project-statistics-view.js`、`project-acceptance.css`、`purpose-workspace-view.css`、`image-manager.css`、`visual-inquiry-view.js`、`visual-inquiry-view.css`、`inquiry-geometry-view.css`、`operator-topology-view.css`、`algorithm-run-view.css`、`node-documentation-view.css`）。
- [x] **P0-2：清理舊版 7 步嚮導 DOM 與運行時搬移混亂**
  - 梳理 `desktop/index.html`、`workspace-layout.css`、`program-flow-view.css`、`project-rail-controls.css` 與 `project-rail-controls.js`，消除多層衝突的 Grid 覆蓋與懸浮窗半透明模糊問題，同時保持對測試套件 `legacy-shell.html` 的 100% 向下兼容。
- [x] **P0-3：統一全平台術語與品牌視覺**
  - 將全平台 UI 文案中的「螃蟹」統一規範為 **「Agent」**。
  - 廢除 `/sideways-ai.png` 的 `clip-path: inset(0 0 40% 0)` 裁切 Hack，改為高清晰度矢量工業圖標。
  - 將參考資料卡中的卡通吞食動畫（`ReferenceEater`、`side-crab-art.js`、`reference-eater-art.js`、`reference-eater.css`）重構為專業工業文檔導入與解析視圖（保留完整狀態機與拖拽／選擇事件契約）。

---

### 【P1】重構四大核心區域的佈局與交互體驗

- [x] **P1-4：拆解左側欄「7 層堆疊」，優化導航信息架構與文字可識別性**
  - 為本體與規格核心入口（理解、驗收、統計、諮詢、經驗、發布、歷史）以及底部流程操作（畫板、文檔、程式）提供清晰的雙語義圖文膠囊與分組層級，並壓縮頂欄高度以釋放程式流程圖（DAG）的縱向展示空間。
- [x] **P1-5：消除畫布與懸浮面板遮擋**
  - 改造 `.project-floating-panel` 的停靠定位與尺寸策略（自動停靠於右側 Agent 對話欄左側 `calc(var(--agent-panel-width, 340px) + 14px)`，並支援一鍵切換寬版檢視 `.is-wide`），避免彈出時直接遮死右側 Agent 對話欄；收納畫布浮層工具條。
- [x] **P1-6：重構畫布空間卡片（`canvas-project-view`）**
  - 固定卡片頂欄與底欄高度為 `36px`，移除 `--source-chrome-height: width * 0.056` 造成的擠壓變形，重構圖像源狀態角標與分類過濾器。
- [x] **P1-7：重構「本體共建」與「驗收規格」界面**
  - 「共同理解」：新增 6 大本體維度結構總覽卡（檢測對象、空間關係、幾何量測、缺陷定義、現場條件、待決問題）與編輯模式下的置頂分類快速過濾導航欄。
  - 「分類與驗收規格」：將驗收約定指標與處置規則分區為雙欄卡片，並在「基準圖片」Tab 每行加入 `68×52px` 真實圖片縮略圖、像素尺寸與色彩化狀態徽章。

---

### 【P2】專業細節與輔助模塊打磨

- [x] **P2-8：精簡「完整方案與案例結果」頂部層級，收起裸 JSON 編輯器**
  - 將頂部 `.ontology-guide` 改為緊湊橫向狀態帶，把近 80% 垂直空間留給「方案結構圖 + 案例結果表」，並將原始方案 JSON 編輯器收納至二級調試抽屜（`.purpose-raw-json-drawer`），展開進階面板時不再隱藏主方案圖。
- [x] **P2-9：節點輸入／輸出視窗（`node-output-view`）與算子拓撲（`operator-topology-view`）專業化**
  - 新增「雙視窗同步縮放」開關（輸入與輸出視窗聯動平移縮放），並在游標探針讀數中同步顯示原圖像素座標 `X / Y` 與 `RGB` 數值。
- [x] **P2-10：整合「圖像管理員」雙欄體驗與右側 Agent 協作欄寬度拖拽**
  - 預設展開「圖像管理員」左側目錄樹（`this.showFiles = true`）；為右側 `.agent-panel` 增加拖拽調寬（`.agent-panel-resizer`，支援拖拽與雙擊還原）能力。
