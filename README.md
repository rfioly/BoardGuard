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

## 当前边界
- 这是可运行的离线回放开发版，不是赛事交付候选；真实 EDA 接入、引脚连线和模型兼容尚未验收。
- 支持图页范围内的器件身份、增删和参数核对。遇到缺页、身份不确定或基线摘要不匹配，不自动放行。报告的“通过”不表示整板 DRC、连线或生产安全通过。
- 参赛样例只允许公开许可素材或自建的受控工程，实际操作只用副本。暂未公开或投稿。
