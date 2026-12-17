# 离线验收汇总（实验）

这是一张**分项质量索引**，不是新的审查引擎或最终签核。它不打开嘉立创 EDA，不运行模型，不改工程、授权或原报告，只创建一个新 HTML。需要 Node.js 24 或更新版本，不安装依赖。

```text
node scripts/unified-report.mjs --review path/to/result.json --pins path/to/pin-result.json --drc path/to/drc-diff.json --out new-summary.html
```

- `--review` 必须是 BoardGuard `review` 或 `replay` 生成、含授权摘要的参数报告。它确定基线和候选摘要的**顺序**。根报告格式不对或已有同名输出，退出码是 3，不覆盖现有文件。
- `--pins`、`--drc` 均可略去，略去会显示「未运行」，不是「无问题」。另一个项目、相反顺序、格式异常、混合来源或证据缺损都会显示「证据不足」。未绑定的报告明细不进入汇总。
- 四栏区分参数与换料、制造属性、受保护引脚、DRC 增量。「已核对」只代表该栏有覆盖范围，**仍可能拦截**。摘要配对不验证报表是谁生成的，也不证明没有篡改：仍须保留并查阅原始报告。
- 参数报告若仅有旧快照，不补猜封装和入 PCB 状态。引脚仍仅限现有单页受保护范围。DRC 仍是两个同源原理图报告的增量比较，存量问题没有自动豁免。
- V3 图页名称有记录时显示可读名和 UUID；DRC 只使用实际可定位的图页和位号。没有可信位置时，如实显示「无已确认位置」。
- HTML 不加载外部资源，也不包含输入路径。列表最多展示 25 条，完整内容以原报告为准。

## 最小离线试用

在仓库根目录用自带样例生成参数报告，然后单独验证没有引脚/DRC 输入时不会显示这两项已核对：

```text
node src/cli.ts replay --base examples/base.json --candidate examples/pass.json --policy examples/policy.json --out demo-replay
node scripts/unified-report.mjs --review demo-replay/result.json --out demo-summary.html
```

这两个命令只使用合成样例；切勿当作嘉立创实机证据。正常退出码 0 代表索引生成成功，与工程是否通过无关。
