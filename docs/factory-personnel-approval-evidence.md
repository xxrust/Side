# 人员权限与配方审批交付证据

入口：产线预演 → 设置 → 人员与权限。顶部输入个人用户名；管理员可管理人员、启停账号、分配多个职别与重置口令。五职别使用后端明确权限，管理员不继承工艺或质量权限，未登录保留操作员基础身份。浏览器预览只能本地试算，不能认证或正式发布。

## 可信验证与审批

管理员在设置选择「登记并载入本机配方」，原生后端直接读取导出的 .agentcv-bundle.json，将配方、固定 goldenSamples、严格默认门禁和登记人指纹持久化。相同 bundleId 不允许替换不同内容；所有人可载入已登记配方。提交时核对当前显示内容与登记指纹。

固定校验器 scripts/factory-release-validator-entry.mjs 复用 lintFactoryBundle、runWhatIfReplay、evaluateReleaseGate，经 esbuild 打包后由 Rust include_str 嵌入二进制。沿用本机 Node 发现方式，要求 Node.js 20+；输入从后端登记配方、固定样本、生产基线和待审快照组成，经 stdin 传入。清除 Node 注入变量，限制执行时间和输出；缺失运行时或校验失败则拒绝。提交与批准均重新执行，客户端摘要仅展示，不决定门禁。

正常回测通过后，另一质量账号可普通批准且无需例外理由。仅回测失败可以具理由例外放行；无效量测证据、参数白名单/范围错误、越权、自审、过时基线、快照损坏与 AUTO_RUN 均不可豁免。固定样本回放不重新采图或执行现场通用算法，不证明固定样本覆盖现场分布。

config/recipe-workflow.json 是按配方隔离的审批与生产值原子来源，记录版本/指纹、前后参数、字段变化、提交人、审核人、决定、时间、理由、绑定验证及程序指纹。提交后生产值保持，质量不可修改快照，同账号兼任仍不能自审。重复待审、重复决定与过时基线拒绝。旧 factory_commit_overrides 永远拒绝直接发布。生产 IPC 忽略调用者参数，采用登记配方正式值。

## 旧账号及首次初始化

旧 users.json 用户、enabled、saltHex、passwordHash 与口令保持兼容；缺少 roles 的账号只映射原 role 对应明确职别，不继承旧层级权限。旧 engineer 不再拥有维护/管理权限，旧 admin 不拥有工艺/质量权限。管理员本人登录后建立个人账号并首次分配职别；需要日常启停的人员还需操作员职别。最后有效管理员受保护。共享口令提示删除，没有重置已安装口令。

新工位无默认共享账号。关闭目标工位后，在本机交互终端执行：

    <AgentCV可执行文件> --factory-station-init <明确工位根目录>

输入首位管理员用户名、姓名与两次口令，秘密不回显，不放参数或日志。只创建管理职别。拒绝管道输入、已有账号、初始化标记及损坏数据库。初始化与运行时共用独占工位锁，原子保存；Unix 新文件权限 0600。

## 未绑定旧覆盖值迁移

旧 overrides.json 非空未绑定时拒绝提交和生产触发，不猜测归属；损坏文件拒绝打开，不回退空值。管理员离线核对所属配方并关闭该工位后执行：

    <AgentCV可执行文件> --factory-register-recipe <工位根目录> <已核对配方包.json>
    <AgentCV可执行文件> --factory-migrate-overrides <工位根目录> <明确bundleId>

两者交互登录已有设备管理员，迁移再次输入目标 bundleId 确认。验证路径/范围和量测证据后建立带指纹原字节备份，将全部旧值作为该配方版本 1 基线并记录操作者、时间、指纹、验证和审计。兼容平面参数及 tolerances/paramOverrides 结构，不清空原文件。目标已有配置、跨配方重复绑定和校验失败拒绝；成功重试返回已完成，失败后可修正输入重试。此操作绑定既有生产基线，后续改参仍走质量审批；没有历史身份时由本机管理员明确确认，不自动猜测。

## 验证

全部使用临时工位，无真实设备、真实 IO、生产数据、运行中应用或远端操作；未使用 Computer Use。

- cargo test --manifest-path desktop/src-tauri/Cargo.toml --bin agentcv-desktop --no-default-features factory_runtime -- --nocapture：5 项通过，含账号/旧散列、五职别正反例、超时撤权、最后管理员、维护点动锁、普通批准生效、自审/直接发布/过时/AUTO_RUN 拒绝、重启、生产参数来源、首管重复初始化、旧值完整迁移、假摘要无法绕过回测与量测硬约束。
- node --test qa/factory-access-ui.test.mjs qa/v2-factory-runtime.test.mjs：18 通过，1 外部 padC 样本跳过。UI 测试明确使用 IPC stub，真实授权与固定 JS 执行由 Rust 集成测试覆盖。
- npm run build 与 cargo build --manifest-path desktop/src-tauri/Cargo.toml --bin agentcv-desktop --no-default-features 通过，保留既有大分块及 Rust 警告。
- 真实 CLI 在 /tmp/agentcv-personnel-cli-20261210-qa 交互创建首管成功，秘密未回显；重复初始化退出 1，提示账号库已初始化。
- git diff --check 通过。未限定 bin 的全量 cargo test --no-run 遇到既有 examples 缺失模块，应用 bin 编译测试通过。

未覆盖正式原生 GUI 手动验收、Windows 控制台实际运行、现场算法重跑或真实设备。未上线、替换应用或改真实权限，保留工作区既有参数指南等改动。


## 本轮修复：正式公差进入原生生产判定

原生入口现在接收后端登记配方和完整正式 snapshot，在真实 Lid-Pkg 结果产生后、IO/班次统计/CSV/LastRunSummary/UI 返回之前，统一应用登记默认限值与批准的 tolerances。缺失量测或超出正式界限拒绝，保留原生 FAULT、UNKNOWN、UNWELDED、SKEW，不能用放宽公差把原生不良升级为 GOOD。正式公差失败通过现有 UNKNOWN 通道输出 NG，并附明确原因。

当前可正式运行范围必须明确 manifest.productionBackend = lid-pkg-native-v1，固定样本具有 nativeCategoryId，判 NG 项仅支持 chk_weld_ring_bright、chk_weld_side_bright、chk_weld_contrast、chk_lid_clearance、chk_pkg_model_quality。固定回放对该模式使用同一原生分类优先级和公差规则，不用通用参数启发式决定原生发布。当前只支持默认原生算子参数；非空或变化的 paramOverrides 不能普通或例外批准，通用配方也不能批准，仍可编辑和试算。旧配置原值保持，未通过当前能力验证时明确拒绝生产，不默默忽略参数。

临时工位真实 BMP 验证使用 desktop/analysis/lid-round4/results/05/original.bmp，先断言原生 GOOD；工艺提交完整公差快照，另一质量账号普通批准后调用生产入口，完整快照确实生效。受控收紧公差回放阻断普通批准，经仅用于测试的具理由例外后生产变为 NG/UNKNOWN，IO 快照、班次分类、CSV 和 UI 返回摘要使用同一分类。待审保持基线、其他配方拒绝，既有拒绝/过时/重启测试继续通过。Rust 6 项通过，前端 18 通过 1 外部样本跳过，npm 构建与 diff check 通过。全部在临时工位与模拟 IO 适配器内执行，未触发真实设备。

直接 Cargo build/dev 现会先生成固定 validator，跟踪 src 与入口脚本变化；npm 构建仍生成同一程序，esbuild 0.28.2 已显式列为直接开发依赖，避免依赖 Vite 的偶然传递安装。未运行正式原生 App 或 Windows 实机验收。


## 正常 Studio 导出配方的原生登记入口

设置 → 人员与权限 → 「登记 Lid-Pkg 原生生产配方（实算 BMP）」选择 Studio 正常导出的 JSON，无需编辑 productionBackend 或 nativeCategoryId。后端核对受支持的检测项、图片身份、文件字节 SHA-256 与尺寸，用真实 native runner 重算全部固定样本，复制 BMP 到工位 RegisteredSamples，并绑定原导出指纹、样本身份、原生结果指纹和执行时间。成功后持久化 nativeVerified 标记与生产后端能力，再载入这个登记后的生产配方。

离线 CLI 同一路径：

    <AgentCV可执行文件> --factory-register-recipe <临时或已关闭工位目录> <Studio导出.json> --lid-pkg-native [工程或assets目录]

可选资产目录仅按导出内容指纹寻找文件，不按分类或文件名猜测结果。UI 优先使用导出保存的工程资产路径；工程移动时用上述 CLI 指定资产根目录。缺失 BMP、字节指纹/尺寸不符、截断文件和不支持的指标给明确错误且不写登记状态。执行失败可能留下内容寻址样本缓存，不会部分登记或发布。

登记后的生产配置仅保留支持的公差控件，原始 Studio 导出保留离线算子调参。普通登记文件自带生产字段不能授予生产资格；正式批准和生产必须有后端 nativeVerified。旧普通登记在没有生产基线或待审记录时可从同一导出安全升级；已有生产/待审状态须明确新 bundleId，禁止覆盖。此前手写字段的旧登记不得直接继续生产，需重新走真实登记。

新增 Rust 测试从真实 Lid-Pkg-分類結果.agentcv 工程的内存副本选择一个已有 BMP 图片，通过 compileFactoryBundle 正常生成导出对象，先断言没有两个生产字段，再走同一文件登记函数重算，随后工艺提交、另一质量账号普通批准、生产入口使用完整公差快照。没有修改原工程或真实工位。样本缺失、截断执行与格式不支持也验证拒绝。当前 Rust 7 项通过，前端 18 项通过/1 项外部样本跳过，npm 构建通过。真实原生 GUI 文件选择器、全 33 张样本登记性能与 Windows 仍未手动验收；正式支持范围仍是 Lid-Pkg 默认原生算子加已批准公差。
