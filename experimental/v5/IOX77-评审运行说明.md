# BoardGuard 实验版：IOX-77 四层板异常回读

**工单只授权在隔离候选副本上将 R24 从 1K 改成 2K。R26 不在授权里。** 这是已有真实机器记录的离线回放功能，不是另起一次 EDA，不回写板子，也不把工单通过解释为可以投板。

## 评委如何重现
1. 下载后直接打开 `experimental/v5/ui/BoardGuard-5.0-workbench.html`，在顶栏点击“四层板原生回读”。也可直接打开同目录的 `IOX77-历史原生实测回放.html`。HTML 无网络请求，可按行展开。
2. 命令行要求 Node.js 24 或更高版本，无需 npm 安装。从仓库根目录（不是本文件所在的子目录）运行：
```sh
node experimental/v5/iox77-replay.mjs
node --test experimental/v5/iox77-replay.test.mjs
```
   输出顺序：before=BLOCK、authorized=PASS、extra=BLOCK、restored=PASS；四次 nativeDRC=false。回放成功退出 0，仅表示复判与锁定归档相符。若要把整板放行作为断言，运行 `node experimental/v5/iox77-replay.mjs --require-board-pass`，**应当以 1 退出**。
3. 可选 `--html NEW.html` 生成相同离线交互页（只能写新文件）；可选 `--source 文件` 读外部复制的归档，同一原件才被识别。归档字节不符会拒绝（退出 2），不把自报为“native”的 JSON 当成真机。重新采集形成的新归档应当走新的验收/来源注册流程，不能手工改摘要让测试变绿。

| 具体用途 | 证据 | 这一次不证明什么 |
|---|---|---|
| 目标是否达成 | before：R24=1K，2K 目标未达；authorized：R24=2K | 4层 PCB 是否安全/可制造 |
| 超出授权的是谁 | extra：R26=3K、原值1K，意图门 BLOCK | 未记录的图形坐标或自动跳转 EDA |
| 恢复后是否仍越权 | restored：只将 R26 恢复 1K，R24 保留 2K，意图门 PASS | 不是任意工程自动回滚 |
| 整板是否放行 | 原生 PCB_Drc 四次均 false；归档不含逐项 DRC 明细 | 不以布尔值推断问题数，也不做 PCB 布线或整板功能仿真 |

## 来源与真机复验边界

- [IOX-77 原始开发板（上游固定版本）](https://github.com/silkscreen-studio/IOX-77-Devboard/tree/f441a880ecbe317f8be78bb7533a0e502d9c330c)，MIT，Copyright (c) 2025 Dieu de l’élec。此交付不含上游设计源码，仅含已经授权的项目归档记录。工程副本/原件需从授权来源获得。
- 源 `.epro` SHA-256：`6d9c8764b7743c4e633e85dab0e82e7ccc3d08d1aec9879e8df859afbc92a01d`。归档 JSON SHA-256：`8e4d56b150e17cc86e55f7467e732208211877aacad913ee83a727e0297c3f85`；指纹用于核对固定版本，不等于对历史操作的第三方见证。
- 本次归档产生于 2026-12-27、Windows 嘉立创 EDA 专业版 4.1.128、V4 原理图采集/工单核心；71 个器件、480 个引脚、1,674 条走线、299 个过孔。基线与候选引用的 PCB 文件摘要一致，候选三案的网表摘要相同，基线和候选的网表摘要不同；这里不把两者的原理图/PCB 网表映射判成已验证。
- 若要**另行执行原生验收**，必须在已连接兼容嘉立创 EDA 专业版和官方 CLI 的机器，用**专用、可运行的副本**执行下列命令（替换路径，输出必须是工程目录外的全新目录）：
```powershell
node experimental/v5/cli.mjs capture --project C:\PublicBoardCopy\Board.eprj3 --lceda C:\PathToCli\lceda-pro.exe --out C:\TestOutputs\FreshCapture
```
原生入口仍会校验磁盘清单、PCB 文档身份与项目摘要。对于 IOX-77 旧导入路径产生的缺失 profile.sheets/profile.pcbs 的副本，**预期拒绝，不会回退**；正常捕获也只生成 capture.json，映射未确证，退出 2。上面是现有原生入口的复验方法，不是已解决旧格式，也不是完整自动重跑四项修改的脚本。

#嘉立创EDA AI生态热身赛
