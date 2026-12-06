AgentCV · VisionMaster 4.3 自定义模块

先在本机回放
使用装有依赖的 Python 3.12（随包 requirements.txt 记录本次回放使用的版本），执行
  python -m pip install -r requirements.txt
  python operator_runner.py "<原图1>" "<原图2>"
结果中的 valid 表示此次测量是否有效。outputs 是导出时勾选的测量值。
自定义节点如果 import 了其他库，请在同一个解释器中安装项目对应的版本。

在 Windows 生成模块
1. 准备 x64 Python、Visual Studio C++ 和 .NET 桌面开发工具，以及目标 VM 安装版本的 SDK。
2. 在 VM 的“工具 → 自定义模块生成工具”中，选本机的 4.x 模板，开启图像输入。
   按 PORTS.txt 设置输出的英文底层名和类型。把 XML、C++ 和 C# 三个工程生成到同一个空目录。
   后续导出同一接口时可复用这个目录。不同模块使用各自的模块名和编号。
3. 在此导出包目录执行
     python build_vm.py "D:\VMTemplates\模块工程"
   也可在 Windows 版 AgentCV 的导出窗口选择“使用官方模板编译”。
   脚本在副本中接入算法，编译 Release x64 并生成以官方模块名命名的新目录。
   如原输出已存在，可用 --output 指定一个新目录。
4. 关闭 VM，将生成的整个模块目录放入 VM 的 Applications\Module(sp)\x64 下对应类别。
   保留目录中的 agentcv 子目录，重新打开 VM，将 InImage 接到图像源。
   模块使用编译时选择的本机 Python 环境。换电脑后在目标机重新运行第 3 步。
5. 逐张对比 VM 的 ResultValid 和有效测量值。ResultValid=0 表示取不到有效结果，
   此时下游应跳过本帧测量值。运行异常由 VM 模块执行错误单独报告。
   首帧包含 Python 进程启动，后续帧复用工作进程。计时应分别记录首帧与连续运行耗时。

支持的原图格式为 Mono8 与交错 RGB24。内置回放可读取 BMP、PNG 等原始图像文件。
官方模板入口或 SDK 与适配器不兼容时，可保留编译日志以定位具体差异。
