# 双页样例：同一份改版，两种授权

这里的 JSON 全是手写的合成测试数据（`source: "fixture"`），不是嘉立创 EDA 的工程、导出文件或实测记录。基线和候选快照的 `sha256`、策略的 `baseSha256` 都是占位符，分别用重复的 a、b、c 标示三个假想版本，不能用来证明真伪。缺页样例模拟版本 b 的不完整采集；未改样例复用版本 a。

基线 `base.json` 包含 P1 的 R1、C1 和 P2 的 R2。`policy.json` 要求把 P1/R1 从 1kΩ 改到 2kΩ，其他元件保持不变。

| 候选快照 | 策略 | 预期退出码 | 核对重点 |
| --- | --- | --- | --- |
| pass.json | policy.json | 0 pass | R1 达标，其他元件未动 |
| extra-r2.json | policy.json | 1 block | R1 达标，但 P2/R2 也从 10kΩ 改到 2kΩ |
| extra-r2.json | policy-allow-r2.json | 0 pass | 同一改版，事先允许 P2/R2 改值；不允许换件或删件 |
| missing-page.json | policy.json | 2 review | P2 缺页，不能当作 R2 被删除，也不能判通过 |
| unchanged.json | policy.json | 1 block | 虽无额外改动，要求的 R1 改动并未完成 |

在仓库根目录使用 Node.js 24 运行（输出目录必须尚不存在）：

```sh
node src/cli.ts replay --base examples/base.json --candidate examples/extra-r2.json --policy examples/policy.json --out check-strict
node src/cli.ts replay --base examples/base.json --candidate examples/extra-r2.json --policy examples/policy-allow-r2.json --out check-approved
```

第一条预期返回 1，属于正常的拦截结果。分别打开两个目录的 `report.html`，或比较 `result.json`。退出码 3 才表示输入或运行错误。两份策略用于对照，不是建议事后放宽授权。

以上判定不涉及引脚、网络、电气性能或制板安全。运行 `node --test` 可自动检查样例。
