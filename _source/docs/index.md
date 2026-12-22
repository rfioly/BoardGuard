# 板上有据 · BoardGuard 使用指南

![板上有据的电路线路品牌示意图](assets/boardguard-hero.svg)

**只授权改一个电阻，为什么另一页的接线也变了？** BoardGuard 对照修改前的原理图和你确认过的约定，把多改、漏改和无法核实的部分指出来。它检查改版，不替你改图。

<div class="paths"><a href="install/"><b>在 EDA 里试用</b><span>下载 4.0.3，打开第一个面板 →</span></a><a href="cli/"><b>不装 EDA 先看效果</b><span>用 Node.js 24 在本地回放 8 组案例 →</span></a></div>

## 看一个真实的拦截

P1 的 R1 按约定从 **1kΩ** 改成了 **2kΩ**，但 P2 上名为 BG_LINK 的线从 R2 的 **1 脚**接到了 **2 脚**。网名相同、端点总数相同，不代表接线相同。BoardGuard 指出哪些脚离开、加入或换了对端；定位按钮带你切到 P2、选中 R2。把线接回后，不换授权，再验一次。

[![跳至 P2 定位到 R2 的真机截屏](assets/jump.jpg)](assets/jump.jpg)

*Windows · 嘉立创 EDA 专业版 4.1.128 · BoardGuard 4.0.3。请点击图片查看原图。* [查看修复后的结果](first-run.md#same-policy)

## 按你遇到的问题进入

| 想做什么 | 从哪里开始 |
| --- | --- |
| 安装扩展、找到菜单 | [安装扩展](install.md) |
| 建基准、改值、定位、复验 | [第一次验收](first-run.md) |
| 看懂“拦截”和“待复核”的区别 | [常见异常](troubleshooting.md) |
| 把验收结果接进脚本或流水线 | [CLI 与自动化](cli.md) |

**范围内通过 ≠ 整板正确。** 这里只核对已观测的原理图字段和已确认的改动；不代替 DRC、电气功能、PCB 布线或生产签核。[实测范围与证据](evidence.md)

#嘉立创EDA AI生态热身赛
