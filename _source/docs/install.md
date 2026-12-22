# 01 · 安装扩展

适用对象：使用**嘉立创 EDA 专业版桌面端**的原理图设计者。下面的菜单及保存恢复已在 Windows 专业版 **4.1.128** 和扩展 **4.0.3** 上实测。4.1.128 会弹出可移动窄窗，不是安装失败；4.2 的原生停靠未实测。

## 下载安装包

1. [下载 BoardGuard 4.0.3（.eext）](https://raw.githubusercontent.com/rfioly/BoardGuard/35d9e1f4a364723fdfbf7696423c2cf990a021c0/extension/boardguard_v4.0.3.eext)。[查看 v4.0.3 发布说明与其他下载](https://github.com/rfioly/BoardGuard/releases/tag/v4.0.3)。文件名应为 `boardguard_v4.0.3.eext`，无需解压。若浏览器改了后缀，从[仓库文件页](https://github.com/rfioly/BoardGuard/blob/35d9e1f4a364723fdfbf7696423c2cf990a021c0/extension/boardguard_v4.0.3.eext)使用 **Download raw file** 重新保存。
2. 打开桌面端的 **高级 → 扩展管理器 → 导入**，选择文件并启用。确认管理器内版本号为 **4.0.3**。项目实录已有 4.0.2，走的是原位升级。
3. 打开工程的一张**原理图页**，选 **高级 → BoardGuard → 打开验收面板**。面板中应能找到“读取全部图页”。

想独立核对文件时，用 PowerShell：

```powershell
Get-FileHash -Algorithm SHA256 .\boardguard_v4.0.3.eext
```

该版本仓库包的 SHA-256：`2bce3a5d4f82e69511c067af1396fb2405e062392e9d320f6649df2746507a1f`。[安装与重启实录](https://github.com/rfioly/BoardGuard/blob/35d9e1f4a364723fdfbf7696423c2cf990a021c0/evidence/v4-403/gui/README.md)

## 准备不会改坏原稿的样例

[下载本指南对应的项目源码 ZIP](https://codeload.github.com/rfioly/BoardGuard/zip/35d9e1f4a364723fdfbf7696423c2cf990a021c0)，解压后复制整个 `examples/v4/split` 文件夹，打开副本里的 `boardguard-divider.eprj3`。不要只复制入口文件。接下来[做第一次验收](first-run.md)。

没有 EDA 也能检查两次验收得出了什么结论：[离线一键复现](cli.md)。
