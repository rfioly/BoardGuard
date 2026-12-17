# 独立原理图 DRC 增量检查（V3）

同一次严格检查的旧报告和新报告可以离线比较。目的只是在已检查的原理图范围内定位**本次新增**的 DRC 项，不会更改改版授权，也不等于生产 DRC 或投板认证。

1. 分别对两份独立工程目录执行 `node src/cli.ts drc --project <工程.eprj3> --lceda <绝对路径> --out <新目录>`。
2. 执行 `node src/cli.ts drc-diff --base base-out/drc.json --candidate candidate-out/drc.json --out delta-out`。
3. 检查输出中的 `added`（新增）、`existing`（仍存在）和 `resolved`（不再出现）。同一指纹出现两次时保留数量，不去重；规则、级别或底层涉及对象改变可形成新增。应在相同客户端、规则设置和工程来源下采集前后值；报告只绑定输入的工程摘要，不提供签名，也不能核实不同环境的规则配置相同。

| 退出码 | 增量含义 |
| --- | --- |
| 0 | 未见新增项，可能仍有历史错误或警告 |
| 1 | 新增至少一项；严格模式包括警告 |
| 2 | 有一侧不能提供完整的原理图检查证据，或同摘要的两份报告相互矛盾；不能判定新增 |
| 3 | CLI 的输入、格式或读写错误，未能执行比较 |

[原理图 DRC 检查 API](https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_drc.check_1.html) 仍标记为 Beta。增量比较接受旧版完整 `drc.json`；包含页 ID 或位号的新采集会在明细的 `locations` 显示安全的定位字段。按 [官方图元字段](https://prodocs.lceda.cn/cn/api/reference/pro-api.isch_drcerrorprimitive.html)，页和位号可能省略；只有图元 ID 能在**对应图页的采集清单里唯一配对**时才从该处补齐。未配对就留空，不把器件名称、标签或引脚号当作位号。报告不展示原始网络名、本机路径、原始图元 ID 或 EDA 错误正文。

现有归档 `evidence/windows-v2/native-drc-T0.json` 是旧版 Windows 真机单份工程证据；用于验证新比较器兼容旧报告，不能代替新版前后两份真机运行。V3 的新增、消失、重复、覆盖不全、无位号定位测试目前均是合成或模拟数据。原生调用仍限制一份原理图；多份原理图、PCB DRC 及跨页引脚验收均不是本功能的覆盖范围。
