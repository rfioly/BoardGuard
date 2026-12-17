# BoardGuard V4 · 原理图变更验收

基于 Step 1 的 a282789。扩展、真机 CLI 和快照回放共用同一套 UID 验收逻辑。Step 1 的预览、原有授权与 V3 命令保留，既有策略不会自动转成 UID 授权。

## 先看一次验收

直接打开 [改接报告](../evidence/v4-1217/linked-vs-rewired/report.html)。两页电路的 BG_LINK 网络一直有两个端点，R1 的 2 脚也没动。第二页的连接从 R2 的 1 脚改到了 2 脚。BoardGuard 既指出第二页断开和接入的引脚，也会在第一页指出对端发生变化。

## 在 EDA 里使用

1. 在嘉立创 EDA 专业版的扩展管理器本地导入并启用 [boardguard_v4.0.0.eext](../extension/boardguard_v4.0.0.eext)。打开工程中的原理图，在顶部菜单选 **BoardGuard → 打开验收面板**。支持面板 API 时使用右侧原理图属性区。4.1.128 使用可移动窄窗。
2. 建议从 `examples/v4/split` 的目录副本打开 `boardguard-divider.eprj3`。在 P1 点击 **读取全部图页**，应看到 2 页、1 个器件、2 个符号、4 个引脚。采集期间暂停编辑和切页。
3. 不添加改值，勾选确认并点击 **一键验收当前工程**，预期范围内通过。选分体 `BoardGuard_R.2`，输入 `2kΩ`，点添加并重新确认。再次验收，未修改的工程应提示目标未达成。点 **定位到画布**，预期跳到 P2 并选中第二个分体。这个演示无需修改或保存工程。
4. 实际使用时，在修改前采集并确认，修改后在同一工程验收。重新编辑后应再次验收。不同目录的两份工程可用下面的 CLI 对比。
5. 面板默认在内存中保留基准。手动保存会将完整基准和约定写入工程 UUID 对应的 EDA 扩展配置，覆盖此前保存版本。配置同步由宿主管理。敏感设计可跳过保存。更多说明见 [扩展文档](../extension/README.md)。

## CLI 复现

在 BoardGuard 根目录运行，使用 Node.js 24。真机命令还需要已运行且 CLI 连接正常的嘉立创 EDA 专业版。输出必须为全新目录，真机输出需放在输入工程外。

```powershell
$eda = 'G:/AI/lceda-pro/lceda-pro.exe'
node src/cli.ts v4-capture --project examples/v4/multi/boardguard-divider.eprj3 --lceda $eda --out my-base
node src/cli.ts v4-review --base examples/v4/multi/boardguard-divider.eprj3 --candidate examples/v4/swap/boardguard-divider.eprj3 --policy evidence/v4-1217/multi-vs-swap/policy.json --lceda $eda --out my-review
$case = 'evidence/v4-1217/linked-vs-rewired'
node src/cli.ts v4-replay --base "$case/base.json" --candidate "$case/candidate.json" --policy "$case/policy.json" --out my-replay
```

第一条生成快照、覆盖明细、未确认模板，退出 2。第二条只对随包测试工程使用已确认样例，预期退出 0。第三条离线重放改接，预期退出 1。结果目录有 report.html、result.json、两个快照和本次策略。退出 0 表示所列范围内通过，1 表示有明确违规，2 表示需要复核或仅生成模板，3 表示执行或输入错误。回放只证明所给数据的比较结果。

自己的设计先检查 coverage.json。逐条核对 policy.json 中的 required，每项使用基准的 uid、slot、from 和期望值 to。普通单体的 slot 也可能是完整符号名，不要自行补 A 或留空。未授权的值必须保持不变。目标按原始字符串精确核对，含单位和大小写。空数组表示禁止改值。仅在人工核实后将 confirmed 置为 true。摘要绑定观测到的设计，不能充当数字签名。

## 验收边界

- 按 UID 识别物理器件，按 UID 和分体名识别符号。位号重排和同原理图内移页记录为提示。缺页、新增或移除符号、换器件、越权改值、物料字段或已采集属性变化会被检查。分体应同原理图、同位号、同器件绑定，各部分槽位非空且不重叠。共享同号引脚、缺少 UID、槽位冲突、读取不完整需要复核。没有按位号猜测身份的降级路径。
- 按原理图读取整份网表，核对每页实有符号和引脚。每个端点由 UID、槽位、引脚号定位。同一原理图内跨页比较网络成员，不同原理图的同名网彼此隔离。仅改网络名记录为提示。网络语义、外部接口命名约束及电源名称需要另行核对。仅明确的空网络字段表示悬空。若“转到 PCB”为否导致官方网表缺件，保持复核，勿为得到通过而随意改变生产设计。
- 采集 Value、五项 BOM 属性、名称、PCB 开关、器件与封装绑定和已声明的额定参数。未覆盖自定义属性全集、仿真、PCB 布线、制造 BOM、DRC 或电气正确性。双次一致性读取可识别采集期间的变化，不能证明设计本身正确。
- 扩展只在可定位的候选符号旁显示定位按钮。点击时核对工程、页面、图元、UID、槽位及位号，验证选中集再缩放。仅改变视图和选择。CLI 在隔离副本中采集，核对源目录摘要和图页归属。

## 复验

```powershell
node --test
python extension/build.py
python scripts/v4-panel-smoke.py G:/AI/lceda-pro/lceda-pro.exe
```

构建临时使用固定版本 esbuild。最后一项只运行可信的本地构建包。它在 EDA 的独立无界面会话内解析包中 HTML，执行原面板脚本并调用真实采集、选择和缩放 API。配置读取使用空存储，不写个人设置。测试不经过扩展管理器，不能证明菜单显示、停靠布局或配置持久化。详见 [真机记录](../evidence/v4-1217/README.md)。