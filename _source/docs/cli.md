# 04 · CLI 与自动化

## 一条命令跑完整套离线样例

解压[固定版本源码](https://codeload.github.com/rfioly/BoardGuard/zip/35d9e1f4a364723fdfbf7696423c2cf990a021c0)，在含 `scripts`、`src` 的仓库根目录运行。要求 **Node.js 24**，不需要 EDA、npm 安装或模型密钥。

```sh
node --version
node scripts/judge.mjs
```

它会跑 **5 组设计留档 + 3 组模型输出草稿**，每次创建新的 `out/judge-*`。五组设计的目录里可读 `result.json` 或打开 `report.html`；三组草稿用于验证导入和待人工确认等行为，不是在线调用模型。总脚本退出 **0** 表示所有行为和预期一致，包括该拦截的那组确实被拦截。

## 把一次验收接到自己的流水线

下面只读仓库中的快照，不打开 EDA。每次用一个**不存在**的新目录。以接错的案例为例：

```sh
node src/cli.ts v4-replay --base evidence/v4-403/rewired/base.json --candidate evidence/v4-403/rewired/candidate.json --policy evidence/v4-403/rewired/policy.json --out review-rewired
```

这条命令应返回 **1**。再用修复后的候选单独跑一遍：

```sh
node src/cli.ts v4-replay --base evidence/v4-403/fixed/base.json --candidate evidence/v4-403/fixed/candidate.json --policy evidence/v4-403/fixed/policy.json --out review-fixed
```

这条命令应返回 **0**。流水线对单次实际设计使用下表分支，不要把所有非零值都忽略：

| 退出码 | 含义 | 后续 |
|---|---|---|
| 0 | 所核对范围内通过 | 归档报告；仍保留 DRC、生产等独立检查 |
| 1 | 有明确违规 | 阻止继续，以 `result.json`、`report.html` 定位 |
| 2 | 待复核；对采集命令也可表示只生成未确认模板 | 挂起并交人工，不当作通过 |
| 3 | 输入或执行错误 | 修正输入/运行环境后重跑；不能拿旧报告放行 |

## 自己的真实 EDA 工程

`v4-capture` 从本地工程副本采基准并生成未确认模板；先读 `coverage.json`。人工逐项核对 `required` 的 UID、槽位及原值/目标，再确认。`v4-review` 用两份完整工程和对应授权在真实 EDA 中采集、对照。要启动本机 EDA 并使用正确的可执行文件路径；输出放在输入工程之外。不要把一份演示授权照搬到生产工程。

[完整 PowerShell 命令与样例](https://github.com/rfioly/BoardGuard/blob/35d9e1f4a364723fdfbf7696423c2cf990a021c0/docs/v4-acceptance.md) · [脚本源码](https://github.com/rfioly/BoardGuard/blob/35d9e1f4a364723fdfbf7696423c2cf990a021c0/scripts/judge.mjs)
