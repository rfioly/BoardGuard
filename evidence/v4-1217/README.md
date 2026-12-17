# V4 本地验收记录 · 2026-12-17

Windows，嘉立创 EDA 专业版 4.1.128.eafc08c8，Node.js 24.18.0。仅使用自绘双页工程的独立副本。以下目录中各有真实 CLI 采集的两份快照、测试约定、JSON 结果和 HTML 报告。示例中的 confirmed 仅用于给定夹具。

| 测试工程 | 结果 | 核对内容 |
|---|---|---|
| [multi → swap](multi-vs-swap/report.html) | 通过 | R1 和 R2 互换。原 R1 从 1kΩ 改为约定的 2kΩ，记录指向新 R2 |
| [split → split-swap](split-vs-split-swap/report.html) | 通过 | 同一 UID 的两个分体跨页由 R1 改为 R9，1 件、2 符号、4 脚 |
| [linked → rewired](linked-vs-rewired/report.html) | 拦截 | P2 R2.1 改接 R2.2，网络名和总端点数未变，P1 R1.2 的对端也有变化 |
| [linked → multi](linked-vs-multi/report.html) | 拦截 | 两页 BG_LINK 连接均移除 |
| [linked → renamed](linked-vs-renamed/report.html) | 通过并提示 | 两端网络名一同改为 BG_DATA，端点不变 |
| [旧版 T0](no-netlist/coverage.json) | 复核 | 两个器件均不转入 PCB，网表缺少器件和引脚。没有把未观测当作悬空 |

[未确认模板](template/policy.json) 由 multi 的真机采集产生。[自动回归日志](node-tests.txt) 共 264 项，260 通过、0 失败、4 跳过。四项为旧测试在 Windows 下显式跳过的适配器、子进程与链接测试。新增测试逐一验证五组录制数据的结果及报告。扩展入口和浏览器侧逻辑通过 TypeScript 严格检查。

## 扩展验证

[面板执行记录](panel.json) 对应实际打包的 .eext。通过 CLI 的 --code-file 在 4.1.128 隔离会话内用 DOMParser 加载包内页面，运行包内脚本，调用真实工程和原理图 API。在 P1 取基准，原样验收通过，添加尚未完成的第二分体 2kΩ 要求后拦截。点击记录的定位处理函数，成功切到 P2、选中唯一图元 2fe4331850121551，缩放接口返回成功。脚本在 scripts/v4-panel-smoke.py。

存储使用了测试替身。另用模拟宿主测试了面板保存回读、规则编辑、读取失败清除旧结论、4.2 停靠参数、4.1 回退、图元已变化时拒绝定位。未在本机安装、未进行扩展商店发布，未验证管理器导入、真实菜单渲染、4.2 实机停靠及当前用户配置持久化。尚未使用大型生产工程做全范围回归。