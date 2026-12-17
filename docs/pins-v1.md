# 引脚审查（单页、指定端点）
这是与器件改值审查分开的命令。没有选择引脚并运行这项检查时，原 `review` 报告仍明确显示未检查引脚，不能当成全板通过。本命令不修改工程。

## 输入
- 捕获：`capture-pins --project FILE.eprj3 --lceda ABS_EXE --out NEW_DIR`，得到 `pins.json`。Windows 使用桌面专业版，工程在独立目录；暂不接受多页与未能确认的网表覆盖。
- 检查：`check-pins --base BASE_PINS.json --candidate NEW_PINS.json --policy POLICY.json --out NEW_DIR`，得到 `report.html` 与 `pin-result.json`。
- 授权清单：`{"schemaVersion":1,"baseSha256":"<基线 pins.json 的 sha256>","confirmed":true,"protected":[{"ref":"R1","pin":"2"}]}`。将基线 `pins.json` 内的 `sha256` **字段值**原样复制进去，不是对 JSON 文件再算一次哈希。这里只表示保护 R1 的 2 脚与哪些具体引脚同网，不授权接线变化。
- 捕获与审查都需 Node.js 24；回放只需 Node，不需要 EDA 或模型。

## 判定
- 同一快照内按网络分组。跨版本只比较“位号＋引脚号”组成的同伴集合。网络重命名但同伴未变，不能当成改接。
- 独立的确认状态是必须的。缺失图页、身份歧义或捕获被截断时，捕获失败就不给快照；回放中的不完整证据只会转待复核。缺少证据不等于未连接。
- 退出码：0 通过、1 拦截、2 待复核、3 输入或采集错误。通过是当前摘要对、当前所选端点的结果；不是 DRC 或 PCB 制造验收。
- 标签更名本身不在本项保护范围。跨页/层级网络、总线和整板电气功能不在此版本范围。若跨页影响未被证明，不把多页工程降低为“当前页”放行。

## 合成复现
在仓库根目录执行；每次使用新的输出目录：
```sh
node src/cli.ts check-pins --base examples/pins/base.json --candidate examples/pins/rename.json --policy examples/pins/policy.json --out pin-rename
node src/cli.ts check-pins --base examples/pins/base.json --candidate examples/pins/rewire.json --policy examples/pins/policy.json --out pin-rewire
node src/cli.ts check-pins --base examples/pins/base.json --candidate examples/pins/incomplete.json --policy examples/pins/policy.json --out pin-incomplete
```

## Windows 4.1.128 受控夹具
用独立的四电阻单页原理图（四个器件、八个引脚），并非私有项目。实机记录：
- 基线：A 网的端点为 R1.2 与 R2.1；B 网为 R3.2 与 R4.1。
- 仅改网名：A 网更名，导线 ID、坐标与两端不变，B 网也不变。
- 改接：A 网一端仍是 R1.2，另一端从 R2.1 移到 R2.2，B 网不变。制作单独的同名改接变体，区分端点变化与名称变化。
- 真实观察：本版本网表中未布线的引脚明确返回空字符串 `net:''`；未出现这个字段与明确空值不是一回事。不能用画布 `noConnected` 标记代替网表证据。

### 本版端到端结果
测试 ZIP SHA-256 `98df4166156a2ddf4ac99205bd79a2a760a2a65c1cd452715d629b36b93d7ed8`。Windows 嘉立创 EDA 4.1.128 桥接已连接、版本匹配。基线、纯更名、同名改接三份工程均经本版 `capture-pins` 输出 `source=eda, complete=true`，每份均为 4 个器件、8 个引脚；每次采集均重复读取。本次采集耗时分别为 9.270、9.681、9.626 秒，不是性能基准。

| 实机捕获后回放 | 结果 | 对 R1.2 的证据 |
| --- | --- | --- |
| 只改网名 | 通过，退出 0 | 旧/新同伴均是 R2.1，无新增或移除 |
| 网名不变，另一端改接到 R2.2 | 拦截，退出 1 | 移除 R2.1，新增 R2.2 |

基线、两个候选和原始样例逐文件 SHA-256 在采集前后一致。本版另跑了 109 项自动测试，含采集模拟、连接组合和 CLI 验证。缺失/不确定数据的待复核由合成测试覆盖，不作为真机线路结果。没有用模型判定。

额外真机负例：双页夹具 `capture-pins` 退出 3，明确要求人工复核，无输出目录，源工程与测试输入摘要未变。
