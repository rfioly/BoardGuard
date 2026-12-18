# BoardGuard 4.0.3 候选版验收记录

2026-12-18，Windows，嘉立创 EDA 专业版 4.1.128.eafc08c8，Node.js 24.18.0。基线为 GitHub v4.0.2 的 6ae43cb。扩展、命令行和离线回放使用同一套原理图验收逻辑。

## 同一份授权，两次验收

只允许 P1 的 R1 从 1kΩ 改到 2kΩ。两份候选都完成这个目标。图纸是两个独立电阻分布在两页的自绘测试工程，与[本版 GUI 演示](gui/README.md)使用相同场景。另有独立的分体器件测试。

| 对照 | P1 的 R1 | P2 接入 BG_LINK 的引脚 | 结果 |
|---|---|---|---|
| 原始基准 | 1kΩ | R2.1 | 用于绑定授权 |
| [初验报告](rewired/report.html) | 2kΩ | R2.2 | 拦截。R2.1 断开、R2.2 接入、R1.2 的对端改变 |
| [修复后报告](fixed/report.html) | 2kΩ | R2.1 | 范围内通过。仅有 1 条授权改值信息 |

三条差异对应一次改接。两次实际命令均重新通过 EDA 从工程副本采集。基线摘要和授权摘要完全相同。查看 [约定](policy.json)、[初验 JSON](rewired/result.json) 与 [复验 JSON](fixed/result.json)。离线复跑用 `node scripts/judge.mjs`。

在仓库根目录复测真机时，将下面的可执行文件替换为本机绝对路径。使用两个尚不存在的输出目录。

```powershell
$eda = 'G:/AI/lceda-pro/lceda-pro.exe'
node src/cli.ts v4-review --base examples/v4/linked/boardguard-divider.eprj3 --candidate examples/v4/authorized-rewired/boardguard-divider.eprj3 --policy evidence/v4-403/policy.json --lceda $eda --out check-rewired
node src/cli.ts v4-review --base examples/v4/linked/boardguard-divider.eprj3 --candidate examples/v4/authorized-fixed/boardguard-divider.eprj3 --policy evidence/v4-403/policy.json --lceda $eda --out check-fixed
```

预期退出码依次为 1、0。退出码 1 表示按预期发现违规。旧工程、模板和归档快照保持不变。

## 第三方公开工程的受控实验

使用[公开 USB-C 工程的固定版本](https://github.com/CyniKal073/USB-C-Multifunction/blob/fbcf9cf16345b11c60f9ace90c50c3b0dd949e20/hardware/eda/ProDoc_Schematic2_2026-09-30.epro2)在 EDA 中转换出的独立副本。原始文件摘要及结果见 [4.0.2 复测摘要](usb-402.json)。没有随包分发第三方设计或网表。

- 对原理图执行 v4-capture。1 页、126 个物理器件、472 个引脚，观测基准摘要前缀 2940d7741a38。使用该基线里的 UID 和分体名，人工为测试指定 R1 的 Value 从 0Ω 改为 10Ω。此操作仅用于验证字段变化，未批准物料替换或评估电气适用性。
- 在两个独立目录副本上均改上述数值。仅在第一份中，将 Schematic2/P1 的 DVBUS 线段 128af6b835685ee4 的起点从 (90,1120) 移至 (80,1120)，使 USB7 的 2 脚脱离。第二份保持接线原样。两次 v4-review 使用同一原始基准、同一授权，候选目录不同。
- 第一份被拦截，DVBUS 从 12 个端点减至 11 个。逐引脚核对只有 USB7.2 的网络归属改变。12 条记录反映同一处断线对网络成员的影响。第二份只保留 R1 改值，验收通过。
- 本次 4.0.3 候选版在相同副本上再次执行真机采集和对照，两份 result.json 的 SHA-256 与上面 4.0.2 摘要的 resultSha256 分别一致。此实验验证单页公开样板，不能外推到所有复杂工程。

## 扩展和边界

[面板测试](panel.json) 对应本版扩展归档。通过 EDA 无界面独立会话执行包内脚本，原样通过，设置未完成的第二分体改值后拦截，P1 跳到 P2 并选中目标。此测试使用真实 EDA 的 DOM、采集和定位 API，存储为测试替身。另在[真实 GUI](gui/README.md)中从 4.0.2 原位升级到本版，验证了真实存储、冷启动恢复和修复后复验。4.2 原生停靠未验证。

本版修复两种错误判定。属性不可读会单独提示复核，在引脚证据完整时仍拦截已证实的改接。Value 不可读不再表示确认删除，确实删除仍拦截。遇到不完整网表不凭空推断断线。重复授权键、超长目标、旧配置只读恢复、跨工程切换可运行 `python scripts/v4-panel-context-smoke.py` 复核。
