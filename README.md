<p align="center">
  <img src="docs/assets/boardguard-hero.svg" width="100%" alt="BoardGuard：深蓝电路图上的青色授权路径与橙色越权分支（品牌示意图）">
</p>

<h1 align="center">板上有据 · BoardGuard</h1>

<p align="center"><strong>授权改值做对了，别让接错的线跟着通过。</strong><br>
嘉立创 EDA 专业版原理图变更验收工具</p>

<p align="center">
  <a href="extension/boardguard_v4.0.3.eext"><strong>下载扩展 4.0.3</strong></a>
  &nbsp;·&nbsp; <a href="#评委复现">一键复现</a>
  &nbsp;·&nbsp; <a href="#实机演示">看真机</a>
  &nbsp;·&nbsp; <a href="#目标验收表">立项验收</a>
</p>

#嘉立创EDA AI生态热身赛

> **5.0 实验分支** · [新工作台、三类可运行场景与目标验收表](experimental/v5/README.md) ｜ [四层板真实历史回读](experimental/v5/IOX77-评审运行说明.md)。4.0.4 扩展包不变。工单复判可通过，但 IOX-77 原生 DRC=false，仍不放行整板；5.0 直接原生读取旧导入格式尚未完成。

## 实机演示

**R1 按授权从 1kΩ 改到 2kΩ，但 P2 上的线接到了 R2.2。** 网名和引脚总数都没变，BoardGuard 仍能发现端点变化。点击报告切到 P2 选中 R2，接回 R2.1 后，用原授权复验通过。

| 01 · 拦截并定位 | 02 · 修复后复验 |
| :---: | :---: |
| [![拦截后跳到 P2，选中并放大 R2](evidence/v4-403/gui/jump.jpg)](evidence/v4-403/gui/jump.jpg) | [![接回 R2.1 后显示范围内通过](evidence/v4-403/gui/verified.jpg)](evidence/v4-403/gui/verified.jpg) |
| 网名没变，接线端点变了 | 不换授权，只修正接线 |

实录环境：Windows · 嘉立创 EDA 专业版 4.1.128 · BoardGuard 4.0.3。  
[完整真机记录](evidence/v4-403/gui/README.md) · [拦截报告 JSON](evidence/v4-403/rewired/result.json) · [复验报告 JSON](evidence/v4-403/fixed/result.json)

## 它检查什么

| 器件还是不是原来那一个 | 改动是否在授权内 | 问题在哪一页、哪一脚 |
| :--- | :--- | :--- |
| 按 Unique ID 和分体名追踪器件，位号重排不等于换器件。 | 核对允许项与必达项。证据不足时要求复核，不当作通过。 | 对比跨页网表引脚。报告指出端点，扩展可跳到对应页并选中器件。 |

## 安装扩展

1. [下载 `.eext`](extension/boardguard_v4.0.3.eext)，在嘉立创 EDA 专业版桌面端的「高级 → 扩展管理器」导入。
2. 打开原理图，选「高级 → BoardGuard → 打开验收面板」，采集基准、确认授权。
3. 改版后一键验收；从报告定位到画布。可保存基准与授权，重启后继续验收同一工程。

[详细安装与真机命令](docs/v4-acceptance.md) · [完整测试证据](evidence/v4-403/README.md)。4.1.128 使用窄窗；4.2 原生停靠未实测。

## 评委复现

下载并解压本版源码，安装 Node.js 24，在仓库根目录运行以下命令。支持 Windows、macOS 和 Linux 的 Node 环境。离线回放无需安装 npm 依赖、EDA 或配置模型密钥。

```sh
node scripts/judge.mjs
```

脚本通过公开 CLI 核对五组真实工程留档和三组模型输出草稿。每次都在 `out/judge-*` 新建目录，打印报告路径。脚本退出 0 表示全部行为符合预期，包括正确拦截。每组设计单独输出 `report.html` 和 `result.json`。

| 案例 | 操作 | 单案预期 |
|---|---|---|
| [rewired](evidence/v4-403/rewired/result.json) | 已完成授权改值，P2 误接 R2.2 | 退出 1，拦截，追溯 3 个受影响引脚 |
| [fixed](evidence/v4-403/fixed/result.json) | 授权不变，接回 R2.1 | 退出 0，仅保留 1 条授权改值提示 |
| multi-vs-swap | 两个电阻互换位号，授权跟随 UID | 退出 0，2 条重排、1 条改值 |
| linked-vs-rewired | 没有改值，只改跨页连接 | 退出 1，拦截 |
| linked-vs-renamed | 网络改名，成员不变 | 退出 0，提示改名 |

**版本与范围**　4.0.3 的 V4 验收在每个原理图内比较跨页网表成员，按原始字符串核对 Value。V3 的换料、单位归一和 DRC 另有入口。结果限于已观测字段，不能代替 PCB、制造或电气设计签核。

## 目标验收表

[逐项核对立项回执第 2–4 节](docs/approved-goals.md)。回执未列权重，无法用测试通过率判断官方加权完成度是否达到 80%。

| 回执中的核心功能 | 复核命令 | 证据与范围 |
|---|---|---|
| G1 工程语义级差异分析 | `node --test tests/v4-core.test.ts tests/v4-evidence.test.ts` | [双页改接](evidence/v4-403/rewired/report.html)、位号重排、增删和乱序。含合成单测。 |
| G2 用户修改意图与实际结果一致性验证 | `node scripts/verify-goals.mjs` | [一份授权](evidence/v4-403/policy.json)区分正常、越权、漏改、误接与缺证据。 |
| G3 工程变更风险审查 | `node --test tests/drc.test.ts tests/v3-drc-delta.test.ts tests/v4-core.test.ts` | [单页 USB-C 断线](evidence/v4-403/README.md)和[独立 DRC](evidence/windows-v2/README.md)。V4 未统一汇总实机 DRC 增量。 |
| G4 自动化回归测试与可视化报告 | `node scripts/judge.mjs` | [重启恢复及定位](evidence/v4-403/gui/README.md)、[复验 HTML](evidence/v4-403/fixed/report.html) 和 [JSON](evidence/v4-403/fixed/result.json)。 |
| G5 可扩展的大模型辅助能力 | `node scripts/judge.mjs` | [三份模型输出导入](evidence/model-20261217/README.md)，草稿待确认或需澄清。未验证在线多厂商接入。 |

**双页与 USB-C 实验**　视频中的自绘双页样板保持网名和端点数不变，将 R2.1 换成 R2.2。另一次在 126 器件、472 引脚的 USB-C 单页副本上断开 USB7.2，DVBUS 由 12 个端点变为 11 个。三种审查方法的人工对照尚未完成，未报告真人节时。

### 补充证据与限制

- [320 器件原生采集](evidence/v4-403/sensorgrid-320/README.md)：Windows EDA 4.1.128 各采集完整的 10 页和 640 个引脚；4.0.3 对真实快照回放，授权改值达成但跨页对调端点被拦截。无原生 DRC 结论。
- [三种方法的自动对照](docs/experiments/three-way.md)：同一批 24 个受控工单，独立语义 Diff 和 QA04 CLI 均判对 24 项；4.0.3 原版判对 23 项。不是独立工程师盲测，也不声称差异工具发现不了改接。
- [QA04 试验补丁](experimental/qa04/README.md)仅适用 CLI，**不是本页提供的 4.0.3 EEXT**。4.0.3 是本页真机演示的原始版本。[4.0.4 扩展广场安装包](extension/boardguard_v4.0.4.eext)仅更新包装，运行代码与 4.0.3 逐字节相同；[许可范围](LICENSE)不包括示例工程、截图和验收证据。
- 演示视频已录制；公开视频链接与参赛页提交状态另行确认。

## 进阶复现

<details>
<summary>展开：单案回放、实机采集、早期版本与高级命令</summary>

### 单独回放一案

```sh
node src/cli.ts v4-replay --base evidence/v4-403/rewired/base.json --candidate evidence/v4-403/rewired/candidate.json --policy evidence/v4-403/rewired/policy.json --out review-rewired
```

预期退出 1。重跑时使用新输出目录。后续为早期版本的独立复验入口，快照、授权和命令不能与 V4 混用。另见 [V3 说明](docs/v3-candidate.md) 和 [快速预检](docs/accelerated-preview-status.md)。

### 用实机留档复跑，再打开 16:9 对照页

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

### 快速验证（合成快照）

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

### 嘉立创 EDA 专业版真实采集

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

### 单页引脚审查

另见[单页引脚审查](docs/pins-v1.md)。它和器件改值审查是不同的范围，默认不会替你检查引脚。

### 立项 V2 复现入口

- [真机原创样例与 P/Q 用例](examples/eda-original/CASE-MATRIX.md)，兼顾漏改、修正和故障注入。
- [V2 目标证据与差距](docs/v2-acceptance.md)、[90 秒演示分镜](docs/v2-demo.md)。
- [模型草稿导入、人工确认](examples/assist/README.md)。审查仍不依赖模型。
- 独立原理图 DRC：`node src/cli.ts drc --project X.eprj3 --lceda ABS_EXE --out NEW_DIR`。退出 0 只表示取得结果，严格规则是否通过看 `strictPassed`。未运行或不可用时问题数未知，不填 0。
- [24 条合成预留与开发回归](evaluation/README.md)。不是人工盲测或节省比例。


</details>

## 当前边界
- V4 的真机版本、样例与未测项见 [V4 验收指南](docs/v4-acceptance.md)。仓库发布与赛事提交是两个独立步骤。
- 支持图页范围内的器件身份、增删和参数核对。遇到缺页、身份不确定或基线摘要不匹配，不自动放行。报告的“通过”不表示整板 DRC、连线或生产安全通过。
- 参赛样例只允许公开许可素材或自建的受控工程，实际操作只用副本。

同基线多个候选可以用 [批量真机验收](docs/review-batch.md)；不持久缓存基线，不省略候选采集。

V4 Step 1 的三种只读入口、L1/L2 对账和试验性设计范围授权见 [运行说明](docs/v4-step1.md)。
