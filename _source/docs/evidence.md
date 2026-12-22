# 实测证据与版本边界

本指南对应扩展 **4.0.3** 和源码 [`35d9e1f`](https://github.com/rfioly/BoardGuard/tree/35d9e1f4a364723fdfbf7696423c2cf990a021c0)。指南更新不代表安装包发生变化。

| 证据 | 能说明什么 | 不能说明什么 |
| --- | --- | --- |
| [真机 GUI 实录](https://github.com/rfioly/BoardGuard/blob/35d9e1f4a364723fdfbf7696423c2cf990a021c0/evidence/v4-403/gui/README.md) | Windows EDA 4.1.128 上从 4.0.2 升级，完全退出后恢复基准与授权，定位到 P2，修线后复验 | 不是 EDA 4.2 原生停靠或不同用户/设备间同步验证 |
| [单页 USB-C 受控实验](https://github.com/rfioly/BoardGuard/blob/35d9e1f4a364723fdfbf7696423c2cf990a021c0/evidence/v4-403/README.md) | 126 器件、472 引脚的独立副本：断开 USB7.2 能被发现，修复后复验 | 不是无损覆盖所有 USB-C 板或所有电气检查 |
| [十页 SensorGrid 工程](https://github.com/rfioly/BoardGuard/blob/35d9e1f4a364723fdfbf7696423c2cf990a021c0/evidence/v4-403/sensorgrid-320/README.md) | 原生采集 320 器件、640 引脚；授权达成但跨页交换端点被拦截 | 不是原生 DRC 或性能 SLA |
| [模型草稿导入](https://github.com/rfioly/BoardGuard/blob/35d9e1f4a364723fdfbf7696423c2cf990a021c0/evidence/model-20261217/README.md) | 离线草稿待确认，含需要澄清的输入 | 不证明在线模型供应商兼容，也不替人批准 |
| [分项目标与缺口](https://github.com/rfioly/BoardGuard/blob/35d9e1f4a364723fdfbf7696423c2cf990a021c0/docs/approved-goals.md) | 能查到目标对应的命令和原始证据 | 不能从单测通过率推导比赛官方加权达成率 |

还有两类常被混淆的入口：V3 的精确换料、物理量归一和 DRC 增量独立运行；L1 的快速差异预览只是预检。都不能当作 V4 对整板签核的证明。

文档框架使用 [MkDocs](https://www.mkdocs.org/) 的 Read the Docs 内置主题；截图与封面来自上述 BoardGuard 公共版本。

[文档主题及字体的第三方声明](third-party-notices.txt)。
