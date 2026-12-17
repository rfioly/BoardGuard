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
