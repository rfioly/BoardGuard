# 板上有据 · BoardGuard

**V4 Step 2 / 3**　[安装、演示与 CLI 复现](docs/v4-acceptance.md) · [4.0.2 本地扩展](extension/boardguard_v4.0.2.eext) · [4.0.1 历史图形界面验收](evidence/v4-1217/GUI-4.0.1.md) · [4.0.0 历史脚本记录](evidence/v4-1217/README.md)

V4 用 Unique ID 和分体名对照跨页器件，核对完整网表的引脚连接。使用扩展或 `v4-capture`、`v4-review`、`v4-replay`。以下早期版本命令和边界仅适用于相应版本。4.0.1 在 4.1.128 已实测真实扩展导入、面板采集、同会话切工程后恢复约束和跨页定位，并用公开 USB-C 单页工程验证可完成采集、自比较（126 器件 / 472 引脚）。未验证退出重启、4.2 原生停靠和实际重复引脚号。L1 是预检，不与 V4 权威验收比较为「100 倍」；精确换料、RKM 与 DRC 仍使用 V3。

实验性的快速预检、未确认策略模板和独立报告入口见 [快速预检候选说明](docs/accelerated-preview-status.md)。预检不能签核。

开发候选版新增精确换料、器件观测、离线 ECO 草稿和 DRC 增量，见 [V3 范围与复验步骤](docs/v3-candidate.md)；不同功能的实机覆盖和边界见对应证据。

验收结果中的 `inputs.policySha256` 与 HTML「本次使用的授权」对应当前读入的授权文件原始字节；格式或换行变化也会改变摘要。JSON 的 `authorization` 保留确认标记、绑定基线、必达项和允许项，摘要不是签名。独立 `diff.json` 不读取授权，同一对快照的差异不随规则改变。

允许修改电阻值不代表验证了电气适用性：无明确目标但前后阻值均可解析时按权限判定；改值无法解析则待复核，不放行。未把非电阻的明确留空自动判成错误，也不声称能从现有采集结果辨别非电阻 Value 缺失与留空。


BoardGuard 不是替代嘉立创 EDA 原生差异查看。它把原理图的变更和这次批准的目标、限制逐项对照：R1 达标不表示其他器件也可以随意改。审查程序不改原理图，不依赖模型。

#嘉立创EDA AI生态热身赛

4.0.2 为面板稳定性修订，历史留档与本版测试分开。配置无法安全恢复时不会沿用旧报告；请返回未改版的基准工程重新采集并确认约定。

## 评委复现：安装与三案

**目标用户：**需要验收原理图改版的硬件工程师和评审人。将改版前的工程和本次授权保存为基准；候选即使完成改值，只要同时发生未授权的跨页改接，也不能通过。

1. 安装 Node.js 24，克隆本分支，再进入仓库根目录。下方回放无需安装 npm 依赖，也不启动 EDA。
2. 要验证真实采集和画布定位，打开嘉立创 EDA 专业版桌面端（历史实测用 4.1.128，见上方记录），在「高级 → 扩展管理器」导入 [boardguard_v4.0.2.eext](extension/boardguard_v4.0.2.eext)。打开测试工程原理图后，在「高级 → BoardGuard → 打开验收面板」操作。双页夹具和完整步骤见 [V4 验收指南](docs/v4-acceptance.md)。

以下 Bash 命令使用随仓库提供的真机留档快照。回放验证比较逻辑，不替代现场采集。Windows 也可按上方指南使用 PowerShell。同一输出目录不要重复使用。

```bash
for case in multi-vs-swap linked-vs-rewired linked-vs-renamed; do
  input="evidence/v4-1217/$case"
  node src/cli.ts v4-replay --base "$input/base.json" --candidate "$input/candidate.json" --policy "$input/policy.json" --out "judge-$case"
  printf '%s exit=%s\n' "$case" "$?"
done
```

| 可运行案例 | 输入区别 | 预期（已复跑） |
| --- | --- | --- |
| `multi-vs-swap` | 位号交换，同时完成授权改值 | 退出 0，范围内通过 |
| `linked-vs-rewired` | 保留网络名称，跨页端点被改接 | 退出 1，拦截并记录端点差异 |
| `linked-vs-renamed` | 网络仅改名，端点关系不变 | 退出 0，范围内通过并提示改名 |

每案查看 `judge-<案例>/report.html` 和 `result.json`。退出 0 不代表 PCB、量产或全部 DRC 合规。

## 目标验收表（按当前执行计划，非立项回执原文）

| 目标 | 可复核结果 | 边界 |
| --- | --- | --- |
| G1 工程语义差异 | [双页参数](examples/eda-original/CASE-MATRIX.md)有改值与漏页对照；[单页引脚](docs/pins-v1.md)区分纯改名和同名改接。另有[五项 BOM 属性检查](docs/bom-scope.md)。 | 引脚为独立审查；旧版归档无 BOM 数据。 |
| G2 授权与意图 | [同一候选换预设授权](evidence/windows-v2/README.md)：P 拦截，Q 通过；同一份参数差异，不同验收目标。歧义授权 JSON 拒绝读取。 | 两份测试授权不等于用户对真实改版的批准。 |
| G3 风险检查 | 缺页待复核；[原理图 DRC](evidence/windows-v2/README.md)确实运行并返回 3 条问题。 | DRC 严格检查未通过；不判断 PCB 或量产安全。 |
| G4 回归报告 | T1-P 拦截，修正候选后 T3-P 通过；六条快照回放有逐案 HTML 和 JSON。 | [合成评测](evaluation/README.md)不等于独立工程盲测；没有真人节时结论。 |
| G5 模型辅助 | [外部模型输出导入](evidence/model-20261217/README.md)：一条待人工确认，两条需澄清。 | 未直连厂商 API，未主张兼容性加分。 |

## 用实机留档复跑，再打开 16:9 对照页

安装 Node.js 24，解压源码后在仓库根目录执行。下列命令使用 PowerShell，只读取仓库中的已归档快照，不启动 EDA 或模型。每次使用新目录，避免覆盖旧报告。

```powershell
$run = Join-Path ([IO.Path]::GetTempPath()) ('BoardGuard-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $run -ErrorAction Stop | Out-Null
Expand-Archive -LiteralPath .\evidence\windows-v2\BoardGuard-Value-Evidence-v2.zip -DestinationPath "$run\input" -ErrorAction Stop
node evidence/windows-v2/replay-frozen.mjs "$run\input" "$run\output"
if ($LASTEXITCODE -ne 0) { throw '归档复验未通过' }
node evidence/windows-v2/showcase.mjs "$run\output"
if ($LASTEXITCODE -ne 0) { throw '演示页未生成，请检查本轮证据' }
```

打开命令打印的 `showcase.html`。上半页对照授权，向下滚动可分别打开 6 份原始报告、差异及判定。T1-P 与 T1-Q 用同一候选，修正看 T3-P。T4 为人工缺页。复制对照页时请保留同目录的报告夹与 `replay-proof.json`，不要单独移动 HTML。如要验证真实采集，请使用[独立样例工程](examples/eda-original/CASE-MATRIX.md)另跑，不把离线回放当实机演示。

## 快速验证（合成快照）

需要 Node.js 24。无需 npm install。在仓库根目录运行：

```bash
node --test
node src/cli.ts replay --base examples/base.json --candidate examples/pass.json --policy examples/policy.json --out demo-pass
node src/cli.ts replay --base examples/base.json --candidate examples/extra-r2.json --policy examples/policy.json --out demo-block
node src/cli.ts replay --base examples/base.json --candidate examples/missing-page.json --policy examples/policy.json --out demo-review
node src/cli.ts replay --base examples/base.json --candidate examples/unchanged.json --policy examples/policy.json --out demo-missing-goal
```

输出目录必须全新。打开各目录的 `report.html`，或读取 `result.json`。退出码：0 通过、1 拦截、2 待复核、3 执行错误。拦截和待复核都会输出报告。故障不输出“通过”。

| 案例 | 预期 | 证据来源 |
| --- | --- | --- |
| R1 1 kΩ→2 kΩ | 通过 | 合成快照 |
| R1 达标，R2 也变了 | 拦截 | 合成快照 |
| 第二页未导出 | 待复核 | 合成缺页 |
| R1 未达到必改目标 | 拦截 | 合成快照 |

## 嘉立创 EDA 专业版真实采集

建议先用和实测一致的 Windows 嘉立创 EDA 专业版 4.1.128。网页编辑器不能代替桌面 CLI：
[官方下载](https://lceda.cn/page/download) · [官方 CLI 文档](https://prodocs.lceda.cn/cn/api/guide/cli.html)。

每份 `.eprj3` 应在自己的完整工程目录中。不要把基线和候选放在同一个工程目录，也不要只复制入口文件。测试输出目录应与原工程目录分离。
运行时由 BoardGuard 复制工程，在独立隐藏会话中依次采集，结束后关闭自己的会话。建议关闭正在编辑这两份待审文件的窗口，以固定输入版本；其他用户窗口不需要关闭。

```powershell
$eda = 'C:\Program Files\lceda-pro\lceda-pro.exe'  # 换成你自己的安装位置
node src/cli.ts capture --project .\baseline\Example.eprj3 --lceda $eda --out .\capture-baseline
node src/cli.ts review --base .\baseline\Example.eprj3 --candidate .\candidate\Example.eprj3 --policy .\policy.json --lceda $eda --out .\live-review
```

在 `capture-baseline/snapshot.json` 找到基线 `sha256`、图页 ID 和器件位号，核对后填入授权。给不同基线设置的授权不能复用。采集失败须单独显示为执行错误，不以旧快照代替。报告覆盖位号、明确读取的器件 `Value` 和[五项原理图 BOM 属性](docs/bom-scope.md)，不是全量属性、生产 BOM、PCB 或连线检查。历史 V1 快照报告会明确标为未检查 BOM。重复 JSON 字段直接报错，退出 3，不创建验收报告。

## 单页引脚审查

另见[单页引脚审查](docs/pins-v1.md)。它和器件改值审查是不同的范围，默认不会替你检查引脚。

## 立项 V2 复现入口

- [真机原创样例与 P/Q 用例](examples/eda-original/CASE-MATRIX.md)，兼顾漏改、修正和故障注入。
- [V2 目标证据与差距](docs/v2-acceptance.md)、[90 秒演示分镜](docs/v2-demo.md)。
- [模型草稿导入、人工确认](examples/assist/README.md)。审查仍不依赖模型。
- 独立原理图 DRC：`node src/cli.ts drc --project X.eprj3 --lceda ABS_EXE --out NEW_DIR`。退出 0 只表示取得结果，严格规则是否通过看 `strictPassed`。未运行或不可用时问题数未知，不填 0。
- [24 条合成预留与开发回归](evaluation/README.md)。不是人工盲测或节省比例。

## 当前边界
- 这是赛前验收候选，不等于赛事已提交。V4 的真机版本、样例与未测项见 [V4 验收指南](docs/v4-acceptance.md)。
- 支持图页范围内的器件身份、增删和参数核对。遇到缺页、身份不确定或基线摘要不匹配，不自动放行。报告的“通过”不表示整板 DRC、连线或生产安全通过。
- 参赛样例只允许公开许可素材或自建的受控工程，实际操作只用副本。

同基线多个候选可以用 [批量真机验收](docs/review-batch.md)；不持久缓存基线，不省略候选采集。

V4 Step 1 的三种只读入口、L1/L2 对账和试验性设计范围授权见 [运行说明](docs/v4-step1.md)。
