# Windows 真机 V2 报告索引
内部验证 Windows 嘉立创 EDA 4.1.128，五份自建原理图逐文件校验一致。归档 ZIP 保留原始捕获快照、P/Q、离线结果 HTML/JSON 和文件级哈希。源码工程在 examples/eda-original；这些回放结论并不表示 CLI 在回放时重新连接。
新版独立 diff.json 在 Windows 对 T1-P/T1-Q 字节一致，SHA-256 d744999a411c5341e517fe86e19ee1298b2c8207d88d590ae7512e2a9fe27c3b。两项原始变化：P1/R1 1kΩ→2kΩ、P2/R2 10kΩ→4.7kΩ。不同授权只改变判定结果。
新版 drc 在 T0 运行 9.674 秒，机器版本 4.1.128；status=run, strictPassed=false, issueCount=3：MISSFOOTPRINT（fatalError）2 条，CHECKFLOATPIN（warn）1 条。退出 0 仅代表成功取证，绝非 DRC 合格。工程是测试夹具，不是可制板分压器。
