# V4 Step 1：只读预览、黄金对账和设计范围授权

## 可运行入口

```text
node src/cli.ts inspect-design --project ENGINEERING.epro2 --out out-archive
node src/cli.ts inspect-design --project SCHEMATIC.esch2 --out out-sheet
node src/cli.ts preview --base BASE.eprj3 --candidate CANDIDATE.eprj3 --out out-diff
node src/cli.ts golden-native --project BASE.eprj3 --official-project BASE.eprj3 --lceda ABS_EDA --out out-golden
node src/cli.ts golden-check --project INPUT --snapshot OFFICIAL_SNAPSHOT.json --out out-comparison
node src/cli.ts design-policy-template --project BASE.eprj3 --lceda ABS_EDA --out out-template
node src/cli.ts design-policy-check --project BASE.eprj3 --policy CONFIRMED_DESIGN_POLICY.json --lceda ABS_EDA --out out-binding
node src/cli.ts design-review --base BASE.eprj3 --candidate NEXT.eprj3 --policy CONFIRMED_DESIGN_POLICY.json --lceda ABS_EDA --out out-scoped-review
```

- L1 支持受限的官方 `.epro2` 工程日志 ZIP、松散 `.eprj3` 及独立 `.esch2`。直接取只读内存观测；未知格式、重复对象、加密/超限包、继承和公式值不是通过。独立图页不具备工程覆盖证明。细节与官方样本来源：[EPRO2 读取范围](epro2-preview.md)。
- 黄金对账显式分开一致、冲突、未观测、范围外。相同页 UUID 与位号仍不证明两个文件就是同一份导出。标注 `supplied-snapshot` 或 `live-official-capture`；不把合成样例说成官方工程。[黄金对照范围](l1-l2-golden.md)。
- 设计授权模式选择官方 L2 **已观测原理图属性**作基线摘要。它先按官方方式重新采集，再验证所选字段值，拒绝把 L1 或自带快照当授权凭证。准备模板后先人工核实 `requirements` 并另存其中的 `policy` 为尚待确认的授权文件；确认仅能由操作者明确设置。范围内一致不是整板通过。旧的全目录字节绑定与退出码不改。[授权范围](design-anchor.md)。
- 便于安全集成：预览、黄金对账、授权绑定检查一律退出 2（不签核）；范围验收退出 1 为已确定的范围内拦截，2 为范围一致或待复核；输入或执行错误为 3。不能用退出 0 消费实验结果。
- 未把 Step 1 的测速外推为 100 倍等价验收。L1 只读字段、官方采集和整板签核是不同工作。Step 2 和 Step 3 没被此包实现。

## 受控实测口径

- 官方公开 RA6E2 的档案与官方 EDA 4.1.128 重新采集的目录版：仅在已匹配内嵌器件 UUID 后对照其明确 `DEVICE.META.attributes.Value`，不能覆盖实例显式值或猜测公式。25 条默认值等于对应 L2 实采，不能覆盖剩余字段；其中 L2 识别出未验收的仿真原理图类型，结果保持证据不足。
- 自绘夹具 Windows 现场测了设计授权：只加旁注没有影响已观测设计摘要，并可继续验收获准的 R1 改动；将 R1 改过的工程当成旧基线会被打回复核。没有签发整板结论。
- 双页夹具 Windows 独立命令预览中位 170.1 ms（15 次），官方完整采集中位 11.43 s（3 次）；两者处理的操作和证据范围不同，不是 100 倍等价签核。
