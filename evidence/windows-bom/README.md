# Windows 原理图 BOM 独立验收

`BoardGuard-BOM-Native-Fixtures.zip` 包含三套自建、可公开复用的隔离样本和原生 API 取证。三份的 R1 都为 2 kΩ，R2 都为 10 kΩ。两个候选分别将 P2/R2 的“加入 BOM”改为 false，以及将制造商/制造商编号设为两段测试文本。属测试型号，不可制造，未进行采购。

| 用例 | 预期 |
| --- | --- |
| 控制样本 vs 自身 | 通过，退出 0 |
| 仅改变 R2 是否进入 BOM | 拦截，退出 1，定位 `bom.addIntoBom` |
| 仅改变 R2 制造商及编号 | 拦截，退出 1，定位 `bom.manufacturer` 及 `bom.manufacturerId` |

将 ZIP 解压到独立目录，直接包含 `native-getters-evidence.json` 和三套工程。Windows + Node.js 24 + 正版桌面 EDA，在仓库根目录运行：

```text
node evidence/windows-bom/run-native.mjs "解压样本目录" "lceda-pro.exe 绝对路径" "同级的新输出目录"
```

只准用附带夹具，运行前后验证输入文件摘要。程序先对三份项目分别**实机重采集**，再用固定授权逐案复跑，写出 HTML、JSON、`native-bom-proof.json`。同一台 Windows 的干净解压目录不算第二台机器；这里不是生产 BOM 表、装配检查或官方验收。

## 已核实结果

Windows 4.1.128.eafc08c8 / Node 24.18.0，在同一台机器的全新临时目录从三套工程重新采集，通过、拦截、拦截。前后工程文件摘要一致。原始结果见 `BoardGuard-Windows-BOM-Proof.zip`。本仓库最终代码在干净 Linux 中离线重放三个实机快照，三组 HTML、diff JSON、result JSON 与上述 Windows 结果逐字节一致。补测从原始 T0 加上只准改 R1 的规则：R1 达标，R2 的 BOM 变化仍被拦截；重复确认字段退出 3，不建报告目录。只有第一行是允许通过的真实对照；旧版不含 BOM 的输出不具备这个判断范围。
