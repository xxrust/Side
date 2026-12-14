export const COMPANION_COMMANDS = new Map([
  ['/import', [' [folder 或路径…]', '导入一张、多张图片或目录']],
  ['/label', [' [类别名]', '连续分类或标记当前图']],
  ['/open', [' [路径]', '打开最近项目或浏览 .agentcv 文件夹']],
  ['/new-project', [' [名称]', '新建空白视觉项目']],
  ['/save', ['', '保存当前工作区']],
  ['/compile', ['', '检查方案编译状态，若仅本体变更则一键重绑并编译']],
  ['/run', ['', '本图实算（原图+矢量）']],
  ['/next', ['', '切换到下一张原图并实算']],
  ['/batch', ['', '连续运行全图集']],
  ['/stop', ['', '停止连续运行']],
  ['/explain', [' [节点]', '让 Agent 对照源码用公式解释检测逻辑']],
  ['/keys', ['', '显示/切换画布快捷键速查栏 (?)']],
  ['/graph', ['', '打开方案流程图 (⌘G)']],
  ['/ontology', ['', '打开项目本体 (⌘O)']],
  ['/confusion', ['', '查看混淆矩阵并回看样本']],
  ['/matrix', ['', '打开样本矩阵 (⌘4)']],
  ['/history', ['', '打开验收账本 (⌘5)']],
  ['/factory', ['', '打开触控产线预演 (Factory HMI)']],
  ['/export-factory', ['', '导出离线产线配方包 (.agentcv-bundle)']],
  ['/gc', ['', '清理孤儿资产并压缩工作区']],
  ['/define', ['', '切换到定义语境']],
  ['/implement', ['', '切换到实现语境']],
  ['/verify', ['', '切换到验证语境']],
  ['/pin', ['', '锁定视口']],
  ['/unpin', ['', '解锁视口']],
  ['/focus', [' <token>', '跳转到图像、ROI 或对照']],
  ['/cv-help', ['', '显示 AgentCV 命令速查']],
]);

export function isCommandHelp(line) {
  return /^\/(?:cv-help|cv +help)$/i.test(line.trim());
}
