# 板上有据 · BoardGuard

BoardGuard 不是替代嘉立创 EDA 原生差异查看。它把原理图的变更和这次批准的目标、限制逐项对照：R1 达标不表示其他器件也可以随意改。审查程序不改原理图，不依赖模型。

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

在 `capture-baseline/snapshot.json` 找到基线 `sha256`、图页 ID 和器件位号，核对后填入授权。给不同基线设置的授权不能复用。采集失败须单独显示为执行错误，不以旧快照代替。报告仅覆盖位号与明确读取的器件 `Value`，不能当作全量器件属性、PCB、连线或 DRC 审查。

## 单页引脚审查

另见[单页引脚审查](docs/pins-v1.md)。它和器件改值审查是不同的范围，默认不会替你检查引脚。

## 立项 V2 复现入口

- [真机原创样例与 P/Q 用例](examples/eda-original/CASE-MATRIX.md)，兼顾漏改、修正和故障注入。
- [V2 目标证据与差距](docs/v2-acceptance.md)、[90 秒演示分镜](docs/v2-demo.md)。
- [模型草稿导入、人工确认](examples/assist/README.md)。审查仍不依赖模型。
- 独立原理图 DRC：`node src/cli.ts drc --project X.eprj3 --lceda ABS_EXE --out NEW_DIR`。退出 0 只表示取得结果，严格规则是否通过看 `strictPassed`。未运行或不可用时问题数未知，不填 0。
- [24 条合成预留与开发回归](evaluation/README.md)。不是人工盲测或节省比例。

## 当前边界
- 这是开发版，不是赛事交付候选。真机版本、样例与未测项以 `docs/real-eda-check.md` 为准。
- 支持图页范围内的器件身份、增删和参数核对。遇到缺页、身份不确定或基线摘要不匹配，不自动放行。报告的“通过”不表示整板 DRC、连线或生产安全通过。
- 参赛样例只允许公开许可素材或自建的受控工程，实际操作只用副本。暂未公开或投稿。
