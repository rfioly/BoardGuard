# BoardGuard 5.0 实验分支 · 授权、PCB 证据与独立功能验收

#嘉立创EDA AI生态热身赛

这是基于 `main` 的独立开发分支，不是正式发布包。**原 4.0.4 扩展审核与稳定版不变。**

5.0 希望让一次硬件改版从“授权范围正确”进一步走向“功能指标有据、PCB 风险不隐瞒”。本分支不自动画板、不布线、不自动修改工程；现阶段只读验证和离线交互。通过工单不代表 PCB 可投板。

## 不装依赖，先运行三个独立案例

安装 [Node.js 24+](https://nodejs.org/zh-cn/download)。克隆本实验分支并进入仓库根目录，以下复现不需要 AI 服务、不调用联网模型、不需要嘉立创客户端。

```sh
node scripts/judge.mjs
node scripts/verify-goals.mjs
node experimental/v5/iox77-replay.mjs
node experimental/v5/iox77-replay.mjs --require-board-pass
npm test
```

本次独立候选复验：Node 测试 295/295；judge 的 5 组原理图回放与 3 组草稿一致；verify-goals 的 5 类结果与预期一致。历史工作台仍展示 lab.1 独立记录 290/290，而不是实时跑测试。

前两个命令复验正式 V4 已有公开案例；第三个复判 IOX-77 四个历史状态，第四个因真实 DRC=false 预期退出 1；不要把预期拦截当成测试失败或改成全绿。

| 5.0 回放案例 | 工单判定 | 实板级门 |
|---|---|---|
| before：R24 还是 1K | BLOCK：必达项未满足 | BLOCK（native DRC=false） |
| authorized：R24=2K，R26=1K | PASS：授权范围内 | BLOCK（native DRC=false） |
| extra：R24=2K，R26=3K | BLOCK：定位 R26 越权 | BLOCK（native DRC=false） |
| restored：R24=2K，R26=1K | PASS：保留授权项，只恢复越权项 | BLOCK（native DRC=false） |

以上是真实归档的只读核验，不是重新调用 EDA。归档指纹不匹配时拒绝加载；不会把任意 JSON 冒充真机。

`node --test experimental/v5/iox77-replay.test.mjs` 验证复判、拒收篡改、区分退出码、拒绝覆盖既有输出以及离线报告生成。

## 直接看工作台

- 下载 [BoardGuard-5.0-workbench.html](ui/BoardGuard-5.0-workbench.html)，与同目录 [四层板回放页](ui/IOX77-历史原生实测回放.html) 保持相邻；用桌面浏览器直接打开。A 工程驾驶舱 / B 验收流程台可切换。顶栏“四层板原生回读”点入四案回放。
- 直接重新生成两页：运行 `node experimental/v5/ui/build.mjs`，对新的输出文件运行 `node experimental/v5/iox77-replay.mjs --html new-replay.html`。前者重建工作台，后者不覆盖既有文件。
- RC 曲线是单独的两元件理想低通试验，不是 IOX-77 整板模拟。H610、ESP32S31 出自官方 Viewer 样例的解析摘要，不是原生 DRC 或本项目设计。

## 目标验收表

| 目标 | 软件验收判据 | 当前证据 |
|---|---|---|
| 目标改值与越权区分 | 授权 PASS、缺项和额外改值 BLOCK | V4 公开原生证据、IOX-77 原生历史四案，回放通过 |
| 恢复后的重新核验 | 只恢复 R26，不撤销 R24 | 已有专用副本操作并双遍回读；不是本分支自动回滚 |
| 真实 PCB 风险 | 原生 DRC=false 不得放行；不能用模拟替代 | 原生历史 DRC 均 false，独立回放重判 BLOCK |
| 复杂板数据 | 实际官方样例解析摘要和公开板记录能核查 | H610、ESP32S31 解析摘要；IOX-77 四层历史原生记录 |
| 功能验收 | 三个理想 RC 场景、模拟结果与理论截止频率相符 | 历史真实 NGspice 801 点，159.153／79.577／39.789 Hz；授权场景仍需复核板级证据 |
| 新的 EDA 原生接口 | 输入文件清单、身份、项目摘要、网表映射都核验 | **未通过完整 5.0 原生验收**；旧导入格式缺 profile.sheets/profile.pcbs 被拒，未放宽安全契约 |
| 可复现交互 | A/B 工作台可切换、显示真实归档、只读输出 | 公开静态源码、离线 HTML、回归测试；1280/390px 浏览器点击验证 |
| 自动布线 / 整板功能 / 制造验收 | 不能从以上现象推导 | 不在本分支已完成功能内 |

## 可选重新运行 NGspice 理想 RC 试验

另装 Python 环境、NumPy、PySpice 1.5 与兼容 NGspice 共享库，[安装文档](https://pyspice.fabrice-salvaire.fr/)；不随仓库分发第三方二进制或依赖。确保当前 Python 可导入对应库。

```sh
node experimental/v5/demo.mjs new-rc-results
```

输出三个 JSON，前后场景为 block，授权场景仍为 review（缺真实 PCB/DRC）。已留存的结果可在 `evidence/summary.json` 核验。原始技术记录：见 [IMPLEMENTATION.md](IMPLEMENTATION.md)。

## 实板、许可与限制

[IOX-77 固定公开版本](https://github.com/silkscreen-studio/IOX-77-Devboard/tree/f441a880ecbe317f8be78bb7533a0e502d9c330c)，MIT，Copyright (c) 2025 Dieu de l'élec。来源是一般用途 ESP32 GPIO 扩展开发板。2026-12-27 的嘉立创 4.1.128 真机工单和 DRC 回读来自 V4 采集/核心；71 器件、480 引脚、1674 走线、299 过孔。原始板不在仓库内；摘要归档不含完整板几何、网表或原生工程文件。没有冒称上游板由 AI 或 BoardGuard 设计。详见[原生归档复现说明](IOX77-评审运行说明.md)。

[官方 EasyEDA Viewer 固定版本](https://github.com/easyeda/easyeda-viewer/tree/6afb7258e8e46bd636240e8113a48a883f9488f8)（Apache-2.0），本分支仅依赖上游独立运行后的解析统计，不分发其示例设计。PySpice/NGspice 独立安装，遵守各自条款。本仓库既有 [LICENSE](../../LICENSE) 的软件范围不变；证据、上游项目和工具仍遵循原有授权。

正式评审录屏应展示当前工作台真实操作，明确哪些是历史回放、哪些是新跑命令，不得以静态页面冒充原生实时捕获。
